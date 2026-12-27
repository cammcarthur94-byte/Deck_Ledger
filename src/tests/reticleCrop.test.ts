import {describe, expect, it} from 'vitest';
import {
  computeBottomStripRect,
  computeReticleSourceRect,
  computeTargetDimensions,
  MOBILE_CARD_MAX_LONG_EDGE,
} from '@/src/lib/scanning/reticleCrop';

describe('Mobile Reticle Crop & High-Res Resize Helpers', () => {
  it('maps object-cover reticle to native 1920x1080 video coordinates with 4% padding', () => {
    const rect = computeReticleSourceRect({
      videoWidth: 1920,
      videoHeight: 1080,
      containerWidth: 390,
      containerHeight: 520,
    });

    expect(rect.sx).toBeGreaterThan(0);
    expect(rect.sy).toBeGreaterThanOrEqual(0);
    expect(rect.sx + rect.sw).toBeLessThanOrEqual(1920);
    expect(rect.sy + rect.sh).toBeLessThanOrEqual(1080);
    // Reticle aspect ratio is ~5:7 portrait
    const ratio = rect.sw / rect.sh;
    expect(ratio).toBeGreaterThan(0.65);
    expect(ratio).toBeLessThan(0.78);
  });

  it('resizes cropped card to 1280px on the long edge without upscaling smaller frames', () => {
    const scaled = computeTargetDimensions(1400, 1960, MOBILE_CARD_MAX_LONG_EDGE);
    expect(Math.max(scaled.width, scaled.height)).toBe(1280);
    expect(scaled.width).toBeLessThan(scaled.height);

    const small = computeTargetDimensions(600, 840, MOBILE_CARD_MAX_LONG_EDGE);
    expect(small).toEqual({width: 600, height: 840});
  });

  it('extracts bottom 22% text strip for collector number and rarity detail crop', () => {
    const strip = computeBottomStripRect(914, 1280);
    expect(strip.sx).toBe(0);
    expect(strip.sw).toBe(914);
    expect(strip.sy).toBe(Math.floor(1280 * 0.78));
    expect(strip.sh).toBe(1280 - strip.sy);
  });
});
