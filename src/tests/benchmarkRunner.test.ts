import {describe, expect, it, vi} from 'vitest';
import {executeBenchmark} from '@/scripts/benchmark-scans';
import {
  benchmarkCollectorNumbersMatch,
  formatBenchmarkScorecard,
  formatCompareDeltaLine,
  parseBenchmarkCliArgs,
  scoreBenchmarkCard,
  scoreBenchmarkRun,
  type BenchmarkCardOutcome,
} from '@/src/lib/scanning/benchmarkScoring';

describe('Saved-Photo Benchmark Scoring & CLI Runner', () => {
  it('1. field matching handles case differences, whitespace, and leading zeros cleanly', () => {
    expect(benchmarkCollectorNumbersMatch('081/198', '81/198')).toBe(true);
    expect(benchmarkCollectorNumbersMatch(' 001 / 165 ', '1/165')).toBe(true);
    expect(benchmarkCollectorNumbersMatch('LOB-EN001', ' lob-en001 ')).toBe(true);

    const scored = scoreBenchmarkCard({
      id: 'pkmn-081',
      tags: ['modern'],
      expected: {
        game: 'pokemon',
        name: '  Pikachu  ex ',
        setCode: 'svi',
        collectorNumber: '081/198',
        finish: 'Holo',
      },
      actual: {
        game: 'Pokémon',
        name: 'PIKACHU EX',
        setCode: ' SVI ',
        collectorNumber: '81/198',
        finish: 'holo',
      },
      status: 'matched',
      passes: 1,
      escalated: false,
      latencyMs: 320,
      costUsd: 0.00006,
      promptTokens: 300,
      candidateTokens: 60,
      diagnosticReason: null,
    });

    expect(scored.fieldMatches).toEqual({
      game: true,
      name: true,
      setCode: true,
      collectorNumber: true,
      finish: true,
      exactMatch: true,
    });
  });

  it('2. computes exact match rate, per-field percentages, escalationRatePct, and avgCostPerScanUsd accurately', () => {
    const outcomes: BenchmarkCardOutcome[] = [
      {
        id: 'card-1',
        tags: ['foil'],
        expected: {
          game: 'magic',
          name: 'Guide of Souls',
          setCode: 'MH3',
          collectorNumber: '029',
          finish: 'normal',
        },
        actual: {
          game: 'Magic: The Gathering',
          name: 'Guide of Souls',
          setCode: 'MH3',
          collectorNumber: '29',
          finish: 'normal',
        },
        status: 'matched',
        passes: 1,
        escalated: false,
        latencyMs: 400,
        costUsd: 0.0001,
        promptTokens: 320,
        candidateTokens: 60,
        diagnosticReason: null,
      },
      {
        id: 'card-2',
        tags: ['mid-card-code', 'foil'],
        expected: {
          game: 'yugioh',
          name: 'Blue-Eyes White Dragon',
          setCode: 'LOB',
          collectorNumber: 'LOB-EN001',
          finish: 'holo',
        },
        actual: {
          game: 'Yu-Gi-Oh!',
          name: 'Blue-Eyes White Dragon',
          setCode: 'LOB',
          collectorNumber: 'LOB-EN001',
          finish: 'holo',
        },
        status: 'matched',
        passes: 2,
        escalated: true,
        latencyMs: 1100,
        costUsd: 0.0005,
        promptTokens: 920,
        candidateTokens: 170,
        diagnosticReason: null,
      },
      {
        id: 'card-3',
        tags: ['sleeved'],
        expected: {
          game: 'pokemon',
          name: 'Charizard ex',
          setCode: 'MEW',
          collectorNumber: '199/165',
          finish: 'holo',
        },
        actual: {
          game: 'Pokémon',
          name: 'Charizard ex',
          setCode: 'SVI', // Wrong set code
          collectorNumber: '199/165',
          finish: 'normal', // Wrong finish
        },
        status: 'needs_review',
        passes: 2,
        escalated: true,
        latencyMs: 1200,
        costUsd: 0.0006,
        promptTokens: 950,
        candidateTokens: 180,
        diagnosticReason: 'set_mismatch',
      },
      {
        id: 'card-4',
        tags: ['glare'],
        expected: {
          game: 'lorcana',
          name: 'Elsa - Spirit of Winter',
          setCode: 'TFC',
          collectorNumber: '207/204',
          finish: 'holo',
        },
        actual: {
          game: 'Disney Lorcana',
          name: 'Elsa - Spirit of Winter',
          setCode: 'TFC',
          collectorNumber: '207/204',
          finish: 'holo',
        },
        status: 'matched',
        passes: 1,
        escalated: false,
        latencyMs: 450,
        costUsd: 0.0001,
        promptTokens: 330,
        candidateTokens: 65,
        diagnosticReason: null,
      },
    ];

    const scorecard = scoreBenchmarkRun(outcomes);
    expect(scorecard.totalCards).toBe(4);
    expect(scorecard.exactMatchCount).toBe(3);
    expect(scorecard.exactMatchRatePct).toBe(75);
    expect(scorecard.fieldAccuracyPct).toEqual({
      game: 100,
      name: 100,
      setCode: 75,
      collectorNumber: 100,
      finish: 75,
    });
    expect(scorecard.escalationCount).toBe(2);
    expect(scorecard.escalationRatePct).toBe(50);
    expect(scorecard.needsReviewCount).toBe(1);
    expect(scorecard.needsReviewRatePct).toBe(25);
    expect(scorecard.telemetrySummary.totalEstimatedCostUsd).toBe(0.0013);
    expect(scorecard.telemetrySummary.avgCostPerScanUsd).toBe(0.000325);
    expect(scorecard.byGame.length).toBe(4);
    expect(scorecard.byTag.some((t) => t.key === 'foil' && t.count === 2)).toBe(true);

    const formatted = formatBenchmarkScorecard(scorecard);
    expect(formatted).toContain('Exact Match: 3/4 (75%)');
    expect(formatted).toContain('card-1');

    const delta = formatCompareDeltaLine(
      {...scorecard, exactMatchRatePct: 50, telemetrySummary: {...scorecard.telemetrySummary, avgCostPerScanUsd: 0.0001}},
      scorecard,
    );
    expect(delta).toContain('accuracy +25%');
    expect(delta).toContain('escalation rate 50%');
  });

  it('3. Sports cards with null setCode/collectorNumber expected do not falsely fail when front-only', () => {
    const scored = scoreBenchmarkCard({
      id: 'sports-wemby-front',
      tags: ['sports-front-only'],
      expected: {
        game: 'sports',
        name: 'Victor Wembanyama',
        setCode: null,
        collectorNumber: null,
        finish: 'holo',
      },
      actual: {
        game: 'Sports Cards',
        name: 'Victor Wembanyama',
        setCode: null,
        collectorNumber: null,
        finish: 'holo',
      },
      status: 'matched',
      passes: 1,
      escalated: false,
      latencyMs: 380,
      costUsd: 0.00008,
      promptTokens: 310,
      candidateTokens: 60,
      diagnosticReason: 'No front card number present on sports card front.',
      frontOnlySports: true,
    });

    expect(scored.fieldMatches.game).toBe(true);
    expect(scored.fieldMatches.name).toBe(true);
    expect(scored.fieldMatches.setCode).toBe(true);
    expect(scored.fieldMatches.collectorNumber).toBe(true);
    expect(scored.fieldMatches.exactMatch).toBe(true);
  });

  it('4. missing --live flag prevents any live Gemini call and runs dry-run validation', async () => {
    const opts = parseBenchmarkCliArgs([
      '--manifest=benchmarks/cards/manifest.example.json',
      '--mode=compare',
      '--limit=3',
      '--enhance-code-strip=false',
    ]);
    expect(opts.live).toBe(false);
    expect(opts.limit).toBe(3);
    expect(opts.enhanceCodeStrip).toBe(false);

    const invokeGeminiPass = vi.fn();
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});

    try {
      const result = await executeBenchmark(opts, {invokeGeminiPass});
      expect(result.dryRun).toBe(true);
      expect(result.validatedCount).toBe(3);
      expect(invokeGeminiPass).not.toHaveBeenCalled();
    } finally {
      infoSpy.mockRestore();
    }
  });
});
