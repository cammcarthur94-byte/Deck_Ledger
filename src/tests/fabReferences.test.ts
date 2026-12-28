import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {describe, expect, it, vi} from 'vitest';
import {
  findFabSetByCode,
  formatFabTraitPill,
  getFabReferenceCandidates,
  loadFabReferenceBase64,
  shouldAttachFabReferencesInPass2,
  shouldBypassFabPass2,
} from '@/src/lib/scanning/fabReferences';
import {
  resolveCatalogAndVisualVerification,
  runSideBySideVisualChoicePass2,
} from '@/src/lib/gemini/server';
import type {CandidatePrinting, GeminiCardScanResult} from '@/src/lib/scanning/classification';

describe('Flesh and Blood local references & Pass 2 integration', () => {
  it('findFabSetByCode resolves full card codes and applies OCR lookalike normalization', () => {
    const wtr = findFabSetByCode('WTR001');
    expect(wtr?.set_code).toBe('WTR');
    expect(wtr?.name).toMatch(/Welcome to Rathe/i);

    const arc = findFabSetByCode('ARC-042');
    expect(arc?.set_code).toBe('ARC');

    const evr = findFabSetByCode('EVR');
    expect(evr?.set_code).toBe('EVR');

    // OCR lookalike swaps: O/0, I/1/l, S/5, B/8
    const outOcr = findFabSetByCode('0UT001'); // 0 -> O -> OUT (Outsiders)
    expect(outOcr?.set_code).toBe('OUT');

    const hpOcr = findFabSetByCode('lHP001'); // l -> I -> 1 -> 1HP (History Pack 1)
    expect(hpOcr?.set_code).toBe('1HP');

    const sosOcr = findFabSetByCode('5O5001'); // 5 -> S -> SOS (if present) or null safely
    if (sosOcr) {
      expect(sosOcr.set_code).toBe('SOS');
    }

    expect(findFabSetByCode('')).toBeNull();
    expect(findFabSetByCode(null)).toBeNull();
  });

  it('getFabReferenceCandidates returns [] when empty and caps existing PNGs at 5', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fab-refs-'));
    try {
      expect(await getFabReferenceCandidates(['Cold Foil'], 5, tmpDir)).toEqual([]);

      const files = [
        'cold_foil.png',
        'rainbow_foil.png',
        'normal.png',
        'edition_alpha.png',
        'edition_1st.png',
        'edition_unlimited.png',
      ];
      for (const f of files) {
        await fs.writeFile(path.join(tmpDir, f), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      }

      const candidates = await getFabReferenceCandidates(['Cold Foil', '1st Edition'], 5, tmpDir);
      expect(candidates.length).toBe(5);
      expect(candidates[0].filename).toBe('cold_foil.png');

      const loaded = await loadFabReferenceBase64('cold_foil.png', tmpDir);
      expect(loaded?.mimeType).toBe('image/png');
      expect(loaded?.base64Data).toBeTruthy();

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const missing = await loadFabReferenceBase64('does_not_exist.png', tmpDir);
      expect(missing).toBeNull();
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    } finally {
      await fs.rm(tmpDir, {recursive: true, force: true});
    }
  });

  it('shouldAttachFabReferencesInPass2 & shouldBypassFabPass2 handle uncertainty and exact matches', () => {
    expect(
      shouldBypassFabPass2({
        game: 'Flesh and Blood',
        confidence: 0.92,
        setCode: 'WTR001',
        collectorNumber: 'WTR001',
        pitch: 'Red',
        finish: 'etched',
        needsFinishReview: false,
      }),
    ).toBe(true);

    // Missing pitch or needsFinishReview prevents bypass
    expect(
      shouldBypassFabPass2({
        game: 'Flesh and Blood',
        confidence: 0.92,
        setCode: 'WTR001',
        collectorNumber: 'WTR001',
        pitch: null,
        finish: 'etched',
        needsFinishReview: false,
      }),
    ).toBe(false);

    expect(
      shouldAttachFabReferencesInPass2({
        confidence: 0.72,
        finish: 'unknown',
        needsFinishReview: true,
        sanityCheckReason: 'Uncertain Cold Foil vs Rainbow Foil',
      }),
    ).toBe(true);

    expect(
      shouldAttachFabReferencesInPass2({
        confidence: 0.95,
        finish: 'normal',
        needsFinishReview: false,
        candidateFinishes: ['normal'],
      }),
    ).toBe(false);
  });

  it('short-circuits Pass 2 on exact high-confidence FaB match and attaches refs when uncertain', async () => {
    const exactFabPass1: GeminiCardScanResult = {
      game: 'Flesh and Blood',
      cardName: 'Command and Conquer (Red)',
      setName: 'Arcane Rising',
      setCode: 'ARC',
      collectorNumber: 'ARC159',
      rarity: 'Majestic',
      finish: 'holo',
      allowedFinishes: ['normal', 'holo', 'etched'],
      autoLocked: false,
      needsFinishReview: false,
      language: 'EN',
      year: 2020,
      conditionEstimate: 'NM',
      imageQuality: 'good',
      confidence: 0.94,
      identifiersRead: {
        setSymbolDescription: 'ARC159',
        setCodeLocation: 'bottom-center',
        rarityIndicatorDescription: 'Red pitch strip, M rarity',
        copyrightLine: 'LSS',
        foilCueDescription: 'Rainbow Foil',
      },
      diagnosticReason: '',
    };

    const bypassSpy = vi.fn();
    const verified = await resolveCatalogAndVisualVerification({
      result: exactFabPass1,
      crops: [{region: 'full', mimeType: 'image/webp', base64Data: 'AAAA', byteLength: 4}],
      route: 'test/fab-bypass',
      visualChoiceInvoker: bypassSpy,
    });
    expect(verified.catalogVerification.matched).toBe(true);
    expect(bypassSpy).not.toHaveBeenCalled();

    // When Cold Foil vs Rainbow Foil is uncertain, Pass 2 attaches up to 5 existing FaB refs
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fab-pass2-'));
    try {
      await fs.writeFile(path.join(tmpDir, 'cold_foil.png'), Buffer.from([1, 2, 3, 4]));
      await fs.writeFile(path.join(tmpDir, 'rainbow_foil.png'), Buffer.from([5, 6, 7, 8]));

      const candidates: CandidatePrinting[] = [
        {
          cardName: 'Crown of Providence',
          setCode: 'UPR',
          setName: 'Uprising',
          collectorNumber: 'UPR004',
          rarity: 'Legendary',
          finish: 'etched',
          marketPrice: 80,
          source: 'tcgcsv',
        },
      ];

      const invoker = vi.fn(async (req: {parts: Array<{label?: string}>; userPrompt: string}) => {
        const fabRefParts = req.parts.filter((p) => p.label?.startsWith('FAB_REF_'));
        expect(fabRefParts.length).toBe(2);
        expect(req.userPrompt).toContain('FaB Foil/Edition Reference Crops Attached:');
        return {
          rawJson: {selectedCandidateIndex: 1, confidence: 0.91, reason: 'Cold Foil frame sheen'},
        };
      });

      const pass2Res = await runSideBySideVisualChoicePass2({
        scanCrops: [{region: 'full', mimeType: 'image/webp', base64Data: 'AAAA', byteLength: 4}],
        candidates,
        game: 'Flesh and Blood',
        cardName: 'Crown of Providence',
        sanityCheckReason: 'Cold Foil vs Rainbow Foil uncertain',
        needsFinishReview: true,
        fabReferencesDir: tmpDir,
        invoker,
      });
      expect(pass2Res.selectedCandidate?.setCode).toBe('UPR');
    } finally {
      await fs.rm(tmpDir, {recursive: true, force: true});
    }
  });

  it('formatFabTraitPill formats pitch, foil, and edition cleanly', () => {
    expect(
      formatFabTraitPill({
        cardName: 'Sink Below (Red)',
        finish: 'etched',
        notes: 'Cold Foil · 1st Edition',
      }),
    ).toBe('Red • Cold Foil • 1st Ed');
  });
});
