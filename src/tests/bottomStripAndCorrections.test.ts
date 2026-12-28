import {describe, expect, it} from 'vitest';
import {computeBottomStripRect} from '@/src/lib/scanning/cropRegions';
import {
  getAllowedFinishes,
  resolveFinishLock,
} from '@/src/lib/scanning/foil-detection';
import {
  computeScanCorrectionDiff,
  formatCorrectionExamplesForPrompt,
  summarizeScanCorrections,
} from '@/src/lib/scanning/scanCorrections';

describe('High-Res Bottom-Strip ROI Crop & scan_corrections Feedback Loop', () => {
  it('1. computes bottom 12%-15% strip dimensions and falls back cleanly to null on tiny/invalid images', () => {
    const rect = computeBottomStripRect(1000, 1400, 0.14);
    expect(rect).toEqual({
      x: 0,
      y: 1204,
      width: 1000,
      height: 196,
      bandRatio: 0.14,
    });

    // Clamps bandRatio into 12%-15%
    const clampedLow = computeBottomStripRect(1000, 1000, 0.05);
    expect(clampedLow?.bandRatio).toBe(0.12);
    expect(clampedLow?.height).toBe(120);

    // Graceful null fallback on tiny or invalid aspect ratio images
    expect(computeBottomStripRect(20, 30)).toBeNull();
    expect(computeBottomStripRect(4000, 500)).toBeNull();
    expect(computeBottomStripRect(NaN, 1000)).toBeNull();
  });

  it('2. computes exact error_types diff between ai_prediction and corrected_values', () => {
    const diff = computeScanCorrectionDiff(
      {
        name: 'Mew ex',
        set_code: 'SV6A',
        set_name: 'Night Wanderer',
        collector_number: '173/064',
        rarity: 'Illustration Rare',
        finish: 'normal',
        language: 'JP',
      },
      {
        name: 'Mew ex',
        set_code: 'PAF',
        set_name: 'Paldean Fates',
        collector_number: '232/091',
        rarity: 'Special Illustration Rare',
        finish: 'holo',
        language: 'EN',
      },
    );

    expect(diff.hasChanges).toBe(true);
    expect(diff.errorTypes).toEqual([
      'wrong_set',
      'wrong_number',
      'wrong_rarity',
      'wrong_finish',
      'wrong_language',
    ]);

    const noDiff = computeScanCorrectionDiff(
      {name: 'Pikachu', finish: 'normal', language: 'EN'},
      {name: 'pikachu', finish: 'normal', language: 'en'},
    );
    expect(noDiff.hasChanges).toBe(false);
    expect(noDiff.errorTypes).toEqual([]);
  });

  it('3. enforces rarity-to-finish hard constraint rejecting Normal (Non-Foil) for SIR/IR/Ultra/Hyper/Full Art', () => {
    const rarities = [
      'Special Illustration Rare',
      'Illustration Rare',
      'Ultra Rare',
      'Hyper Rare',
      'Full Art',
    ];
    for (const rarity of rarities) {
      const allowed = getAllowedFinishes({game: 'Pokémon', rarity});
      expect(allowed).not.toContain('normal');

      const lock = resolveFinishLock({
        game: 'Pokémon',
        rarity,
        rawFinish: 'normal',
        imageQuality: 'good',
      });
      expect(lock.finish).not.toBe('normal');
      expect(['holo', 'etched']).toContain(lock.finish);
    }
  });

  it('4. formats recent corrections into concise Pass 2 prompt hints and summarizes counts', () => {
    const promptBlock = formatCorrectionExamplesForPrompt([
      {
        game: 'Pokémon',
        error_types: ['wrong_set', 'wrong_finish'],
        ai_prediction: {set_code: 'SV6A', finish: 'normal'},
        corrected_values: {set_code: 'PAF', finish: 'holo'},
      },
    ]);
    expect(promptBlock).toContain('RECENT SHOP CORRECTIONS');
    expect(promptBlock).toContain('wrong_set, wrong_finish');
    expect(promptBlock).toContain('PAF');

    const summary = summarizeScanCorrections([
      {game: 'Pokémon', error_types: ['wrong_set', 'wrong_finish']},
      {game: 'Pokémon', error_types: ['wrong_finish']},
    ]);
    expect(summary).toEqual({
      total: 2,
      byErrorType: {wrong_set: 1, wrong_finish: 2},
      byGame: {Pokémon: 2},
    });
  });
});
