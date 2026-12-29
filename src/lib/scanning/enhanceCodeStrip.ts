export const CODE_STRIP_WEBP_QUALITY = 0.91;
export const CODE_STRIP_GLARE_THRESHOLD = 0.18;
export const CODE_STRIP_NEAR_WHITE_LUMA = 245;

export interface CodeStripGlareResult {
  glareRatio: number;
  hasGlareWarning: boolean;
}

export interface EnhanceCodeStripOptions {
  /** Optional A/B flag; when false, skips contrast/sharpening while still checking glare */
  enhanceCodeStrip?: boolean;
  /** Unsharp-mask strength (subtle default 0.35) */
  sharpenAmount?: number;
}

export interface EnhanceCodeStripResult {
  data: Uint8ClampedArray;
  glareRatio: number;
  hasGlareWarning: boolean;
  enhanced: boolean;
}

/**
 * Evaluates specular hotspot ratio strictly on the cropped code strip region.
 * Returns `hasGlareWarning: true` when > 18% of pixels are clipped near-white.
 */
export function evaluateCodeStripGlare(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): CodeStripGlareResult {
  const pixelCount = Math.floor(width) * Math.floor(height);
  if (pixelCount <= 0 || rgba.length < pixelCount * 4) {
    return {glareRatio: 0, hasGlareWarning: false};
  }

  let clippedCount = 0;
  for (let i = 0; i < pixelCount; i += 1) {
    const idx = i * 4;
    const r = rgba[idx] ?? 0;
    const g = rgba[idx + 1] ?? 0;
    const b = rgba[idx + 2] ?? 0;
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    if (luma >= CODE_STRIP_NEAR_WHITE_LUMA) {
      clippedCount += 1;
    }
  }

  const glareRatio = Number((clippedCount / pixelCount).toFixed(4));
  return {
    glareRatio,
    hasGlareWarning: glareRatio > CODE_STRIP_GLARE_THRESHOLD,
  };
}

function clampByte(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

/**
 * Applies mild percentile luminance stretching (clamped so noise isn't blown out)
 * plus a subtle 3x3 unsharp-mask kernel on an RGBA pixel buffer.
 */
export function enhanceCodeStripBuffer(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options?: EnhanceCodeStripOptions,
): EnhanceCodeStripResult {
  const w = Math.floor(width);
  const h = Math.floor(height);
  const pixelCount = w * h;
  const glare = evaluateCodeStripGlare(rgba, w, h);

  if (
    options?.enhanceCodeStrip === false ||
    w < 3 ||
    h < 3 ||
    rgba.length < pixelCount * 4
  ) {
    return {
      data: new Uint8ClampedArray(rgba),
      glareRatio: glare.glareRatio,
      hasGlareWarning: glare.hasGlareWarning,
      enhanced: false,
    };
  }

  // 1. Build luminance histogram for gentle 2%..98% percentile stretch
  const hist = new Uint32Array(256);
  for (let i = 0; i < pixelCount; i += 1) {
    const idx = i * 4;
    const luma = clampByte(
      0.299 * (rgba[idx] ?? 0) +
        0.587 * (rgba[idx + 1] ?? 0) +
        0.114 * (rgba[idx + 2] ?? 0),
    );
    hist[luma] += 1;
  }

  const lowTarget = Math.floor(pixelCount * 0.02);
  const highTarget = Math.ceil(pixelCount * 0.98);
  let cumulative = 0;
  let pLow = 0;
  let pHigh = 255;
  let foundLow = false;

  for (let bin = 0; bin < 256; bin += 1) {
    cumulative += hist[bin];
    if (!foundLow && cumulative >= lowTarget) {
      pLow = bin;
      foundLow = true;
    }
    if (cumulative >= highTarget) {
      pHigh = bin;
      break;
    }
  }

  // Clamp stretch gain so flat/noisy dark strips don't get amplified
  const rawSpan = Math.max(1, pHigh - pLow);
  const effectiveSpan = Math.max(48, rawSpan);
  const gain = Math.min(2.0, 255 / effectiveSpan);
  const midpoint = (pLow + pHigh) * 0.5;

  const stretched = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < pixelCount; i += 1) {
    const idx = i * 4;
    for (let c = 0; c < 3; c += 1) {
      const val = rgba[idx + c] ?? 0;
      const mapped = (val - midpoint) * gain + 127.5;
      stretched[idx + c] = clampByte(mapped);
    }
    stretched[idx + 3] = rgba[idx + 3] ?? 255;
  }

  // 2. Subtle 3x3 unsharp-mask kernel (Gaussian 3x3 blur subtracted from stretched)
  const sharpenAmount = Math.max(0, Math.min(0.8, options?.sharpenAmount ?? 0.35));
  const out = new Uint8ClampedArray(stretched);

  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const centerIdx = (y * w + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        const tl = stretched[((y - 1) * w + (x - 1)) * 4 + c];
        const tc = stretched[((y - 1) * w + x) * 4 + c];
        const tr = stretched[((y - 1) * w + (x + 1)) * 4 + c];
        const ml = stretched[(y * w + (x - 1)) * 4 + c];
        const mc = stretched[centerIdx + c];
        const mr = stretched[(y * w + (x + 1)) * 4 + c];
        const bl = stretched[((y + 1) * w + (x - 1)) * 4 + c];
        const bc = stretched[((y + 1) * w + x) * 4 + c];
        const br = stretched[((y + 1) * w + (x + 1)) * 4 + c];

        const blurred =
          (tl + 2 * tc + tr + 2 * ml + 4 * mc + 2 * mr + bl + 2 * bc + br) / 16;
        const sharpened = mc + sharpenAmount * (mc - blurred);
        out[centerIdx + c] = clampByte(sharpened);
      }
    }
  }

  return {
    data: out,
    glareRatio: glare.glareRatio,
    hasGlareWarning: glare.hasGlareWarning,
    enhanced: true,
  };
}

/**
 * HTML5 Canvas wrapper that runs mild contrast/sharpness enhancement and glare
 * detection strictly on the cropped code-strip canvas.
 */
export function preprocessCodeStripCanvas(
  canvas: HTMLCanvasElement,
  options?: EnhanceCodeStripOptions,
): CodeStripGlareResult & {enhanced: boolean} {
  if (canvas.width <= 0 || canvas.height <= 0) {
    return {glareRatio: 0, hasGlareWarning: false, enhanced: false};
  }
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) {
    return {glareRatio: 0, hasGlareWarning: false, enhanced: false};
  }
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const result = enhanceCodeStripBuffer(
    imageData.data,
    canvas.width,
    canvas.height,
    options,
  );
  if (result.enhanced) {
    imageData.data.set(result.data);
    ctx.putImageData(imageData, 0, 0);
  }
  return {
    glareRatio: result.glareRatio,
    hasGlareWarning: result.hasGlareWarning,
    enhanced: result.enhanced,
  };
}
