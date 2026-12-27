import {describe, expect, it} from 'vitest';
import {
  AutoCaptureDetector,
  MIN_COOLDOWN_MS,
  STABILITY_HOLD_MS,
} from '@/src/lib/scanning/autoCapture';

const WIDTH = 32;
const HEIGHT = 24;

function makeFlatMat(value = 110): Uint8Array {
  return new Uint8Array(WIDTH * HEIGHT).fill(value);
}

function makeCardFrame(seedOffset = 0): Uint8Array {
  const gray = new Uint8Array(WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      // High-contrast checkerboard/edge pattern inside reticle, flat outside
      const inReticle = x >= 6 && x <= 25 && y >= 4 && y <= 19;
      if (!inReticle) {
        gray[y * WIDTH + x] = 90;
      } else {
        gray[y * WIDTH + x] = (x + y + seedOffset) % 2 === 0 ? 35 : 215;
      }
    }
  }
  return gray;
}

describe('Continuous Auto-Capture Detector', () => {
  it('1. stationary empty mat never triggers ready_to_capture', () => {
    const detector = new AutoCaptureDetector();
    const empty = makeFlatMat(105);

    for (let t = 0; t <= 2000; t += 180) {
      const res = detector.step({gray: empty, width: WIDTH, height: HEIGHT, nowMs: t});
      expect(res.shouldCapture).toBe(false);
      expect(res.state).toBe('waiting_for_card');
    }
  });

  it('2. card held steady for >= 500ms with passing quality triggers exactly 1 capture', () => {
    const detector = new AutoCaptureDetector();
    const card = makeCardFrame(0);

    // First frame establishes baseline (high motion delta from initial state)
    const r0 = detector.step({gray: card, width: WIDTH, height: HEIGHT, nowMs: 1000});
    expect(r0.shouldCapture).toBe(false);

    // Steady at 1200ms -> starts stabilizing (0ms elapsed)
    const r1 = detector.step({gray: card, width: WIDTH, height: HEIGHT, nowMs: 1200});
    expect(r1.state).toBe('stabilizing');
    expect(r1.shouldCapture).toBe(false);

    // Steady at 1450ms -> still stabilizing (250ms < 500ms)
    const r2 = detector.step({gray: card, width: WIDTH, height: HEIGHT, nowMs: 1450});
    expect(r2.state).toBe('stabilizing');
    expect(r2.shouldCapture).toBe(false);

    // Steady at 1720ms (>= 500ms) -> ready_to_capture!
    const r3 = detector.step({gray: card, width: WIDTH, height: HEIGHT, nowMs: 1200 + STABILITY_HOLD_MS});
    expect(r3.state).toBe('ready_to_capture');
    expect(r3.shouldCapture).toBe(true);
  });

  it('3. holding the same card after capture stays in waiting_for_swap without double-capturing', () => {
    const detector = new AutoCaptureDetector();
    const card = makeCardFrame(0);

    detector.step({gray: card, width: WIDTH, height: HEIGHT, nowMs: 100});
    detector.step({gray: card, width: WIDTH, height: HEIGHT, nowMs: 300});
    const cap = detector.step({gray: card, width: WIDTH, height: HEIGHT, nowMs: 850});
    expect(cap.shouldCapture).toBe(true);

    detector.markCaptured(850);

    for (let t = 1050; t <= 3000; t += 200) {
      const res = detector.step({gray: card, width: WIDTH, height: HEIGHT, nowMs: t});
      expect(res.state).toBe('waiting_for_swap');
      expect(res.shouldCapture).toBe(false);
    }
  });

  it('4. swapping the card followed by a 500ms steady hold triggers capture #2', () => {
    const detector = new AutoCaptureDetector();
    const card1 = makeCardFrame(0);
    const card2 = makeCardFrame(1); // inverted high-contrast card -> large swap delta

    detector.step({gray: card1, width: WIDTH, height: HEIGHT, nowMs: 0});
    detector.step({gray: card1, width: WIDTH, height: HEIGHT, nowMs: 200});
    const cap1 = detector.step({gray: card1, width: WIDTH, height: HEIGHT, nowMs: 750});
    expect(cap1.shouldCapture).toBe(true);
    detector.markCaptured(750);

    // Swap after cooldown
    const afterSwapTime = 750 + MIN_COOLDOWN_MS + 50;
    const swapRes = detector.step({gray: card2, width: WIDTH, height: HEIGHT, nowMs: afterSwapTime});
    expect(swapRes.state).toBe('waiting_for_card');
    expect(swapRes.shouldCapture).toBe(false);

    // Hold card2 steady for >= 500ms
    detector.step({gray: card2, width: WIDTH, height: HEIGHT, nowMs: afterSwapTime + 180});
    const cap2 = detector.step({
      gray: card2,
      width: WIDTH,
      height: HEIGHT,
      nowMs: afterSwapTime + 180 + STABILITY_HOLD_MS,
    });
    expect(cap2.shouldCapture).toBe(true);
  });

  it('5. failing blur or glare gate holds in stabilizing without triggering capture', () => {
    const detector = new AutoCaptureDetector();
    const card = makeCardFrame(0);

    detector.step({gray: card, width: WIDTH, height: HEIGHT, nowMs: 0});
    detector.step({
      gray: card,
      width: WIDTH,
      height: HEIGHT,
      nowMs: 200,
      qualityOverride: {glareOk: false},
    });
    const glareBlocked = detector.step({
      gray: card,
      width: WIDTH,
      height: HEIGHT,
      nowMs: 900,
      qualityOverride: {glareOk: false},
    });
    expect(glareBlocked.state).toBe('stabilizing');
    expect(glareBlocked.qualityHint).toBe('too_much_glare');
    expect(glareBlocked.shouldCapture).toBe(false);

    const blurBlocked = detector.step({
      gray: card,
      width: WIDTH,
      height: HEIGHT,
      nowMs: 1200,
      qualityOverride: {blurOk: false},
    });
    expect(blurBlocked.state).toBe('stabilizing');
    expect(blurBlocked.qualityHint).toBe('too_blurry');
    expect(blurBlocked.shouldCapture).toBe(false);
  });

  it('6. pausing halts detection and resuming re-enters waiting_for_card cleanly', () => {
    const detector = new AutoCaptureDetector();
    const card = makeCardFrame(0);

    detector.step({gray: card, width: WIDTH, height: HEIGHT, nowMs: 0});
    detector.step({gray: card, width: WIDTH, height: HEIGHT, nowMs: 200});
    detector.markCaptured(200);
    expect(detector.getState()).toBe('waiting_for_swap');

    detector.pause();
    expect(detector.isPaused()).toBe(true);
    const whilePaused = detector.step({gray: card, width: WIDTH, height: HEIGHT, nowMs: 2000});
    expect(whilePaused.shouldCapture).toBe(false);

    detector.resume();
    expect(detector.isPaused()).toBe(false);
    expect(detector.getState()).toBe('waiting_for_card');
  });
});
