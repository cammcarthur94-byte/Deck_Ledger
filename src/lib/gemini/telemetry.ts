import {estimateGeminiCallCostUsd} from '../billing/geminiCost';

export type ScanTelemetryPass = 'primary' | 'escalation';

export interface ScanTelemetryEvent {
  pass?: ScanTelemetryPass;
  stage?: 'primary' | 'escalation' | 'visual_tiebreaker';
  passRole?: 'pass_1' | 'pass_2_escalation' | 'visual_tiebreaker';
  timestamp?: string;
  scanId?: string;
  model: string;
  pass1Model: string;
  pass2Model: string | null;
  promptTokens: number;
  candidateTokens: number;
  thoughtsTokens?: number;
  totalTokens: number;
  mediaResolution: string;
  latencyMs: number;
  estimatedCostUsd: number;
  catalogMatched: boolean;
}

export interface BatchTelemetrySummary {
  scanCount: number;
  escalationCount: number;
  escalationRatePct: number;
  twoSidedScanCount: number;
  twoSidedAvgCostUsd: number;
  oneSidedScanCount: number;
  oneSidedAvgCostUsd: number;
  avgPromptTokens: number;
  avgCandidateTokens: number;
  avgTotalTokens: number;
  avgLatencyMs: number;
  totalEstimatedCostUsd: number;
  avgCostPerScanUsd: number;
}

export function estimateGeminiCostUsd(params: {
  model: string;
  promptTokens: number;
  candidateTokens: number;
  thoughtsTokens?: number;
}): number {
  return estimateGeminiCallCostUsd(params);
}

export function logScanTelemetry(event: ScanTelemetryEvent): void {
  if (typeof console !== 'undefined' && typeof console.info === 'function') {
    const pass =
      event.stage === 'visual_tiebreaker'
        ? 'visual_tiebreaker'
        : (event.pass ?? (event.pass2Model ? 'escalation' : 'primary'));
    console.info('[DeckLedger:ScanTelemetry]', {
      timestamp: event.timestamp ?? new Date().toISOString(),
      pass,
      stage: event.stage ?? pass,
      passRole: event.passRole ?? (pass === 'escalation' ? 'pass_2_escalation' : 'pass_1'),
      scanId: event.scanId,
      model: event.model,
      pass1Model: event.pass1Model,
      pass2Model: event.pass2Model,
      promptTokens: event.promptTokens,
      candidateTokens: event.candidateTokens,
      thoughtsTokens: event.thoughtsTokens ?? 0,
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
      escalationCount: 0,
      escalationRatePct: 0,
      twoSidedScanCount: 0,
      twoSidedAvgCostUsd: 0,
      oneSidedScanCount: 0,
      oneSidedAvgCostUsd: 0,
      avgPromptTokens: 0,
      avgCandidateTokens: 0,
      avgTotalTokens: 0,
      avgLatencyMs: 0,
      totalEstimatedCostUsd: 0,
      avgCostPerScanUsd: 0,
    };
  }

  const usesPerPassEvents = events.some(
    (e) => e.pass === 'primary' || e.pass === 'escalation',
  );

  let sumPrompt = 0;
  let sumCandidate = 0;
  let sumTotal = 0;
  let sumLatency = 0;
  let sumCost = 0;
  let primaryCount = 0;
  let escalationCount = 0;
  let twoSidedCount = 0;
  let twoSidedCost = 0;

  for (const e of events) {
    sumPrompt += e.promptTokens;
    sumCandidate += e.candidateTokens;
    sumTotal += e.totalTokens;
    sumLatency += e.latencyMs;
    sumCost += e.estimatedCostUsd;
    if (e.mediaResolution === 'sports_front_back' && e.pass !== 'escalation') {
      twoSidedCount += 1;
      twoSidedCost += e.estimatedCostUsd;
    }
    if (usesPerPassEvents) {
      if (e.pass === 'escalation') {
        escalationCount += 1;
      } else {
        primaryCount += 1;
      }
    } else if (e.pass2Model) {
      escalationCount += 1;
    }
  }

  const completedScans = usesPerPassEvents
    ? Math.max(1, primaryCount)
    : events.length;
  const oneSidedCount = Math.max(0, completedScans - twoSidedCount);
  const oneSidedCost = Math.max(0, sumCost - twoSidedCost);
  const escalationRatePct = Number(
    ((escalationCount / completedScans) * 100).toFixed(2),
  );

  return {
    scanCount: completedScans,
    escalationCount,
    escalationRatePct,
    twoSidedScanCount: twoSidedCount,
    twoSidedAvgCostUsd:
      twoSidedCount > 0 ? Number((twoSidedCost / twoSidedCount).toFixed(6)) : 0,
    oneSidedScanCount: oneSidedCount,
    oneSidedAvgCostUsd:
      oneSidedCount > 0 ? Number((oneSidedCost / oneSidedCount).toFixed(6)) : 0,
    avgPromptTokens: Math.round(sumPrompt / completedScans),
    avgCandidateTokens: Math.round(sumCandidate / completedScans),
    avgTotalTokens: Math.round(sumTotal / completedScans),
    avgLatencyMs: Math.round(sumLatency / completedScans),
    totalEstimatedCostUsd: Number(sumCost.toFixed(6)),
    avgCostPerScanUsd: Number((sumCost / completedScans).toFixed(6)),
  };
}
