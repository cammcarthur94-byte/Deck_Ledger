import {
  DEFAULT_CROP_MODE,
  type CropMode,
  type CropRegionKey,
  type SourceCropRegionKey,
} from '@/src/lib/scanning/cropRegions';

export interface ValidatedCropInput {
  region: CropRegionKey;
  mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
  base64Data: string;
  byteLength: number;
}

export interface ScanBatchHints {
  game?: string;
  set?: string;
  language?: string;
}

export interface ValidatedScanPayload {
  mode: CropMode;
  crops: ValidatedCropInput[];
  backImage?: ValidatedCropInput;
  backRoiStrip?: ValidatedCropInput;
  isComposite: boolean;
  includedRegions?: SourceCropRegionKey[];
  catalogFinishes?: string[];
  batchHints?: ScanBatchHints;
  clientScanId?: string;
}

export type ScanValidationResult =
  | {ok: true; data: ValidatedScanPayload}
  | {ok: false; status: 400 | 413; error: string};

const VALID_REGIONS = new Set<CropRegionKey>([
  'full',
  'titleBar',
  'bottomStrip',
  'topLeft',
  'topRight',
  'bottomLeft',
  'bottomRight',
  'midRight',
  'composite',
]);

const VALID_SOURCE_REGIONS = new Set<SourceCropRegionKey>([
  'full',
  'titleBar',
  'bottomStrip',
  'topLeft',
  'topRight',
  'bottomLeft',
  'bottomRight',
  'midRight',
]);

const VALID_MIME_TYPES = new Set(['image/webp', 'image/jpeg', 'image/png']);

export const MAX_SINGLE_CROP_BYTES = 1_500_000;
export const MAX_TOTAL_CROPS_BYTES = 4_500_000;

function estimateBase64Bytes(base64: string): number {
  const cleaned = base64.replace(/\s+/g, '');
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
}

function validateSingleImagePart(
  region: CropRegionKey,
  mimeType: unknown,
  rawBase64: unknown,
): {ok: true; crop: ValidatedCropInput} | {ok: false; status: 400 | 413; error: string} {
  if (typeof mimeType !== 'string' || !VALID_MIME_TYPES.has(mimeType)) {
    return {ok: false, status: 400, error: `Unsupported crop mimeType: ${String(mimeType)}`};
  }

  if (typeof rawBase64 !== 'string' || rawBase64.trim().length < 16) {
    return {ok: false, status: 400, error: `Missing or invalid base64Data for region ${region}.`};
  }

  const stripped = rawBase64.includes(',') ? rawBase64.split(',')[1] ?? '' : rawBase64.trim();
  if (!/^[A-Za-z0-9+/=]+$/.test(stripped)) {
    return {ok: false, status: 400, error: `Malformed base64 payload for region ${region}.`};
  }

  const byteLength = estimateBase64Bytes(stripped);
  if (byteLength > MAX_SINGLE_CROP_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `Crop region "${region}" exceeds maximum single-crop size of ${MAX_SINGLE_CROP_BYTES} bytes.`,
    };
  }

  return {
    ok: true,
    crop: {
      region,
      mimeType: mimeType as ValidatedCropInput['mimeType'],
      base64Data: stripped,
      byteLength,
    },
  };
}

export function validateScanPayload(body: unknown): ScanValidationResult {
  if (!body || typeof body !== 'object') {
    return {ok: false, status: 400, error: 'Request body must be a JSON object.'};
  }

  const record = body as Record<string, unknown>;
  const rawModeInput = record.mode ?? (record.composite ? 'composite' : DEFAULT_CROP_MODE);
  const rawMode = rawModeInput === 'full_only' ? 'standard' : rawModeInput;
  if (rawMode !== 'full_corners' && rawMode !== 'standard' && rawMode !== 'composite') {
    return {ok: false, status: 400, error: `Unsupported crop mode: ${String(rawModeInput)}`};
  }

  let catalogFinishes: string[] | undefined;
  if (record.catalogFinishes !== undefined) {
    if (
      !Array.isArray(record.catalogFinishes) ||
      record.catalogFinishes.some((f) => typeof f !== 'string')
    ) {
      return {ok: false, status: 400, error: 'catalogFinishes must be an array of strings.'};
    }
    catalogFinishes = record.catalogFinishes as string[];
  }

  // Preferred lightweight single stitched WebP composite payload
  if (record.composite !== undefined) {
    if (!record.composite || typeof record.composite !== 'object') {
      return {ok: false, status: 400, error: 'composite must be an object with mimeType and base64Data.'};
    }
    const comp = record.composite as Record<string, unknown>;
    const single = validateSingleImagePart('composite', comp.mimeType, comp.base64Data ?? comp.dataUrl);
    if (!single.ok) {
      return single;
    }

    let includedRegions: SourceCropRegionKey[] | undefined;
    if (Array.isArray(comp.includedRegions)) {
      includedRegions = comp.includedRegions.filter(
        (r): r is SourceCropRegionKey =>
          typeof r === 'string' && VALID_SOURCE_REGIONS.has(r as SourceCropRegionKey),
      );
    }

    return {
      ok: true,
      data: {
        mode: 'composite',
        crops: [single.crop],
        isComposite: true,
        includedRegions,
        catalogFinishes,
      },
    };
  }

  if (!Array.isArray(record.crops) || record.crops.length === 0) {
    return {ok: false, status: 400, error: 'crops must be a non-empty array of image regions.'};
  }

  if (record.crops.length > 7) {
    return {ok: false, status: 400, error: 'At most 7 cropped regions are allowed per card.'};
  }

  let totalBytes = 0;
  const validatedCrops: ValidatedCropInput[] = [];

  for (const rawCrop of record.crops) {
    if (!rawCrop || typeof rawCrop !== 'object') {
      return {ok: false, status: 400, error: 'Each crop entry must be an object.'};
    }
    const crop = rawCrop as Record<string, unknown>;
    const region = crop.region;
    if (typeof region !== 'string' || !VALID_REGIONS.has(region as CropRegionKey)) {
      return {ok: false, status: 400, error: `Invalid crop region: ${String(region)}`};
    }

    const single = validateSingleImagePart(
      region as CropRegionKey,
      crop.mimeType,
      crop.base64Data,
    );
    if (!single.ok) {
      return single;
    }

    totalBytes += single.crop.byteLength;
    if (totalBytes > MAX_TOTAL_CROPS_BYTES) {
      return {
        ok: false,
        status: 413,
        error: `Combined crop payload (${totalBytes} bytes) exceeds maximum per-card limit of ${MAX_TOTAL_CROPS_BYTES} bytes.`,
      };
    }

    validatedCrops.push(single.crop);
  }

  let backImage: ValidatedCropInput | undefined;
  if (record.backImage !== undefined) {
    if (!record.backImage || typeof record.backImage !== 'object') {
      return {ok: false, status: 400, error: 'backImage must be an object with mimeType and base64Data.'};
    }
    const back = record.backImage as Record<string, unknown>;
    const backRes = validateSingleImagePart('back', back.mimeType, back.base64Data ?? back.dataUrl);
    if (!backRes.ok) {
      return backRes;
    }
    totalBytes += backRes.crop.byteLength;
    if (totalBytes > MAX_TOTAL_CROPS_BYTES) {
      return {
        ok: false,
        status: 413,
        error: `Combined crop payload (${totalBytes} bytes) exceeds maximum per-card limit of ${MAX_TOTAL_CROPS_BYTES} bytes.`,
      };
    }
    backImage = backRes.crop;
  }

  let backRoiStrip: ValidatedCropInput | undefined;
  if (record.backRoiStrip !== undefined) {
    if (!record.backRoiStrip || typeof record.backRoiStrip !== 'object') {
      return {ok: false, status: 400, error: 'backRoiStrip must be an object with mimeType and base64Data.'};
    }
    const strip = record.backRoiStrip as Record<string, unknown>;
    const stripRes = validateSingleImagePart('backRoiStrip', strip.mimeType, strip.base64Data ?? strip.dataUrl);
    if (!stripRes.ok) {
      return stripRes;
    }
    totalBytes += stripRes.crop.byteLength;
    if (totalBytes > MAX_TOTAL_CROPS_BYTES) {
      return {
        ok: false,
        status: 413,
        error: `Combined crop payload (${totalBytes} bytes) exceeds maximum per-card limit of ${MAX_TOTAL_CROPS_BYTES} bytes.`,
      };
    }
    backRoiStrip = stripRes.crop;
  }

  const isComposite =
    rawMode === 'composite' ||
    (validatedCrops.length === 1 && validatedCrops[0].region === 'composite');

  let includedRegions: SourceCropRegionKey[] | undefined;
  if (Array.isArray(record.includedRegions)) {
    includedRegions = record.includedRegions.filter(
      (r): r is SourceCropRegionKey =>
        typeof r === 'string' && VALID_SOURCE_REGIONS.has(r as SourceCropRegionKey),
    );
  }

  let batchHints: ScanBatchHints | undefined;
  if (record.batchHints && typeof record.batchHints === 'object') {
    const rawHints = record.batchHints as Record<string, unknown>;
    const game = typeof rawHints.game === 'string' && rawHints.game.trim() ? rawHints.game.trim().slice(0, 60) : undefined;
    const set = typeof rawHints.set === 'string' && rawHints.set.trim() ? rawHints.set.trim().slice(0, 100) : undefined;
    const language = typeof rawHints.language === 'string' && rawHints.language.trim() ? rawHints.language.trim().slice(0, 20) : undefined;
    if (game || set || language) {
      batchHints = {game, set, language};
    }
  }

  const clientScanId =
    typeof record.clientScanId === 'string' && record.clientScanId.trim().length >= 4
      ? record.clientScanId.trim().slice(0, 120)
      : undefined;

  return {
    ok: true,
    data: {
      mode: rawMode,
      crops: validatedCrops,
      backImage,
      backRoiStrip,
      isComposite,
      includedRegions,
      catalogFinishes,
      batchHints,
      clientScanId,
    },
  };
}
