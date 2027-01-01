import {describe, expect, it, vi} from 'vitest';
import {
  applyAutoWatermarkToScanUrl,
  computeWatermarkFontSize,
  computeWatermarkPlacement,
  DEFAULT_WATERMARK_OPACITY,
  DEFAULT_WATERMARK_POSITION,
  isAllowedWatermarkImageUrl,
  normalizeWatermarkSettings,
} from '@/src/lib/images/watermark';

describe('watermark utilities', () => {
  it('normalizes defaults and clamps opacity between 0.15 and 0.65', () => {
    expect(normalizeWatermarkSettings(null, 'Cobalt Crown Cards')).toEqual({
      enabled: false,
      text: 'Cobalt Crown Cards',
      position: DEFAULT_WATERMARK_POSITION,
      opacity: DEFAULT_WATERMARK_OPACITY,
    });

    expect(
      normalizeWatermarkSettings(
        {enabled: true, opacity: 0.01, position: 'bottom-left'},
        'Shop',
      ),
    ).toMatchObject({enabled: true, opacity: 0.15, position: 'bottom-left'});

    expect(normalizeWatermarkSettings({opacity: 5}).opacity).toBe(0.65);
    expect(
      normalizeWatermarkSettings({opacity: Number.NaN, position: 'center-subtle'}).opacity,
    ).toBe(DEFAULT_WATERMARK_OPACITY);
  });

  it('prefers explicit watermark text and trims whitespace', () => {
    const normalized = normalizeWatermarkSettings(
      {text: '  Cobalt Crown  ', opacity: 0.4},
      'Fallback Shop',
    );
    expect(normalized.text).toBe('Cobalt Crown');
    expect(normalized.opacity).toBe(0.4);
  });

  it('computes readable font size and corner/center placement', () => {
    expect(computeWatermarkFontSize(1200, 1600)).toBeGreaterThanOrEqual(28);
    expect(computeWatermarkFontSize(200, 300)).toBe(14);

    const base = {width: 800, height: 1000, textWidth: 120, fontSize: 30};
    const bottomRight = computeWatermarkPlacement({...base, position: 'bottom-right'});
    const bottomLeft = computeWatermarkPlacement({...base, position: 'bottom-left'});
    const topRight = computeWatermarkPlacement({...base, position: 'top-right'});
    const center = computeWatermarkPlacement({...base, position: 'center-subtle'});

    expect(bottomRight.centerSubtle).toBe(false);
    expect(bottomRight.textAlign).toBe('left');
    expect(bottomRight.boxX).toBeGreaterThan(bottomLeft.boxX);
    expect(bottomRight.boxY).toBeGreaterThan(topRight.boxY);
    expect(bottomLeft.textX).toBe(bottomLeft.boxX + bottomLeft.paddingX);

    expect(center.centerSubtle).toBe(true);
    expect(center.textAlign).toBe('center');
    expect(center.textX).toBe(400);
    expect(center.textY).toBeGreaterThanOrEqual(495);
    expect(center.textY).toBeLessThanOrEqual(505);
  });

  it('allows only https, data-image, and blob watermark source URLs', () => {
    expect(isAllowedWatermarkImageUrl('https://example.com/scan.webp')).toBe(true);
    expect(isAllowedWatermarkImageUrl('data:image/jpeg;base64,abc')).toBe(true);
    expect(isAllowedWatermarkImageUrl('blob:https://example.com/id')).toBe(true);
    expect(isAllowedWatermarkImageUrl('http://example.com/scan.webp')).toBe(false);
    expect(isAllowedWatermarkImageUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedWatermarkImageUrl('')).toBe(false);
  });

  it('returns null (unwatermarked fallback) when the canvas export throws SecurityError', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    class FakeImage {
      crossOrigin: string | null = null;
      naturalWidth = 800;
      naturalHeight = 1000;
      width = 800;
      height = 1000;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', FakeImage);
    const originalCreateElement = document.createElement.bind(document);
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        save: () => {},
        restore: () => {},
        measureText: () => ({width: 40}),
        fillRect: () => {},
        drawImage: () => {},
      }),
      toBlob: () => {
        throw new DOMException('Tainted canvases may not be exported.', 'SecurityError');
      },
    };
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName.toLowerCase() === 'canvas') {
        return fakeCanvas as unknown as HTMLCanvasElement;
      }
      return originalCreateElement(tagName);
    });

    const result = await applyAutoWatermarkToScanUrl({
      scanUrl: 'https://example.com/scan.jpg',
      orgId: 'org-1',
      itemId: 'item-1',
      source: 'scan',
      settings: {enabled: true, text: 'Shop'},
    });

    expect(result).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('never watermarks catalog images or disabled settings', async () => {
    const catalog = await applyAutoWatermarkToScanUrl({
      scanUrl: 'https://example.com/catalog.jpg',
      orgId: 'org-1',
      itemId: 'item-1',
      source: 'catalog',
      settings: {enabled: true, text: 'Shop'},
    });
    expect(catalog).toBeNull();

    const disabled = await applyAutoWatermarkToScanUrl({
      scanUrl: 'https://example.com/scan.jpg',
      orgId: 'org-1',
      itemId: 'item-1',
      source: 'scan',
      settings: {enabled: false, text: 'Shop'},
    });
    expect(disabled).toBeNull();

    const invalidUrl = await applyAutoWatermarkToScanUrl({
      scanUrl: 'http://example.com/scan.jpg',
      orgId: 'org-1',
      itemId: 'item-1',
      source: 'scan',
      settings: {enabled: true, text: 'Shop'},
    });
    expect(invalidUrl).toBeNull();
  });
});
