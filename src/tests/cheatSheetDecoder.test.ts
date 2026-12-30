import {describe, expect, it} from 'vitest';
import {
  buildGameCheatSheetPromptSection,
  CARD_IDENTIFIERS_CHEAT_SHEET,
  resolveCheatSheetGameKey,
} from '@/src/lib/scanning/card-identifiers-cheat-sheet';
import {decodeCardIdentifiers} from '@/src/lib/scanning/decode-card-identifiers';

describe('12-Game Card Identifiers Cheat Sheet & Deterministic Decoder', () => {
  it('1. contains all 12 games plus Pokémon era zones and injects ONLY the detected game section + global_rules', () => {
    expect(Object.keys(CARD_IDENTIFIERS_CHEAT_SHEET.games)).toHaveLength(16);
    expect(CARD_IDENTIFIERS_CHEAT_SHEET.games.pokemon.era_zones?.length).toBe(4);
    expect(CARD_IDENTIFIERS_CHEAT_SHEET.games.pokemon.reprint_tie_breakers).toEqual([
      'first_edition_stamp',
      'art_box_shadow',
      'copyright_years',
    ]);

    expect(resolveCheatSheetGameKey('Pokémon')).toBe('pokemon');
    expect(resolveCheatSheetGameKey('Riftbound')).toBe('riftbound');

    const promptSection = buildGameCheatSheetPromptSection('Pokémon');
    expect(promptSection).toContain('GLOBAL TRANSCRIPTION RULES');
    expect(promptSection).toContain('GAME IDENTIFIER GUIDE (Pokémon)');
    // Must NOT include other games' sections
    expect(promptSection).not.toContain('GAME IDENTIFIER GUIDE (Magic: The Gathering)');
    expect(promptSection).not.toContain('GAME IDENTIFIER GUIDE (Yu-Gi-Oh!)');
    expect(promptSection).not.toContain('GAME IDENTIFIER GUIDE (Riftbound)');
  });

  it('2. decodes raw symbol descriptions and codes across Pokémon, MTG, One Piece, Lorcana, and Riftbound', () => {
    const pkmSir = decodeCardIdentifiers({
      game: 'Pokémon',
      rawRarity: null,
      rarityIndicatorDescription: '2 gold stars',
      rawCollectorNumber: '232/091',
      rawFinish: 'normal',
    });
    expect(pkmSir.canonicalRarity).toBe('Special Illustration Rare');
    expect(pkmSir.rarityDecodedFromSymbol).toBe(true);

    const mtgMythic = decodeCardIdentifiers({
      game: 'Magic: The Gathering',
      rarityIndicatorDescription: 'orange-red',
      rawCollectorNumber: '0214',
      rawFinish: 'normal',
    });
    expect(mtgMythic.canonicalRarity).toBe('Mythic Rare');

    const opSec = decodeCardIdentifiers({
      game: 'One Piece',
      rawRarity: 'SEC',
      rawCollectorNumber: 'OP05-119',
      rawFinish: 'holo',
    });
    expect(opSec.canonicalRarity).toBe('Secret Rare');

    const lorcanaEnc = decodeCardIdentifiers({
      game: 'Disney Lorcana',
      rarityIndicatorDescription: 'hexagon',
      rawCollectorNumber: '207/204',
      rawFinish: 'holo',
    });
    expect(lorcanaEnc.canonicalRarity).toBe('Enchanted');

    const riftEpic = decodeCardIdentifiers({
      game: 'Riftbound',
      rarityIndicatorDescription: 'gold_or_orange_pentagon_gem',
      rawCollectorNumber: 'OGN-045',
      rawFinish: 'normal',
    });
    expect(riftEpic.canonicalRarity).toBe('Epic');
  });

  it('3. preserves "/" in collector numbers into numerator and denominator', () => {
    const res = decodeCardIdentifiers({
      game: 'Pokémon',
      rawRarity: 'Special Illustration Rare',
      rawCollectorNumber: '232/091',
      rawFinish: 'holo',
    });
    expect(res.collectorNumber).toBe('232/091');
    expect(res.cardNumberNumerator).toBe('232');
    expect(res.cardNumberDenominator).toBe('091');
  });

  it('4. blocks Normal (Non-Foil) via always_foil_rarities on Pokémon SIRs and Riftbound Epics', () => {
    const sir = decodeCardIdentifiers({
      game: 'Pokémon',
      rarityIndicatorDescription: '2 gold stars',
      rawCollectorNumber: '232/091',
      rawFinish: 'normal',
    });
    expect(sir.isAlwaysFoilRarity).toBe(true);
    expect(sir.finish).toBe('holo');
    expect(sir.allowedFinishes).not.toContain('normal');

    const epic = decodeCardIdentifiers({
      game: 'Riftbound',
      rarityIndicatorDescription: 'gold_or_orange_pentagon_gem',
      rawCollectorNumber: 'OGN-045',
      rawFinish: 'normal',
    });
    expect(epic.isAlwaysFoilRarity).toBe(true);
    expect(epic.finish).toBe('holo');
    expect(epic.allowedFinishes).not.toContain('normal');
  });
});
