import {describe, expect, it} from 'vitest';
import {formatRarityDisplayLabel} from '@/src/lib/scanning/decode-card-identifiers';
import {
  isDigitalSetForGame,
  resolvePrintingCandidates,
} from '@/src/lib/scanning/resolvePrintingCandidates';
import {
  filterAndRankCandidatePrintings,
  isDigitalPokemonPocketSet,
} from '@/src/lib/scanning/catalogVerifier';
import {
  CARD_SCAN_PASS1_JSON_SCHEMA,
  runSideBySideVisualChoicePass2,
} from '@/src/lib/gemini/server';
import {selectCropsForSetIdentifierZone} from '@/src/lib/scanning/cropRegions';
import {
  autoResolveUniqueCandidateByCollectorNumber,
  buildConfirmPrintingDiagnostic,
  extractCollectorNumerator,
  formatConfirmPrintingOption,
  loadPass2LocalSymbolCandidates,
  resolveReadableSetInfo,
  resolveSetFromRawExtraction,
} from '@/src/lib/scanning/printingDisplay';

describe('Printing Display, Collector-Number Auto-Match & Confirm Printing Formatting', () => {
  it("1. auto-resolves Brock's Rhyhorn (#22/132) to #22 from Gym Heroes instead of showing #70 in Confirm printing", () => {
    expect(extractCollectorNumerator('#22/132')).toBe('22');
    expect(extractCollectorNumerator('022/132')).toBe('22');

    const candidates = [
      {
        cardName: "Brock's Rhyhorn",
        setCode: 'GYM1',
        setName: 'GYM1',
        collectorNumber: '22/132',
        rarity: null,
        finish: 'normal',
        year: 2000,
        marketPrice: 1.25,
      },
      {
        cardName: "Brock's Rhyhorn",
        setCode: 'GYM1',
        setName: 'GYM1',
        collectorNumber: '70/132',
        rarity: null,
        finish: 'normal',
        year: 2000,
        marketPrice: 0.45,
      },
    ];

    const {resolved, filteredCandidates} = autoResolveUniqueCandidateByCollectorNumber({
      candidates,
      collectorNumber: '22/132',
      setCode: null,
      cardName: "Brock's Rhyhorn",
    });

    expect(filteredCandidates).toHaveLength(1);
    expect(resolved?.collectorNumber).toBe('22/132');

    const setInfo = resolveReadableSetInfo({
      game: 'Pokémon',
      setCode: resolved?.setCode,
      setName: resolved?.setName,
      collectorNumber: resolved?.collectorNumber,
      year: resolved?.year,
    });
    expect(setInfo.setName).toBe('Gym Heroes');
    expect(setInfo.iconUrl).toContain('Gym_Heroes');
  });

  it('2. resolves raw Pokémon codes (BASE5, GYM2) and Unknown Set Lorcana/MTG rows to readable names', () => {
    const rocket = resolveReadableSetInfo({
      game: 'Pokémon',
      setCode: 'BASE5',
      setName: 'BASE5',
    });
    expect(rocket.setName).toBe('Team Rocket');
    expect(rocket.iconUrl).toContain('Team_Rocket');

    const gym2 = resolveReadableSetInfo({
      game: 'Pokémon',
      setCode: 'GYM2',
      setName: 'GYM2',
    });
    expect(gym2.setName).toBe('Gym Challenge');
    expect(gym2.iconUrl).toContain('Gym_Challenge');

    const lorcana = resolveReadableSetInfo({
      game: 'Disney Lorcana',
      setCode: 'TFC',
      setName: 'Unknown Set',
      collectorNumber: '2/204',
    });
    expect(lorcana.setName).toMatch(/First Chapter/i);

    const mtg = resolveReadableSetInfo({
      game: 'Magic: The Gathering',
      setCode: 'FDN',
      setName: 'Unknown Set',
      collectorNumber: '218',
    });
    expect(mtg.setName).not.toBe('Unknown Set');
    expect(mtg.iconUrl).toContain('fdn.svg');
  });

  it('3. formats two-line Confirm printing options without dangling "· — ·" placeholders and adds Recommended + diff badges', () => {
    const candidates = [
      {
        cardName: "Brock's Rhyhorn",
        setCode: 'GYM1',
        setName: 'GYM1',
        collectorNumber: '22/132',
        rarity: null,
        finish: 'normal',
        year: 2000,
        marketPrice: 1.25,
      },
      {
        cardName: "Brock's Rhyhorn",
        setCode: 'GYM1',
        setName: 'GYM1',
        collectorNumber: '70/132',
        rarity: 'Common',
        finish: 'normal',
        year: 2000,
        marketPrice: null,
      },
    ];

    const opt1 = formatConfirmPrintingOption({
      candidate: candidates[0],
      index: 0,
      allCandidates: candidates,
      game: 'Pokémon',
      ocrCollectorNumber: '22/132',
      ocrFinish: 'normal',
    });

    expect(opt1.label).toBe('Gym Heroes #22/132');
    expect(opt1.description).toBe('2000 · Normal (Non-Foil) · $1.25');
    expect(opt1.description).not.toContain('—');
    expect(opt1.badge).toBe('Recommended');
    expect(opt1.diffHint).toBeUndefined();
    expect(opt1.iconUrl).toContain('Gym_Heroes');

    const opt2 = formatConfirmPrintingOption({
      candidate: candidates[1],
      index: 1,
      allCandidates: candidates,
      game: 'Pokémon',
      ocrCollectorNumber: '22/132',
      ocrFinish: 'normal',
    });

    expect(opt2.label).toBe('Gym Heroes #70/132');
    expect(opt2.description).toBe('2000 · Common · Normal (Non-Foil)');
    expect(opt2.description).not.toContain('—');
    expect(opt2.badge).toBeUndefined();
    expect(opt2.diffHint).toBeUndefined();
  });

  it('4. includes all 6 raw set-identifier fields in Pass 1 schema and resolves OCR-swapped raw extractions', () => {
    const props = CARD_SCAN_PASS1_JSON_SCHEMA.properties;
    expect(props).toHaveProperty('raw_set_code');
    expect(props).toHaveProperty('raw_collector_number');
    expect(props).toHaveProperty('raw_set_total');
    expect(props).toHaveProperty('raw_copyright_year');
    expect(props).toHaveProperty('raw_set_symbol_description');
    expect(props).toHaveProperty('set_identifier_zone');

    // OCR-swapped raw Pokémon code 8ASE5 -> Team Rocket
    const pkm = resolveSetFromRawExtraction({
      game: 'Pokémon',
      rawSetCode: '8ASE5',
      rawCollectorNumber: '4',
      rawSetTotal: '82',
      rawCopyrightYear: '©2000 Wizards',
    });
    expect(pkm.setName).toBe('Team Rocket');

    // Pokémon Paldean Fates by denominator /091 when setCode is missing
    const paf = resolveSetFromRawExtraction({
      game: 'Pokémon',
      rawSetCode: null,
      rawCollectorNumber: '232',
      rawSetTotal: '091',
      rawCopyrightYear: '©2024 Pokémon',
    });
    expect(paf.setName).toBe('Paldean Fates');

    // OCR-swapped Yu-Gi-Oh! L0B -> Legend of Blue Eyes White Dragon
    const ygo = resolveSetFromRawExtraction({
      game: 'Yu-Gi-Oh!',
      rawSetCode: 'L0B-EN001',
    });
    expect(ygo.setName).toMatch(/Legend of Blue Eyes White Dragon/i);
  });

  it('5. targets set_identifier_zone crop and caps Pass 2 local symbol attachments at <= 5', async () => {
    const crops = [
      {region: 'full' as const, mimeType: 'image/webp' as const, base64Data: 'AAAA', byteLength: 4},
      {region: 'topLeft' as const, mimeType: 'image/webp' as const, base64Data: 'AAAA', byteLength: 4},
      {region: 'bottomLeft' as const, mimeType: 'image/webp' as const, base64Data: 'AAAA', byteLength: 4},
      {region: 'midRight' as const, mimeType: 'image/webp' as const, base64Data: 'AAAA', byteLength: 4},
    ];
    const targeted = selectCropsForSetIdentifierZone(crops, 'beside_artwork_edges', 'Magic: The Gathering');
    expect(targeted.map((c) => c.region)).toEqual(['full', 'midRight']);

    const localSyms = await loadPass2LocalSymbolCandidates({
      game: 'Pokémon',
      year: 2000,
      setSymbolDescription: 'Rocket R symbol',
      limit: 10,
    });
    expect(localSyms.length).toBeGreaterThan(0);
    expect(localSyms.length).toBeLessThanOrEqual(5);

    let capturedLabels: string[] = [];
    await runSideBySideVisualChoicePass2({
      scanCrops: crops,
      game: 'Pokémon',
      cardName: 'Dark Charizard',
      year: 2000,
      setIdentifierZone: 'beside_artwork_edges',
      setSymbolDescription: 'Rocket R symbol',
      candidates: [
        {
          cardName: 'Dark Charizard',
          setCode: 'BASE5',
          setName: 'Team Rocket',
          collectorNumber: '4/82',
          rarity: 'Rare Holo',
          finish: 'holo',
          marketPrice: 120,
          source: 'catalog',
          language: 'EN',
          year: 2000,
        },
        {
          cardName: 'Dark Charizard',
          setCode: 'LC',
          setName: 'Legendary Collection',
          collectorNumber: '4/110',
          rarity: 'Rare Holo',
          finish: 'holo',
          marketPrice: 95,
          source: 'catalog',
          language: 'EN',
          year: 2002,
        },
      ],
      invoker: async (req) => {
        capturedLabels = req.parts.map((p) => p.label ?? '');
        return {
          rawJson: {selectedCandidateIndex: 1, confidence: 0.94, reason: 'Matched Team Rocket R symbol'},
          usageMetadata: {promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 0},
        };
      },
    });
    const setSymLabels = capturedLabels.filter((l) => l.includes('SET_SYMBOL') || l.startsWith('LOCAL_SYMBOL_REF_'));
    expect(setSymLabels.length).toBeLessThanOrEqual(5);
  });

  it('6. resolves Pokémon denominators (109/168, 158/214, 22/132), Riftbound 001/167, and enforces diagnostic_reason on set_name: null', () => {
    const ray = resolveReadableSetInfo({
      game: 'Pokémon',
      setCode: null,
      setName: null,
      collectorNumber: '109/168',
    });
    expect(ray.setName).toBe('Celestial Storm');

    const snorlax = resolveReadableSetInfo({
      game: 'Pokémon',
      setCode: null,
      setName: null,
      collectorNumber: '158/214',
      year: 2019,
    });
    expect(snorlax.setName).toBe('Unbroken Bonds');
    expect(snorlax.setCode).toBe('UNB');

    const rift = resolveReadableSetInfo({
      game: 'Riftbound',
      setCode: 'RAD',
      setName: 'RAD',
      collectorNumber: '001/167',
    });
    expect(rift.setName).toBe('Riftbound: Origins');

    // Never allow set_name: null to save as confidence: 1.00, needsReview: false, status: 'confirmed'
    const diag = buildConfirmPrintingDiagnostic({
      setName: null,
      setCode: null,
      collectorNumber: '28',
      candidateCount: 0,
      verificationMethod: 'needs_review',
      confidence: 1.0,
    });
    expect(diag.needsReview).toBe(true);
    expect(diag.status).toBe('manual_review');
    expect(diag.diagnosticReason).toBe('missing_set_total');
    expect(diag.safeConfidence).toBeLessThan(1.0);
  });

  it('7. filters & ranks Diglett (151 #050/165) and Mew ex (Paldean Fates #232/091) before slicing and excludes TCG Pocket sets', () => {
    expect(isDigitalPokemonPocketSet('A1A')).toBe(true);
    expect(isDigitalPokemonPocketSet('A4A')).toBe(true);
    expect(isDigitalPokemonPocketSet('MEW')).toBe(false);
    expect(isDigitalPokemonPocketSet('PAF')).toBe(false);

    // Strip trailing EN from MEWEN -> MEW
    const mewen = resolveReadableSetInfo({
      game: 'Pokémon',
      setCode: 'MEWEN',
      setName: 'MEWEN',
      collectorNumber: '050/165',
    });
    expect(mewen.setName).toBe('151');
    expect(mewen.setCode).toBe('MEW');

    const diglettPool = [
      {cardName: 'Diglett', setCode: '2017SM', setName: '2017SM', collectorNumber: '9', rarity: null, finish: 'normal', marketPrice: null, source: 'tcgdex' as const},
      {cardName: 'Diglett', setCode: 'RU1', setName: 'RU1', collectorNumber: '11', rarity: null, finish: 'normal', marketPrice: null, source: 'tcgdex' as const},
      {cardName: 'Diglett', setCode: 'XY10', setName: 'Fates Collide', collectorNumber: '36', rarity: null, finish: 'normal', marketPrice: null, source: 'tcgdex' as const},
      {cardName: 'Diglett', setCode: 'GYM1', setName: 'Gym Heroes', collectorNumber: '38', rarity: null, finish: 'normal', marketPrice: null, source: 'tcgdex' as const},
      {cardName: 'Diglett', setCode: 'A4A', setName: 'A4A', collectorNumber: '040', rarity: null, finish: 'normal', marketPrice: null, source: 'tcgdex' as const},
      {cardName: 'Diglett', setCode: 'MEW', setName: '151', collectorNumber: '050/165', rarity: 'Common', finish: 'normal', marketPrice: 0.15, source: 'tcgdex' as const},
    ];
    const diglettRanked = filterAndRankCandidatePrintings(diglettPool, {
      collectorNumber: '050/165',
      setCode: 'MEWEN',
      setName: '151',
      limit: 5,
    });
    expect(diglettRanked).toHaveLength(1);
    expect(diglettRanked[0].setCode).toBe('MEW');
    expect(diglettRanked[0].collectorNumber).toBe('050/165');

    const mewPool = [
      {cardName: 'Mew ex', setCode: 'MEW', setName: '151', collectorNumber: '151/165', rarity: 'Double Rare', finish: 'holo', marketPrice: 8, source: 'tcgdex' as const},
      {cardName: 'Mew ex', setCode: 'A1A', setName: 'A1A', collectorNumber: '032', rarity: null, finish: 'holo', marketPrice: null, source: 'tcgdex' as const},
      {cardName: 'Mew ex', setCode: 'SVP', setName: 'SVP', collectorNumber: '053', rarity: null, finish: 'holo', marketPrice: null, source: 'tcgdex' as const},
      {cardName: 'Mew ex', setCode: 'CEL25', setName: '30th Celebration', collectorNumber: '066', rarity: null, finish: 'holo', marketPrice: null, source: 'tcgdex' as const},
      {cardName: 'Mew ex', setCode: 'A1A', setName: 'A1A', collectorNumber: '077', rarity: null, finish: 'holo', marketPrice: null, source: 'tcgdex' as const},
      {cardName: 'Mew ex', setCode: 'PAF', setName: 'Paldean Fates', collectorNumber: '232/091', rarity: 'Special Illustration Rare', finish: 'holo', marketPrice: 95, source: 'tcgdex' as const},
    ];
    const mewRanked = filterAndRankCandidatePrintings(mewPool, {
      collectorNumber: '232/091',
      setCode: 'PAF',
      setName: 'Paldean Fates',
      limit: 5,
    });
    expect(mewRanked).toHaveLength(1);
    expect(mewRanked[0].setCode).toBe('PAF');
    expect(mewRanked[0].collectorNumber).toBe('232/091');

    // Never blindly put Recommended on index 0 when collectorNumber does not match
    const nonMatchingOpt = formatConfirmPrintingOption({
      candidate: mewPool[0],
      index: 0,
      allCandidates: mewPool,
      game: 'Pokémon',
      ocrCollectorNumber: '232/091',
      ocrFinish: 'holo',
    });
    expect(nonMatchingOpt.badge).toBeUndefined();
  });

  it('8. resolvePrintingCandidates handles Tier 1 auto-confirm across games, Tier 2 year disambiguation, MTG digital exclusion, and WOTC #1-#53 Promos', () => {
    // Tier 1 full-code auto-confirm with OCR swap (8T14-012 -> BT14-012)
    const digimon = resolvePrintingCandidates({
      game: 'Digimon',
      cardName: 'Agumon',
      collectorNumber: '8T14-012',
      candidates: [
        {cardName: 'Agumon', setCode: 'BT1', setName: 'BT1', collectorNumber: 'BT1-010'},
        {cardName: 'Agumon', setCode: 'BT14', setName: 'BT14', collectorNumber: 'BT14-012'},
      ],
    });
    expect(digimon.tier).toBe(1);
    expect(digimon.autoConfirmed?.collectorNumber).toBe('BT14-012');

    // Tier 2 disambiguation by number/total + copyright year (Snorlax 158/214 ©2019 -> Unbroken Bonds)
    const snorlax = resolvePrintingCandidates({
      game: 'Pokémon',
      cardName: 'Snorlax',
      collectorNumber: '158/214',
      year: 2019,
      candidates: [
        {cardName: 'Snorlax', setCode: 'TEU', setName: 'Team Up', collectorNumber: '158/181', year: 2019},
        {cardName: 'Snorlax', setCode: 'UNB', setName: 'Unbroken Bonds', collectorNumber: '158/214', year: 2019},
      ],
    });
    expect(snorlax.tier).toBe(2);
    expect(snorlax.autoConfirmed?.setCode).toBe('UNB');

    // MTG excludes digital Arena/Alchemy sets (Y24, ANB) by default
    expect(isDigitalSetForGame('Magic: The Gathering', 'Y24')).toBe(true);
    expect(isDigitalSetForGame('Magic: The Gathering', 'ANB')).toBe(true);
    expect(isDigitalSetForGame('Magic: The Gathering', 'FDN')).toBe(false);

    const mtg = resolvePrintingCandidates({
      game: 'Magic: The Gathering',
      cardName: 'Call of the Wild',
      collectorNumber: '218',
      candidates: [
        {cardName: 'Call of the Wild', setCode: 'ANB', setName: 'Arena Beginner', collectorNumber: '218'},
        {cardName: 'Call of the Wild', setCode: '8ED', setName: 'Eighth Edition', collectorNumber: '235'},
        {cardName: 'Call of the Wild', setCode: 'WTH', setName: 'Weatherlight', collectorNumber: '218'},
      ],
    });
    expect(mtg.autoConfirmed?.setCode).toBe('WTH');

    // Pokémon #1-#53 without /total routes to Wizards Black Star Promos
    const promo = resolveReadableSetInfo({
      game: 'Pokémon',
      setCode: null,
      setName: null,
      collectorNumber: '28',
    });
    expect(promo.setName).toBe('Wizards Black Star Promos');

    // Rarity display formatting prevents snake_case from leaking into UI
    expect(formatRarityDisplayLabel('rare_holo_gx')).toBe('Rare Holo GX');
    expect(formatRarityDisplayLabel('special_illustration_rare')).toBe('Special Illustration Rare');
    expect(formatRarityDisplayLabel('double_rare')).toBe('Double Rare');
  });
});
