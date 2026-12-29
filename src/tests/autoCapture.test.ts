import {describe, expect, it} from 'vitest';
import {
  AutoCaptureDetector,
  MIN_COOLDOWN_MS,
  STABILITY_HOLD_MS,
} from '@/src/lib/scanning/autoCapture';
import {
  DESKTOP_SAMPLE_HEIGHT,
  DESKTOP_SAMPLE_WIDTH,
  DesktopMotionSettleMachine,
  shouldIgnoreSpacebarCapture,
} from '@/src/lib/scanning/desktopAutoCapture';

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

  it('7. swapping card during cooldown still exits waiting_for_swap once cooldown finishes', () => {
    const detector = new AutoCaptureDetector();
    const card1 = makeCardFrame(0);
    const card2 = makeCardFrame(1);

    detector.step({gray: card1, width: WIDTH, height: HEIGHT, nowMs: 0});
    detector.step({gray: card1, width: WIDTH, height: HEIGHT, nowMs: 200});
    const cap1 = detector.step({gray: card1, width: WIDTH, height: HEIGHT, nowMs: 750});
    expect(cap1.shouldCapture).toBe(true);
    detector.markCaptured(750, card1);

    // Swap happens DURING cooldown (so prevGray becomes card2 before cooldown ends)
    const duringCooldown = detector.step({
      gray: card2,
      width: WIDTH,
      height: HEIGHT,
      nowMs: 750 + 400,
    });
    expect(duringCooldown.state).toBe('waiting_for_swap');

    // Once cooldown finishes, holding card2 still differs from capturedGray (card1)
    const afterCooldown = detector.step({
      gray: card2,
      width: WIDTH,
      height: HEIGHT,
      nowMs: 750 + MIN_COOLDOWN_MS + 50,
    });
    expect(afterCooldown.state).toBe('waiting_for_card');

    // Hold card2 steady for >= 500ms -> triggers capture #2
    detector.step({
      gray: card2,
      width: WIDTH,
      height: HEIGHT,
      nowMs: 750 + MIN_COOLDOWN_MS + 250,
    });
    const cap2 = detector.step({
      gray: card2,
      width: WIDTH,
      height: HEIGHT,
      nowMs: 750 + MIN_COOLDOWN_MS + 250 + STABILITY_HOLD_MS,
    });
    expect(cap2.shouldCapture).toBe(true);

    // End / reset clears all state cleanly
    detector.reset();
    expect(detector.getState()).toBe('waiting_for_card');
    expect(detector.isPaused()).toBe(false);
  });

  it('8. DesktopMotionSettleMachine transitions waiting_for_motion -> settling -> capturing -> cooldown_wait_swap without double-capturing', () => {
    const machine = new DesktopMotionSettleMachine();
    const blank = new Uint8Array(DESKTOP_SAMPLE_WIDTH * DESKTOP_SAMPLE_HEIGHT).fill(30);
    const cardA = new Uint8Array(DESKTOP_SAMPLE_WIDTH * DESKTOP_SAMPLE_HEIGHT).fill(180);
    const cardB = new Uint8Array(DESKTOP_SAMPLE_WIDTH * DESKTOP_SAMPLE_HEIGHT).fill(90);

    const s0 = machine.step({
      gray: blank,
      width: DESKTOP_SAMPLE_WIDTH,
      height: DESKTOP_SAMPLE_HEIGHT,
      nowMs: 0,
    });
    expect(s0.state).toBe('waiting_for_motion');
    expect(s0.statusLabel).toBe('Place card');
    expect(s0.shouldCapture).toBe(false);

    const s1 = machine.step({
      gray: cardA,
      width: DESKTOP_SAMPLE_WIDTH,
      height: DESKTOP_SAMPLE_HEIGHT,
      nowMs: 150,
    });
    expect(s1.state).toBe('settling');
    expect(s1.statusLabel).toBe('Hold still…');

    const s2 = machine.step({
      gray: cardA,
      width: DESKTOP_SAMPLE_WIDTH,
      height: DESKTOP_SAMPLE_HEIGHT,
      nowMs: 300,
      settleMs: 500,
    });
    expect(s2.state).toBe('settling');
    expect(s2.shouldCapture).toBe(false);

    const s3 = machine.step({
      gray: cardA,
      width: DESKTOP_SAMPLE_WIDTH,
      height: DESKTOP_SAMPLE_HEIGHT,
      nowMs: 800,
      settleMs: 500,
    });
    expect(s3.state).toBe('capturing');
    expect(s3.shouldCapture).toBe(true);
    machine.completeCapture(800);
    expect(machine.getState()).toBe('cooldown_wait_swap');

    const s4 = machine.step({
      gray: cardA,
      width: DESKTOP_SAMPLE_WIDTH,
      height: DESKTOP_SAMPLE_HEIGHT,
      nowMs: 1500,
    });
    expect(s4.state).toBe('cooldown_wait_swap');
    expect(s4.statusLabel).toBe('Captured — swap card');
    expect(s4.shouldCapture).toBe(false);

    const s5 = machine.step({
      gray: cardB,
      width: DESKTOP_SAMPLE_WIDTH,
      height: DESKTOP_SAMPLE_HEIGHT,
      nowMs: 1650,
      settleMs: 350,
    });
    expect(s5.state).toBe('settling');

    machine.step({
      gray: cardB,
      width: DESKTOP_SAMPLE_WIDTH,
      height: DESKTOP_SAMPLE_HEIGHT,
      nowMs: 1800,
      settleMs: 350,
    });
    const s6 = machine.step({
      gray: cardB,
      width: DESKTOP_SAMPLE_WIDTH,
      height: DESKTOP_SAMPLE_HEIGHT,
      nowMs: 2150,
      settleMs: 350,
    });
    expect(s6.shouldCapture).toBe(true);
  });

  it('9. shouldIgnoreSpacebarCapture blocks inputs, textareas, selects, and contentEditable targets', () => {
    expect(shouldIgnoreSpacebarCapture({tagName: 'INPUT'} as unknown as EventTarget)).toBe(true);
    expect(shouldIgnoreSpacebarCapture({tagName: 'TEXTAREA'} as unknown as EventTarget)).toBe(true);
    expect(shouldIgnoreSpacebarCapture({tagName: 'SELECT'} as unknown as EventTarget)).toBe(true);
    expect(
      shouldIgnoreSpacebarCapture({tagName: 'DIV', isContentEditable: true} as unknown as EventTarget),
    ).toBe(true);
    expect(shouldIgnoreSpacebarCapture({tagName: 'BUTTON'} as unknown as EventTarget)).toBe(false);
    expect(shouldIgnoreSpacebarCapture(null)).toBe(false);
  });
});
