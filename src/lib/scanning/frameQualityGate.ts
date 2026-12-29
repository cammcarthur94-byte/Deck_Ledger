export type FrameQualityIssue = 'glare' | 'blurry' | 'underexposed';

export interface FrameQualityReport {
  ok: boolean;
  issue: FrameQualityIssue | null;
  hardReject: boolean;
  message: string | null;
  meanLuminance: number;
  glareRatio: number;
  blurScore: number;
  laplacianVariance: number;
}

const ANALYSIS_MAX_WIDTH = 220;
const UNDEREXPOSED_LUMA_THRESHOLD = 42;
const GLARE_LUMA_THRESHOLD = 244;
const GLARE_RATIO_THRESHOLD = 0.14;
export const LAPLACIAN_VARIANCE_BLUR_THRESHOLD = 45;

const ISSUE_MESSAGES: Record<FrameQualityIssue, string> = {
  glare: 'Glare detected — tilt slightly or retake',
  blurry: 'Photo is blurry — hold steady and fill the frame',
  underexposed: 'Too dark — move to brighter light or turn on flashlight',
};

/**
 * Pure pixel-buffer check for Laplacian variance sharpness, underexposure, and heavy glare hotspots.
 * Designed to run on a downsampled RGBA buffer in a few milliseconds.
 */
export function analyzeFrameQualityData(
  rgba: Uint8ClampedArray | number[],
  width: number,
  height: number,
): FrameQualityReport {
  if (width < 4 || height < 4 || rgba.length < width * height * 4) {
    return {
      ok: true,
      issue: null,
      hardReject: false,
      message: null,
      meanLuminance: 128,
      glareRatio: 0,
      blurScore: 20,
      laplacianVariance: 200,
    };
  }

  const total = width * height;
  const gray = new Uint8Array(total);
  let lumaSum = 0;
  let glarePixels = 0;

  for (let i = 0; i < total; i += 1) {
    const idx = i * 4;
    const r = rgba[idx] ?? 0;
    const g = rgba[idx + 1] ?? 0;
    const b = rgba[idx + 2] ?? 0;
    const luma = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    gray[i] = luma;
    lumaSum += luma;

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const isNearWhite = maxC - minC <= 26;
    if (luma >= GLARE_LUMA_THRESHOLD && isNearWhite) {
      glarePixels += 1;
    }
  }

  const meanLuminance = lumaSum / total;
  const glareRatio = glarePixels / total;

  // Compute Laplacian variance and mean gradient inside the central 80% card region
  const xStart = Math.max(1, Math.floor(width * 0.1));
  const xEnd = Math.min(width - 1, Math.ceil(width * 0.9));
  const yStart = Math.max(1, Math.floor(height * 0.1));
  const yEnd = Math.min(height - 1, Math.ceil(height * 0.9));

  let gradSum = 0;
  let lapSum = 0;
  let lapSqSum = 0;
  let sampleCount = 0;

  for (let y = yStart; y < yEnd; y += 1) {
    const rowOffset = y * width;
    for (let x = xStart; x < xEnd; x += 1) {
      const idx = rowOffset + x;
      const gx = Math.abs(gray[idx + 1] - gray[idx - 1]);
      const gy = Math.abs(gray[idx + width] - gray[idx - width]);
      gradSum += gx + gy;

      const lap =
        4 * gray[idx] -
        gray[idx - 1] -
        gray[idx + 1] -
        gray[idx - width] -
        gray[idx + width];
      lapSum += lap;
      lapSqSum += lap * lap;
      sampleCount += 1;
    }
  }

  const blurScore = sampleCount > 0 ? gradSum / sampleCount : 0;
  const lapMean = sampleCount > 0 ? lapSum / sampleCount : 0;
  const laplacianVariance =
    sampleCount > 0 ? Math.max(0, lapSqSum / sampleCount - lapMean * lapMean) : 0;

  let issue: FrameQualityIssue | null = null;
  if (laplacianVariance < LAPLACIAN_VARIANCE_BLUR_THRESHOLD) {
    issue = 'blurry';
  } else if (glareRatio > GLARE_RATIO_THRESHOLD) {
    issue = 'glare';
  } else if (meanLuminance < UNDEREXPOSED_LUMA_THRESHOLD) {
    issue = 'underexposed';
  }

  return {
    ok: issue === null,
    issue,
    hardReject: issue === 'blurry',
    message: issue ? ISSUE_MESSAGES[issue] : null,
    meanLuminance,
    glareRatio,
    blurScore,
    laplacianVariance,
  };
}

/**
 * Downsamples `sourceCanvas` onto a temporary canvas and evaluates
 * Laplacian variance sharpness, underexposure, and glare without blocking the UI thread.
 */
export function evaluateCanvasFrameQuality(
  sourceCanvas: HTMLCanvasElement,
): FrameQualityReport {
  if (
    typeof document === 'undefined' ||
    sourceCanvas.width < 4 ||
    sourceCanvas.height < 4
  ) {
    return {
      ok: true,
      issue: null,
      hardReject: false,
      message: null,
      meanLuminance: 128,
      glareRatio: 0,
      blurScore: 20,
      laplacianVariance: 200,
    };
  }

  const scale = Math.min(1, ANALYSIS_MAX_WIDTH / sourceCanvas.width);
  const w = Math.max(8, Math.round(sourceCanvas.width * scale));
  const h = Math.max(8, Math.round(sourceCanvas.height * scale));
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = w;
  sampleCanvas.height = h;
  const ctx = sampleCanvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) {
    return {
      ok: true,
      issue: null,
      hardReject: false,
      message: null,
      meanLuminance: 128,
      glareRatio: 0,
      blurScore: 20,
      laplacianVariance: 200,
    };
  }
  ctx.drawImage(sourceCanvas, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  return analyzeFrameQualityData(imgData.data, w, h);
}
