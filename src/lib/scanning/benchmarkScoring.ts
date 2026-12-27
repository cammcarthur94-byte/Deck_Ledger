import {
  summarizeBatchScanTelemetry,
  type BatchTelemetrySummary,
  type ScanTelemetryEvent,
} from '@/src/lib/gemini/telemetry';
import {
  isSportsFrontOnlyGame,
  resolveRoiProfileKey,
} from '@/src/lib/scanning/roiProfiles';

export interface BenchmarkExpected {
  game: string;
  name: string;
  setCode: string | null;
  collectorNumber: string | null;
  finish?: string | null;
}

export interface BenchmarkManifestEntry {
  id: string;
  image: string;
  backImage?: string | null;
  expected: BenchmarkExpected;
  tags?: string[];
}

export interface BenchmarkManifest {
  cards: BenchmarkManifestEntry[];
}

export interface BenchmarkCardOutcome {
  id: string;
  tags: string[];
  expected: BenchmarkExpected;
  actual: {
    game: string | null;
    name: string | null;
    setCode: string | null;
    collectorNumber: string | null;
    finish: string | null;
  };
  status: 'matched' | 'needs_review' | 'failed';
  passes: number;
  escalated: boolean;
  latencyMs: number;
  costUsd: number;
  promptTokens: number;
  candidateTokens: number;
  diagnosticReason: string | null;
  frontOnlySports?: boolean;
}

export interface BenchmarkFieldMatches {
  game: boolean;
  name: boolean;
  setCode: boolean;
  collectorNumber: boolean;
  finish: boolean;
  exactMatch: boolean;
}

export interface ScoredBenchmarkCard extends BenchmarkCardOutcome {
  fieldMatches: BenchmarkFieldMatches;
}

export interface BenchmarkGroupBreakdown {
  key: string;
  count: number;
  exactMatchRatePct: number;
  gameAccPct: number;
  nameAccPct: number;
  setCodeAccPct: number;
  collectorNumberAccPct: number;
  finishAccPct: number;
  escalationRatePct: number;
  avgCostUsd: number;
}

export interface BenchmarkScorecard {
  totalCards: number;
  exactMatchCount: number;
  exactMatchRatePct: number;
  fieldAccuracyPct: {
    game: number;
    name: number;
    setCode: number;
    collectorNumber: number;
    finish: number;
  };
  escalationCount: number;
  escalationRatePct: number;
  needsReviewCount: number;
  needsReviewRatePct: number;
  failedCount: number;
  failedRatePct: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  telemetrySummary: BatchTelemetrySummary;
  byGame: BenchmarkGroupBreakdown[];
  byTag: BenchmarkGroupBreakdown[];
  cards: ScoredBenchmarkCard[];
}

export type BenchmarkMode = 'pass1_only' | 'escalation' | 'compare';

export interface BenchmarkCliOptions {
  manifest: string;
  mode: BenchmarkMode;
  gameFilter: string | null;
  tagFilter: string | null;
  limit: number | null;
  concurrency: number;
  enhanceCodeStrip: boolean;
  live: boolean;
  out: string | null;
}

export function parseBenchmarkCliArgs(argv: string[]): BenchmarkCliOptions {
  const opts: BenchmarkCliOptions = {
    manifest: 'benchmarks/cards/manifest.json',
    mode: 'compare',
    gameFilter: null,
    tagFilter: null,
    limit: null,
    concurrency: 2,
    enhanceCodeStrip: true,
    live: false,
    out: null,
  };

  for (const arg of argv) {
    if (arg === '--live') {
      opts.live = true;
    } else if (arg.startsWith('--manifest=')) {
      opts.manifest = arg.slice('--manifest='.length).trim() || opts.manifest;
    } else if (arg.startsWith('--mode=')) {
      const m = arg.slice('--mode='.length).trim();
      if (m === 'pass1_only' || m === 'escalation' || m === 'compare') {
        opts.mode = m;
      }
    } else if (arg.startsWith('--game=')) {
      const g = arg.slice('--game='.length).trim();
      opts.gameFilter = g || null;
    } else if (arg.startsWith('--tag=')) {
      const t = arg.slice('--tag='.length).trim();
      opts.tagFilter = t || null;
    } else if (arg.startsWith('--limit=')) {
      const n = Number(arg.slice('--limit='.length).trim());
      if (Number.isFinite(n) && n > 0) {
        opts.limit = Math.floor(n);
      }
    } else if (arg.startsWith('--concurrency=')) {
      const c = Number(arg.slice('--concurrency='.length).trim());
      if (Number.isFinite(c) && c >= 1) {
        opts.concurrency = Math.floor(c);
      }
    } else if (arg.startsWith('--enhance-code-strip=')) {
      const v = arg.slice('--enhance-code-strip='.length).trim().toLowerCase();
      opts.enhanceCodeStrip = v !== 'false' && v !== '0';
    } else if (arg.startsWith('--out=')) {
      const o = arg.slice('--out='.length).trim();
      opts.out = o || null;
    }
  }

  return opts;
}

export function normalizeBenchmarkText(raw: string | null | undefined): string {
  return (raw ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function normalizeBenchmarkCollectorNumber(raw: string | null | undefined): string {
  const cleaned = (raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (!cleaned) return '';
  const slashIdx = cleaned.indexOf('/');
  if (slashIdx > 0) {
    const left = cleaned.slice(0, slashIdx).replace(/^0+(?=\d)/, '');
    const right = cleaned.slice(slashIdx + 1).replace(/^0+(?=\d)/, '');
    return `${left}/${right}`;
  }
  return cleaned.replace(/^0+(?=\d)/, '');
}

export function benchmarkCollectorNumbersMatch(
  expected: string | null | undefined,
  actual: string | null | undefined,
): boolean {
  const ne = normalizeBenchmarkCollectorNumber(expected);
  const na = normalizeBenchmarkCollectorNumber(actual);
  if (!ne && !na) return true;
  if (!ne || !na) return false;
  if (ne === na) return true;
  const leftE = ne.split('/')[0];
  const leftA = na.split('/')[0];
  if (leftE && leftA && leftE === leftA && ne.includes('/') !== na.includes('/')) {
    return true;
  }
  return false;
}

export function scoreBenchmarkCard(outcome: BenchmarkCardOutcome): ScoredBenchmarkCard {
  const expectedGameKey = resolveRoiProfileKey(outcome.expected.game);
  const actualGameKey = resolveRoiProfileKey(outcome.actual.game);
  const gameMatch = expectedGameKey === actualGameKey;

  const nameMatch =
    normalizeBenchmarkText(outcome.expected.name) !== '' &&
    normalizeBenchmarkText(outcome.expected.name) ===
      normalizeBenchmarkText(outcome.actual.name);

  const isSportsFrontOnly =
    Boolean(outcome.frontOnlySports) || isSportsFrontOnlyGame(outcome.expected.game);

  let setCodeMatch: boolean;
  if (outcome.expected.setCode === null) {
    setCodeMatch = isSportsFrontOnly
      ? true
      : outcome.actual.setCode === null || outcome.actual.setCode.trim() === '';
  } else {
    setCodeMatch =
      normalizeBenchmarkText(outcome.expected.setCode) ===
      normalizeBenchmarkText(outcome.actual.setCode);
  }

  let collectorNumberMatch: boolean;
  if (outcome.expected.collectorNumber === null) {
    collectorNumberMatch = isSportsFrontOnly
      ? true
      : outcome.actual.collectorNumber === null ||
        outcome.actual.collectorNumber.trim() === '';
  } else {
    collectorNumberMatch = benchmarkCollectorNumbersMatch(
      outcome.expected.collectorNumber,
      outcome.actual.collectorNumber,
    );
  }

  const finishMatch =
    !outcome.expected.finish ||
    normalizeBenchmarkText(outcome.expected.finish) ===
      normalizeBenchmarkText(outcome.actual.finish);

  const exactMatch = gameMatch && nameMatch && setCodeMatch && collectorNumberMatch;

  return {
    ...outcome,
    fieldMatches: {
      game: gameMatch,
      name: nameMatch,
      setCode: setCodeMatch,
      collectorNumber: collectorNumberMatch,
      finish: finishMatch,
      exactMatch,
    },
  };
}

function pct(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Number(((numerator / denominator) * 100).toFixed(1));
}

function computeGroupBreakdown(
  key: string,
  cards: ScoredBenchmarkCard[],
): BenchmarkGroupBreakdown {
  const count = cards.length;
  const exactCount = cards.filter((c) => c.fieldMatches.exactMatch).length;
  const gameCount = cards.filter((c) => c.fieldMatches.game).length;
  const nameCount = cards.filter((c) => c.fieldMatches.name).length;
  const setCount = cards.filter((c) => c.fieldMatches.setCode).length;
  const numCount = cards.filter((c) => c.fieldMatches.collectorNumber).length;
  const finishCount = cards.filter((c) => c.fieldMatches.finish).length;
  const escCount = cards.filter((c) => c.escalated).length;
  const totalCost = cards.reduce((acc, c) => acc + c.costUsd, 0);

  return {
    key,
    count,
    exactMatchRatePct: pct(exactCount, count),
    gameAccPct: pct(gameCount, count),
    nameAccPct: pct(nameCount, count),
    setCodeAccPct: pct(setCount, count),
    collectorNumberAccPct: pct(numCount, count),
    finishAccPct: pct(finishCount, count),
    escalationRatePct: pct(escCount, count),
    avgCostUsd: count > 0 ? Number((totalCost / count).toFixed(6)) : 0,
  };
}

export function scoreBenchmarkRun(
  outcomes: BenchmarkCardOutcome[],
  telemetryEvents: ScanTelemetryEvent[] = [],
): BenchmarkScorecard {
  const cards = outcomes.map(scoreBenchmarkCard);
  const totalCards = cards.length;

  const exactMatchCount = cards.filter((c) => c.fieldMatches.exactMatch).length;
  const gameCount = cards.filter((c) => c.fieldMatches.game).length;
  const nameCount = cards.filter((c) => c.fieldMatches.name).length;
  const setCount = cards.filter((c) => c.fieldMatches.setCode).length;
  const numCount = cards.filter((c) => c.fieldMatches.collectorNumber).length;
  const finishCount = cards.filter((c) => c.fieldMatches.finish).length;

  const escalationCount = cards.filter((c) => c.escalated).length;
  const needsReviewCount = cards.filter((c) => c.status === 'needs_review').length;
  const failedCount = cards.filter((c) => c.status === 'failed').length;

  const latencies = cards.map((c) => c.latencyMs).sort((a, b) => a - b);
  const avgLatencyMs =
    totalCards > 0
      ? Math.round(latencies.reduce((acc, v) => acc + v, 0) / totalCards)
      : 0;
  const p95Idx =
    totalCards > 0 ? Math.min(totalCards - 1, Math.ceil(0.95 * totalCards) - 1) : 0;
  const p95LatencyMs = totalCards > 0 ? Math.round(latencies[p95Idx]) : 0;

  const effectiveTelemetry: ScanTelemetryEvent[] =
    telemetryEvents.length > 0
      ? telemetryEvents
      : cards.map((c) => ({
          pass: 'primary',
          scanId: c.id,
          model: c.escalated
            ? 'gemini-3.1-flash-lite+gemini-3-flash-preview'
            : 'gemini-3.1-flash-lite',
          pass1Model: 'gemini-3.1-flash-lite',
          pass2Model: c.escalated ? 'gemini-3-flash-preview' : null,
          promptTokens: c.promptTokens,
          candidateTokens: c.candidateTokens,
          totalTokens: c.promptTokens + c.candidateTokens,
          mediaResolution: c.escalated ? 'dual_crop_roi' : 'single_crop',
          latencyMs: c.latencyMs,
          estimatedCostUsd: c.costUsd,
          catalogMatched: c.status === 'matched',
        }));

  const telemetrySummary = summarizeBatchScanTelemetry(effectiveTelemetry);

  const byGameMap = new Map<string, ScoredBenchmarkCard[]>();
  const byTagMap = new Map<string, ScoredBenchmarkCard[]>();

  for (const card of cards) {
    const gameKey = resolveRoiProfileKey(card.expected.game);
    const gList = byGameMap.get(gameKey) ?? [];
    gList.push(card);
    byGameMap.set(gameKey, gList);

    for (const tag of card.tags) {
      const tList = byTagMap.get(tag) ?? [];
      tList.push(card);
      byTagMap.set(tag, tList);
    }
  }

  const byGame = Array.from(byGameMap.entries()).map(([key, list]) =>
    computeGroupBreakdown(key, list),
  );
  const byTag = Array.from(byTagMap.entries()).map(([key, list]) =>
    computeGroupBreakdown(key, list),
  );

  return {
    totalCards,
    exactMatchCount,
    exactMatchRatePct: pct(exactMatchCount, totalCards),
    fieldAccuracyPct: {
      game: pct(gameCount, totalCards),
      name: pct(nameCount, totalCards),
      setCode: pct(setCount, totalCards),
      collectorNumber: pct(numCount, totalCards),
      finish: pct(finishCount, totalCards),
    },
    escalationCount,
    escalationRatePct: pct(escalationCount, totalCards),
    needsReviewCount,
    needsReviewRatePct: pct(needsReviewCount, totalCards),
    failedCount,
    failedRatePct: pct(failedCount, totalCards),
    avgLatencyMs,
    p95LatencyMs,
    telemetrySummary,
    byGame,
    byTag,
    cards,
  };
}

function truncateCell(value: string | null | undefined, maxLen: number): string {
  const s = (value ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s.padEnd(maxLen, ' ');
  return `${s.slice(0, Math.max(1, maxLen - 1))}…`;
}

export function formatBenchmarkScorecard(
  scorecard: BenchmarkScorecard,
  label = 'Benchmark Scorecard',
): string {
  const lines: string[] = [];
  lines.push(`=== ${label} (${scorecard.totalCards} cards) ===`);
  lines.push(
    'ID               | Game         | Status       | Name OK | Set OK | # OK | Finish OK | Passes | Cost ($)  | Diagnostic',
  );
  lines.push('-'.repeat(118));

  for (const c of scorecard.cards) {
    const ok = (b: boolean) => (b ? 'YES' : 'NO ').padEnd(7, ' ');
    const row = [
      truncateCell(c.id, 16),
      truncateCell(resolveRoiProfileKey(c.expected.game), 12),
      truncateCell(c.status, 12),
      ok(c.fieldMatches.name),
      (c.fieldMatches.setCode ? 'YES' : 'NO ').padEnd(6, ' '),
      (c.fieldMatches.collectorNumber ? 'YES' : 'NO ').padEnd(4, ' '),
      (c.fieldMatches.finish ? 'YES' : 'NO ').padEnd(9, ' '),
      String(c.passes).padEnd(6, ' '),
      c.costUsd.toFixed(6).padEnd(9, ' '),
      truncateCell(c.diagnosticReason ?? '-', 24),
    ].join(' | ');
    lines.push(row);
  }

  lines.push('');
  lines.push(
    `Exact Match: ${scorecard.exactMatchCount}/${scorecard.totalCards} (${scorecard.exactMatchRatePct}%)`,
  );
  lines.push(
    `Field Accuracy: Game ${scorecard.fieldAccuracyPct.game}% | Name ${scorecard.fieldAccuracyPct.name}% | Set ${scorecard.fieldAccuracyPct.setCode}% | # ${scorecard.fieldAccuracyPct.collectorNumber}% | Finish ${scorecard.fieldAccuracyPct.finish}%`,
  );
  lines.push(
    `Rates: Escalation ${scorecard.escalationRatePct}% (${scorecard.escalationCount}) | needs_review ${scorecard.needsReviewRatePct}% (${scorecard.needsReviewCount}) | failed ${scorecard.failedRatePct}% (${scorecard.failedCount})`,
  );
  lines.push(
    `Latency: avg ${scorecard.avgLatencyMs}ms | p95 ${scorecard.p95LatencyMs}ms`,
  );
  lines.push(
    `Blended Cost: total $${scorecard.telemetrySummary.totalEstimatedCostUsd.toFixed(6)} | avg $${scorecard.telemetrySummary.avgCostPerScanUsd.toFixed(6)}/scan | avg tokens ${scorecard.telemetrySummary.avgPromptTokens} in / ${scorecard.telemetrySummary.avgCandidateTokens} out`,
  );

  if (scorecard.byGame.length > 0) {
    lines.push('By Game:');
    for (const g of scorecard.byGame) {
      lines.push(
        `  - ${g.key} (${g.count}): exact ${g.exactMatchRatePct}%, set ${g.setCodeAccPct}%, # ${g.collectorNumberAccPct}%, esc ${g.escalationRatePct}%, avg $${g.avgCostUsd.toFixed(6)}`,
      );
    }
  }

  if (scorecard.byTag.length > 0) {
    lines.push('By Tag:');
    for (const t of scorecard.byTag) {
      lines.push(
        `  - ${t.key} (${t.count}): exact ${t.exactMatchRatePct}%, set ${t.setCodeAccPct}%, # ${t.collectorNumberAccPct}%, esc ${t.escalationRatePct}%`,
      );
    }
  }

  return lines.join('\n');
}

export function formatCompareDeltaLine(
  pass1Only: BenchmarkScorecard,
  escalated: BenchmarkScorecard,
): string {
  const accDelta = Number(
    (escalated.exactMatchRatePct - pass1Only.exactMatchRatePct).toFixed(1),
  );
  const costDelta = Number(
    (
      escalated.telemetrySummary.avgCostPerScanUsd -
      pass1Only.telemetrySummary.avgCostPerScanUsd
    ).toFixed(6),
  );
  const accSign = accDelta >= 0 ? '+' : '';
  const costSign = costDelta >= 0 ? '+' : '';
  return `Delta (Pass1 -> Escalation): accuracy ${accSign}${accDelta}% | escalation rate ${escalated.escalationRatePct}% | cost ${costSign}$${costDelta.toFixed(6)}/scan`;
}
