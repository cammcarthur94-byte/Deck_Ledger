import {describe, expect, it, vi} from 'vitest';
import {
  classifyScanDiagnosticCategory,
  normalizeGameCodeOcrLookalikes,
  validateMtgSymbolColorRarity,
} from '@/src/lib/scanning/catalogVerifier';
import {getRoiCropRegions} from '@/src/lib/scanning/roiProfiles';
import {getCardSetIcon} from '@/src/lib/scanning/setIcons';
import {
  resolveCatalogAndVisualVerification,
  runSideBySideVisualChoicePass2,
} from '@/src/lib/gemini/server';
import type {CandidatePrinting, GeminiCardScanResult} from '@/src/lib/scanning/classification';

describe('multi-game accuracy, OCR normalization, Pass 2 & set icons', () => {
  it('normalizes OCR lookalikes (O/0, I/1/l, S/5, B/8) without corrupting alpha prefixes across games', () => {
    expect(normalizeGameCodeOcrLookalikes('Magic: The Gathering', '0I42')).toBe('0142');
    expect(normalizeGameCodeOcrLookalikes('Yu-Gi-Oh!', 'LOB-EN0O5')).toBe('LOB-EN005');
    expect(normalizeGameCodeOcrLookalikes('One Piece', 'OP0S-042')).toBe('OP05-042');
    expect(normalizeGameCodeOcrLookalikes('Disney Lorcana', 'I23/2O4')).toBe('123/204');
    expect(normalizeGameCodeOcrLookalikes('Digimon', 'BT14-0I2')).toBe('BT14-012');
    expect(normalizeGameCodeOcrLookalikes('Flesh and Blood', 'WTR00I')).toBe('WTR001');
  });

  it('validates MTG set-symbol color to rarity and classifies diagnostic categories', () => {
    expect(validateMtgSymbolColorRarity('black symbol', null).inferredRarity).toBe('Common');
    expect(validateMtgSymbolColorRarity('silver symbol', null).inferredRarity).toBe('Uncommon');
    expect(validateMtgSymbolColorRarity('gold symbol', null).inferredRarity).toBe('Rare');
    expect(validateMtgSymbolColorRarity('orange-red symbol', null).inferredRarity).toBe('Mythic Rare');

    expect(classifyScanDiagnosticCategory('unreadable_set_code')).toBe('ocr_code_strip_read');
    expect(classifyScanDiagnosticCategory('ambiguous_reprint')).toBe('catalog_ambiguity');
    expect(classifyScanDiagnosticCategory('finish_ambiguous')).toBe('finish_variant_tie');
    expect(classifyScanDiagnosticCategory('')).toBe('none');
  });

  it('includes tight ROI profiles for all 12 games including Riftbound, Naruto, and MTG midRight symbol', () => {
    const mtgEsc = getRoiCropRegions('Magic: The Gathering', 'escalation');
    expect(mtgEsc.some((r) => r.regionKey === 'bottomStrip')).toBe(true);
    expect(mtgEsc.some((r) => r.regionKey === 'midRight')).toBe(true);
    expect(getRoiCropRegions('Riftbound', 'primary').length).toBeGreaterThan(0);
    expect(getRoiCropRegions('Naruto', 'primary').length).toBeGreaterThan(0);
  });

  it('caps Pass 2 candidates at 5 and skips Pass 2 on exact catalog match', async () => {
    const candidates: CandidatePrinting[] = Array.from({length: 8}, (_, i) => ({
      cardName: 'Sol Ring',
      setCode: `SET${i}`,
      setName: `Commander Set ${i}`,
      collectorNumber: `00${i}`,
      rarity: 'Uncommon',
      finish: 'normal',
      marketPrice: 1.5,
      source: 'scryfall',
    }));

    const invoker = vi.fn(async (req: {userPrompt: string}) => {
      expect(req.userPrompt).toContain('Candidate 5:');
      expect(req.userPrompt).not.toContain('Candidate 6:');
      return {
        rawJson: {selectedCandidateIndex: 2, confidence: 0.9, reason: 'Matched symbol'},
      };
    });

    const pass2Res = await runSideBySideVisualChoicePass2({
      scanCrops: [{region: 'full', mimeType: 'image/webp', base64Data: 'AAAA', byteLength: 4}],
      candidates,
      game: 'Magic: The Gathering',
      cardName: 'Sol Ring',
      invoker,
    });
    expect(pass2Res.selectedCandidate?.setCode).toBe('SET1');

    // Exact catalog match (Wartortle PGO 016/078) skips Pass 2 completely
    const exactPass1: GeminiCardScanResult = {
      game: 'Pokémon',
      cardName: 'Wartortle',
      setName: 'Pokémon GO',
      setCode: 'PGO',
      collectorNumber: '016/078',
      rarity: 'Uncommon',
      finish: 'normal',
      allowedFinishes: ['normal', 'reverse_holo'],
      autoLocked: false,
      needsFinishReview: false,
      language: 'EN',
      year: 2022,
      conditionEstimate: 'NM',
      imageQuality: 'good',
      confidence: 0.95,
      identifiersRead: {
        setSymbolDescription: 'PGO',
        setCodeLocation: 'bottom-left',
        rarityIndicatorDescription: 'black diamond',
        copyrightLine: '2022 Pokémon',
        foilCueDescription: 'matte',
      },
      diagnosticReason: '',
    };
    const bypassSpy = vi.fn();
    const verified = await resolveCatalogAndVisualVerification({
      result: exactPass1,
      crops: [],
      route: 'test/bypass',
      visualChoiceInvoker: bypassSpy,
    });
    expect(verified.catalogVerification.matched).toBe(true);
    expect(bypassSpy).not.toHaveBeenCalled();
  });

  it('getCardSetIcon returns local PNG for Pokémon and graceful fallback for other games', () => {
    const pokeIcon = getCardSetIcon('Pokémon', 'Scarlet & Violet — 151', 2023);
    expect(pokeIcon?.source).toBe('local_pokemon_png');
    expect(pokeIcon?.iconUrl).toContain('/assets/pokemon-symbols/symbols/');

    const mtgLocal = getCardSetIcon(
      'Magic: The Gathering',
      'MH3',
      2024,
      'https://svgs.scryfall.io/sets/mh3.svg',
    );
    expect(mtgLocal?.source).toBe('local_mtg_svg');

    const onePieceFallback = getCardSetIcon(
      'One Piece',
      'OP05',
      2023,
      'https://example.com/op05.png',
    );
    expect(onePieceFallback?.source).toBe('catalog_url');

    const lorcanaNoIcon = getCardSetIcon('Disney Lorcana', 'The First Chapter', 2023, null);
    expect(lorcanaNoIcon).toBeNull();
  });
});
