import {uploadCardPhotoToStorage} from '@/src/lib/supabaseClient';

export type WatermarkPosition =
  | 'bottom-right'
  | 'bottom-left'
  | 'top-right'
  | 'center-subtle';

export interface WatermarkSettings {
  enabled?: boolean;
  text?: string;
  position?: WatermarkPosition;
  opacity?: number;
}

export interface NormalizedWatermarkSettings {
  enabled: boolean;
  text: string;
  position: WatermarkPosition;
  opacity: number;
}

export const DEFAULT_WATERMARK_POSITION: WatermarkPosition = 'bottom-right';
export const DEFAULT_WATERMARK_OPACITY = 0.35;
export const MIN_WATERMARK_OPACITY = 0.15;
export const MAX_WATERMARK_OPACITY = 0.65;
export const MAX_WATERMARK_DIMENSION = 1600;

export type WatermarkImageSource =
  | HTMLImageElement
  | ImageBitmap
  | HTMLCanvasElement;

export interface WatermarkPlacement {
  boxX: number;
  boxY: number;
  boxWidth: number;
  boxHeight: number;
  textX: number;
  textY: number;
  textAlign: 'left' | 'center';
  fontSize: number;
  paddingX: number;
  margin: number;
  centerSubtle: boolean;
}

const VALID_POSITIONS: readonly WatermarkPosition[] = [
  'bottom-right',
  'bottom-left',
  'top-right',
  'center-subtle',
];

export function normalizeWatermarkSettings(
  settings?: WatermarkSettings | null,
  shopName?: string,
): NormalizedWatermarkSettings {
  const rawOpacity = settings?.opacity;
  const opacity =
    typeof rawOpacity === 'number' && Number.isFinite(rawOpacity)
      ? Math.min(MAX_WATERMARK_OPACITY, Math.max(MIN_WATERMARK_OPACITY, rawOpacity))
      : DEFAULT_WATERMARK_OPACITY;
  const position =
    settings?.position && VALID_POSITIONS.includes(settings.position)
      ? settings.position
      : DEFAULT_WATERMARK_POSITION;
  const text = (settings?.text ?? '').trim() || (shopName ?? '').trim();
  return {
    enabled: Boolean(settings?.enabled),
    text,
    position,
    opacity,
  };
}

export function isAllowedWatermarkImageUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  return /^https:\/\//i.test(trimmed) || /^data:image\//i.test(trimmed) || /^blob:/i.test(trimmed);
}

export function computeWatermarkFontSize(width: number, height: number): number {
  const shortest = Math.max(1, Math.min(width, height));
  return Math.max(14, Math.min(44, Math.round(shortest * 0.03)));
}

function estimateTextWidth(text: string, fontSize: number): number {
  return Math.max(0, text.length * fontSize * 0.58);
}

export function computeWatermarkPlacement(params: {
  width: number;
  height: number;
  textWidth: number;
  fontSize: number;
  position: WatermarkPosition;
  margin?: number;
}): WatermarkPlacement {
  const {width, height, textWidth, fontSize, position} = params;
  const margin = params.margin ?? Math.max(12, Math.round(Math.min(width, height) * 0.025));
  const paddingX = Math.max(8, Math.round(fontSize * 0.55));
  const boxHeight = Math.max(24, Math.round(fontSize * 1.55));
  const boxWidth = Math.max(fontSize, Math.round(textWidth + paddingX * 2));

  if (position === 'center-subtle') {
    const boxX = Math.round((width - boxWidth) / 2);
    const boxY = Math.round((height - boxHeight) / 2);
    return {
      boxX,
      boxY,
      boxWidth,
      boxHeight,
      textX: width / 2,
      textY: boxY + boxHeight / 2,
      textAlign: 'center',
      fontSize,
      paddingX,
      margin,
      centerSubtle: true,
    };
  }

  const bottom = position === 'bottom-right' || position === 'bottom-left';
  const right = position === 'bottom-right' || position === 'top-right';
  const boxX = right ? Math.round(width - boxWidth - margin) : Math.round(margin);
  const boxY = bottom
    ? Math.round(height - boxHeight - margin)
    : Math.round(margin);
  return {
    boxX,
    boxY,
    boxWidth,
    boxHeight,
    textX: boxX + paddingX,
    textY: boxY + boxHeight / 2,
    textAlign: 'left',
    fontSize,
    paddingX,
    margin,
    centerSubtle: false,
  };
}

function getSourceDimensions(source: WatermarkImageSource): {width: number; height: number} {
  if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
    return {
      width: source.naturalWidth || source.width,
      height: source.naturalHeight || source.height,
    };
  }
  if (typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement) {
    return {width: source.width, height: source.height};
  }
  const bitmap = source as ImageBitmap;
  return {width: bitmap.width, height: bitmap.height};
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  if (typeof ctx.roundRect === 'function') {
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
    return;
  }
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawWatermarkOnContext(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  settings: NormalizedWatermarkSettings,
) {
  if (!settings.enabled || !settings.text) return;
  const fontSize = computeWatermarkFontSize(width, height);
  const fontFamily = '"Open Sans", system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.save();
  ctx.font = `600 ${fontSize}px ${fontFamily}`;
  const measured = ctx.measureText ? ctx.measureText(settings.text).width : 0;
  const textWidth = measured > 0 ? measured : estimateTextWidth(settings.text, fontSize);
  const placement = computeWatermarkPlacement({
    width,
    height,
    textWidth,
    fontSize,
    position: settings.position,
  });
  const radius = placement.centerSubtle
    ? Math.round(placement.boxHeight / 2)
    : Math.max(6, Math.round(fontSize * 0.4));

  if (!placement.centerSubtle) {
    ctx.save();
    ctx.globalAlpha = settings.opacity;
    ctx.fillStyle = '#0f172a';
    roundedRectPath(
      ctx,
      placement.boxX,
      placement.boxY,
      placement.boxWidth,
      placement.boxHeight,
      radius,
    );
    ctx.fill();
    ctx.restore();
  }

  ctx.globalAlpha = Math.min(1, settings.opacity * (placement.centerSubtle ? 1.35 : 1.75));
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = placement.textAlign;
  ctx.textBaseline = 'middle';
  if (placement.centerSubtle) {
    ctx.shadowColor = 'rgba(15, 23, 42, 0.75)';
    ctx.shadowBlur = Math.max(4, Math.round(fontSize * 0.35));
  }
  ctx.fillText(settings.text, placement.textX, placement.textY);
  ctx.restore();
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob !== 'function') {
      reject(new Error('Canvas export is not supported in this browser.'));
      return;
    }
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not export watermarked image.'));
      },
      type,
      quality,
    );
  });
}

export async function renderWatermarkedImage(
  source: WatermarkImageSource,
  settings: WatermarkSettings,
  options?: {shopName?: string; maxDimension?: number},
): Promise<Blob> {
  if (typeof document === 'undefined') {
    throw new Error('Watermark rendering requires a browser canvas.');
  }
  const normalized = normalizeWatermarkSettings(settings, options?.shopName);
  const dims = getSourceDimensions(source);
  if (!dims.width || !dims.height) {
    throw new Error('The scan photo has invalid dimensions.');
  }
  const maxDimension = options?.maxDimension ?? MAX_WATERMARK_DIMENSION;
  const scale = Math.min(1, maxDimension / Math.max(dims.width, dims.height));
  const width = Math.max(1, Math.round(dims.width * scale));
  const height = Math.max(1, Math.round(dims.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not create a watermark canvas.');

  ctx.drawImage(source, 0, 0, width, height);
  drawWatermarkOnContext(ctx, width, height, normalized);

  try {
    return await canvasToBlob(canvas, 'image/webp', 0.9);
  } catch {
    // Some browsers (notably older Safari) cannot export WebP; JPEG is the safe fallback.
    return canvasToBlob(canvas, 'image/jpeg', 0.9);
  }
}

export function drawWatermarkedPreview(
  canvas: HTMLCanvasElement,
  source: WatermarkImageSource | null | undefined,
  settings: WatermarkSettings,
  options?: {shopName?: string; width?: number; height?: number},
) {
  if (typeof document === 'undefined') return;
  const width = options?.width ?? 360;
  const height = options?.height ?? 480;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Clean studio placeholder backdrop so merchants can preview before enabling.
  const grad = ctx.createLinearGradient?.(0, 0, width, height);
  if (grad) {
    grad.addColorStop(0, '#f8fafc');
    grad.addColorStop(1, '#e2e8f0');
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = '#f1f5f9';
  }
  ctx.fillRect(0, 0, width, height);

  if (source) {
    try {
      ctx.drawImage(source, 0, 0, width, height);
    } catch {
      // Keep the placeholder if the source cannot be drawn.
    }
  } else {
    const cardW = Math.round(width * 0.68);
    const cardH = Math.round(height * 0.74);
    const cardX = Math.round((width - cardW) / 2);
    const cardY = Math.round((height - cardH) / 2);
    ctx.save();
    ctx.fillStyle = '#ffffff';
    roundedRectPath(ctx, cardX, cardY, cardW, cardH, 14);
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#dbeafe';
    ctx.fillRect(cardX + 16, cardY + 42, cardW - 32, Math.round(cardH * 0.44));
    ctx.restore();
  }

  drawWatermarkOnContext(
    ctx,
    width,
    height,
    normalizeWatermarkSettings(settings, options?.shopName),
  );
}

export function loadImageForWatermark(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (typeof Image === 'undefined') {
      reject(new Error('Image loading requires a browser.'));
      return;
    }
    const img = new Image();
    if (/^https:\/\//i.test(url.trim())) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load the scan photo for watermarking.'));
    img.src = url;
  });
}

export interface ApplyAutoWatermarkParams {
  scanUrl: string;
  orgId: string;
  itemId: string;
  settings: WatermarkSettings;
  shopName?: string;
  /** Catalog/DB images must never be watermarked. */
  source?: 'scan' | 'catalog';
}

export interface AutoWatermarkResult {
  watermarkedUrl: string;
  storagePath: string;
  blob: Blob;
}

/**
 * Watermarks a merchant scan photo and uploads it to a separate storage path so
 * the original unwatermarked scan stays untouched. Returns null for catalog
 * images, disabled watermarks, invalid URLs, or demo mode without Supabase.
 */
export async function applyAutoWatermarkToScanUrl(
  params: ApplyAutoWatermarkParams,
): Promise<AutoWatermarkResult | null> {
  if (params.source === 'catalog') return null;
  const normalized = normalizeWatermarkSettings(params.settings, params.shopName);
  if (!normalized.enabled || !normalized.text) return null;
  if (!isAllowedWatermarkImageUrl(params.scanUrl)) return null;

  let image: HTMLImageElement;
  let blob: Blob;
  try {
    image = await loadImageForWatermark(params.scanUrl);
    blob = await renderWatermarkedImage(image, params.settings, {
      shopName: params.shopName,
    });
  } catch (err) {
    // CORS/tainted-canvas failures fall back cleanly to the unwatermarked scan URL.
    console.warn(
      '[watermark] Using unwatermarked scan URL:',
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
  const extension = blob.type === 'image/jpeg' ? 'jpg' : 'webp';
  let uploaded: Awaited<ReturnType<typeof uploadCardPhotoToStorage>>;
  try {
    uploaded = await uploadCardPhotoToStorage({
      orgId: params.orgId,
      itemId: `watermarked-${params.itemId}`,
      file: blob,
      extension,
      contentType: blob.type || 'image/webp',
    });
  } catch {
    return null;
  }
  if (!uploaded?.signedUrl) return null;
  return {
    watermarkedUrl: uploaded.signedUrl,
    storagePath: uploaded.path,
    blob,
  };
}
