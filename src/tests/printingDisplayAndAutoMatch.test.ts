import {describe, expect, it} from 'vitest';
import {
  autoResolveUniqueCandidateByCollectorNumber,
  extractCollectorNumerator,
  formatConfirmPrintingOption,
  resolveReadableSetInfo,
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
    expect(opt1.diffHint).toBe('#22/132');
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
    expect(opt2.diffHint).toBe('#70/132');
  });
});
