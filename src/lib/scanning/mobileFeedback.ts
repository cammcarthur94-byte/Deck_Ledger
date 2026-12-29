import {playCaptureChime, playErrorChime} from '@/src/lib/scanning/autoCapture';

export function triggerHaptic(pattern: number | number[]): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
    return;
  }
  try {
    navigator.vibrate(pattern);
  } catch {
    // Ignore browsers that block vibration without user gesture
  }
}

export function triggerCaptureFeedback(options: {
  hapticsEnabled: boolean;
  soundEnabled: boolean;
}): void {
  if (options.hapticsEnabled) {
    triggerHaptic(30);
  }
  if (options.soundEnabled) {
    playCaptureChime();
  }
}

export function triggerFailureFeedback(options: {
  hapticsEnabled: boolean;
  soundEnabled: boolean;
}): void {
  if (options.hapticsEnabled) {
    triggerHaptic([55, 35, 55]);
  }
  if (options.soundEnabled) {
    playErrorChime();
  }
}
