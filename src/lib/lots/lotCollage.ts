import {fetchWithAuth, uploadCardPhotoToStorage} from '@/src/lib/supabaseClient';

export interface LotCollageImage {
  url: string;
  marketPrice?: number | null;
  title?: string | null;
}

function toImageEntry(raw: string | LotCollageImage): LotCollageImage {
  return typeof raw === 'string' ? {url: raw} : raw;
}

function loadObjectUrlImage(objectUrl: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => finish(img);
      img.onerror = () => finish(null);
      img.src = objectUrl;
      if (img.complete && img.naturalWidth > 0) {
        finish(img);
      }
    } catch {
      finish(null);
    }
  });
}

/**
 * Loads a card image through the authenticated same-origin proxy so canvas
 * drawing never depends on third-party CORS headers or public CDN access.
 * Returns null when the proxy rejects a host, auth fails, or the image fails.
 */
export async function loadImageViaProxy(
  url: string,
): Promise<HTMLImageElement | null> {
  const trimmed = url.trim();
  if (!trimmed) return null;
  let objectUrl = '';
  try {
    const response = await fetchWithAuth(
      `/api/inventory/lots/image-proxy?url=${encodeURIComponent(trimmed)}`,
    );
    if (!response.ok) {
      try {
        await response.body?.cancel();
      } catch {
        // ignore cancel errors
      }
      return null;
    }
    const blob = await response.blob();
    if (!blob || blob.size === 0) return null;
    if (
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return null;
    }
    objectUrl = URL.createObjectURL(blob);
    return await loadObjectUrlImage(objectUrl);
  } catch {
    return null;
  } finally {
    if (objectUrl) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore revoke errors
      }
    }
  }
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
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

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  if (!sourceWidth || !sourceHeight) return;
  const scale = Math.min(width / sourceWidth, height / sourceHeight);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  const dx = x + (width - drawWidth) / 2;
  const dy = y + (height - drawHeight) / 2;
  ctx.drawImage(image, dx, dy, drawWidth, drawHeight);
}

/**
 * Generates a 1080x1080 light neutral collage from up to 4 (2x2) or 9 (3x3)
 * card images sorted by market price. Returns null when fewer than 2 images load.
 */
export async function generateLotCollageBlob(
  imageUrls: Array<string | LotCollageImage>,
  badgeText?: string,
): Promise<Blob | null> {
  if (typeof document === 'undefined' || !Array.isArray(imageUrls)) return null;
  const entries = imageUrls
    .map(toImageEntry)
    .filter((entry) => Boolean(entry.url?.trim()))
    .sort((a, b) => (b.marketPrice ?? 0) - (a.marketPrice ?? 0))
    .slice(0, 9);
  if (entries.length < 2) return null;

  const loaded = (
    await Promise.all(
      entries.map(async (entry) => {
        const image = await loadImageViaProxy(entry.url.trim());
        return image ? {image, entry} : null;
      }),
    )
  ).filter((item): item is {image: HTMLImageElement; entry: LotCollageImage} => Boolean(item));

  if (loaded.length < 2) return null;

  const gridSize = loaded.length > 4 ? 3 : 2;
  const selected = loaded.slice(0, gridSize === 3 ? 9 : 4);
  const totalRows = Math.ceil(selected.length / gridSize);

  let canvas: HTMLCanvasElement;
  try {
    canvas = document.createElement('canvas');
  } catch {
    return null;
  }
  const size = 1080;
  canvas.width = size;
  canvas.height = size;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx) return null;

  // Light neutral background
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, size, size);

  const padding = gridSize === 3 ? 36 : 52;
  const gap = gridSize === 3 ? 18 : 26;
  const cell = (size - padding * 2 - gap * (gridSize - 1)) / gridSize;
  // A single row (2 cards) is centered vertically. Rows with fewer cards
  // than the grid width center horizontally, including 3-card and final
  // partial rows in the 3-column layout.
  const startY = totalRows === 1 ? (size - cell) / 2 : padding;

  for (let index = 0; index < selected.length; index += 1) {
    const row = Math.floor(index / gridSize);
    const col = index % gridSize;
    const itemsInRow =
      row === totalRows - 1
        ? selected.length - row * gridSize
        : gridSize;
    const rowWidth = itemsInRow * cell + Math.max(0, itemsInRow - 1) * gap;
    const rowStartX = (size - rowWidth) / 2;
    const x = rowStartX + col * (cell + gap);
    const y = startY + row * (cell + gap);
    const entry = selected[index];
    if (!entry) continue;

    // Rounded white card frame
    roundedRectPath(ctx, x, y, cell, cell, 18);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.save();
    roundedRectPath(ctx, x + 7, y + 7, cell - 14, cell - 14, 12);
    ctx.clip();
    drawCoverImage(ctx, entry.image, x + 7, y + 7, cell - 14, cell - 14);
    ctx.restore();
  }

  if (badgeText?.trim()) {
    const text = badgeText.trim();
    ctx.font = '600 30px system-ui, -apple-system, "Segoe UI", sans-serif';
    const metrics = ctx.measureText(text);
    const badgeWidth = Math.min(size - 96, Math.ceil(metrics.width) + 44);
    const badgeHeight = 56;
    const badgeX = size - padding - badgeWidth;
    const badgeY = size - padding - badgeHeight;
    roundedRectPath(ctx, badgeX, badgeY, badgeWidth, badgeHeight, 28);
    ctx.fillStyle = 'rgba(5, 150, 105, 0.92)';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, size / 2, badgeY + badgeHeight / 2 + 1);
  }

  const blob = await new Promise<Blob | null>((resolve) => {
    try {
      if (typeof canvas.toBlob !== 'function') {
        resolve(null);
        return;
      }
      canvas.toBlob((value) => resolve(value), 'image/webp', 0.9);
    } catch {
      resolve(null);
    }
  });
  return blob;
}

export async function uploadLotCollageToStorage(params: {
  orgId: string;
  lotItemId: string;
  blob: Blob;
}): Promise<{path: string; signedUrl: string | null} | null> {
  if (!params.blob || !params.orgId || !params.lotItemId) return null;
  return uploadCardPhotoToStorage({
    orgId: params.orgId,
    itemId: params.lotItemId,
    file: params.blob,
    extension: 'webp',
    contentType: 'image/webp',
  });
}

export function blobToDataUrl(blob: Blob): Promise<string | null> {
  if (typeof FileReader === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    } catch {
      resolve(null);
    }
  });
}
