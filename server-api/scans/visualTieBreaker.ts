import {normalizeFinish, type NormalizedFinish} from '@/src/lib/scanning/foil-detection';
import type {
  CandidatePrinting,
  GeminiCardScanResult,
} from '@/src/lib/scanning/classification';
import type {ValidatedCropInput} from '@/src/lib/scanning/requestValidation';
import {acquireGeminiConcurrencySlot} from '@/src/lib/gemini/concurrency';
import {estimateGeminiCostUsd, logScanTelemetry} from '@/src/lib/gemini/telemetry';

export const VISUAL_TIEBREAKER_TRIGGER_CONFIDENCE = 0.9;
export const VISUAL_TIEBREAKER_ACCEPT_CONFIDENCE = 0.75;
export const VISUAL_TIEBREAKER_MAX_CANDIDATES = 4;
export const VISUAL_TIEBREAKER_IMAGE_TIMEOUT_MS = 2_500;
export const VISUAL_TIEBREAKER_MAX_IMAGE_BYTES = 500 * 1024;
export const VISUAL_TIEBREAKER_CACHE_MAX_ENTRIES = 200;
export const VISUAL_TIEBREAKER_CACHE_TTL_MS = 15 * 60 * 1000;
const VISUAL_TIEBREAKER_GEMINI_TIMEOUT_MS = 10_000;

export interface VisualTieBreakerPass1Like {
  cardName?: string | null;
  confidence?: number | null;
  needsReview?: boolean | null;
  needsFinishReview?: boolean | null;
  verificationMethod?: string | null;
  diagnosticReason?: string | null;
  game?: string | null;
  setName?: string | null;
  setCode?: string | null;
  collectorNumber?: string | null;
  language?: string | null;
}

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = nums;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (nums[2] === 0 || nums[2] === 2)) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && nums[2] === 100) ||
    (a === 203 && b === 0 && nums[2] === 113) ||
    a >= 224
  );
}

function isPrivateHostname(rawHostname: string): boolean {
  const host = rawHostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    return true;
  }
  if (host.includes(':')) {
    return (
      host === '::' ||
      host === '::1' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80') ||
      host.startsWith('fec0') ||
      host.startsWith('ff') ||
      host.includes('::ffff:127.') ||
      host.includes('::ffff:10.') ||
      host.includes('::ffff:192.168.') ||
      host.includes('::ffff:169.254.')
    );
  }
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ? isPrivateIpv4(host) : false;
}

export function isUsableHttpsImageUrl(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (isPrivateHostname(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * TCGplayer CDN URLs can be requested at a small thumbnail size first.
 * If the small size 404s, the fetcher falls back to the stored URL.
 */
export function getReferenceThumbnailUrls(rawUrl: string): string[] {
  if (!isUsableHttpsImageUrl(rawUrl)) return [];
  try {
    const parsed = new URL(rawUrl.trim());
    if (
      parsed.hostname.toLowerCase() === 'tcgplayer-cdn.tcgplayer.com' &&
      /\/product\/\d+_in_(?:1000x1000|400x400)\.jpg$/i.test(parsed.pathname)
    ) {
      const small = parsed.pathname.replace(/_(?:1000x1000|400x400)\.jpg$/i, '_200w.jpg');
      const medium = parsed.pathname.replace(/_(?:1000x1000|400x400)\.jpg$/i, '_400w.jpg');
      const smallUrl = new URL(parsed.toString());
      smallUrl.pathname = small;
      const mediumUrl = new URL(parsed.toString());
      mediumUrl.pathname = medium;
      const urls = [smallUrl.toString(), mediumUrl.toString(), parsed.toString()];
      return Array.from(new Set(urls));
    }
    return [parsed.toString()];
  } catch {
    return [];
  }
}

export function rewriteTcgplayerThumbnailUrl(rawUrl: string): string {
  return getReferenceThumbnailUrls(rawUrl)[0] ?? rawUrl;
}

function normalizeToken(raw: string | null | undefined): string {
  return (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function collectorNumerator(raw: string | null | undefined): string {
  const value = (raw ?? '').trim().replace(/^#/, '');
  const numerator = value.split('/')[0] ?? value;
  return numerator.replace(/^0+(?=\d)/, '').toUpperCase();
}

function candidateImageIsUsable(candidate: CandidatePrinting): boolean {
  return isUsableHttpsImageUrl(candidate.imageUrl);
}

function candidateMatchesExtractedPrinting(
  pass1: VisualTieBreakerPass1Like,
  candidate: CandidatePrinting,
): boolean {
  const pass1SetCode = normalizeToken(pass1.setCode);
  const candSetCode = normalizeToken(candidate.setCode);
  const pass1SetName = normalizeToken(pass1.setName);
  const candSetName = normalizeToken(candidate.setName);
  const pass1Number = collectorNumerator(pass1.collectorNumber);
  const candNumber = collectorNumerator(candidate.collectorNumber);
  const pass1Lang = normalizeToken(pass1.language);
  const candLang = normalizeToken(candidate.language || 'EN');

  const setMatches =
    (Boolean(pass1SetCode) && pass1SetCode === candSetCode) ||
    (Boolean(pass1SetName) &&
      Boolean(candSetName) &&
      (pass1SetName === candSetName ||
        pass1SetName.includes(candSetName) ||
        candSetName.includes(pass1SetName)));
  const numberMatches =
    Boolean(pass1Number) && Boolean(candNumber) && pass1Number === candNumber;
  const languageMatches =
    !pass1Lang || pass1Lang === 'unknown' || pass1Lang === candLang;
  return setMatches && numberMatches && languageMatches;
}

/**
 * Pure trigger gate. No network calls.
 *
 * Runs only when at least one usable HTTPS reference image exists, and at least
 * two candidates exist (or one candidate when Pass 1 confidence is low).
 */
export function shouldRunVisualTieBreaker(
  pass1Result: VisualTieBreakerPass1Like | null | undefined,
  candidates: CandidatePrinting[] | null | undefined,
): boolean {
  if (!pass1Result || !candidates || candidates.length === 0) return false;
  const usableCandidates = candidates.filter(candidateImageIsUsable);
  if (usableCandidates.length < 1) return false;

  const confidence =
    typeof pass1Result.confidence === 'number' && Number.isFinite(pass1Result.confidence)
      ? pass1Result.confidence > 1
        ? pass1Result.confidence / 100
        : pass1Result.confidence
      : 0;
  const lowConfidence = confidence < VISUAL_TIEBREAKER_TRIGGER_CONFIDENCE;
  const flaggedNeedsReview =
    pass1Result.needsReview === true ||
    pass1Result.needsFinishReview === true ||
    pass1Result.verificationMethod === 'needs_review' ||
    /needs review/i.test(pass1Result.diagnosticReason ?? '');

  // Fast skip: a single high-confidence exact candidate never triggers visual work.
  if (usableCandidates.length === 1) {
    if (!lowConfidence && !flaggedNeedsReview) return false;
    if (
      confidence >= VISUAL_TIEBREAKER_TRIGGER_CONFIDENCE &&
      candidateMatchesExtractedPrinting(pass1Result, usableCandidates[0])
    ) {
      return false;
    }
  }

  const multiplePlausible = usableCandidates.length >= 2;
  const topCandidate = usableCandidates[0];
  const mismatch =
    Boolean(pass1Result.setName?.trim() || pass1Result.setCode?.trim() || pass1Result.collectorNumber?.trim()) &&
    !candidateMatchesExtractedPrinting(pass1Result, topCandidate);

  if (multiplePlausible || lowConfidence || flaggedNeedsReview || mismatch) {
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Bounded in-memory LRU cache for fetched reference thumbnails
// ---------------------------------------------------------------------------

interface ThumbnailCacheEntry {
  mimeType: string;
  base64Data: string;
  byteLength: number;
  expiresAt: number;
}

const thumbnailCache = new Map<string, ThumbnailCacheEntry>();

function cacheGet(url: string): ThumbnailCacheEntry | null {
  const hit = thumbnailCache.get(url);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    thumbnailCache.delete(url);
    return null;
  }
  thumbnailCache.delete(url);
  thumbnailCache.set(url, hit);
  return hit;
}

function cacheSet(url: string, entry: Omit<ThumbnailCacheEntry, 'expiresAt'>): void {
  if (thumbnailCache.has(url)) {
    thumbnailCache.delete(url);
  }
  thumbnailCache.set(url, {
    ...entry,
    expiresAt: Date.now() + VISUAL_TIEBREAKER_CACHE_TTL_MS,
  });
  while (thumbnailCache.size > VISUAL_TIEBREAKER_CACHE_MAX_ENTRIES) {
    const oldest = thumbnailCache.keys().next().value;
    if (oldest === undefined) break;
    thumbnailCache.delete(oldest);
  }
}

export function clearVisualThumbnailCache(): void {
  thumbnailCache.clear();
}

interface LoadedThumbnail {
  candidateIndex: number;
  candidateId: string;
  label: string;
  mimeType: string;
  base64Data: string;
  byteLength: number;
  requestedUrl: string;
  sourceUrl: string;
}

async function readResponseBytesWithLimit(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const contentLength = response.headers?.get?.('content-length');
  if (contentLength && Number(contentLength) > maxBytes) {
    try {
      await response.body?.cancel?.();
    } catch {
      // ignore
    }
    return null;
  }
  const body = response.body as
    | (ReadableStream<Uint8Array> & {getReader?: () => ReadableStreamDefaultReader<Uint8Array>})
    | null
    | undefined;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
          return null;
        }
        chunks.push(value);
      }
    } finally {
      try {
        reader.releaseLock?.();
      } catch {
        // ignore
      }
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }
  const buffer = new Uint8Array(await response.arrayBuffer());
  if (buffer.byteLength > maxBytes) return null;
  return buffer;
}

async function fetchOneCandidateThumbnail(params: {
  candidate: CandidatePrinting;
  index: number;
  candidateId: string;
  label: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<LoadedThumbnail | null> {
  if (!isUsableHttpsImageUrl(params.candidate.imageUrl)) return null;
  const storedUrl = params.candidate.imageUrl!.trim();
  const urls = getReferenceThumbnailUrls(storedUrl);
  if (urls.length === 0) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  try {
    for (let i = 0; i < urls.length; i += 1) {
      if (controller.signal.aborted) return null;
      const url = urls[i];
      const cached = cacheGet(url);
      if (cached) {
        return {
          candidateIndex: params.index,
          candidateId: params.candidateId,
          label: params.label,
          mimeType: cached.mimeType,
          base64Data: cached.base64Data,
          byteLength: cached.byteLength,
          requestedUrl: url,
          sourceUrl: storedUrl,
        };
      }
      let response: Response;
      try {
        response = await params.fetchImpl(url, {
          method: 'GET',
          signal: controller.signal,
          headers: {Accept: 'image/*'},
          redirect: 'follow',
        });
      } catch {
        return null;
      }
      if (!response.ok) {
        // Fallback to next size / stored URL only on 404.
        if (response.status === 404 && i < urls.length - 1) continue;
        return null;
      }
      const contentType = (response.headers?.get?.('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (contentType && !contentType.startsWith('image/')) return null;
      if (contentType && contentType.includes('svg')) return null;
      const mimeType = contentType || 'image/jpeg';
      let bytes: Uint8Array | null;
      try {
        bytes = await readResponseBytesWithLimit(
          response,
          VISUAL_TIEBREAKER_MAX_IMAGE_BYTES,
        );
      } catch {
        return null;
      }
      if (!bytes || bytes.byteLength === 0) return null;
      const base64Data = Buffer.from(bytes).toString('base64');
      cacheSet(url, {mimeType, base64Data, byteLength: bytes.byteLength});
      return {
        candidateIndex: params.index,
        candidateId: params.candidateId,
        label: params.label,
        mimeType,
        base64Data,
        byteLength: bytes.byteLength,
        requestedUrl: url,
        sourceUrl: storedUrl,
      };
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function getCandidateReferenceId(candidate: CandidatePrinting): string {
  const explicit = candidate.catalogId?.trim();
  if (explicit) return explicit;
  return [
    candidate.setCode || 'SET',
    candidate.collectorNumber || 'NUM',
    candidate.rarity || 'RARITY',
    candidate.finish || 'FINISH',
  ].join(':');
}

export async function fetchReferenceThumbnails(params: {
  candidates: CandidatePrinting[];
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxCandidates?: number;
}): Promise<LoadedThumbnail[]> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const timeoutMs = params.timeoutMs ?? VISUAL_TIEBREAKER_IMAGE_TIMEOUT_MS;
  const maxCandidates = Math.min(
    VISUAL_TIEBREAKER_MAX_CANDIDATES,
    params.maxCandidates ?? VISUAL_TIEBREAKER_MAX_CANDIDATES,
  );
  const eligible = params.candidates
    .filter(candidateImageIsUsable)
    .slice(0, maxCandidates);
  if (eligible.length === 0) return [];

  const seenIds = new Set<string>();
  const labels = ['A', 'B', 'C', 'D'];
  const jobs = eligible.map((candidate, index) => {
    let candidateId = getCandidateReferenceId(candidate);
    if (seenIds.has(candidateId)) candidateId = `${candidateId}#${index + 1}`;
    seenIds.add(candidateId);
    return fetchOneCandidateThumbnail({
      candidate,
      index,
      candidateId,
      label: `Candidate ${labels[index] ?? String(index + 1)}`,
      fetchImpl,
      timeoutMs,
    });
  });
  const settled = await Promise.allSettled(jobs);
  const loaded: LoadedThumbnail[] = [];
  for (const result of settled) {
    if (result.status === 'fulfilled' && result.value) {
      loaded.push(result.value);
    }
  }
  return loaded.sort((a, b) => a.candidateIndex - b.candidateIndex);
}

// ---------------------------------------------------------------------------
// Gemini visual comparison
// ---------------------------------------------------------------------------

export interface VisualTieBreakerRawResult {
  selectedCandidateId: string | null;
  confidence: number;
  languageMatches: boolean;
  visualReasoning: string;
  observedFinish: string | null;
}

export interface VisualTieBreakerInvokeRequest {
  model: string;
  systemInstruction: string;
  userPrompt: string;
  schema: Record<string, unknown>;
  scanImage: {mimeType: string; base64Data: string};
  candidates: Array<{
    label: string;
    id: string;
    metadata: {
      id: string;
      name: string;
      set_name: string;
      card_number: string;
      rarity: string | null;
      language: string;
    };
    mimeType: string;
    base64Data: string;
  }>;
  timeoutMs: number;
}

export type VisualTieBreakerInvoker = (
  req: VisualTieBreakerInvokeRequest,
) => Promise<{
  rawJson: VisualTieBreakerRawResult | null;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
    input_tokens?: number;
    output_tokens?: number;
    total_input_tokens?: number;
    total_output_tokens?: number;
  } | null;
  error?: string | null;
}>;

export const VISUAL_TIEBREAKER_SYSTEM_INSTRUCTION = [
  'You are a strict trading card visual comparison verifier for DeckLedger.',
  'Image 1 is the merchant scanned card. Images 2..N are labeled catalog reference candidates.',
  'Compare artwork, framing/border, set symbol, collector number, and printed card language between Image 1 and each labeled candidate.',
  'Focus on exact artwork pose and layout, border/frame design, set symbol, printed collector number, and printed language text.',
  'STRICT NONE ESCAPE HATCH: Return selectedCandidateId: null if none of the candidates match the artwork/printing OR if the printed language on Image 1 differs from the candidate printed language.',
  'Never guess a candidate just because the name is similar. If uncertain, return null.',
  'Return one JSON object only, matching the schema exactly.',
].join('\n');

export const VISUAL_TIEBREAKER_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    selectedCandidateId: {type: ['string', 'null']},
    confidence: {type: 'number'},
    languageMatches: {type: 'boolean'},
    visualReasoning: {type: 'string'},
    observedFinish: {type: ['string', 'null']},
  },
  required: [
    'selectedCandidateId',
    'confidence',
    'languageMatches',
    'visualReasoning',
    'observedFinish',
  ],
};

function normalizeConfidence(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const normalized = n > 1 ? n / 100 : n;
  return Math.max(0, Math.min(1, Number(normalized.toFixed(4))));
}

function defaultModel(): string {
  return (
    process.env.GEMINI_MODEL_VISUAL_TIEBREAKER?.trim() ||
    process.env.GEMINI_MODEL_PASS2?.trim() ||
    'gemini-3-flash-preview'
  );
}

function buildUserPrompt(params: {
  pass1: VisualTieBreakerPass1Like;
  candidates: Array<{
    label: string;
    metadata: {
      id: string;
      name: string;
      set_name: string;
      card_number: string;
      rarity: string | null;
      language: string;
    };
  }>;
}): string {
  const lines = [
    'Pass 1 extracted fields:',
    `- game: ${params.pass1.game ?? 'Unknown'}`,
    `- name: ${params.pass1.cardName ?? 'Unknown'}`,
    `- set_name: ${params.pass1.setName ?? 'Unknown'}`,
    `- set_code: ${params.pass1.setCode ?? 'Unknown'}`,
    `- card_number: ${params.pass1.collectorNumber ?? 'Unknown'}`,
    `- language: ${params.pass1.language ?? 'Unknown'}`,
    `- confidence: ${params.pass1.confidence ?? 'Unknown'}`,
    '',
    'Image 1: Merchant scanned card.',
    'Catalog candidate metadata:',
  ];
  for (const candidate of params.candidates) {
    lines.push(
      `- ${candidate.label}: ${JSON.stringify(candidate.metadata)}`,
    );
  }
  lines.push(
    '',
    'Compare Image 1 with each labeled candidate image. Return selectedCandidateId as the matching candidate id, or null if none match or the printed language differs.',
  );
  return lines.join('\n');
}

function extractUsage(usage: {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  input_tokens?: number;
  output_tokens?: number;
  total_input_tokens?: number;
  total_output_tokens?: number;
} | null | undefined): {inputTokens: number; outputTokens: number; thoughtsTokens: number} {
  if (!usage) return {inputTokens: 0, outputTokens: 0, thoughtsTokens: 0};
  const input = Number(usage.promptTokenCount ?? usage.input_tokens ?? usage.total_input_tokens ?? 0) || 0;
  const output = Number(usage.candidatesTokenCount ?? usage.output_tokens ?? usage.total_output_tokens ?? 0) || 0;
  const thoughts = Number(usage.thoughtsTokenCount ?? 0) || 0;
  return {inputTokens: input, outputTokens: output, thoughtsTokens: thoughts};
}

async function defaultInvokeComparison(
  req: VisualTieBreakerInvokeRequest,
): Promise<Awaited<ReturnType<VisualTieBreakerInvoker>>> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {rawJson: null, error: 'GEMINI_API_KEY is not configured.'};
  }
  const release = await acquireGeminiConcurrencySlot();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs);
  try {
    const {GoogleGenAI} = await import('@google/genai');
    const ai = new GoogleGenAI({apiKey});
    const parts: Array<Record<string, unknown>> = [
      {text: req.userPrompt},
      {text: 'Image 1: Merchant scanned card'},
      {inlineData: {mimeType: req.scanImage.mimeType, data: req.scanImage.base64Data}},
    ];
    for (const candidate of req.candidates) {
      parts.push({text: `${candidate.label}: ${JSON.stringify(candidate.metadata)}`});
      parts.push({
        inlineData: {mimeType: candidate.mimeType, data: candidate.base64Data},
      });
    }
    const response = await ai.models.generateContent({
      model: req.model,
      contents: [{role: 'user', parts}],
      config: {
        systemInstruction: req.systemInstruction,
        temperature: 0,
        responseMimeType: 'application/json',
        responseJsonSchema: req.schema,
        abortSignal: controller.signal,
      },
    });
    const rawText = response.text?.trim() ?? '';
    if (!rawText) return {rawJson: null, error: 'Empty visual tie-breaker response.'};
    const parsed = JSON.parse(rawText) as Partial<VisualTieBreakerRawResult>;
    return {
      rawJson: {
        selectedCandidateId:
          typeof parsed.selectedCandidateId === 'string' &&
          parsed.selectedCandidateId.trim().length > 0
            ? parsed.selectedCandidateId.trim()
            : null,
        confidence: normalizeConfidence(parsed.confidence),
        languageMatches: parsed.languageMatches === true,
        visualReasoning:
          typeof parsed.visualReasoning === 'string' ? parsed.visualReasoning : '',
        observedFinish:
          typeof parsed.observedFinish === 'string' && parsed.observedFinish.trim()
            ? parsed.observedFinish.trim()
            : null,
      },
      usageMetadata: response.usageMetadata as Awaited<
        ReturnType<VisualTieBreakerInvoker>
      >['usageMetadata'],
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {rawJson: null, error: message};
  } finally {
    clearTimeout(timer);
    release();
  }
}

export interface VisualTieBreakerOutcome {
  used: boolean;
  reason: string | null;
  selectedCandidate: CandidatePrinting | null;
  selectedCandidateId: string | null;
  confidence: number;
  languageMatches: boolean | null;
  visualReasoning: string | null;
  observedFinish: NormalizedFinish | null;
  candidateIds: string[];
}

export interface RunVisualTieBreakerParams {
  pass1: GeminiCardScanResult;
  candidates: CandidatePrinting[];
  scanCrops?: ValidatedCropInput[];
  scanImage?: {mimeType: string; base64Data: string};
  fetchImpl?: typeof fetch;
  invokeComparison?: VisualTieBreakerInvoker;
  model?: string;
  timeoutMs?: number;
  scanId?: string;
  route?: string;
  scanItemId?: string;
}

function pickScanImage(params: RunVisualTieBreakerParams): {mimeType: string; base64Data: string} | null {
  if (params.scanImage?.base64Data) return params.scanImage;
  const crops = params.scanCrops ?? [];
  if (crops.length === 0) return null;
  const preferred =
    crops.find((c) => c.region === 'composite') ??
    crops.find((c) => c.region === 'full') ??
    crops[0];
  return preferred
    ? {mimeType: preferred.mimeType, base64Data: preferred.base64Data}
    : null;
}

function buildSkipOutcome(reason: string | null): VisualTieBreakerOutcome {
  return {
    used: false,
    reason,
    selectedCandidate: null,
    selectedCandidateId: null,
    confidence: 0,
    languageMatches: null,
    visualReasoning: null,
    observedFinish: null,
    candidateIds: [],
  };
}

/**
 * Level 1 visual tie-breaker. Never throws: failures keep Pass 1 untouched.
 */
export async function runVisualTieBreaker(
  params: RunVisualTieBreakerParams,
): Promise<VisualTieBreakerOutcome> {
  if (!shouldRunVisualTieBreaker(params.pass1, params.candidates)) {
    return buildSkipOutcome(null);
  }
  const scanImage = pickScanImage(params);
  if (!scanImage) return buildSkipOutcome('no_scan_image');

  const fetchImpl = params.fetchImpl ?? fetch;
  const runner =
    params.invokeComparison ??
    (process.env.GEMINI_API_KEY?.trim() ? defaultInvokeComparison : null);
  if (!runner) return buildSkipOutcome('no_gemini_key');

  let thumbnails: LoadedThumbnail[] = [];
  try {
    thumbnails = await fetchReferenceThumbnails({
      candidates: params.candidates,
      fetchImpl,
    });
  } catch {
    thumbnails = [];
  }
  if (thumbnails.length < 1) {
    return buildSkipOutcome('no_reference_images');
  }

  const byId = new Map<number, CandidatePrinting>();
  const usableCandidates = params.candidates
    .filter(candidateImageIsUsable)
    .slice(0, VISUAL_TIEBREAKER_MAX_CANDIDATES);
  usableCandidates.forEach((candidate, index) => byId.set(index, candidate));

  const candidateRefs = thumbnails.map((thumb) => {
    const candidate = byId.get(thumb.candidateIndex)!;
    return {
      label: thumb.label,
      id: thumb.candidateId,
      metadata: {
        id: thumb.candidateId,
        name: candidate.cardName,
        set_name: candidate.setName,
        card_number: candidate.collectorNumber,
        rarity: candidate.rarity,
        language: candidate.language || 'EN',
      },
      mimeType: thumb.mimeType,
      base64Data: thumb.base64Data,
    };
  });
  const candidateIds = candidateRefs.map((c) => c.id);
  const model = params.model?.trim() || defaultModel();
  const timeoutMs = params.timeoutMs ?? VISUAL_TIEBREAKER_GEMINI_TIMEOUT_MS;
  const userPrompt = buildUserPrompt({
    pass1: params.pass1,
    candidates: candidateRefs,
  });

  const startedAt = Date.now();
  let response: Awaited<ReturnType<VisualTieBreakerInvoker>>;
  try {
    response = await runner({
      model,
      systemInstruction: VISUAL_TIEBREAKER_SYSTEM_INSTRUCTION,
      userPrompt,
      schema: VISUAL_TIEBREAKER_JSON_SCHEMA,
      scanImage,
      candidates: candidateRefs,
      timeoutMs,
    });
  } catch (err) {
    response = {
      rawJson: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const latencyMs = Math.max(0, Date.now() - startedAt);
  if (!response) {
    response = {rawJson: null, error: 'Empty visual tie-breaker response.'};
  }
  const usage = extractUsage(response.usageMetadata);
  const estimatedCostUsd = estimateGeminiCostUsd({
    model,
    promptTokens: usage.inputTokens,
    candidateTokens: usage.outputTokens,
    thoughtsTokens: usage.thoughtsTokens,
  });

  if (response.rawJson) {
    logScanTelemetry({
      stage: 'visual_tiebreaker',
      passRole: 'visual_tiebreaker',
      scanId: params.scanId,
      model,
      pass1Model: model,
      pass2Model: null,
      promptTokens: usage.inputTokens,
      candidateTokens: usage.outputTokens,
      thoughtsTokens: usage.thoughtsTokens,
      totalTokens: usage.inputTokens + usage.outputTokens + usage.thoughtsTokens,
      mediaResolution: 'visual_tiebreaker',
      latencyMs,
      estimatedCostUsd,
      catalogMatched: false,
    });
  }

  if (!response.rawJson) {
    console.warn('[DeckLedger:VisualTieBreaker] skipped', {
      route: params.route,
      scanItemId: params.scanItemId ?? null,
      reason: response.error ?? 'invalid_response',
    });
    return {
      ...buildSkipOutcome('visual_tiebreaker_error'),
      used: true,
      candidateIds,
    };
  }

  const raw = response.rawJson;
  const normalizedConfidence = normalizeConfidence(raw.confidence);
  const languageMatches = raw.languageMatches === true;
  const observedFinish = raw.observedFinish
    ? normalizeFinish(raw.observedFinish)
    : null;

  if (!languageMatches) {
    return {
      used: true,
      reason: 'language_mismatch',
      selectedCandidate: null,
      selectedCandidateId: raw.selectedCandidateId ?? null,
      confidence: normalizedConfidence,
      languageMatches: false,
      visualReasoning: raw.visualReasoning || null,
      observedFinish,
      candidateIds,
    };
  }

  const selectedIndex = candidateRefs.findIndex(
    (ref) => ref.id.toLowerCase() === (raw.selectedCandidateId ?? '').trim().toLowerCase(),
  );
  if (
    raw.selectedCandidateId === null ||
    selectedIndex < 0 ||
    normalizedConfidence < VISUAL_TIEBREAKER_ACCEPT_CONFIDENCE
  ) {
    return {
      used: true,
      reason: 'visual_tiebreaker_no_match',
      selectedCandidate: null,
      selectedCandidateId: raw.selectedCandidateId ?? null,
      confidence: normalizedConfidence,
      languageMatches: true,
      visualReasoning: raw.visualReasoning || null,
      observedFinish,
      candidateIds,
    };
  }

  const selected = byId.get(thumbnails[selectedIndex].candidateIndex) ?? null;
  if (!selected) {
    return {
      used: true,
      reason: 'visual_tiebreaker_no_match',
      selectedCandidate: null,
      selectedCandidateId: raw.selectedCandidateId,
      confidence: normalizedConfidence,
      languageMatches: true,
      visualReasoning: raw.visualReasoning || null,
      observedFinish,
      candidateIds,
    };
  }

  // Strict language guard: never let a JP scan adopt an EN catalog record.
  const pass1Lang = (params.pass1.language ?? '').trim().toUpperCase();
  const candidateLang = (selected.language ?? '').trim().toUpperCase();
  if (
    pass1Lang &&
    pass1Lang !== 'UNKNOWN' &&
    candidateLang &&
    candidateLang !== 'UNKNOWN' &&
    pass1Lang !== candidateLang
  ) {
    return {
      used: true,
      reason: 'language_mismatch',
      selectedCandidate: null,
      selectedCandidateId: raw.selectedCandidateId,
      confidence: normalizedConfidence,
      languageMatches: false,
      visualReasoning: raw.visualReasoning || null,
      observedFinish,
      candidateIds,
    };
  }

  console.info('[DeckLedger:VisualTieBreaker] rescued ambiguous card', {
    route: params.route,
    scanItemId: params.scanItemId ?? null,
    selectedCandidateId: raw.selectedCandidateId,
    confidence: normalizedConfidence,
    reason: raw.visualReasoning,
    candidateIds,
    latencyMs,
  });

  return {
    used: true,
    reason: 'visual_tiebreaker_match',
    selectedCandidate: selected,
    selectedCandidateId: raw.selectedCandidateId,
    confidence: normalizedConfidence,
    languageMatches: true,
    visualReasoning: raw.visualReasoning || null,
    observedFinish,
    candidateIds,
  };
}
