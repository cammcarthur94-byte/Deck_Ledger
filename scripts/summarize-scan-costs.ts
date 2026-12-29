import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  summarizeScanCostWindow,
  type ScanTelemetryCostSample,
} from '../src/lib/billing/geminiCost';

interface CliOptions {
  limit: number;
  filePath: string | null;
  sample: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  let limit = 100;
  let filePath: string | null = null;
  let sample = false;

  for (const arg of argv) {
    if (arg.startsWith('--limit=')) {
      const n = Number(arg.slice('--limit='.length));
      if (Number.isFinite(n) && n > 0) limit = Math.floor(n);
    } else if (arg.startsWith('--file=')) {
      filePath = arg.slice('--file='.length).trim() || null;
    } else if (arg === '--sample') {
      sample = true;
    } else if (/^\d+$/.test(arg)) {
      const n = Number(arg);
      if (Number.isFinite(n) && n > 0) limit = Math.floor(n);
    }
  }
  return {limit, filePath, sample};
}

function parseTelemetryLine(line: string): ScanTelemetryCostSample | null {
  let text = line.trim();
  if (!text) return null;

  // Unwrap Vercel CLI JSON log envelope: {"type":"log","data":{"message":"[DeckLedger:ScanTelemetry] ..."}}
  if (text.startsWith('{') && text.includes('"data"')) {
    try {
      const envelope = JSON.parse(text) as {data?: {message?: string}};
      if (typeof envelope?.data?.message === 'string') {
        text = envelope.data.message;
      }
    } catch {
      // fall through
    }
  }

  const marker = '[DeckLedger:ScanTelemetry]';
  const idx = text.indexOf(marker);
  let candidate = idx >= 0 ? text.slice(idx + marker.length).trim() : text;
  if (!candidate.startsWith('{')) return null;

  // Normalize Node console.info object literal format (unquoted keys / single-quoted strings) to JSON
  if (!candidate.includes('"model"')) {
    candidate = candidate
      .replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
      .replace(/'([^']*)'/g, '"$1"');
  }

  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>;
    if (typeof parsed.model !== 'string' || typeof parsed.promptTokens !== 'number') {
      return null;
    }
    return {
      scanId: typeof parsed.scanId === 'string' ? parsed.scanId : undefined,
      timestamp: typeof parsed.timestamp === 'string' ? parsed.timestamp : undefined,
      pass:
        parsed.pass === 'escalation' || parsed.passRole === 'pass_2_escalation'
          ? 'escalation'
          : 'primary',
      model: parsed.model,
      promptTokens: parsed.promptTokens,
      candidateTokens: Number(parsed.candidateTokens ?? 0),
      thoughtsTokens: Number(parsed.thoughtsTokens ?? 0),
      mediaResolution:
        typeof parsed.mediaResolution === 'string' ? parsed.mediaResolution : 'unknown',
      estimatedCostUsd:
        typeof parsed.estimatedCostUsd === 'number' ? parsed.estimatedCostUsd : undefined,
    };
  } catch {
    return null;
  }
}

function buildSampleEvents(scanCount: number): ScanTelemetryCostSample[] {
  const modes = ['dual_crop_roi', 'composite', 'single_crop', 'sports_front_back'] as const;
  const events: ScanTelemetryCostSample[] = [];
  const baseTs = Date.parse('2026-12-29T12:00:00.000Z');

  for (let i = 0; i < scanCount; i += 1) {
    const scanId = `sample-${i + 1}`;
    const timestamp = new Date(baseTs + i * 30_000).toISOString();
    const mode = modes[i % modes.length];
    events.push({
      scanId,
      timestamp,
      pass: 'primary',
      model: 'gemini-3.1-flash-lite',
      promptTokens: mode === 'sports_front_back' ? 1450 : mode === 'dual_crop_roi' ? 1100 : 850,
      candidateTokens: 165,
      thoughtsTokens: 0,
      mediaResolution: mode,
    });
    // ~10% Pass 2 escalation rate
    if (i % 10 === 9) {
      events.push({
        scanId,
        timestamp,
        pass: 'escalation',
        model: 'gemini-3-flash-preview',
        promptTokens: 1650,
        candidateTokens: 210,
        thoughtsTokens: 320,
        mediaResolution: 'dual_crop_roi',
      });
    }
  }
  return events;
}

function filterLastNScans(
  events: ScanTelemetryCostSample[],
  limit: number,
): ScanTelemetryCostSample[] {
  const primaryScanIds: string[] = [];
  const seen = new Set<string>();
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i];
    const key = e.scanId || `idx-${i}`;
    if (e.pass !== 'escalation' && !seen.has(key)) {
      seen.add(key);
      primaryScanIds.push(key);
      if (primaryScanIds.length >= limit) break;
    }
  }
  const keep = new Set(primaryScanIds);
  return events.filter((e, idx) => keep.has(e.scanId || `idx-${idx}`));
}

function formatUsd(n: number, decimals = 6): string {
  return `$${n.toFixed(decimals)}`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let events: ScanTelemetryCostSample[] = [];

  if (opts.sample) {
    events = buildSampleEvents(opts.limit);
  } else if (opts.filePath) {
    const buf = await fs.readFile(path.resolve(process.cwd(), opts.filePath));
    const raw =
      buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe
        ? buf.slice(2).toString('utf16le')
        : buf.toString('utf8');
    events = raw
      .split(/\r?\n/)
      .map(parseTelemetryLine)
      .filter((x): x is ScanTelemetryCostSample => x !== null);
  } else if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    events = raw
      .split(/\r?\n/)
      .map(parseTelemetryLine)
      .filter((x): x is ScanTelemetryCostSample => x !== null);
  } else {
    console.log(
      'Usage:\n  npx tsx scripts/summarize-scan-costs.ts --file=logs/scan-telemetry.log [--limit=100]\n  npx tsx scripts/summarize-scan-costs.ts --sample [--limit=100]\n  cat vercel-logs.txt | npx tsx scripts/summarize-scan-costs.ts',
    );
    process.exit(0);
  }

  const scoped = filterLastNScans(events, opts.limit);
  const summary = summarizeScanCostWindow(scoped);

  console.log('\n=== DeckLedger Gemini Scan Cost Report ===');
  console.log(`Scans analyzed : ${summary.scanCount}`);
  console.log(
    `Date range     : ${summary.dateRange.earliest ?? 'N/A'} -> ${summary.dateRange.latest ?? 'N/A'}`,
  );

  console.log('\n--- Pass 1 (gemini-3.1-flash-lite) ---');
  console.log(
    `Avg tokens/scan: ${summary.pass1.avgPromptTokens} in / ${summary.pass1.avgCandidateTokens} out / ${summary.pass1.avgThoughtsTokens} thinking`,
  );
  console.log(`Avg cost/scan  : ${formatUsd(summary.pass1.avgCostUsd)}`);

  console.log('\n--- Pass 2 Escalation (gemini-3-flash-preview) ---');
  console.log(
    `Escalations    : ${summary.pass2.escalationCount} (${summary.pass2.escalationRatePct}%)`,
  );
  console.log(
    `Avg cost/esc.  : ${formatUsd(summary.pass2.avgCostPerEscalationUsd)}`,
  );

  console.log('\n--- Blended Economics ---');
  console.log(`Blended cost/scan     : ${formatUsd(summary.blendedAvgCostPerScanUsd)}`);
  console.log(
    `Projected cost / 100  : ${formatUsd(summary.projectedCostPer100ScansUsd, 4)}`,
  );

  console.log('\n--- Breakdown by Crop / Media Resolution Mode ---');
  console.table(
    summary.byMediaResolution.map((m) => ({
      Mode: m.mediaResolution,
      Calls: m.callCount,
      'Avg In': m.avgPromptTokens,
      'Avg Out+Think': m.avgOutputAndThinkingTokens,
      'Avg Cost': formatUsd(m.avgCostUsd),
      'Total Cost': formatUsd(m.totalCostUsd, 4),
    })),
  );

  console.log('--- Worst-Case Monthly Gemini Spend @ 100% Quota ---');
  console.table(
    summary.projectedTierSpend.map((t) => ({
      Tier: `${t.name} ($${t.monthlyPriceUsd}/mo)`,
      'Monthly Scans': t.monthlyScans.toLocaleString('en-US'),
      'Max Gemini Spend': `$${t.projectedMaxSpendUsd.toFixed(2)}`,
      'Gross Margin': `${t.grossMarginPct}%`,
    })),
  );
}

main().catch((err) => {
  console.error('[summarize-scan-costs] failed:', err);
  process.exit(1);
});
