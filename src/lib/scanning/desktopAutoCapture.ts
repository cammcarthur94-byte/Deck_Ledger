import {
  computeCardPresenceMetrics,
  computeMeanAbsDelta,
  rgbaToGrayscale,
  type FramePresenceMetrics,
} from '@/src/lib/scanning/autoCapture';

export const DESKTOP_SAMPLE_INTERVAL_MS = 150;
export const DESKTOP_SAMPLE_WIDTH = 64;
export const DESKTOP_SAMPLE_HEIGHT = 48;

export const USB_CAMERA_DEVICE_STORAGE_KEY = 'deckledger_usb_camera_device_id';
export const USB_AUTO_CAPTURE_STORAGE_KEY = 'deckledger_usb_auto_capture_enabled';

export type DesktopAutoCaptureState =
  | 'waiting_for_motion'
  | 'settling'
  | 'capturing'
  | 'cooldown_wait_swap';

export type AutoCaptureSensitivity = 'low' | 'medium' | 'high';
export type SettleDurationMs = 350 | 500 | 800;

export interface SensitivityThresholds {
  motionThreshold: number;
  settleThreshold: number;
  swapThreshold: number;
}

export const SENSITIVITY_PRESETS: Record<AutoCaptureSensitivity, SensitivityThresholds> = {
  low: {
    motionThreshold: 14,
    settleThreshold: 3.5,
    swapThreshold: 16,
  },
  medium: {
    motionThreshold: 9,
    settleThreshold: 4.5,
    swapThreshold: 12,
  },
  high: {
    motionThreshold: 5.5,
    settleThreshold: 6.0,
    swapThreshold: 8.5,
  },
};

export interface DesktopAutoCaptureStepInput {
  gray: Uint8Array;
  width: number;
  height: number;
  nowMs: number;
  sensitivity?: AutoCaptureSensitivity;
  settleMs?: SettleDurationMs;
  suspended?: boolean;
}

export interface DesktopAutoCaptureStepOutput {
  state: DesktopAutoCaptureState;
  settleProgress: number; // 0..1
  motionDelta: number;
  shouldCapture: boolean;
  metrics: FramePresenceMetrics;
  statusLabel: string;
}

export function getAutoCaptureStatusLabel(state: DesktopAutoCaptureState): string {
  switch (state) {
    case 'waiting_for_motion':
      return 'Place card';
    case 'settling':
      return 'Hold still…';
    case 'capturing':
      return 'Capturing…';
    case 'cooldown_wait_swap':
      return 'Captured — swap card';
  }
}

export class DesktopMotionSettleMachine {
  private state: DesktopAutoCaptureState = 'waiting_for_motion';
  private prevGray: Uint8Array | null = null;
  private settleStartedAtMs: number | null = null;

  public getState(): DesktopAutoCaptureState {
    return this.state;
  }

  public reset(): void {
    this.state = 'waiting_for_motion';
    this.prevGray = null;
    this.settleStartedAtMs = null;
  }

  public completeCapture(nowMs: number = Date.now()): void {
    this.state = 'cooldown_wait_swap';
    this.settleStartedAtMs = nowMs;
  }

  public step(input: DesktopAutoCaptureStepInput): DesktopAutoCaptureStepOutput {
    const sensitivity = input.sensitivity ?? 'medium';
    const settleMs = input.settleMs ?? 500;
    const thresholds = SENSITIVITY_PRESETS[sensitivity];
    const metrics = computeCardPresenceMetrics(input.gray, input.width, input.height);

    if (input.suspended) {
      this.prevGray = new Uint8Array(input.gray);
      this.settleStartedAtMs = null;
      if (this.state === 'settling' || this.state === 'capturing') {
        this.state = 'waiting_for_motion';
      }
      return {
        state: this.state,
        settleProgress: 0,
        motionDelta: 0,
        shouldCapture: false,
        metrics,
        statusLabel: getAutoCaptureStatusLabel(this.state),
      };
    }

    const delta = this.prevGray ? computeMeanAbsDelta(this.prevGray, input.gray) : 0;
    this.prevGray = new Uint8Array(input.gray);

    if (this.state === 'waiting_for_motion') {
      if (delta >= thresholds.motionThreshold) {
        this.state = 'settling';
        this.settleStartedAtMs = null;
      }
      return {
        state: this.state,
        settleProgress: 0,
        motionDelta: delta,
        shouldCapture: false,
        metrics,
        statusLabel: getAutoCaptureStatusLabel(this.state),
      };
    }

    if (this.state === 'settling') {
      if (delta > thresholds.settleThreshold) {
        // Still moving — restart settle timer
        this.settleStartedAtMs = null;
        return {
          state: this.state,
          settleProgress: 0,
          motionDelta: delta,
          shouldCapture: false,
          metrics,
          statusLabel: getAutoCaptureStatusLabel(this.state),
        };
      }

      if (this.settleStartedAtMs === null) {
        this.settleStartedAtMs = input.nowMs;
      }
      const elapsed = Math.max(0, input.nowMs - this.settleStartedAtMs);
      const progress = Math.min(1, elapsed / settleMs);
      if (elapsed >= settleMs) {
        this.state = 'capturing';
        this.settleStartedAtMs = null;
        return {
          state: 'capturing',
          settleProgress: 1,
          motionDelta: delta,
          shouldCapture: true,
          metrics,
          statusLabel: getAutoCaptureStatusLabel('capturing'),
        };
      }

      return {
        state: 'settling',
        settleProgress: progress,
        motionDelta: delta,
        shouldCapture: false,
        metrics,
        statusLabel: getAutoCaptureStatusLabel('settling'),
      };
    }

    if (this.state === 'capturing') {
      return {
        state: 'capturing',
        settleProgress: 1,
        motionDelta: delta,
        shouldCapture: false,
        metrics,
        statusLabel: getAutoCaptureStatusLabel('capturing'),
      };
    }

    // cooldown_wait_swap: remain locked until card is swapped/removed (significant motion)
    if (delta >= thresholds.swapThreshold) {
      this.state = 'settling';
      this.settleStartedAtMs = null;
    }

    return {
      state: this.state,
      settleProgress: 0,
      motionDelta: delta,
      shouldCapture: false,
      metrics,
      statusLabel: getAutoCaptureStatusLabel(this.state),
    };
  }
}

export function sampleCanvasGrayscale(
  ctx: CanvasRenderingContext2D,
  width: number = DESKTOP_SAMPLE_WIDTH,
  height: number = DESKTOP_SAMPLE_HEIGHT,
): Uint8Array {
  const img = ctx.getImageData(0, 0, width, height);
  return rgbaToGrayscale(img.data, width, height);
}

export function readStoredCameraDeviceId(): string {
  if (typeof window === 'undefined' || !window.localStorage) return '';
  try {
    return window.localStorage.getItem(USB_CAMERA_DEVICE_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function writeStoredCameraDeviceId(deviceId: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (deviceId) {
      window.localStorage.setItem(USB_CAMERA_DEVICE_STORAGE_KEY, deviceId);
    } else {
      window.localStorage.removeItem(USB_CAMERA_DEVICE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function readStoredAutoCaptureEnabled(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    return window.localStorage.getItem(USB_AUTO_CAPTURE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeStoredAutoCaptureEnabled(enabled: boolean): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(USB_AUTO_CAPTURE_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
}

export function shouldIgnoreSpacebarCapture(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).tagName !== 'string') {
    return false;
  }
  const el = target as HTMLElement;
  const tag = el.tagName.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (el.isContentEditable || el.getAttribute?.('contenteditable') === 'true') {
    return true;
  }
  return false;
}
