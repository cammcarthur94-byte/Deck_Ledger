export interface ScanTelemetryEvent {
  model: string;
  pass1Model: string;
  pass2Model: string | null;
  promptTokens: number;
  candidateTokens: number;
  totalTokens: number;
  mediaResolution: string;
  latencyMs: number;
  estimatedCostUsd: number;
  catalogMatched: boolean;
}

export interface BatchTelemetrySummary {
  scanCount: number;
  avgPromptTokens: number;
  avgCandidateTokens: number;
  avgTotalTokens: number;
  avgLatencyMs: number;
  totalEstimatedCostUsd: number;
  avgCostPerScanUsd: number;
}

interface ModelPricingPerMillion {
  inputUsd: number;
  outputUsd: number;
}

const MODEL_RATES_PER_1M: Array<{match: RegExp; rates: ModelPricingPerMillion}> = [
  {match: /flash-lite/i, rates: {inputUsd: 0.1, outputUsd: 0.4}},
  {match: /flash/i, rates: {inputUsd: 0.3, outputUsd: 2.5}},
  {match: /pro/i, rates: {inputUsd: 1.25, outputUsd: 10.0}},
];

export function estimateGeminiCostUsd(params: {
  model: string;
  promptTokens: number;
  candidateTokens: number;
}): number {
  const matched = MODEL_RATES_PER_1M.find((r) => r.match.test(params.model));
  const rates = matched?.rates ?? {inputUsd: 0.3, outputUsd: 2.5};
  const inputCost = (Math.max(0, params.promptTokens) / 1_000_000) * rates.inputUsd;
  const outputCost = (Math.max(0, params.candidateTokens) / 1_000_000) * rates.outputUsd;
  return Number((inputCost + outputCost).toFixed(6));
}

export function logScanTelemetry(event: ScanTelemetryEvent): void {
  if (typeof console !== 'undefined' && typeof console.info === 'function') {
    console.info('[DeckLedger:ScanTelemetry]', {
      model: event.model,
      pass1Model: event.pass1Model,
      pass2Model: event.pass2Model,
      promptTokens: event.promptTokens,
      candidateTokens: event.candidateTokens,
      totalTokens: event.totalTokens,
      mediaResolution: event.mediaResolution,
      latencyMs: event.latencyMs,
      estimatedCostUsd: event.estimatedCostUsd,
      catalogMatched: event.catalogMatched,
    });
  }
}

export function summarizeBatchScanTelemetry(
  events: ScanTelemetryEvent[],
): BatchTelemetrySummary {
  if (events.length === 0) {
    return {
      scanCount: 0,
      avgPromptTokens: 0,
      avgCandidateTokens: 0,
      avgTotalTokens: 0,
      avgLatencyMs: 0,
      totalEstimatedCostUsd: 0,
      avgCostPerScanUsd: 0,
    };
  }

  let sumPrompt = 0;
  let sumCandidate = 0;
  let sumTotal = 0;
  let sumLatency = 0;
  let sumCost = 0;

  for (const e of events) {
    sumPrompt += e.promptTokens;
    sumCandidate += e.candidateTokens;
    sumTotal += e.totalTokens;
    sumLatency += e.latencyMs;
    sumCost += e.estimatedCostUsd;
  }

  const count = events.length;
  return {
    scanCount: count,
    avgPromptTokens: Math.round(sumPrompt / count),
    avgCandidateTokens: Math.round(sumCandidate / count),
    avgTotalTokens: Math.round(sumTotal / count),
    avgLatencyMs: Math.round(sumLatency / count),
    totalEstimatedCostUsd: Number(sumCost.toFixed(6)),
    avgCostPerScanUsd: Number((sumCost / count).toFixed(6)),
  };
}
