import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  analyzeCardCropsWithGemini,
  type GeminiPassInvoker,
} from '@/src/lib/gemini/server';
import {
  estimateGeminiCostUsd,
  type ScanTelemetryEvent,
} from '@/src/lib/gemini/telemetry';
import {
  formatBenchmarkScorecard,
  formatCompareDeltaLine,
  parseBenchmarkCliArgs,
  scoreBenchmarkRun,
  type BenchmarkCardOutcome,
  type BenchmarkCliOptions,
  type BenchmarkManifest,
  type BenchmarkManifestEntry,
  type BenchmarkScorecard,
} from '@/src/lib/scanning/benchmarkScoring';
import {
  evaluateCatalogCrossCheck,
  findCandidatePrintingsByName,
  verifyCardAgainstCatalog,
} from '@/src/lib/scanning/catalogVerifier';
import type {ValidatedCropInput} from '@/src/lib/scanning/requestValidation';
import {
  computeRoiPixelRects,
  getRoiCropRegions,
  isSportsFrontOnlyGame,
  resolveRoiProfileKey,
} from '@/src/lib/scanning/roiProfiles';

function inferMimeType(filePath: string): 'image/webp' | 'image/jpeg' | 'image/png' {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.webp') return 'image/webp';
  if (ext === '.png') return 'image/png';
  return 'image/jpeg';
}

async function loadImageAsCrop(
  filePath: string,
  region: ValidatedCropInput['region'],
): Promise<ValidatedCropInput> {
  const buf = await fs.readFile(filePath);
  return {
    region,
    mimeType: inferMimeType(filePath),
    base64Data: buf.toString('base64'),
    byteLength: buf.byteLength,
  };
}

export async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));

  await Promise.all(
    Array.from({length: limit}, async () => {
      while (true) {
        const idx = cursor;
        cursor += 1;
        if (idx >= items.length) break;
        results[idx] = await worker(items[idx]);
      }
    }),
  );
  return results;
}

export function filterManifestEntries(
  entries: BenchmarkManifestEntry[],
  opts: Pick<BenchmarkCliOptions, 'gameFilter' | 'tagFilter' | 'limit'>,
): BenchmarkManifestEntry[] {
  let filtered = entries;
  if (opts.gameFilter) {
    const targetGame = resolveRoiProfileKey(opts.gameFilter);
    filtered = filtered.filter(
      (e) => resolveRoiProfileKey(e.expected.game) === targetGame,
    );
  }
  if (opts.tagFilter) {
    const tagLower = opts.tagFilter.toLowerCase();
    filtered = filtered.filter((e) =>
      (e.tags ?? []).some((t) => t.toLowerCase() === tagLower),
    );
  }
  if (opts.limit !== null && opts.limit > 0) {
    filtered = filtered.slice(0, opts.limit);
  }
  return filtered;
}

export interface ExecuteBenchmarkResult {
  dryRun: boolean;
  validatedCount: number;
  missingFiles: string[];
  pass1Only?: BenchmarkScorecard;
  escalation?: BenchmarkScorecard;
}

export async function executeBenchmark(
  opts: BenchmarkCliOptions,
  deps?: {
    invokeGeminiPass?: GeminiPassInvoker;
  },
): Promise<ExecuteBenchmarkResult> {
  const manifestPath = path.resolve(opts.manifest);
  const manifestDir = path.dirname(manifestPath);
  const rawManifest = await fs.readFile(manifestPath, 'utf8');
  const parsed = JSON.parse(rawManifest) as BenchmarkManifest | BenchmarkManifestEntry[];
  const allEntries = Array.isArray(parsed) ? parsed : (parsed.cards ?? []);
  const entries = filterManifestEntries(allEntries, opts);

  const missingFiles: string[] = [];
  for (const entry of entries) {
    const frontPath = path.resolve(manifestDir, entry.image);
    try {
      await fs.access(frontPath);
    } catch {
      missingFiles.push(entry.image);
    }
    if (entry.backImage) {
      const backPath = path.resolve(manifestDir, entry.backImage);
      try {
        await fs.access(backPath);
      } catch {
        missingFiles.push(entry.backImage);
      }
    }
    // Validate ROI crop profile & pixel bounds
    const roiRegions = getRoiCropRegions(entry.expected.game, 'escalation');
    const rects = computeRoiPixelRects(1024, 1434, entry.expected.game, 'escalation');
    if (roiRegions.length === 0 || rects.length === 0) {
      throw new Error(`No ROI crop regions resolved for ${entry.id} (${entry.expected.game})`);
    }
  }

  if (!opts.live) {
    console.info(
      `[DeckLedger:Benchmark] DRY-RUN (pass --live to call Gemini Vision). Validated ${entries.length} cards from ${opts.manifest}. Missing image files: ${missingFiles.length}. enhanceCodeStrip=${opts.enhanceCodeStrip}`,
    );
    return {
      dryRun: true,
      validatedCount: entries.length,
      missingFiles,
    };
  }

  if (missingFiles.length > 0) {
    throw new Error(
      `Missing ${missingFiles.length} fixture image(s): ${missingFiles.join(', ')}`,
    );
  }

  const runSingleMode = async (
    allowEscalation: boolean,
  ): Promise<BenchmarkScorecard> => {
    const telemetryEvents: ScanTelemetryEvent[] = [];
    const origInfo = console.info;
    console.info = (...args: unknown[]) => {
      if (args[0] === '[DeckLedger:ScanTelemetry]' && args[1] && typeof args[1] === 'object') {
        telemetryEvents.push(args[1] as ScanTelemetryEvent);
        return;
      }
      origInfo(...args);
    };

    try {
      const outcomes = await runWithConcurrency(
        entries,
        opts.concurrency,
        async (entry): Promise<BenchmarkCardOutcome> => {
          const startedAt = Date.now();
          try {
            const frontCrop = await loadImageAsCrop(
              path.resolve(manifestDir, entry.image),
              'full',
            );
            const backCrop = entry.backImage
              ? await loadImageAsCrop(
                  path.resolve(manifestDir, entry.backImage),
                  'back',
                )
              : undefined;

            const result = await analyzeCardCropsWithGemini({
              crops: [frontCrop],
              backImage: backCrop,
              useSingleCropPass1: !backCrop,
              escalationCropsResolver: allowEscalation
                ? ({roiRegions}) =>
                    roiRegions.map((r) => ({
                      region: r.regionKey,
                      mimeType: frontCrop.mimeType,
                      base64Data: frontCrop.base64Data,
                      byteLength: frontCrop.byteLength,
                    }))
                : undefined,
              invokeGeminiPass: allowEscalation
                ? deps?.invokeGeminiPass
                : async (req) => {
                    if (req.pass === 'pass2') {
                      throw new Error('pass1_only mode skipped pass2');
                    }
                    if (!deps?.invokeGeminiPass) {
                      return (await analyzeCardCropsWithGemini({crops: req.crops})) as never;
                    }
                    return deps.invokeGeminiPass(req);
                  },
            });

            const catalogVerification = await verifyCardAgainstCatalog({
              game: result.game,
              setCode: result.setCode,
              collectorNumber: result.collectorNumber,
              cardName: result.cardName,
              setName: result.setName,
              rarity: result.rarity,
              language: result.language,
            });
            const candidatePrintings =
              !catalogVerification.matched && result.cardName
                ? await findCandidatePrintingsByName({
                    game: result.game,
                    cardName: result.cardName,
                    limit: 6,
                  })
                : [];
            const crossCheck = evaluateCatalogCrossCheck({
              cardName: result.cardName,
              setCode: result.setCode,
              collectorNumber: result.collectorNumber,
              confidence: result.confidence,
              needsFinishReview: result.needsFinishReview,
              hasMarketQuote: Boolean(result.marketPrice && result.marketPrice > 0),
              catalogVerification,
              candidatePrintings,
              aiDiagnosticReason: result.diagnosticReason,
            });

            const escalated = result.scanMeta?.modelUsed === 'pass1+pass2';
            const inputTokens = result.scanMeta?.inputTokens ?? 0;
            const outputTokens = result.scanMeta?.outputTokens ?? 0;
            const costUsd = estimateGeminiCostUsd({
              model:
                result.scanMeta?.pass2Model ??
                result.scanMeta?.pass1Model ??
                'gemini-3.1-flash-lite',
              promptTokens: inputTokens,
              candidateTokens: outputTokens,
            });

            return {
              id: entry.id,
              tags: entry.tags ?? [],
              expected: entry.expected,
              actual: {
                game: result.game,
                name: result.cardName,
                setCode: result.setCode,
                collectorNumber: result.collectorNumber,
                finish: result.finish,
              },
              status: crossCheck.status,
              passes: escalated ? 2 : 1,
              escalated,
              latencyMs: result.scanMeta?.latencyMs ?? Date.now() - startedAt,
              costUsd,
              promptTokens: inputTokens,
              candidateTokens: outputTokens,
              diagnosticReason: crossCheck.diagnosticReason,
              frontOnlySports:
                isSportsFrontOnlyGame(entry.expected.game) && !entry.backImage,
            };
          } catch (err) {
            return {
              id: entry.id,
              tags: entry.tags ?? [],
              expected: entry.expected,
              actual: {
                game: null,
                name: null,
                setCode: null,
                collectorNumber: null,
                finish: null,
              },
              status: 'failed',
              passes: 1,
              escalated: false,
              latencyMs: Date.now() - startedAt,
              costUsd: 0,
              promptTokens: 0,
              candidateTokens: 0,
              diagnosticReason: err instanceof Error ? err.message : String(err),
              frontOnlySports:
                isSportsFrontOnlyGame(entry.expected.game) && !entry.backImage,
            };
          }
        },
      );

      return scoreBenchmarkRun(outcomes, telemetryEvents);
    } finally {
      console.info = origInfo;
    }
  };

  let pass1Only: BenchmarkScorecard | undefined;
  let escalation: BenchmarkScorecard | undefined;

  if (opts.mode === 'pass1_only' || opts.mode === 'compare') {
    pass1Only = await runSingleMode(false);
    console.log(formatBenchmarkScorecard(pass1Only, 'Pass 1 Only'));
  }
  if (opts.mode === 'escalation' || opts.mode === 'compare') {
    escalation = await runSingleMode(true);
    console.log(formatBenchmarkScorecard(escalation, 'Pass 1 + ROI Escalation'));
  }
  if (pass1Only && escalation) {
    console.log(`\n${formatCompareDeltaLine(pass1Only, escalation)}`);
  }

  if (opts.out) {
    const outPath = path.resolve(opts.out);
    await fs.mkdir(path.dirname(outPath), {recursive: true});
    const payload = {
      generatedAt: new Date().toISOString(),
      options: opts,
      pass1Only,
      escalation,
    };
    await fs.writeFile(outPath, JSON.stringify(payload, null, 2), 'utf8');
    console.log(`\nSaved benchmark report to ${outPath}`);
  }

  return {
    dryRun: false,
    validatedCount: entries.length,
    missingFiles,
    pass1Only,
    escalation,
  };
}

const isCliEntry =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('benchmark-scans.ts');

if (isCliEntry) {
  const opts = parseBenchmarkCliArgs(process.argv.slice(2));
  executeBenchmark(opts).catch((err) => {
    console.error('[DeckLedger:Benchmark] Failed:', err);
    process.exitCode = 1;
  });
}
