import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  analyzeCardCropsWithGemini,
  DEFAULT_GEMINI_MODEL_PASS1,
  DEFAULT_GEMINI_MODEL_PASS2,
  type GeminiPassCallRequest,
  type GeminiPassCallResponse,
} from '@/src/lib/gemini/server';
import type {CatalogLookupFn} from '@/src/lib/scanning/catalogVerifier';
import {
  buildCompositeScanImage,
  COMPOSITE_BADGE_LABELS,
  computeCompositeLayout,
  type SourceCropRegionKey,
} from '@/src/lib/scanning/cropRegions';
import {
  MAX_SINGLE_CROP_BYTES,
  validateScanPayload,
  type ValidatedCropInput,
} from '@/src/lib/scanning/requestValidation';

const SAMPLE_COMPOSITE_CROP: ValidatedCropInput[] = [
  {
    region: 'composite',
    mimeType: 'image/webp',
    base64Data: 'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
    byteLength: 38,
  },
];

describe('Single Stitched WebP Contact Sheet (buildCompositeScanImage & computeCompositeLayout)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lays out FULL + TL/TR/BL/BR + MID-R + BOTTOM in non-overlapping slots within 1280x960', () => {
    const layout = computeCompositeLayout(1200, 1680, {
      maxWidth: 1280,
      maxHeight: 960,
      includeMidRight: true,
    });

    expect(layout.canvasWidth).toBeLessThanOrEqual(1280);
    expect(layout.canvasHeight).toBeLessThanOrEqual(960);
    expect(layout.upscaled).toBe(false);

    const regions = layout.tiles.map((t) => t.region);
    expect(regions).toEqual([
      'full',
      'topLeft',
      'topRight',
      'bottomLeft',
      'bottomRight',
      'midRight',
      'bottomStrip',
    ]);

    for (const tile of layout.tiles) {
      expect(tile.badgeLabel).toBe(COMPOSITE_BADGE_LABELS[tile.region]);
      expect(tile.slotX).toBeGreaterThanOrEqual(0);
      expect(tile.slotY).toBeGreaterThanOrEqual(0);
      expect(tile.slotX + tile.slotWidth).toBeLessThanOrEqual(layout.canvasWidth);
      expect(tile.slotY + tile.slotHeight).toBeLessThanOrEqual(layout.canvasHeight);
      expect(tile.destWidth).toBeLessThanOrEqual(tile.srcWidth);
      expect(tile.destHeight).toBeLessThanOrEqual(tile.srcHeight);
    }

    // Verify no two tile slots overlap
    for (let i = 0; i < layout.tiles.length; i += 1) {
      const a = layout.tiles[i];
      for (let j = i + 1; j < layout.tiles.length; j += 1) {
        const b = layout.tiles[j];
        const overlapsX = a.slotX < b.slotX + b.slotWidth && a.slotX + a.slotWidth > b.slotX;
        const overlapsY = a.slotY < b.slotY + b.slotHeight && a.slotY + a.slotHeight > b.slotY;
        expect(overlapsX && overlapsY).toBe(false);
      }
    }
  });

  it('never upscales small images (< 300px)', () => {
    const layout = computeCompositeLayout(200, 280, {
      maxWidth: 1280,
      maxHeight: 960,
      includeMidRight: true,
    });

    expect(layout.upscaled).toBe(false);
    for (const tile of layout.tiles) {
      expect(tile.destWidth).toBeLessThanOrEqual(tile.srcWidth);
      expect(tile.destHeight).toBeLessThanOrEqual(tile.srcHeight);
    }
  });

  it('builds a single WebP data URL with corner badges and validates cleanly under size caps', async () => {
    const drawImageSpy = vi.fn();
    const fillTextSpy = vi.fn();
    const mockCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textBaseline: 'top',
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      drawImage: drawImageSpy,
      measureText: vi.fn((text: string) => ({width: text.length * 7})),
      fillText: fillTextSpy,
      save: vi.fn(),
      restore: vi.fn(),
    };

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName.toLowerCase() === 'canvas') {
        const fakeCanvas = {
          width: 0,
          height: 0,
          getContext: () => mockCtx,
          toDataURL: (mime: string) =>
            `data:${mime};base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=`,
        };
        return fakeCanvas as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName);
    });

    class MockImage {
      naturalWidth = 800;
      naturalHeight = 1120;
      width = 800;
      height = 1120;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', MockImage);

    const composite = await buildCompositeScanImage(
      'data:image/jpeg;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
      {quality: 0.8, includeMidRight: true},
    );

    expect(composite.mode).toBe('composite');
    expect(composite.mimeType).toBe('image/webp');
    expect(composite.width).toBeLessThanOrEqual(1280);
    expect(composite.height).toBeLessThanOrEqual(960);
    expect(composite.includedRegions).toContain('midRight');
    expect(drawImageSpy).toHaveBeenCalledTimes(7);

    const drawnBadges = fillTextSpy.mock.calls.map((call) => call[0]);
    expect(drawnBadges).toEqual(['FULL', 'TL', 'TR', 'BL', 'BR', 'MID-R', 'BOTTOM']);

    const valid = validateScanPayload({
      mode: 'composite',
      composite: {
        mimeType: composite.mimeType,
        base64Data: composite.base64Data,
        includedRegions: composite.includedRegions,
      },
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.data.isComposite).toBe(true);
      expect(valid.data.crops).toHaveLength(1);
      expect(valid.data.crops[0].region).toBe('composite');
      expect(valid.data.includedRegions).toContain('midRight');
    }

    // Oversized composite payload must return 413
    const oversizedBase64 = 'A'.repeat(Math.ceil((MAX_SINGLE_CROP_BYTES + 2048) * 1.4));
    const tooLarge = validateScanPayload({
      mode: 'composite',
      composite: {
        mimeType: 'image/webp',
        base64Data: oversizedBase64,
      },
    });
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) {
      expect(tooLarge.status).toBe(413);
    }
  });
});

describe('Two-Tier Gemini Model Cascade & Catalog Cross-Verification', () => {
  const includedRegions: SourceCropRegionKey[] = [
    'full',
    'topLeft',
    'topRight',
    'bottomLeft',
    'bottomRight',
    'midRight',
    'bottomStrip',
  ];

  it('skips Pass 2 on a high-confidence Pass 1 catalog hit and auto-locks single-finish cards', async () => {
    const calls: GeminiPassCallRequest[] = [];
    const invokeGeminiPass = vi.fn(
      async (req: GeminiPassCallRequest): Promise<GeminiPassCallResponse> => {
        calls.push(req);
        return {
          rawJson: {
            game: 'Pokémon TCG',
            cardName: 'Charizard ex',
            setName: '151',
            setCode: 'SV151',
            collectorNumber: '199/165',
            rarity: 'Special Illustration Rare',
            finish: 'unknown', // Should auto-lock to 'holo' from catalog allowedFinishes: ['holo']
            language: 'EN',
            year: 2023,
            conditionEstimate: 'NM',
            imageQuality: 'good',
            confidence: 0.94,
            diagnosticReason: 'Verbose note that should be stripped for clean Pass 1 reads',
          },
          usageMetadata: {
            promptTokenCount: 412,
            candidatesTokenCount: 78,
          },
        };
      },
    );

    const catalogLookup = vi.fn<CatalogLookupFn>(async () => ({
      game: 'Pokémon TCG',
      setCode: 'SV151',
      collectorNumber: '199/165',
      cardName: 'Charizard ex',
      setName: 'Scarlet & Violet—151',
      rarity: 'Special Illustration Rare',
      year: 2023,
      allowedFinishes: ['holo'],
      marketPrice: 124.5,
      source: 'supabase_cache',
    }));

    const result = await analyzeCardCropsWithGemini({
      crops: SAMPLE_COMPOSITE_CROP,
      isComposite: true,
      includedRegions,
      invokeGeminiPass,
      catalogLookup,
    });

    // Pass 1 only — Pass 2 must NOT be invoked
    expect(invokeGeminiPass).toHaveBeenCalledTimes(1);
    expect(calls[0].pass).toBe('pass1');
    expect(calls[0].model).toBe(DEFAULT_GEMINI_MODEL_PASS1);
    expect(calls[0].temperature).toBe(0);
    expect(calls[0].responseMimeType).toBe('application/json');
    expect(calls[0].thinkingBudget).toBe(0);

    // Authoritative catalog fields snapped in & single-finish auto-locked
    expect(result.setName).toBe('Scarlet & Violet—151');
    expect(result.marketPrice).toBe(124.5);
    expect(result.finish).toBe('holo');
    expect(result.autoLocked).toBe(true);
    expect(result.needsFinishReview).toBe(false);
    expect(result.diagnosticReason).toBe('');

    // Scan cost telemetry
    expect(result.scanMeta).toBeDefined();
    expect(result.scanMeta?.modelUsed).toBe('pass1');
    expect(result.scanMeta?.pass1Model).toBe(DEFAULT_GEMINI_MODEL_PASS1);
    expect(result.scanMeta?.pass2Model).toBeNull();
    expect(result.scanMeta?.escalationReason).toBeNull();
    expect(result.scanMeta?.catalogMatched).toBe(true);
    expect(result.scanMeta?.inputTokens).toBe(412);
    expect(result.scanMeta?.outputTokens).toBe(78);
    expect(result.scanMeta?.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('escalates exactly once to Pass 2 when confidence is below 80 and sums token telemetry', async () => {
    const calls: GeminiPassCallRequest[] = [];
    const invokeGeminiPass = vi.fn(
      async (req: GeminiPassCallRequest): Promise<GeminiPassCallResponse> => {
        calls.push(req);
        if (req.pass === 'pass1') {
          return {
            rawJson: {
              game: 'Magic: The Gathering',
              cardName: 'The One Ring',
              setCode: 'LTR',
              collectorNumber: '246',
              rarity: 'Mythic Rare',
              finish: 'normal',
              language: 'EN',
              year: 2023,
              conditionEstimate: 'NM',
              imageQuality: 'good',
              confidence: 72, // Percent scale (0.72 < 0.80) triggers Pass 2
            },
            usageMetadata: {
              promptTokenCount: 380,
              candidatesTokenCount: 65,
            },
          };
        }
        return {
          rawJson: {
            game: 'Magic: The Gathering',
            cardName: 'The One Ring',
            setName: 'The Lord of the Rings: Tales of Middle-earth',
            setCode: 'LTR',
            collectorNumber: '246',
            rarity: 'Mythic Rare',
            finish: 'holo',
            language: 'EN',
            year: 2023,
            conditionEstimate: 'NM',
            imageQuality: 'good',
            confidence: 0.93,
            identifiersRead: {
              setSymbolDescription: 'Ring icon mid-right',
              setCodeLocation: 'Bottom-left LTR',
              rarityIndicatorDescription: 'M next to collector number',
              copyrightLine: 'TM & © 2023 Wizards of the Coast',
              foilCueDescription: 'Shooting star star between set code and EN',
            },
          },
          usageMetadata: {
            input_tokens: 920,
            output_tokens: 185,
          },
        };
      },
    );

    const catalogLookup = vi.fn<CatalogLookupFn>(async () => ({
      game: 'Magic: The Gathering',
      setCode: 'LTR',
      collectorNumber: '246',
      cardName: 'The One Ring',
      setName: 'The Lord of the Rings: Tales of Middle-earth',
      rarity: 'Mythic Rare',
      year: 2023,
      allowedFinishes: ['normal', 'holo'],
      marketPrice: 78.25,
      source: 'supabase_cache',
    }));

    const result = await analyzeCardCropsWithGemini({
      crops: SAMPLE_COMPOSITE_CROP,
      isComposite: true,
      includedRegions,
      invokeGeminiPass,
      catalogLookup,
    });

    expect(invokeGeminiPass).toHaveBeenCalledTimes(2);
    expect(calls[0].model).toBe(DEFAULT_GEMINI_MODEL_PASS1);
    expect(calls[1].model).toBe(DEFAULT_GEMINI_MODEL_PASS2);
    expect(calls[1].temperature).toBe(0);
    expect(calls[1].responseMimeType).toBe('application/json');

    expect(result.finish).toBe('holo');
    expect(result.confidence).toBeCloseTo(0.93, 2);
    expect(result.marketPrice).toBe(78.25);

    expect(result.scanMeta?.modelUsed).toBe('pass1+pass2');
    expect(result.scanMeta?.pass1Model).toBe(DEFAULT_GEMINI_MODEL_PASS1);
    expect(result.scanMeta?.pass2Model).toBe(DEFAULT_GEMINI_MODEL_PASS2);
    expect(result.scanMeta?.escalationReason).toBe('low_confidence');
    expect(result.scanMeta?.catalogMatched).toBe(true);
    expect(result.scanMeta?.inputTokens).toBe(380 + 920);
    expect(result.scanMeta?.outputTokens).toBe(65 + 185);
  });

  it('escalates once on glare and keeps still-ambiguous multi-finish cards as unknown with needsFinishReview', async () => {
    const invokeGeminiPass = vi.fn(
      async (req: GeminiPassCallRequest): Promise<GeminiPassCallResponse> => {
        if (req.pass === 'pass1') {
          return {
            rawJson: {
              game: 'Pokémon TCG',
              cardName: 'Bulbasaur',
              setCode: 'SV151',
              collectorNumber: '001/165',
              rarity: 'Common',
              finish: 'normal',
              language: 'EN',
              year: 2023,
              conditionEstimate: 'NM',
              imageQuality: 'glare',
              confidence: 0.91,
            },
            usageMetadata: {promptTokenCount: 400, candidatesTokenCount: 70},
          };
        }
        return {
          rawJson: {
            game: 'Pokémon TCG',
            cardName: 'Bulbasaur',
            setName: 'Scarlet & Violet—151',
            setCode: 'SV151',
            collectorNumber: '001/165',
            rarity: 'Common',
            finish: 'unknown',
            language: 'EN',
            year: 2023,
            conditionEstimate: 'NM',
            imageQuality: 'glare',
            confidence: 0.82,
            diagnosticReason: 'Glare across text box prevents confirming Reverse Holo vs Normal.',
          },
          usageMetadata: {promptTokenCount: 950, candidatesTokenCount: 160},
        };
      },
    );

    const catalogLookup = vi.fn<CatalogLookupFn>(async () => ({
      game: 'Pokémon TCG',
      setCode: 'SV151',
      collectorNumber: '001/165',
      cardName: 'Bulbasaur',
      setName: 'Scarlet & Violet—151',
      rarity: 'Common',
      year: 2023,
      allowedFinishes: ['normal', 'reverse_holo'],
      marketPrice: 0.45,
      source: 'local_reference',
    }));

    const result = await analyzeCardCropsWithGemini({
      crops: SAMPLE_COMPOSITE_CROP,
      isComposite: true,
      includedRegions,
      invokeGeminiPass,
      catalogLookup,
    });

    // Exactly one escalation (Pass 1 + Pass 2, never a third pass)
    expect(invokeGeminiPass).toHaveBeenCalledTimes(2);
    expect(result.scanMeta?.modelUsed).toBe('pass1+pass2');
    expect(result.scanMeta?.escalationReason).toBe('poor_image_quality');

    // Never silently defaults to 'normal' when finish remains ambiguous on multi-finish card
    expect(result.finish).toBe('unknown');
    expect(result.autoLocked).toBe(false);
    expect(result.needsFinishReview).toBe(true);
    expect(result.allowedFinishes).toEqual(['normal', 'reverse_holo']);
  });

  it('escalates once when catalog cross-verification misses (not found in cache or local catalog)', async () => {
    const invokeGeminiPass = vi.fn(
      async (req: GeminiPassCallRequest): Promise<GeminiPassCallResponse> => {
        if (req.pass === 'pass1') {
          return {
            rawJson: {
              game: 'Yu-Gi-Oh!',
              cardName: 'Blue-Eyes White Dragon',
              setCode: 'LOB-EN999', // Misread set code -> catalog miss
              collectorNumber: 'LOB-EN999',
              rarity: 'Ultra Rare',
              finish: 'holo',
              language: 'EN',
              year: 2002,
              conditionEstimate: 'LP',
              imageQuality: 'good',
              confidence: 0.9,
            },
            usageMetadata: {promptTokenCount: 390, candidatesTokenCount: 72},
          };
        }
        return {
          rawJson: {
            game: 'Yu-Gi-Oh!',
            cardName: 'Blue-Eyes White Dragon',
            setName: 'Legend of Blue Eyes White Dragon',
            setCode: 'LOB-001',
            collectorNumber: 'LOB-001',
            rarity: 'Ultra Rare',
            finish: 'holo',
            language: 'EN',
            year: 2002,
            conditionEstimate: 'LP',
            imageQuality: 'good',
            confidence: 0.95,
          },
          usageMetadata: {promptTokenCount: 890, candidatesTokenCount: 140},
        };
      },
    );

    const catalogLookup = vi.fn<CatalogLookupFn>(async ({setCode}) => {
      if (setCode === 'LOB-001') {
        return {
          game: 'Yu-Gi-Oh!',
          setCode: 'LOB-001',
          collectorNumber: 'LOB-001',
          cardName: 'Blue-Eyes White Dragon',
          setName: 'Legend of Blue Eyes White Dragon',
          rarity: 'Ultra Rare',
          year: 2002,
          allowedFinishes: ['holo'],
          marketPrice: 28.0,
          source: 'supabase_cache',
        };
      }
      return null;
    });

    const result = await analyzeCardCropsWithGemini({
      crops: SAMPLE_COMPOSITE_CROP,
      isComposite: true,
      includedRegions,
      invokeGeminiPass,
      catalogLookup,
    });

    expect(invokeGeminiPass).toHaveBeenCalledTimes(2);
    expect(result.scanMeta?.escalationReason).toBe('catalog_mismatch');
    expect(result.scanMeta?.catalogMatched).toBe(true);
    expect(result.setCode).toBe('LOB-001');
    expect(result.marketPrice).toBe(28.0);
    expect(result.finish).toBe('holo');
    expect(result.autoLocked).toBe(true);
    expect(result.scanMeta?.inputTokens).toBe(390 + 890);
    expect(result.scanMeta?.outputTokens).toBe(72 + 140);
  });
});
