import {describe, expect, it} from 'vitest';
import {
  estimateCardScanBlendedCost,
  estimateGeminiCallCostUsd,
  summarizeScanCostWindow,
} from '@/src/lib/billing/geminiCost';

describe('Gemini Cost Estimator & Telemetry Summary', () => {
  it('computes Pass 1 cost for gemini-3.1-flash-lite ($0.25/1M in, $1.50/1M out)', () => {
    // 1,000 * $0.25/1M + 200 * $1.50/1M = 0.00025 + 0.00030 = 0.00055
    const cost = estimateGeminiCallCostUsd({
      model: 'gemini-3.1-flash-lite',
      promptTokens: 1000,
      candidateTokens: 200,
      thoughtsTokens: 0,
    });
    expect(cost).toBe(0.00055);
  });

  it('bills thinking tokens (thoughtsTokens) at output rate on Pass 2 escalation', () => {
    // gemini-3-flash-preview: $0.30/1M in, $2.50/1M out
    // Pass 1: 1,000 * 0.25/1M + 200 * 1.50/1M = 0.00055
    // Pass 2: 2,000 * 0.30/1M + (300 + 700) * 2.50/1M = 0.00060 + 0.00250 = 0.00310
    // Retry : 1,000 * 0.25/1M + 100 * 1.50/1M = 0.00040
    const blended = estimateCardScanBlendedCost([
      {
        pass: 'pass_1',
        model: 'gemini-3.1-flash-lite',
        promptTokens: 1000,
        candidateTokens: 200,
        thoughtsTokens: 0,
      },
      {
        pass: 'pass_2_escalation',
        model: 'gemini-3-flash-preview',
        promptTokens: 2000,
        candidateTokens: 300,
        thoughtsTokens: 700,
      },
      {
        pass: 'retry',
        model: 'gemini-3.1-flash-lite',
        promptTokens: 1000,
        candidateTokens: 100,
      },
    ]);

    expect(blended.pass1CostUsd).toBe(0.00055);
    expect(blended.pass2CostUsd).toBe(0.0031);
    expect(blended.retryCostUsd).toBe(0.0004);
    expect(blended.totalCostUsd).toBe(0.00405);
    expect(blended.escalated).toBe(true);
    expect(blended.totalPromptTokens).toBe(4000);
    expect(blended.totalCandidateTokens).toBe(600);
    expect(blended.totalThoughtsTokens).toBe(700);
  });

  it('handles zero-token and negative-token edge cases safely', () => {
    expect(
      estimateGeminiCallCostUsd({
        model: 'gemini-3.1-flash-lite',
        promptTokens: 0,
        candidateTokens: 0,
        thoughtsTokens: 0,
      }),
    ).toBe(0);

    expect(
      estimateGeminiCallCostUsd({
        model: 'gemini-3.1-flash-lite',
        promptTokens: -500,
        candidateTokens: Number.NaN,
        thoughtsTokens: -10,
      }),
    ).toBe(0);

    const empty = summarizeScanCostWindow([]);
    expect(empty.scanCount).toBe(0);
    expect(empty.projectedCostPer100ScansUsd).toBe(0);
    expect(empty.projectedTierSpend).toHaveLength(4);
  });

  it('summarizes 100-scan window with Pass 2 rate, crop mode breakdown, and 4-tier spend', () => {
    const events = [
      ...Array.from({length: 9}, (_, idx) => ({
        scanId: `s-${idx + 1}`,
        timestamp: `2026-12-29T12:0${idx}:00.000Z`,
        pass: 'primary' as const,
        model: 'gemini-3.1-flash-lite',
        promptTokens: 1000,
        candidateTokens: 200,
        thoughtsTokens: 0,
        mediaResolution: idx < 5 ? 'dual_crop_roi' : 'composite',
      })),
      {
        scanId: 's-10',
        timestamp: '2026-12-29T12:09:00.000Z',
        pass: 'primary' as const,
        model: 'gemini-3.1-flash-lite',
        promptTokens: 1000,
        candidateTokens: 200,
        thoughtsTokens: 0,
        mediaResolution: 'sports_front_back',
      },
      {
        scanId: 's-10',
        timestamp: '2026-12-29T12:09:05.000Z',
        pass: 'escalation' as const,
        model: 'gemini-3-flash-preview',
        promptTokens: 2000,
        candidateTokens: 300,
        thoughtsTokens: 700,
        mediaResolution: 'dual_crop_roi',
      },
    ];

    const summary = summarizeScanCostWindow(events);
    expect(summary.scanCount).toBe(10);
    expect(summary.pass1.avgPromptTokens).toBe(1000);
    expect(summary.pass1.avgCostUsd).toBe(0.00055);
    expect(summary.pass2.escalationCount).toBe(1);
    expect(summary.pass2.escalationRatePct).toBe(10);
    expect(summary.pass2.avgCostPerEscalationUsd).toBe(0.0031);
    // Total = 10 * 0.00055 + 0.0031 = 0.0086 -> blended = 0.00086/scan -> $0.086 / 100 scans
    expect(summary.blendedAvgCostPerScanUsd).toBe(0.00086);
    expect(summary.projectedCostPer100ScansUsd).toBe(0.086);
    expect(summary.byMediaResolution.map((m) => m.mediaResolution)).toContain('sports_front_back');
    expect(summary.projectedTierSpend.map((t) => [t.id, t.projectedMaxSpendUsd])).toEqual([
      ['starter', 2.58],
      ['shop_pro', 6.88],
      ['store', 17.2],
      ['scale', 43],
    ]);
  });
});
