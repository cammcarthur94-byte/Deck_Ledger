export interface GeminiModelRatePerMillion {
  inputUsd: number;
  outputUsd: number;
  label: string;
}

/**
 * Centralized Gemini API rate card (USD per 1,000,000 tokens).
 * Update these constants to match your Google AI Studio / Vertex AI invoice rates.
 */
export const GEMINI_MODEL_RATES_PER_1M: Array<{
  match: RegExp;
  rates: GeminiModelRatePerMillion;
}> = [
  {
    match: /flash-lite/i,
    rates: {
      inputUsd: 0.25,
      outputUsd: 1.5,
      label: 'gemini-3.1-flash-lite (Pass 1)',
    },
  },
  {
    match: /flash/i,
    // Configurable Pass 2 rate — adjust to match your exact Google AI invoice rate
    rates: {
      inputUsd: 0.3,
      outputUsd: 2.5,
      label: 'gemini-3-flash-preview (Pass 2)',
    },
  },
  {
    match: /pro/i,
    rates: {
      inputUsd: 1.25,
      outputUsd: 10.0,
      label: 'gemini-pro (Fallback)',
    },
  },
];

export const DEFAULT_GEMINI_FALLBACK_RATE: GeminiModelRatePerMillion = {
  inputUsd: 0.3,
  outputUsd: 2.5,
  label: 'default-flash',
};

export function getGeminiModelRate(model: string): GeminiModelRatePerMillion {
  const matched = GEMINI_MODEL_RATES_PER_1M.find((entry) => entry.match.test(model));
  return matched?.rates ?? DEFAULT_GEMINI_FALLBACK_RATE;
}

export interface GeminiCallCostInput {
  model: string;
  promptTokens: number;
  candidateTokens: number;
  thoughtsTokens?: number;
}

/**
 * Estimates USD cost for a single Gemini API call.
 * Thinking tokens (`thoughtsTokenCount`) are billed at the model's output token rate.
 */
export function estimateGeminiCallCostUsd(params: GeminiCallCostInput): number {
  const rates = getGeminiModelRate(params.model);
  const promptTokens =
    Number.isFinite(params.promptTokens) && params.promptTokens > 0
      ? params.promptTokens
      : 0;
  const candidateTokens =
    Number.isFinite(params.candidateTokens) && params.candidateTokens > 0
      ? params.candidateTokens
      : 0;
  const thoughtsTokens =
    Number.isFinite(params.thoughtsTokens ?? 0) && (params.thoughtsTokens ?? 0) > 0
      ? (params.thoughtsTokens ?? 0)
      : 0;

  const inputCost = (promptTokens / 1_000_000) * rates.inputUsd;
  const outputCost = ((candidateTokens + thoughtsTokens) / 1_000_000) * rates.outputUsd;
  return Number((inputCost + outputCost).toFixed(6));
}

export type GeminiCallPassKind = 'pass_1' | 'pass_2_escalation' | 'retry';

export interface CardScanCallRecord extends GeminiCallCostInput {
  pass: GeminiCallPassKind;
}

export interface CardScanBlendedCostResult {
  pass1CostUsd: number;
  pass2CostUsd: number;
  retryCostUsd: number;
  totalCostUsd: number;
  totalPromptTokens: number;
  totalCandidateTokens: number;
  totalThoughtsTokens: number;
  escalated: boolean;
}

export function estimateCardScanBlendedCost(
  calls: CardScanCallRecord[],
): CardScanBlendedCostResult {
  let pass1CostUsd = 0;
  let pass2CostUsd = 0;
  let retryCostUsd = 0;
  let totalPromptTokens = 0;
  let totalCandidateTokens = 0;
  let totalThoughtsTokens = 0;
  let escalated = false;

  for (const call of calls) {
    const cost = estimateGeminiCallCostUsd(call);
    const p = Math.max(0, Number.isFinite(call.promptTokens) ? call.promptTokens : 0);
    const c = Math.max(0, Number.isFinite(call.candidateTokens) ? call.candidateTokens : 0);
    const t = Math.max(
      0,
      Number.isFinite(call.thoughtsTokens ?? 0) ? (call.thoughtsTokens ?? 0) : 0,
    );
    totalPromptTokens += p;
    totalCandidateTokens += c;
    totalThoughtsTokens += t;

    if (call.pass === 'pass_2_escalation') {
      pass2CostUsd += cost;
      escalated = true;
    } else if (call.pass === 'retry') {
      retryCostUsd += cost;
    } else {
      pass1CostUsd += cost;
    }
  }

  return {
    pass1CostUsd: Number(pass1CostUsd.toFixed(6)),
    pass2CostUsd: Number(pass2CostUsd.toFixed(6)),
    retryCostUsd: Number(retryCostUsd.toFixed(6)),
    totalCostUsd: Number((pass1CostUsd + pass2CostUsd + retryCostUsd).toFixed(6)),
    totalPromptTokens,
    totalCandidateTokens,
    totalThoughtsTokens,
    escalated,
  };
}

export interface TierQuotaSpec {
  id: 'starter' | 'shop_pro' | 'store' | 'scale';
  name: string;
  monthlyPriceUsd: number;
  monthlyScans: number;
}

export const PROJECTED_TIER_QUOTAS: TierQuotaSpec[] = [
  {id: 'starter', name: 'Starter', monthlyPriceUsd: 19, monthlyScans: 3_000},
  {id: 'shop_pro', name: 'Pro', monthlyPriceUsd: 49, monthlyScans: 8_000},
  {id: 'store', name: 'Store', monthlyPriceUsd: 99, monthlyScans: 20_000},
  {id: 'scale', name: 'Scale', monthlyPriceUsd: 249, monthlyScans: 50_000},
];

export interface ScanTelemetryCostSample {
  scanId?: string;
  timestamp?: string;
  pass?: 'primary' | 'escalation' | 'pass_1' | 'pass_2_escalation';
  model: string;
  promptTokens: number;
  candidateTokens: number;
  thoughtsTokens?: number;
  mediaResolution: string;
  estimatedCostUsd?: number;
}

export interface MediaResolutionCostBreakdown {
  mediaResolution: string;
  callCount: number;
  avgPromptTokens: number;
  avgOutputAndThinkingTokens: number;
  avgCostUsd: number;
  totalCostUsd: number;
}

export interface TierMonthlySpendProjection {
  id: TierQuotaSpec['id'];
  name: string;
  monthlyPriceUsd: number;
  monthlyScans: number;
  projectedMaxSpendUsd: number;
  grossMarginPct: number;
}

export interface ScanCostWindowSummary {
  scanCount: number;
  dateRange: {earliest: string | null; latest: string | null};
  pass1: {
    count: number;
    avgPromptTokens: number;
    avgCandidateTokens: number;
    avgThoughtsTokens: number;
    avgCostUsd: number;
  };
  pass2: {
    escalationCount: number;
    escalationRatePct: number;
    avgCostPerEscalationUsd: number;
    totalCostUsd: number;
  };
  blendedAvgCostPerScanUsd: number;
  projectedCostPer100ScansUsd: number;
  totalCostUsd: number;
  byMediaResolution: MediaResolutionCostBreakdown[];
  projectedTierSpend: TierMonthlySpendProjection[];
}

export function summarizeScanCostWindow(
  events: ScanTelemetryCostSample[],
): ScanCostWindowSummary {
  if (events.length === 0) {
    return {
      scanCount: 0,
      dateRange: {earliest: null, latest: null},
      pass1: {
        count: 0,
        avgPromptTokens: 0,
        avgCandidateTokens: 0,
        avgThoughtsTokens: 0,
        avgCostUsd: 0,
      },
      pass2: {
        escalationCount: 0,
        escalationRatePct: 0,
        avgCostPerEscalationUsd: 0,
        totalCostUsd: 0,
      },
      blendedAvgCostPerScanUsd: 0,
      projectedCostPer100ScansUsd: 0,
      totalCostUsd: 0,
      byMediaResolution: [],
      projectedTierSpend: PROJECTED_TIER_QUOTAS.map((tier) => ({
        ...tier,
        projectedMaxSpendUsd: 0,
        grossMarginPct: 100,
      })),
    };
  }

  let earliest: string | null = null;
  let latest: string | null = null;

  let pass1Count = 0;
  let pass1PromptSum = 0;
  let pass1CandidateSum = 0;
  let pass1ThoughtsSum = 0;
  let pass1CostSum = 0;

  let pass2Count = 0;
  let pass2CostSum = 0;

  const byMode = new Map<
    string,
    {count: number; prompt: number; out: number; cost: number}
  >();

  for (const e of events) {
    if (e.timestamp) {
      if (!earliest || e.timestamp < earliest) earliest = e.timestamp;
      if (!latest || e.timestamp > latest) latest = e.timestamp;
    }

    const cost =
      typeof e.estimatedCostUsd === 'number' && Number.isFinite(e.estimatedCostUsd)
        ? e.estimatedCostUsd
        : estimateGeminiCallCostUsd({
            model: e.model,
            promptTokens: e.promptTokens,
            candidateTokens: e.candidateTokens,
            thoughtsTokens: e.thoughtsTokens,
          });

    const isPass2 = e.pass === 'escalation' || e.pass === 'pass_2_escalation';
    if (isPass2) {
      pass2Count += 1;
      pass2CostSum += cost;
    } else {
      pass1Count += 1;
      pass1PromptSum += Math.max(0, e.promptTokens);
      pass1CandidateSum += Math.max(0, e.candidateTokens);
      pass1ThoughtsSum += Math.max(0, e.thoughtsTokens ?? 0);
      pass1CostSum += cost;
    }

    const modeKey = e.mediaResolution || 'unknown';
    const cur = byMode.get(modeKey) ?? {count: 0, prompt: 0, out: 0, cost: 0};
    cur.count += 1;
    cur.prompt += Math.max(0, e.promptTokens);
    cur.out += Math.max(0, e.candidateTokens) + Math.max(0, e.thoughtsTokens ?? 0);
    cur.cost += cost;
    byMode.set(modeKey, cur);
  }

  const scanCount = pass1Count > 0 ? pass1Count : events.length;
  const totalCostUsd = Number((pass1CostSum + pass2CostSum).toFixed(6));
  const blendedAvgCostPerScanUsd = Number((totalCostUsd / scanCount).toFixed(6));
  const projectedCostPer100ScansUsd = Number((blendedAvgCostPerScanUsd * 100).toFixed(4));
  const escalationRatePct = Number(((pass2Count / scanCount) * 100).toFixed(2));

  const byMediaResolution: MediaResolutionCostBreakdown[] = Array.from(byMode.entries())
    .map(([mediaResolution, stats]) => ({
      mediaResolution,
      callCount: stats.count,
      avgPromptTokens: Math.round(stats.prompt / stats.count),
      avgOutputAndThinkingTokens: Math.round(stats.out / stats.count),
      avgCostUsd: Number((stats.cost / stats.count).toFixed(6)),
      totalCostUsd: Number(stats.cost.toFixed(6)),
    }))
    .sort((a, b) => b.totalCostUsd - a.totalCostUsd);

  const projectedTierSpend: TierMonthlySpendProjection[] = PROJECTED_TIER_QUOTAS.map(
    (tier) => {
      const projectedMaxSpendUsd = Number(
        (blendedAvgCostPerScanUsd * tier.monthlyScans).toFixed(2),
      );
      const grossMarginPct = Number(
        (
          ((tier.monthlyPriceUsd - projectedMaxSpendUsd) / tier.monthlyPriceUsd) *
          100
        ).toFixed(2),
      );
      return {
        ...tier,
        projectedMaxSpendUsd,
        grossMarginPct,
      };
    },
  );

  return {
    scanCount,
    dateRange: {earliest, latest},
    pass1: {
      count: pass1Count,
      avgPromptTokens: pass1Count > 0 ? Math.round(pass1PromptSum / pass1Count) : 0,
      avgCandidateTokens: pass1Count > 0 ? Math.round(pass1CandidateSum / pass1Count) : 0,
      avgThoughtsTokens: pass1Count > 0 ? Math.round(pass1ThoughtsSum / pass1Count) : 0,
      avgCostUsd: pass1Count > 0 ? Number((pass1CostSum / pass1Count).toFixed(6)) : 0,
    },
    pass2: {
      escalationCount: pass2Count,
      escalationRatePct,
      avgCostPerEscalationUsd:
        pass2Count > 0 ? Number((pass2CostSum / pass2Count).toFixed(6)) : 0,
      totalCostUsd: Number(pass2CostSum.toFixed(6)),
    },
    blendedAvgCostPerScanUsd,
    projectedCostPer100ScansUsd,
    totalCostUsd,
    byMediaResolution,
    projectedTierSpend,
  };
}
