export const MOBILE_CARD_MAX_LONG_EDGE = 2048;
export const MOBILE_CARD_MAX_CAP_EDGE = 2560;
export const MOBILE_DETAIL_MAX_LONG_EDGE = 1280;
export const MOBILE_CAPTURE_WEBP_QUALITY = 0.91;
export const DEFAULT_RETICLE_PADDING_RATIO = 0.04;

export interface SourceCropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Maps the on-screen CSS `object-cover` card alignment reticle
 * back to native <video> pixel coordinates, with a ~4% padding margin.
 */
export function computeReticleSourceRect(params: {
  videoWidth: number;
  videoHeight: number;
  containerWidth: number;
  containerHeight: number;
  reticleAspect?: number;
  reticleRatio?: number;
  paddingRatio?: number;
}): SourceCropRect {
  const {
    videoWidth,
    videoHeight,
    containerWidth,
    containerHeight,
    reticleAspect = 5 / 7,
    reticleRatio = 0.82,
    paddingRatio = DEFAULT_RETICLE_PADDING_RATIO,
  } = params;

  if (
    videoWidth <= 0 ||
    videoHeight <= 0 ||
    containerWidth <= 0 ||
    containerHeight <= 0
  ) {
    return {sx: 0, sy: 0, sw: Math.max(1, videoWidth), sh: Math.max(1, videoHeight)};
  }

  // Replicate CSS `object-cover` mapping
  const videoAspect = videoWidth / videoHeight;
  const containerAspect = containerWidth / containerHeight;

  let scale: number;
  let offsetX = 0;
  let offsetY = 0;

  if (videoAspect > containerAspect) {
    // Video is wider than container -> height fits, width is cropped on left/right
    scale = containerHeight / videoHeight;
    const renderedWidth = videoWidth * scale;
    offsetX = (renderedWidth - containerWidth) / 2;
  } else {
    // Video is taller than container -> width fits, height is cropped on top/bottom
    scale = containerWidth / videoWidth;
    const renderedHeight = videoHeight * scale;
    offsetY = (renderedHeight - containerHeight) / 2;
  }

  // Compute on-screen reticle dimensions (matches aspect-[5/7] h-[82%] max-w-[82%])
  let reticleH = containerHeight * reticleRatio;
  let reticleW = reticleH * reticleAspect;
  const maxReticleW = containerWidth * reticleRatio;
  if (reticleW > maxReticleW) {
    reticleW = maxReticleW;
    reticleH = reticleW / reticleAspect;
  }

  const reticleX = (containerWidth - reticleW) / 2;
  const reticleY = (containerHeight - reticleH) / 2;

  // Convert screen reticle box to native video pixels
  const rawSx = (reticleX + offsetX) / scale;
  const rawSy = (reticleY + offsetY) / scale;
  const rawSw = reticleW / scale;
  const rawSh = reticleH / scale;

  const padX = rawSw * paddingRatio;
  const padY = rawSh * paddingRatio;

  const sx = Math.max(0, Math.floor(rawSx - padX));
  const sy = Math.max(0, Math.floor(rawSy - padY));
  const ex = Math.min(videoWidth, Math.ceil(rawSx + rawSw + padX));
  const ey = Math.min(videoHeight, Math.ceil(rawSy + rawSh + padY));

  return {
    sx,
    sy,
    sw: Math.max(1, ex - sx),
    sh: Math.max(1, ey - sy),
  };
}

export function computeTargetDimensions(
  srcWidth: number,
  srcHeight: number,
  maxLongEdge: number = MOBILE_CARD_MAX_LONG_EDGE,
): {width: number; height: number} {
  const longEdge = Math.max(srcWidth, srcHeight);
  if (longEdge <= 0) {
    return {width: 1, height: 1};
  }
  const scale = Math.min(1, maxLongEdge / longEdge);
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  };
}

/**
 * Extracts the bottom 22% text strip (collector number, set code, rarity)
 * from an already reticle-cropped card frame.
 */
export function computeBottomStripRect(
  cardWidth: number,
  cardHeight: number,
): SourceCropRect {
  const sy = Math.max(0, Math.floor(cardHeight * 0.78));
  return {
    sx: 0,
    sy,
    sw: Math.max(1, cardWidth),
    sh: Math.max(1, cardHeight - sy),
  };
}

/**
 * Computes the tight top 18% title bar strip of a reticle-cropped source rect
 * (card name, HP/mana cost, stage/type) in native video pixels.
 */
export function computeTopTitleBarSourceRect(rect: SourceCropRect): SourceCropRect {
  const height = Math.max(1, Math.floor(rect.sh * 0.18));
  return {
    sx: rect.sx,
    sy: rect.sy,
    sw: Math.max(1, rect.sw),
    sh: height,
  };
}

/**
 * Computes the tight bottom 20% strip of a reticle-cropped source rect
 * (collector number, set code, rarity symbol, copyright year) in native video pixels.
 */
export function computeBottom20StripSourceRect(rect: SourceCropRect): SourceCropRect {
  const offsetY = Math.floor(rect.sh * 0.8);
  return {
    sx: rect.sx,
    sy: rect.sy + offsetY,
    sw: Math.max(1, rect.sw),
    sh: Math.max(1, rect.sh - offsetY),
  };
}
