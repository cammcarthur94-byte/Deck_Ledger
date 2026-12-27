import {describe, expect, it} from 'vitest';
import {
  computeRegionRects,
  DEFAULT_CROP_MODE,
  getRegionKeysForMode,
} from '@/src/lib/scanning/cropRegions';

describe('cropRegions — full_corners default & bounding box invariants', () => {
  it('defaults to full_corners with all 6 primary regions and optional midRight', () => {
    expect(DEFAULT_CROP_MODE).toBe('full_corners');
    expect(getRegionKeysForMode()).toEqual([
      'full',
      'bottomStrip',
      'topLeft',
      'topRight',
      'bottomLeft',
      'bottomRight',
    ]);
    expect(getRegionKeysForMode('full_corners', true)).toEqual([
      'full',
      'bottomStrip',
      'topLeft',
      'topRight',
      'bottomLeft',
      'bottomRight',
      'midRight',
    ]);
  });

  it('keeps all bounding boxes (including midRight) strictly inside image dimensions', () => {
    const srcW = 1500;
    const srcH = 2100;
    const rects = computeRegionRects(srcW, srcH, {
      mode: 'full_corners',
      includeMidRight: true,
    });

    expect(rects).toHaveLength(7);

    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.width).toBeGreaterThan(0);
      expect(r.height).toBeGreaterThan(0);
      expect(r.x + r.width).toBeLessThanOrEqual(srcW);
      expect(r.y + r.height).toBeLessThanOrEqual(srcH);
      expect(r.targetWidth).toBeLessThanOrEqual(r.width);
      expect(r.targetHeight).toBeLessThanOrEqual(r.height);
      expect(r.upscaled).toBe(false);
    }

    const full = rects.find((r) => r.region === 'full')!;
    expect(Math.max(full.targetWidth, full.targetHeight)).toBe(1024);

    const midRight = rects.find((r) => r.region === 'midRight')!;
    expect(midRight.x).toBe(Math.floor(srcW * 0.55));
    expect(midRight.y).toBe(Math.floor(srcH * 0.5));
  });

  it('never upscales images smaller than 300px', () => {
    const srcW = 180;
    const srcH = 250;
    const rects = computeRegionRects(srcW, srcH, {
      mode: 'full_corners',
      includeMidRight: true,
    });

    for (const r of rects) {
      expect(r.targetWidth).toBe(r.width);
      expect(r.targetHeight).toBe(r.height);
      expect(r.upscaled).toBe(false);
      expect(r.x + r.width).toBeLessThanOrEqual(srcW);
      expect(r.y + r.height).toBeLessThanOrEqual(srcH);
    }
  });
});
