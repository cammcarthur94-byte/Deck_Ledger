import {
  CODE_STRIP_WEBP_QUALITY,
  enhanceCodeStripBuffer,
} from '@/src/lib/scanning/enhanceCodeStrip';

export type CropMode = 'full_corners' | 'standard' | 'composite';

export const DEFAULT_CROP_MODE: CropMode = 'full_corners';

export type CropRegionKey =
  | 'full'
  | 'titleBar'
  | 'bottomStrip'
  | 'topLeft'
  | 'topRight'
  | 'bottomLeft'
  | 'bottomRight'
  | 'midRight'
  | 'back'
  | 'backRoiStrip'
  | 'composite';

export type SourceCropRegionKey = Exclude<CropRegionKey, 'composite' | 'back' | 'backRoiStrip'>;

export const COMPOSITE_BADGE_LABELS: Record<SourceCropRegionKey, string> = {
  full: 'FULL',
  titleBar: 'TITLE',
  topLeft: 'TL',
  topRight: 'TR',
  bottomLeft: 'BL',
  bottomRight: 'BR',
  midRight: 'MID-R',
  bottomStrip: 'BOTTOM',
};

export interface NormalizedRegionSpec {
  region: SourceCropRegionKey;
  label: string;
  xRatio: number;
  yRatio: number;
  wRatio: number;
  hRatio: number;
  maxEdge: number;
}

export interface ComputedRegionRect {
  region: SourceCropRegionKey;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  targetWidth: number;
  targetHeight: number;
  upscaled: boolean;
}

export interface CroppedImagePayload {
  region: CropRegionKey;
  label: string;
  mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
  base64Data: string;
  dataUrl: string;
  width: number;
  height: number;
  byteLength: number;
}

export interface CropImageResult {
  mode: CropMode;
  originalWidth: number;
  originalHeight: number;
  upscaled: boolean;
  regionOrder: CropRegionKey[];
  crops: CroppedImagePayload[];
}

export interface CompositeTilePlacement {
  region: SourceCropRegionKey;
  badgeLabel: string;
  srcX: number;
  srcY: number;
  srcWidth: number;
  srcHeight: number;
  slotX: number;
  slotY: number;
  slotWidth: number;
  slotHeight: number;
  destX: number;
  destY: number;
  destWidth: number;
  destHeight: number;
  upscaled: boolean;
}

export interface CompositeLayoutPlan {
  canvasWidth: number;
  canvasHeight: number;
  originalWidth: number;
  originalHeight: number;
  upscaled: boolean;
  includedRegions: SourceCropRegionKey[];
  tiles: CompositeTilePlacement[];
}

export interface CompositeScanImageResult {
  mode: 'composite';
  region: 'composite';
  label: string;
  mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
  base64Data: string;
  dataUrl: string;
  width: number;
  height: number;
  byteLength: number;
  originalWidth: number;
  originalHeight: number;
  upscaled: boolean;
  includedRegions: SourceCropRegionKey[];
  layout: CompositeLayoutPlan;
}

export const REGION_SPECS: Record<SourceCropRegionKey, NormalizedRegionSpec> = {
  full: {
    region: 'full',
    label: 'Full Card',
    xRatio: 0,
    yRatio: 0,
    wRatio: 1,
    hRatio: 1,
    maxEdge: 1024,
  },
  titleBar: {
    region: 'titleBar',
    label: 'Top Title Bar',
    xRatio: 0,
    yRatio: 0,
    wRatio: 1,
    hRatio: 0.18,
    maxEdge: 1280,
  },
  bottomStrip: {
    region: 'bottomStrip',
    label: 'Bottom Identifier Strip',
    xRatio: 0,
    yRatio: 0.78,
    wRatio: 1,
    hRatio: 0.22,
    maxEdge: 1024,
  },
  topLeft: {
    region: 'topLeft',
    label: 'Top Left Corner',
    xRatio: 0,
    yRatio: 0,
    wRatio: 0.28,
    hRatio: 0.25,
    maxEdge: 512,
  },
  topRight: {
    region: 'topRight',
    label: 'Top Right Corner',
    xRatio: 0.72,
    yRatio: 0,
    wRatio: 0.28,
    hRatio: 0.25,
    maxEdge: 512,
  },
  bottomLeft: {
    region: 'bottomLeft',
    label: 'Bottom Left Corner',
    xRatio: 0,
    yRatio: 0.75,
    wRatio: 0.35,
    hRatio: 0.25,
    maxEdge: 640,
  },
  bottomRight: {
    region: 'bottomRight',
    label: 'Bottom Right Corner',
    xRatio: 0.65,
    yRatio: 0.75,
    wRatio: 0.35,
    hRatio: 0.25,
    maxEdge: 640,
  },
  midRight: {
    region: 'midRight',
    label: 'Mid Right Set Box',
    xRatio: 0.55,
    yRatio: 0.5,
    wRatio: 0.45,
    hRatio: 0.22,
    maxEdge: 640,
  },
};

export function getRegionKeysForMode(
  mode: CropMode = DEFAULT_CROP_MODE,
  includeMidRight = false,
): SourceCropRegionKey[] {
  if (mode === 'composite') {
    return includeMidRight
      ? ['full', 'topLeft', 'topRight', 'bottomLeft', 'bottomRight', 'midRight', 'bottomStrip']
      : ['full', 'topLeft', 'topRight', 'bottomLeft', 'bottomRight', 'bottomStrip'];
  }
  const base: SourceCropRegionKey[] =
    mode === 'full_corners'
      ? ['full', 'bottomStrip', 'topLeft', 'topRight', 'bottomLeft', 'bottomRight']
      : ['full', 'bottomStrip', 'topLeft', 'topRight'];

  return includeMidRight ? [...base, 'midRight'] : base;
}

/**
 * Selects the most relevant card crop(s) for Pass 2 visual symbol comparison based on
 * the `set_identifier_zone` reported by Pass 1 (or the game's default symbol zones).
 * Always includes `full` (when present) plus the targeted symbol zone crop(s).
 */
export function selectCropsForSetIdentifierZone<
  T extends {region: string},
>(
  crops: T[],
  setIdentifierZone: string | null | undefined,
  game: string | null | undefined,
): T[] {
  if (crops.length <= 1) return crops;
  const zone = (setIdentifierZone ?? '').trim().toLowerCase();
  const g = (game ?? '').trim().toLowerCase();

  const preferredRegions = new Set<string>(['full']);
  if (zone.includes('bottom_left') || zone.includes('bottom-left') || zone === 'bl') {
    preferredRegions.add('bottomLeft');
    preferredRegions.add('bottomStrip');
  } else if (zone.includes('bottom_right') || zone.includes('bottom-right') || zone === 'br') {
    preferredRegions.add('bottomRight');
    preferredRegions.add('bottomStrip');
  } else if (zone.includes('under_art') || zone.includes('beside_art') || zone.includes('mid')) {
    preferredRegions.add('midRight');
  } else if (zone.includes('top_left') || zone.includes('top-left') || zone === 'tl') {
    preferredRegions.add('topLeft');
  } else if (zone.includes('top_right') || zone.includes('top-right') || zone === 'tr') {
    preferredRegions.add('topRight');
  } else if (zone.includes('bottom_center') || zone.includes('bottom-center') || zone === 'bottom') {
    preferredRegions.add('bottomStrip');
  } else if (g.includes('magic') || g === 'mtg' || g.includes('yugioh') || g.includes('yu-gi-oh')) {
    preferredRegions.add('midRight');
    preferredRegions.add('bottomLeft');
  } else if (g.includes('pok')) {
    preferredRegions.add('bottomLeft');
    preferredRegions.add('bottomRight');
    preferredRegions.add('midRight');
  } else {
    preferredRegions.add('bottomLeft');
    preferredRegions.add('bottomRight');
    preferredRegions.add('bottomStrip');
  }

  const selected = crops.filter((c) => preferredRegions.has(c.region));
  return selected.length > 0 ? selected : crops;
}

export function computeRegionRects(
  sourceWidth: number,
  sourceHeight: number,
  options?: {
    mode?: CropMode;
    includeMidRight?: boolean;
  },
): ComputedRegionRect[] {
  if (
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  ) {
    throw new Error('Image dimensions must be positive numbers');
  }

  const w = Math.floor(sourceWidth);
  const h = Math.floor(sourceHeight);
  const maxSourceDim = Math.max(w, h);
  const keys = getRegionKeysForMode(
    options?.mode ?? DEFAULT_CROP_MODE,
    options?.includeMidRight ?? false,
  );

  return keys.map((key) => {
    const spec = REGION_SPECS[key];
    const x = Math.max(0, Math.min(w - 1, Math.floor(w * spec.xRatio)));
    const y = Math.max(0, Math.min(h - 1, Math.floor(h * spec.yRatio)));
    const rawW = Math.max(1, Math.round(w * spec.wRatio));
    const rawH = Math.max(1, Math.round(h * spec.hRatio));
    const width = Math.min(rawW, w - x);
    const height = Math.min(rawH, h - y);

    const regionMaxDim = Math.max(width, height);
    // Never upscale images < 300px or regions smaller than maxEdge
    const scale = maxSourceDim < 300 ? 1 : Math.min(1, spec.maxEdge / regionMaxDim);
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));

    return {
      region: key,
      label: spec.label,
      x,
      y,
      width,
      height,
      targetWidth,
      targetHeight,
      upscaled: false,
    };
  });
}

/**
 * Pure deterministic layout calculator for the single stitched WebP contact sheet.
 * - Left half: upright FULL card
 * - Right half: 2x2 corner grid (TL, TR, BL, BR) + MID-R + BOTTOM strip
 * - Strictly non-overlapping tile bounds and zero upscaling (especially for < 300px sources).
 */
export function computeCompositeLayout(
  sourceWidth: number,
  sourceHeight: number,
  options?: {
    maxWidth?: number;
    maxHeight?: number;
    includeMidRight?: boolean;
    padding?: number;
  },
): CompositeLayoutPlan {
  if (
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  ) {
    throw new Error('Image dimensions must be positive numbers');
  }

  const w = Math.floor(sourceWidth);
  const h = Math.floor(sourceHeight);
  const maxSourceDim = Math.max(w, h);
  const includeMidRight = options?.includeMidRight ?? true;
  const maxWidth = Math.max(320, Math.floor(options?.maxWidth ?? 1280));
  const maxHeight = Math.max(240, Math.floor(options?.maxHeight ?? 960));
  const padding = Math.max(4, Math.floor(options?.padding ?? 8));

  const rects = computeRegionRects(w, h, {
    mode: 'composite',
    includeMidRight,
  });
  const byRegion = new Map(rects.map((r) => [r.region, r]));

  const fullRect = byRegion.get('full')!;

  // Keep canvas compact for tiny (< 300px) sources while capping larger sources to maxWidth x maxHeight
  let canvasHeight: number;
  let canvasWidth: number;
  if (maxSourceDim < 300) {
    const leftW = fullRect.width;
    const rightW = Math.max(fullRect.width, Math.ceil(w * 1.1));
    canvasWidth = Math.min(maxWidth, leftW + rightW + padding * 3);
    canvasHeight = Math.min(maxHeight, Math.max(fullRect.height + padding * 2, 180));
  } else {
    canvasWidth = maxWidth;
    canvasHeight = maxHeight;
  }

  const innerHeight = Math.max(64, canvasHeight - padding * 2);
  const leftColWidth = Math.max(
    40,
    Math.min(
      Math.floor((canvasWidth - padding * 3) * 0.48),
      maxSourceDim < 300 ? fullRect.width : Math.floor((canvasWidth - padding * 3) * 0.48),
    ),
  );
  const rightColX = padding * 2 + leftColWidth;
  const rightColWidth = Math.max(40, canvasWidth - rightColX - padding);

  const placeInSlot = (
    region: SourceCropRegionKey,
    slotX: number,
    slotY: number,
    slotWidth: number,
    slotHeight: number,
  ): CompositeTilePlacement => {
    const src = byRegion.get(region)!;
    const safeSlotW = Math.max(1, Math.floor(slotWidth));
    const safeSlotH = Math.max(1, Math.floor(slotHeight));
    // Never upscale beyond source region dimensions
    const scale = Math.min(1, safeSlotW / src.width, safeSlotH / src.height);
    const destWidth = Math.max(1, Math.min(src.width, Math.floor(src.width * scale)));
    const destHeight = Math.max(1, Math.min(src.height, Math.floor(src.height * scale)));
    const destX = slotX + Math.floor((safeSlotW - destWidth) / 2);
    const destY = slotY + Math.floor((safeSlotH - destHeight) / 2);

    return {
      region,
      badgeLabel: COMPOSITE_BADGE_LABELS[region],
      srcX: src.x,
      srcY: src.y,
      srcWidth: src.width,
      srcHeight: src.height,
      slotX,
      slotY,
      slotWidth: safeSlotW,
      slotHeight: safeSlotH,
      destX,
      destY,
      destWidth,
      destHeight,
      upscaled: false,
    };
  };

  const tiles: CompositeTilePlacement[] = [];

  // Left half: upright FULL card
  tiles.push(placeInSlot('full', padding, padding, leftColWidth, innerHeight));

  // Right half vertical row allocation
  const rowGaps = includeMidRight ? padding * 3 : padding * 2;
  const usableRightH = Math.max(64, innerHeight - rowGaps);
  const cornerRowH = Math.floor(usableRightH * (includeMidRight ? 0.27 : 0.36));
  const midRightH = includeMidRight ? Math.floor(usableRightH * 0.22) : 0;
  const bottomStripH = Math.max(
    24,
    usableRightH - cornerRowH * 2 - midRightH,
  );

  const halfRightW = Math.max(20, Math.floor((rightColWidth - padding) / 2));
  const rightSecondColX = rightColX + halfRightW + padding;
  const rightSecondColW = Math.max(20, rightColWidth - halfRightW - padding);

  // Row 1: TL | TR
  const row1Y = padding;
  tiles.push(placeInSlot('topLeft', rightColX, row1Y, halfRightW, cornerRowH));
  tiles.push(placeInSlot('topRight', rightSecondColX, row1Y, rightSecondColW, cornerRowH));

  // Row 2: BL | BR
  const row2Y = row1Y + cornerRowH + padding;
  tiles.push(placeInSlot('bottomLeft', rightColX, row2Y, halfRightW, cornerRowH));
  tiles.push(placeInSlot('bottomRight', rightSecondColX, row2Y, rightSecondColW, cornerRowH));

  // Row 3 (optional, default true): MID-R
  let nextRowY = row2Y + cornerRowH + padding;
  if (includeMidRight) {
    tiles.push(placeInSlot('midRight', rightColX, nextRowY, rightColWidth, midRightH));
    nextRowY += midRightH + padding;
  }

  // Final Row: BOTTOM strip
  tiles.push(placeInSlot('bottomStrip', rightColX, nextRowY, rightColWidth, bottomStripH));

  return {
    canvasWidth,
    canvasHeight,
    originalWidth: w,
    originalHeight: h,
    upscaled: false,
    includedRegions: tiles.map((t) => t.region),
    tiles,
  };
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode card photo for cropping'));
    img.src = src;
  });
}

function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read uploaded image'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read uploaded image'));
    reader.readAsDataURL(file);
  });
}

function drawRegionBadge(
  ctx: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  maxWidth: number,
): void {
  const fontSize = Math.max(9, Math.min(12, Math.floor(maxWidth / 12)));
  ctx.save();
  ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  const textMetrics = ctx.measureText(label);
  const padX = 5;
  const padY = 2;
  const badgeW = Math.min(maxWidth, Math.ceil(textMetrics.width) + padX * 2);
  const badgeH = fontSize + padY * 2 + 2;

  ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
  ctx.fillRect(x, y, badgeW, badgeH);
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.65)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, Math.max(1, badgeW - 1), Math.max(1, badgeH - 1));

  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'top';
  ctx.fillText(label, x + padX, y + padY + 1, Math.max(4, badgeW - padX * 2));
  ctx.restore();
}

/**
 * Stitches the full card and labeled close-up crops into ONE lightweight WebP contact sheet
 * (quality 0.78–0.82, max 1280x960) so Gemini scans all regions in a single image token budget.
 */
export async function buildCompositeScanImage(
  source: Blob | string,
  options?: {
    quality?: number;
    maxWidth?: number;
    maxHeight?: number;
    includeMidRight?: boolean;
  },
): Promise<CompositeScanImageResult> {
  const rawQuality = options?.quality ?? 0.8;
  const quality = Math.max(0.7, Math.min(0.92, rawQuality));
  const dataUrl = typeof source === 'string' ? source : await fileToDataUrl(source);
  const img = await loadImageElement(dataUrl);

  const originalWidth = img.naturalWidth || img.width;
  const originalHeight = img.naturalHeight || img.height;

  const layout = computeCompositeLayout(originalWidth, originalHeight, {
    maxWidth: options?.maxWidth ?? 1280,
    maxHeight: options?.maxHeight ?? 960,
    includeMidRight: options?.includeMidRight ?? true,
  });

  const canvas = document.createElement('canvas');
  canvas.width = layout.canvasWidth;
  canvas.height = layout.canvasHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('HTML5 Canvas 2D context is unavailable');
  }

  // Neutral dark canvas background so light/white card borders remain crisp
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, layout.canvasWidth, layout.canvasHeight);

  for (const tile of layout.tiles) {
    // Subtle slot frame
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(tile.slotX, tile.slotY, tile.slotWidth, tile.slotHeight);

    ctx.drawImage(
      img,
      tile.srcX,
      tile.srcY,
      tile.srcWidth,
      tile.srcHeight,
      tile.destX,
      tile.destY,
      tile.destWidth,
      tile.destHeight,
    );

    drawRegionBadge(ctx, tile.badgeLabel, tile.slotX + 3, tile.slotY + 3, tile.slotWidth - 6);
  }

  let encoded = canvas.toDataURL('image/webp', quality);
  let mimeType: CompositeScanImageResult['mimeType'] = 'image/webp';
  if (!encoded.startsWith('data:image/webp')) {
    encoded = canvas.toDataURL('image/jpeg', quality);
    mimeType = 'image/jpeg';
  }

  const base64Data = encoded.split(',')[1] ?? '';
  const byteLength = Math.floor((base64Data.length * 3) / 4);

  return {
    mode: 'composite',
    region: 'composite',
    label: 'Composite Contact Sheet',
    mimeType,
    base64Data,
    dataUrl: encoded,
    width: layout.canvasWidth,
    height: layout.canvasHeight,
    byteLength,
    originalWidth,
    originalHeight,
    upscaled: false,
    includedRegions: layout.includedRegions,
    layout,
  };
}

export async function sliceCardImageToCrops(
  source: Blob | string,
  options?: {
    mode?: CropMode;
    includeMidRight?: boolean;
    quality?: number;
  },
): Promise<CropImageResult> {
  const mode = options?.mode ?? DEFAULT_CROP_MODE;
  const quality = options?.quality ?? 0.86;
  const dataUrl = typeof source === 'string' ? source : await fileToDataUrl(source);
  const img = await loadImageElement(dataUrl);

  const originalWidth = img.naturalWidth || img.width;
  const originalHeight = img.naturalHeight || img.height;
  const rects = computeRegionRects(originalWidth, originalHeight, {
    mode,
    includeMidRight: options?.includeMidRight,
  });

  const crops: CroppedImagePayload[] = [];
  for (const rect of rects) {
    const canvas = document.createElement('canvas');
    canvas.width = rect.targetWidth;
    canvas.height = rect.targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('HTML5 Canvas 2D context is unavailable');
    }

    ctx.drawImage(
      img,
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      0,
      0,
      rect.targetWidth,
      rect.targetHeight,
    );

    let encoded = canvas.toDataURL('image/webp', quality);
    let mimeType: CroppedImagePayload['mimeType'] = 'image/webp';
    if (!encoded.startsWith('data:image/webp')) {
      encoded = canvas.toDataURL('image/jpeg', quality);
      mimeType = 'image/jpeg';
    }

    const base64Data = encoded.split(',')[1] ?? '';
    const byteLength = Math.floor((base64Data.length * 3) / 4);

    crops.push({
      region: rect.region,
      label: rect.label,
      mimeType,
      base64Data,
      dataUrl: encoded,
      width: rect.targetWidth,
      height: rect.targetHeight,
      byteLength,
    });
  }

  return {
    mode,
    originalWidth,
    originalHeight,
    upscaled: false,
    regionOrder: rects.map((r) => r.region),
    crops,
  };
}

/** Alias kept for compatibility with callers/tests referencing generateScanCropsFromBlob */
export const generateScanCropsFromBlob = sliceCardImageToCrops;

export interface ParsedScanImageCrop {
  region: CropRegionKey;
  mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
  base64Data: string;
}

export interface ParsedScanImageInput {
  mode: CropMode;
  crops: ParsedScanImageCrop[];
  includedRegions?: SourceCropRegionKey[];
  catalogFinishes?: string[];
}

export function parseScanImageInput(body: unknown):
  | {ok: true; data: ParsedScanImageInput}
  | {ok: false; status: 400; error: string} {
  if (!body || typeof body !== 'object') {
    return {ok: false, status: 400, error: 'Request body must be a JSON object.'};
  }
  const record = body as Record<string, unknown>;
  const mode: CropMode =
    record.mode === 'standard'
      ? 'standard'
      : record.mode === 'composite'
        ? 'composite'
        : DEFAULT_CROP_MODE;
  const catalogFinishes = Array.isArray(record.catalogFinishes)
    ? record.catalogFinishes.filter((v): v is string => typeof v === 'string')
    : undefined;

  if (record.composite && typeof record.composite === 'object') {
    const comp = record.composite as Record<string, unknown>;
    const rawData =
      typeof comp.base64Data === 'string'
        ? comp.base64Data
        : typeof comp.dataUrl === 'string'
          ? comp.dataUrl
          : '';
    const parsed = extractBase64AndMime(
      rawData,
      typeof comp.mimeType === 'string' ? comp.mimeType : undefined,
    );
    if (!parsed) {
      return {ok: false, status: 400, error: 'Invalid composite image payload.'};
    }
    const includedRegions = Array.isArray(comp.includedRegions)
      ? comp.includedRegions.filter((r): r is SourceCropRegionKey => typeof r === 'string')
      : undefined;
    return {
      ok: true,
      data: {
        mode: 'composite',
        crops: [
          {
            region: 'composite',
            mimeType: parsed.mimeType,
            base64Data: parsed.base64Data,
          },
        ],
        includedRegions,
        catalogFinishes,
      },
    };
  }

  if (Array.isArray(record.crops) && record.crops.length > 0) {
    const crops: ParsedScanImageCrop[] = [];
    for (const raw of record.crops) {
      if (!raw || typeof raw !== 'object') {
        return {ok: false, status: 400, error: 'Each crop entry must be an object.'};
      }
      const c = raw as Record<string, unknown>;
      const rawData =
        typeof c.base64Data === 'string'
          ? c.base64Data
          : typeof c.dataUrl === 'string'
            ? c.dataUrl
            : '';
      const parsed = extractBase64AndMime(
        rawData,
        typeof c.mimeType === 'string' ? c.mimeType : undefined,
      );
      if (!parsed) {
        return {
          ok: false,
          status: 400,
          error: `Invalid image payload for crop ${String(c.region ?? 'unknown')}.`,
        };
      }
      crops.push({
        region: (typeof c.region === 'string' ? c.region : 'full') as CropRegionKey,
        mimeType: parsed.mimeType,
        base64Data: parsed.base64Data,
      });
    }
    return {ok: true, data: {mode, crops, catalogFinishes}};
  }

  if (typeof record.image === 'string' && record.image.trim().length > 0) {
    const parsed = extractBase64AndMime(
      record.image,
      typeof record.mimeType === 'string' ? record.mimeType : undefined,
    );
    if (!parsed) {
      return {ok: false, status: 400, error: 'image must be a valid base64 string or image data URL.'};
    }
    return {
      ok: true,
      data: {
        mode: 'standard',
        crops: [
          {
            region: 'full',
            mimeType: parsed.mimeType,
            base64Data: parsed.base64Data,
          },
        ],
        catalogFinishes,
      },
    };
  }

  return {
    ok: false,
    status: 400,
    error: 'Either composite, image (base64/data URL), or crops array is required.',
  };
}

function extractBase64AndMime(
  raw: string,
  explicitMime?: string,
): {mimeType: 'image/webp' | 'image/jpeg' | 'image/png'; base64Data: string} | null {
  const trimmed = raw.trim();
  if (trimmed.length < 16) {
    return null;
  }

  let mimeType: 'image/webp' | 'image/jpeg' | 'image/png' =
    explicitMime === 'image/webp' || explicitMime === 'image/png' || explicitMime === 'image/jpeg'
      ? explicitMime
      : 'image/jpeg';
  let base64Data = trimmed;

  if (trimmed.startsWith('data:')) {
    const match = trimmed.match(/^data:(image\/(?:webp|jpeg|jpg|png));base64,(.+)$/i);
    if (!match) {
      return null;
    }
    const foundMime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    if (foundMime !== 'image/webp' && foundMime !== 'image/jpeg' && foundMime !== 'image/png') {
      return null;
    }
    mimeType = foundMime;
    base64Data = match[2].trim();
  }

  const cleaned = base64Data.replace(/\s+/g, '');
  if (cleaned.length < 16 || !/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    return null;
  }
  return {mimeType, base64Data: cleaned};
}

export const PRE_QUEUE_CROP_TIMEOUT_MS = 8000;

export interface TrimRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Conservatively detects uniform outer table/mat borders and returns a trimmed rect
 * with a 3% safety margin so card edges and bottom collector numbers are never clipped.
 * Returns null when no clear uniform border is detected.
 */
export function computeUniformBorderTrimRect(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  safetyMarginPct = 0.03,
): TrimRect | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 60 || height < 80) {
    return null;
  }
  if (rgba.length < width * height * 4) {
    return null;
  }

  // Reference background color from top-left corner pixel
  const bgR = rgba[0] ?? 0;
  const bgG = rgba[1] ?? 0;
  const bgB = rgba[2] ?? 0;

  const isUniformRow = (y: number): boolean => {
    const step = Math.max(1, Math.floor(width / 24));
    let mismatch = 0;
    let total = 0;
    for (let x = 0; x < width; x += step) {
      const idx = (y * width + x) * 4;
      const dist =
        Math.abs((rgba[idx] ?? 0) - bgR) +
        Math.abs((rgba[idx + 1] ?? 0) - bgG) +
        Math.abs((rgba[idx + 2] ?? 0) - bgB);
      if (dist > 45) mismatch += 1;
      total += 1;
    }
    return total > 0 && mismatch / total <= 0.08;
  };

  const isUniformCol = (x: number): boolean => {
    const step = Math.max(1, Math.floor(height / 24));
    let mismatch = 0;
    let total = 0;
    for (let y = 0; y < height; y += step) {
      const idx = (y * width + x) * 4;
      const dist =
        Math.abs((rgba[idx] ?? 0) - bgR) +
        Math.abs((rgba[idx + 1] ?? 0) - bgG) +
        Math.abs((rgba[idx + 2] ?? 0) - bgB);
      if (dist > 45) mismatch += 1;
      total += 1;
    }
    return total > 0 && mismatch / total <= 0.08;
  };

  const maxTrimY = Math.floor(height * 0.22);
  const maxTrimX = Math.floor(width * 0.22);

  let top = 0;
  while (top < maxTrimY && isUniformRow(top)) top += 1;
  let bottom = height - 1;
  while (height - 1 - bottom < maxTrimY && bottom > top && isUniformRow(bottom)) bottom -= 1;
  let left = 0;
  while (left < maxTrimX && isUniformCol(left)) left += 1;
  let right = width - 1;
  while (width - 1 - right < maxTrimX && right > left && isUniformCol(right)) right -= 1;

  const minTrimPxY = Math.round(height * 0.04);
  const minTrimPxX = Math.round(width * 0.04);
  if (
    top < minTrimPxY &&
    height - 1 - bottom < minTrimPxY &&
    left < minTrimPxX &&
    width - 1 - right < minTrimPxX
  ) {
    return null;
  }

  const padX = Math.round(width * safetyMarginPct);
  const padY = Math.round(height * safetyMarginPct);
  const x = Math.max(0, left - padX);
  const y = Math.max(0, top - padY);
  const x2 = Math.min(width, right + 1 + padX);
  const y2 = Math.min(height, bottom + 1 + padY);
  const trimW = x2 - x;
  const trimH = y2 - y;

  if (trimW < width * 0.55 || trimH < height * 0.55) {
    return null;
  }
  return {x, y, width: trimW, height: trimH};
}

export interface BottomStripRect {
  x: number;
  y: number;
  width: number;
  height: number;
  bandRatio: number;
}

/**
 * Computes the bottom 12%-15% strip rectangle at full native width.
 * Returns null if the image is too small or has an extreme/unusable aspect ratio.
 */
export function computeBottomStripRect(
  width: number,
  height: number,
  bandRatio = 0.14,
): BottomStripRect | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 40 || height < 60) {
    return null;
  }
  const aspect = width / height;
  if (aspect > 3 || aspect < 0.25) {
    return null;
  }
  const clampedBand = Math.min(0.15, Math.max(0.12, bandRatio));
  const stripHeight = Math.max(8, Math.round(height * clampedBand));
  const stripY = Math.max(0, Math.round(height) - stripHeight);
  return {
    x: 0,
    y: stripY,
    width: Math.round(width),
    height: stripHeight,
    bandRatio: clampedBand,
  };
}

/**
 * Generates a dedicated high-res cropped image covering the bottom 12%-15% of the card
 * with mild contrast enhancement and light sharpening. Falls back cleanly to null on error.
 */
export async function cropHighResBottomStrip(
  file: Blob,
  options?: {
    bandRatio?: number;
    maxWidth?: number;
    quality?: number;
    enhance?: boolean;
  },
): Promise<CroppedImagePayload | null> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return null;
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    const rect = computeBottomStripRect(natW, natH, options?.bandRatio ?? 0.14);
    if (!rect) {
      return null;
    }
    const maxWidth = options?.maxWidth ?? 1400;
    const scale = rect.width > maxWidth ? maxWidth / rect.width : 1;
    const outW = Math.max(1, Math.round(rect.width * scale));
    const outH = Math.max(1, Math.round(rect.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, rect.x, rect.y, rect.width, rect.height, 0, 0, outW, outH);

    if (options?.enhance !== false) {
      try {
        const imgData = ctx.getImageData(0, 0, outW, outH);
        const enhanced = enhanceCodeStripBuffer(imgData.data, outW, outH, {
          enhanceCodeStrip: true,
          sharpenAmount: 0.35,
        });
        imgData.data.set(enhanced.data);
        ctx.putImageData(imgData, 0, 0);
      } catch {
        // Non-fatal: keep unenhanced strip if ImageData is unavailable
      }
    }

    const quality = options?.quality ?? CODE_STRIP_WEBP_QUALITY;
    const dataUrl = canvas.toDataURL('image/webp', quality);
    const parsed = extractBase64AndMime(dataUrl, 'image/webp');
    if (!parsed || !parsed.base64Data) {
      return null;
    }
    return {
      region: 'bottomStrip',
      label: 'High-Res Bottom Strip (14%)',
      mimeType: parsed.mimeType,
      base64Data: parsed.base64Data,
      dataUrl,
      width: outW,
      height: outH,
      byteLength: Math.ceil((parsed.base64Data.length * 3) / 4),
    };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Runs perspective auto-warp / cropping with a timeout guard.
 * If cropping or warping fails or times out on slow/unusual phone frames,
 * falls back gracefully to the unwarped original image without stalling the queue.
 */
export async function safePrepareScanImages(
  file: Blob,
  options?: {
    timeoutMs?: number;
    prepareFn?: (f: Blob) => Promise<{
      fullFrontPreview?: CroppedImagePayload;
      compositePreview: CroppedImagePayload;
      bottomStripPreview?: CroppedImagePayload | null;
      includedRegions: SourceCropRegionKey[];
    }>;
  },
): Promise<{
  fullFrontPreview?: CroppedImagePayload;
  compositePreview: CroppedImagePayload;
  bottomStripPreview?: CroppedImagePayload | null;
  includedRegions: SourceCropRegionKey[];
  usedFallback: boolean;
}> {
  const timeoutMs = options?.timeoutMs ?? PRE_QUEUE_CROP_TIMEOUT_MS;
  const runPrepare =
    options?.prepareFn ??
    (async (f: Blob) => {
      const [fullCropResult, composite, bottomStripPreview] = await Promise.all([
        sliceCardImageToCrops(f, {quality: 0.9}),
        buildCompositeScanImage(f, {quality: 0.8, includeMidRight: true}),
        cropHighResBottomStrip(f, {bandRatio: 0.14, enhance: true}),
      ]);
      const fullFrontPreview = fullCropResult.crops.find((c) => c.region === 'full');
      const compositePreview: CroppedImagePayload = {
        region: 'composite',
        label: composite.label,
        mimeType: composite.mimeType,
        base64Data: composite.base64Data,
        dataUrl: composite.dataUrl,
        width: composite.width,
        height: composite.height,
        byteLength: composite.byteLength,
      };
      return {
        fullFrontPreview,
        compositePreview,
        bottomStripPreview,
        includedRegions: composite.includedRegions,
      };
    });

  try {
    const res = await Promise.race([
      runPrepare(file),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Pre-queue image preparation timed out')), timeoutMs),
      ),
    ]);
    return {...res, usedFallback: false};
  } catch {
    const rawDataUrl = await fileToDataUrl(file);
    const parsed = extractBase64AndMime(rawDataUrl, file.type || 'image/jpeg');
    const fallbackPayload: CroppedImagePayload = {
      region: 'full',
      label: 'Full Card (Original)',
      mimeType: parsed?.mimeType ?? 'image/jpeg',
      base64Data: parsed?.base64Data ?? '',
      dataUrl: rawDataUrl,
      width: 0,
      height: 0,
      byteLength: file.size,
    };
    return {
      fullFrontPreview: fallbackPayload,
      compositePreview: fallbackPayload,
      bottomStripPreview: null,
      includedRegions: ['full'],
      usedFallback: true,
    };
  }
}

export const CLIENT_MAX_LONG_EDGE_PX = 1400;
export const CLIENT_PREP_QUALITY = 0.84;

/**
 * Pure sizing helper: scales `(width, height)` down proportionally so the longest edge
 * is at most `maxLongEdge` (default 1400px, within 1200–1600px). Never upscales small images.
 */
export function computeTargetImageDimensions(
  width: number,
  height: number,
  maxLongEdge = CLIENT_MAX_LONG_EDGE_PX,
): {width: number; height: number; resized: boolean} {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return {width: 0, height: 0, resized: false};
  }
  const longEdge = Math.max(width, height);
  if (longEdge <= maxLongEdge) {
    return {width: Math.round(width), height: Math.round(height), resized: false};
  }
  const scale = maxLongEdge / longEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    resized: true,
  };
}

/**
 * Fast, non-blocking check on the lower 28% of the card for severe blur or bright glare.
 */
export function assessLowerCardQuality(
  rgba: Uint8ClampedArray | number[],
  width: number,
  height: number,
): {isBlurry: boolean; hasGlare: boolean; warning: string | null} {
  if (width < 16 || height < 16 || rgba.length < width * height * 4) {
    return {isBlurry: false, hasGlare: false, warning: null};
  }
  const startY = Math.floor(height * 0.72);
  let totalPixels = 0;
  let clippedPixels = 0;
  let edgeSum = 0;
  let edgeSamples = 0;

  // Sample every 2nd pixel for speed
  for (let y = startY; y < height - 1; y += 2) {
    for (let x = 1; x < width - 1; x += 2) {
      const idx = (y * width + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      totalPixels += 1;
      if (r >= 244 && g >= 244 && b >= 244) {
        clippedPixels += 1;
      }
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const rightIdx = (y * width + (x + 1)) * 4;
      const lumRight =
        0.299 * rgba[rightIdx] + 0.587 * rgba[rightIdx + 1] + 0.114 * rgba[rightIdx + 2];
      edgeSum += Math.abs(lum - lumRight);
      edgeSamples += 1;
    }
  }

  const glareRatio = totalPixels > 0 ? clippedPixels / totalPixels : 0;
  const avgEdge = edgeSamples > 0 ? edgeSum / edgeSamples : 99;
  const hasGlare = glareRatio > 0.22;
  const isBlurry = edgeSamples > 50 && avgEdge < 3.2;

  if (hasGlare || isBlurry) {
    return {
      isBlurry,
      hasGlare,
      warning: 'Glare or blur detected — retake for better accuracy',
    };
  }
  return {isBlurry: false, hasGlare: false, warning: null};
}

/**
 * Browser-side image prep before upload:
 * - Auto-orients phone photos (`imageOrientation: 'from-image'`)
 * - Resizes oversized photos to <= 1400px long edge at ~0.84 WebP/JPEG quality
 * - Runs a non-blocking blur & lower-card glare check
 */
export async function prepareClientCardImage(
  file: Blob,
  options?: {maxLongEdge?: number; quality?: number},
): Promise<{
  blob: Blob;
  mimeType: 'image/webp' | 'image/jpeg';
  width: number;
  height: number;
  qualityWarning: string | null;
}> {
  const maxLongEdge = options?.maxLongEdge ?? CLIENT_MAX_LONG_EDGE_PX;
  const quality = options?.quality ?? CLIENT_PREP_QUALITY;
  const fallbackMime: 'image/webp' | 'image/jpeg' =
    file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';

  if (typeof document === 'undefined') {
    return {blob: file, mimeType: fallbackMime, width: 0, height: 0, qualityWarning: null};
  }

  let bitmap: ImageBitmap | null = null;
  let imgEl: HTMLImageElement | null = null;
  let objectUrl: string | null = null;

  try {
    let srcWidth = 0;
    let srcHeight = 0;

    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file, {imageOrientation: 'from-image'});
      } catch {
        bitmap = await createImageBitmap(file);
      }
      srcWidth = bitmap.width;
      srcHeight = bitmap.height;
    } else {
      objectUrl = URL.createObjectURL(file);
      const url = objectUrl;
      const loadedImg = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Image decode failed'));
        img.src = url;
      });
      imgEl = loadedImg;
      srcWidth = loadedImg.naturalWidth || loadedImg.width;
      srcHeight = loadedImg.naturalHeight || loadedImg.height;
    }

    const target = computeTargetImageDimensions(srcWidth, srcHeight, maxLongEdge);
    if (target.width <= 0 || target.height <= 0) {
      return {blob: file, mimeType: fallbackMime, width: 0, height: 0, qualityWarning: null};
    }

    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        blob: file,
        mimeType: fallbackMime,
        width: target.width,
        height: target.height,
        qualityWarning: null,
      };
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (bitmap) {
      ctx.drawImage(bitmap, 0, 0, target.width, target.height);
    } else if (imgEl) {
      ctx.drawImage(imgEl, 0, 0, target.width, target.height);
    }

    let qualityWarning: string | null = null;
    try {
      const imgData = ctx.getImageData(0, 0, target.width, target.height);
      qualityWarning = assessLowerCardQuality(imgData.data, target.width, target.height).warning;
    } catch {
      // Non-fatal
    }

    const encodeBlob = (mime: string): Promise<Blob | null> =>
      new Promise((resolve) => canvas.toBlob((b) => resolve(b), mime, quality));

    let outBlob = await encodeBlob('image/webp');
    let outMime: 'image/webp' | 'image/jpeg' = 'image/webp';
    if (!outBlob || outBlob.type !== 'image/webp') {
      outBlob = await encodeBlob('image/jpeg');
      outMime = 'image/jpeg';
    }
    if (!outBlob || outBlob.size === 0) {
      return {
        blob: file,
        mimeType: fallbackMime,
        width: target.width,
        height: target.height,
        qualityWarning,
      };
    }

    return {
      blob: outBlob,
      mimeType: outMime,
      width: target.width,
      height: target.height,
      qualityWarning,
    };
  } catch {
    return {blob: file, mimeType: fallbackMime, width: 0, height: 0, qualityWarning: null};
  } finally {
    bitmap?.close?.();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}
