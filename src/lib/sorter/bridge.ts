import type {GeminiCardScanResult} from '@/src/lib/scanning/classification';
import {evaluateSiftCandidate} from '@/src/lib/sifting/siftEngine';
import type {SiftBin, SiftRule} from '@/src/types/domain';

export const MANUAL_REVIEW_CHUTE_CODE = 'BIN_MANUAL';

export const SORTER_CHUTE_CODES = [
  'BIN_1',
  'BIN_2',
  'BIN_3',
  'BIN_4',
  'BIN_5',
  'BIN_6',
  'BIN_7',
  'BIN_8',
] as const;

export type SorterChuteCode = (typeof SORTER_CHUTE_CODES)[number] | typeof MANUAL_REVIEW_CHUTE_CODE;

export const SORTER_MIN_CONFIDENCE_PCT = 75;

const ACCEPTED_IMAGE_QUALITIES = new Set(['good', 'clear', 'sharp', 'excellent']);

export async function sha256HexBrowserSafe(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateSorterDeviceToken(): string {
  const rawBytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(rawBytes);
  const hex = Array.from(rawBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `dl_srt_${hex}`;
}

export function resolveBinChuteCode(bin: Pick<SiftBin, 'is_system_locked' | 'name' | 'sorter_bin_code' | 'bin_code' | 'sort_order'>): string {
  if (bin.is_system_locked || bin.name === 'Manual Review') {
    return MANUAL_REVIEW_CHUTE_CODE;
  }
  const explicit = bin.sorter_bin_code?.trim();
  if (explicit) {
    return explicit;
  }
  const slotIndex = Math.max(1, Math.min(8, (bin.sort_order || 1)));
  return `BIN_${slotIndex}`;
}

export interface SorterScanHardwareResponse {
  ok: true;
  scanItemId: string;
  binId: string;
  binCode: string;
  binName: string;
  confidence: number;
  needsReview: boolean;
  reasons: string[];
  card: {
    game: string | null;
    name: string;
    setName: string | null;
    setCode: string | null;
    collectorNumber: string | null;
    rarity: string | null;
    finish: string;
    condition: string;
    imageQuality: string;
  };
}

export function normalizeConfidencePct(confidence: number): number {
  if (!Number.isFinite(confidence) || confidence <= 0) {
    return 0;
  }
  if (confidence <= 1) {
    return Math.round(confidence * 100);
  }
  return Math.max(0, Math.min(100, Math.round(confidence)));
}

export function evaluateSorterRouting(params: {
  scanItemId: string;
  scan: Pick<
    GeminiCardScanResult,
    | 'game'
    | 'cardName'
    | 'setName'
    | 'setCode'
    | 'collectorNumber'
    | 'rarity'
    | 'finish'
    | 'conditionEstimate'
    | 'imageQuality'
    | 'confidence'
  > & {estimatedPrice?: number | null};
  rules: SiftRule[];
  bins: SiftBin[];
}): SorterScanHardwareResponse {
  const manualBin =
    params.bins.find((b) => b.is_system_locked || b.name === 'Manual Review') ?? params.bins[0];

  if (!manualBin) {
    throw new Error('Organization has no sift bins configured.');
  }

  const confidencePct = normalizeConfidencePct(params.scan.confidence);
  const confidenceRatio = confidencePct / 100;
  const gameClean = params.scan.game?.trim() ?? '';
  const isGameMissing =
    !gameClean ||
    gameClean.toLowerCase() === 'unknown' ||
    gameClean.toLowerCase() === 'unidentified';
  const finishClean = (params.scan.finish ?? 'unknown').trim().toLowerCase();
  const qualityClean = (params.scan.imageQuality ?? '').trim().toLowerCase();
  const isQualityGood = ACCEPTED_IMAGE_QUALITIES.has(qualityClean);

  const hardwareReasons: string[] = [];
  if (confidencePct < SORTER_MIN_CONFIDENCE_PCT) {
    hardwareReasons.push(`Confidence ${confidencePct}% is below ${SORTER_MIN_CONFIDENCE_PCT}% hardware floor`);
  }
  if (isGameMissing) {
    hardwareReasons.push('Card game could not be reliably identified');
  }
  if (!finishClean || finishClean === 'unknown') {
    hardwareReasons.push('Finish is unknown');
  }
  if (!isQualityGood) {
    hardwareReasons.push(`Image quality "${params.scan.imageQuality || 'unknown'}" requires manual check`);
  }

  const buildCardBlock = () => ({
    game: isGameMissing ? null : gameClean,
    name: params.scan.cardName || 'Unidentified Card',
    setName: params.scan.setName ?? null,
    setCode: params.scan.setCode ?? null,
    collectorNumber: params.scan.collectorNumber ?? null,
    rarity: params.scan.rarity ?? null,
    finish: finishClean || 'unknown',
    condition: params.scan.conditionEstimate || 'NM',
    imageQuality: params.scan.imageQuality || 'unknown',
  });

  if (hardwareReasons.length > 0) {
    return {
      ok: true,
      scanItemId: params.scanItemId,
      binId: manualBin.id,
      binCode: MANUAL_REVIEW_CHUTE_CODE,
      binName: manualBin.name,
      confidence: confidencePct,
      needsReview: true,
      reasons: hardwareReasons,
      card: buildCardBlock(),
    };
  }

  const evalResult = evaluateSiftCandidate({
    candidate: {
      id: params.scanItemId,
      title: params.scan.cardName,
      category: gameClean,
      set_name: params.scan.setName ?? '',
      card_number: params.scan.collectorNumber ?? '',
      rarity: params.scan.rarity,
      finish: finishClean,
      condition: params.scan.conditionEstimate || 'NM',
      market_price: params.scan.estimatedPrice ?? null,
      confidence: confidenceRatio,
      image_quality: qualityClean,
    },
    rules: params.rules,
    bins: params.bins,
  });

  const targetBin = params.bins.find((b) => b.id === evalResult.targetBinId) ?? manualBin;
  const needsReview =
    evalResult.lockedToManualReview ||
    targetBin.is_system_locked ||
    targetBin.name === 'Manual Review';

  return {
    ok: true,
    scanItemId: params.scanItemId,
    binId: targetBin.id,
    binCode: needsReview ? MANUAL_REVIEW_CHUTE_CODE : resolveBinChuteCode(targetBin),
    binName: targetBin.name,
    confidence: confidencePct,
    needsReview,
    reasons: evalResult.safetyReasons,
    card: buildCardBlock(),
  };
}
