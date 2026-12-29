export const SAMPLE_INTERVAL_MS = 180;
export const STABILITY_HOLD_MS = 500;
export const STABLE_DELTA_THRESHOLD = 4.5;
export const SWAP_DELTA_THRESHOLD = 14;
export const MIN_COOLDOWN_MS = 1100;

export const CARD_EDGE_PRESENCE_THRESHOLD = 10;
export const BLUR_MIN_GRADIENT_THRESHOLD = 8;
export const MAX_GLARE_PIXEL_RATIO = 0.28;

export type AutoCaptureState =
  | 'waiting_for_card'
  | 'stabilizing'
  | 'ready_to_capture'
  | 'waiting_for_swap';

export type AutoCaptureQualityHint =
  | 'ok'
  | 'no_card'
  | 'too_blurry'
  | 'too_much_glare';

export interface AutoCaptureStepResult {
  state: AutoCaptureState;
  stabilityProgress: number; // 0..1
  qualityHint: AutoCaptureQualityHint;
  shouldCapture: boolean;
  motionDelta: number;
}

export interface FramePresenceMetrics {
  hasCard: boolean;
  edgeScore: number;
  blurScore: number;
  glareRatio: number;
  blurOk: boolean;
  glareOk: boolean;
}

export function rgbaToGrayscale(
  rgba: Uint8ClampedArray | number[],
  width: number,
  height: number,
): Uint8Array {
  const total = width * height;
  const gray = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) {
    const idx = i * 4;
    // Rec. 601 luma
    gray[i] = Math.round(
      0.299 * (rgba[idx] ?? 0) +
        0.587 * (rgba[idx + 1] ?? 0) +
        0.114 * (rgba[idx + 2] ?? 0),
    );
  }
  return gray;
}

export function computeMeanAbsDelta(prev: Uint8Array, next: Uint8Array): number {
  const len = Math.min(prev.length, next.length);
  if (len === 0) return 255;
  let sum = 0;
  for (let i = 0; i < len; i += 1) {
    sum += Math.abs(next[i] - prev[i]);
  }
  return sum / len;
}

export function computeCardPresenceMetrics(
  gray: Uint8Array,
  width: number,
  height: number,
): FramePresenceMetrics {
  if (width < 4 || height < 4 || gray.length < width * height) {
    return {
      hasCard: false,
      edgeScore: 0,
      blurScore: 0,
      glareRatio: 0,
      blurOk: false,
      glareOk: true,
    };
  }

  // Sample inside center guide reticle (20%..80% X, 15%..85% Y)
  const xStart = Math.max(1, Math.floor(width * 0.2));
  const xEnd = Math.min(width - 2, Math.floor(width * 0.8));
  const yStart = Math.max(1, Math.floor(height * 0.15));
  const yEnd = Math.min(height - 2, Math.floor(height * 0.85));

  let gradSum = 0;
  let highGradCount = 0;
  let glareCount = 0;
  let count = 0;

  for (let y = yStart; y <= yEnd; y += 1) {
    const rowOffset = y * width;
    for (let x = xStart; x <= xEnd; x += 1) {
      const idx = rowOffset + x;
      const val = gray[idx];
      if (val >= 248) {
        glareCount += 1;
      }
      const gx = Math.abs(gray[idx + 1] - gray[idx - 1]);
      const gy = Math.abs(gray[idx + width] - gray[idx - width]);
      const g = (gx + gy) * 0.5;
      gradSum += g;
      if (g >= 14) {
        highGradCount += 1;
      }
      count += 1;
    }
  }

  if (count === 0) {
    return {
      hasCard: false,
      edgeScore: 0,
      blurScore: 0,
      glareRatio: 0,
      blurOk: false,
      glareOk: true,
    };
  }

  const blurScore = gradSum / count;
  const edgeScore = (highGradCount / count) * 100;
  const glareRatio = glareCount / count;

  const hasCard = edgeScore >= CARD_EDGE_PRESENCE_THRESHOLD || blurScore >= 12;
  const blurOk = blurScore >= BLUR_MIN_GRADIENT_THRESHOLD;
  const glareOk = glareRatio <= MAX_GLARE_PIXEL_RATIO;

  return {
    hasCard,
    edgeScore,
    blurScore,
    glareRatio,
    blurOk,
    glareOk,
  };
}

export interface AutoCaptureConfig {
  stabilityHoldMs?: number;
  stableDeltaThreshold?: number;
  swapDeltaThreshold?: number;
  minCooldownMs?: number;
}

export class AutoCaptureDetector {
  private state: AutoCaptureState = 'waiting_for_card';
  private prevGray: Uint8Array | null = null;
  private capturedGray: Uint8Array | null = null;
  private stableSinceMs: number | null = null;
  private lastCaptureAtMs: number | null = null;
  private paused = false;

  private readonly stabilityHoldMs: number;
  private readonly stableDeltaThreshold: number;
  private readonly swapDeltaThreshold: number;
  private readonly minCooldownMs: number;

  constructor(config: AutoCaptureConfig = {}) {
    this.stabilityHoldMs = config.stabilityHoldMs ?? STABILITY_HOLD_MS;
    this.stableDeltaThreshold = config.stableDeltaThreshold ?? STABLE_DELTA_THRESHOLD;
    this.swapDeltaThreshold = config.swapDeltaThreshold ?? SWAP_DELTA_THRESHOLD;
    this.minCooldownMs = config.minCooldownMs ?? MIN_COOLDOWN_MS;
  }

  getState(): AutoCaptureState {
    return this.state;
  }

  isPaused(): boolean {
    return this.paused;
  }

  pause(): void {
    this.paused = true;
    this.stableSinceMs = null;
  }

  resume(): void {
    this.paused = false;
    this.state = 'waiting_for_card';
    this.stableSinceMs = null;
    this.prevGray = null;
    this.capturedGray = null;
  }

  reset(): void {
    this.paused = false;
    this.state = 'waiting_for_card';
    this.prevGray = null;
    this.capturedGray = null;
    this.stableSinceMs = null;
    this.lastCaptureAtMs = null;
  }

  markCaptured(nowMs: number, capturedFrame?: Uint8Array): void {
    this.state = 'waiting_for_swap';
    this.stableSinceMs = null;
    this.lastCaptureAtMs = nowMs;
    this.capturedGray = capturedFrame ? new Uint8Array(capturedFrame) : this.prevGray ? new Uint8Array(this.prevGray) : null;
  }

  step(sample: {
    gray: Uint8Array;
    width: number;
    height: number;
    nowMs: number;
    qualityOverride?: {
      hasCard?: boolean;
      blurOk?: boolean;
      glareOk?: boolean;
    };
  }): AutoCaptureStepResult {
    const {gray, width, height, nowMs, qualityOverride} = sample;

    if (this.paused) {
      return {
        state: this.state,
        stabilityProgress: 0,
        qualityHint: 'ok',
        shouldCapture: false,
        motionDelta: 0,
      };
    }

    const motionDelta = this.prevGray ? computeMeanAbsDelta(this.prevGray, gray) : 255;
    this.prevGray = gray;

    const metrics = computeCardPresenceMetrics(gray, width, height);
    const hasCard = qualityOverride?.hasCard ?? metrics.hasCard;
    const blurOk = qualityOverride?.blurOk ?? metrics.blurOk;
    const glareOk = qualityOverride?.glareOk ?? metrics.glareOk;

    // 1. After capture, stay in waiting_for_swap until card is pulled away / swapped
    if (this.state === 'waiting_for_swap') {
      const cooldownDone =
        this.lastCaptureAtMs === null || nowMs - this.lastCaptureAtMs >= this.minCooldownMs;
      const swapDelta = this.capturedGray
        ? computeMeanAbsDelta(this.capturedGray, gray)
        : motionDelta;
      if (cooldownDone && swapDelta >= this.swapDeltaThreshold) {
        this.state = 'waiting_for_card';
        this.stableSinceMs = null;
        this.capturedGray = null;
      }
      return {
        state: this.state,
        stabilityProgress: 0,
        qualityHint: 'ok',
        shouldCapture: false,
        motionDelta: swapDelta,
      };
    }

    // 2. Empty mat or no card in reticle -> waiting_for_card
    if (!hasCard) {
      this.state = 'waiting_for_card';
      this.stableSinceMs = null;
      return {
        state: 'waiting_for_card',
        stabilityProgress: 0,
        qualityHint: 'no_card',
        shouldCapture: false,
        motionDelta,
      };
    }

    // 3. Rapid motion -> reset stability timer
    if (motionDelta > this.stableDeltaThreshold) {
      this.state = 'waiting_for_card';
      this.stableSinceMs = null;
      return {
        state: 'waiting_for_card',
        stabilityProgress: 0,
        qualityHint: 'ok',
        shouldCapture: false,
        motionDelta,
      };
    }

    // 4. Card present & low motion -> stabilizing
    if (this.stableSinceMs === null) {
      this.stableSinceMs = nowMs;
    }
    const elapsed = Math.max(0, nowMs - this.stableSinceMs);
    const progress = Math.min(1, elapsed / this.stabilityHoldMs);

    if (!glareOk) {
      this.state = 'stabilizing';
      return {
        state: 'stabilizing',
        stabilityProgress: progress,
        qualityHint: 'too_much_glare',
        shouldCapture: false,
        motionDelta,
      };
    }

    if (!blurOk) {
      this.state = 'stabilizing';
      return {
        state: 'stabilizing',
        stabilityProgress: progress,
        qualityHint: 'too_blurry',
        shouldCapture: false,
        motionDelta,
      };
    }

    if (elapsed >= this.stabilityHoldMs) {
      this.state = 'ready_to_capture';
      return {
        state: 'ready_to_capture',
        stabilityProgress: 1,
        qualityHint: 'ok',
        shouldCapture: true,
        motionDelta,
      };
    }

    this.state = 'stabilizing';
    return {
      state: 'stabilizing',
      stabilityProgress: progress,
      qualityHint: 'ok',
      shouldCapture: false,
      motionDelta,
    };
  }
}

function playToneSequence(
  steps: Array<{freqStart: number; freqEnd: number; delaySec: number; durationSec: number; gain: number}>,
): void {
  if (typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = new AudioCtx();
    const baseTime = ctx.currentTime;
    let maxEnd = 0;
    for (const step of steps) {
      const start = baseTime + step.delaySec;
      const end = start + step.durationSec;
      maxEnd = Math.max(maxEnd, step.delaySec + step.durationSec);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(step.freqStart, start);
      osc.frequency.exponentialRampToValueAtTime(step.freqEnd, end);
      gain.gain.setValueAtTime(step.gain, start);
      gain.gain.exponentialRampToValueAtTime(0.001, end);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(end + 0.01);
    }
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, Math.ceil((maxEnd + 0.1) * 1000));
  } catch {
    // Ignore autoplay / audio context restrictions
  }
}

export function playCaptureChime(): void {
  playToneSequence([
    {freqStart: 880, freqEnd: 1320, delaySec: 0, durationSec: 0.11, gain: 0.08},
  ]);
}

export function playErrorChime(): void {
  playToneSequence([
    {freqStart: 360, freqEnd: 260, delaySec: 0, durationSec: 0.1, gain: 0.07},
    {freqStart: 260, freqEnd: 190, delaySec: 0.11, durationSec: 0.12, gain: 0.06},
  ]);
}
