import type {SupabaseClient} from '@supabase/supabase-js';
import {getSupabaseClient} from '@/src/lib/supabaseClient';

export type ScanCorrectionErrorType =
  | 'wrong_name'
  | 'wrong_set'
  | 'wrong_number'
  | 'wrong_rarity'
  | 'wrong_finish'
  | 'wrong_language';

export interface ScanPredictionSnapshot {
  name?: string | null;
  set_name?: string | null;
  set_code?: string | null;
  collector_number?: string | null;
  rarity?: string | null;
  finish?: string | null;
  language?: string | null;
  release_year?: number | null;
}

export interface ScanCorrectionRecord {
  id: string;
  scan_item_id: string | null;
  workspace_id: string;
  user_id: string | null;
  game: string;
  image_url: string | null;
  bottom_strip_url: string | null;
  ai_prediction: ScanPredictionSnapshot;
  corrected_values: ScanPredictionSnapshot;
  error_types: ScanCorrectionErrorType[];
  created_at: string;
}

function normStr(v: string | number | null | undefined): string {
  return String(v ?? '')
    .trim()
    .toLowerCase();
}

/**
 * Computes field-level diff between the original AI prediction and user's final corrected values.
 */
export function computeScanCorrectionDiff(
  aiPrediction: ScanPredictionSnapshot,
  correctedValues: ScanPredictionSnapshot,
): {
  hasChanges: boolean;
  errorTypes: ScanCorrectionErrorType[];
} {
  const errorTypes: ScanCorrectionErrorType[] = [];

  if (
    correctedValues.name !== undefined &&
    normStr(aiPrediction.name) !== normStr(correctedValues.name)
  ) {
    errorTypes.push('wrong_name');
  }
  if (
    (correctedValues.set_name !== undefined &&
      normStr(aiPrediction.set_name) !== normStr(correctedValues.set_name)) ||
    (correctedValues.set_code !== undefined &&
      normStr(aiPrediction.set_code) !== normStr(correctedValues.set_code))
  ) {
    errorTypes.push('wrong_set');
  }
  if (
    correctedValues.collector_number !== undefined &&
    normStr(aiPrediction.collector_number) !== normStr(correctedValues.collector_number)
  ) {
    errorTypes.push('wrong_number');
  }
  if (
    correctedValues.rarity !== undefined &&
    normStr(aiPrediction.rarity) !== normStr(correctedValues.rarity)
  ) {
    errorTypes.push('wrong_rarity');
  }
  if (
    correctedValues.finish !== undefined &&
    normStr(aiPrediction.finish) !== normStr(correctedValues.finish)
  ) {
    errorTypes.push('wrong_finish');
  }
  if (
    correctedValues.language !== undefined &&
    normStr(aiPrediction.language) !== normStr(correctedValues.language)
  ) {
    errorTypes.push('wrong_language');
  }

  return {
    hasChanges: errorTypes.length > 0,
    errorTypes,
  };
}

/**
 * Non-blocking background upsert into `scan_corrections`.
 * Deduplicates per (workspace_id, scan_item_id) so rapid edits record the final clean state.
 */
export function recordScanCorrection(params: {
  scanItemId?: string | null;
  workspaceId: string;
  userId?: string | null;
  game: string;
  imageUrl?: string | null;
  bottomStripUrl?: string | null;
  aiPrediction: ScanPredictionSnapshot;
  correctedValues: ScanPredictionSnapshot;
  supabase?: SupabaseClient | null;
}): void {
  const diff = computeScanCorrectionDiff(params.aiPrediction, params.correctedValues);
  if (!diff.hasChanges) {
    return;
  }

  const client = params.supabase ?? getSupabaseClient();
  if (!client || !params.workspaceId) {
    return;
  }

  const payload = {
    scan_item_id: params.scanItemId ?? null,
    workspace_id: params.workspaceId,
    user_id: params.userId ?? null,
    game: params.game || 'Trading Cards',
    image_url: params.imageUrl ?? null,
    bottom_strip_url: params.bottomStripUrl ?? null,
    ai_prediction: params.aiPrediction,
    corrected_values: params.correctedValues,
    error_types: diff.errorTypes,
  };

  void (async () => {
    try {
      if (params.scanItemId) {
        const {data: existing} = await client
          .from('scan_corrections')
          .select('id')
          .eq('workspace_id', params.workspaceId)
          .eq('scan_item_id', params.scanItemId)
          .maybeSingle();

        if (existing?.id) {
          await client
            .from('scan_corrections')
            .update({
              game: payload.game,
              corrected_values: payload.corrected_values,
              error_types: payload.error_types,
            })
            .eq('id', existing.id);
          return;
        }
      }
      await client.from('scan_corrections').insert(payload);
    } catch {
      // Non-blocking: never interrupt Scanning Station editing if table isn't migrated yet
    }
  })();
}

/**
 * Formats 2-3 recent corrections as concise text examples for Pass 2 escalation prompts.
 */
export function formatCorrectionExamplesForPrompt(
  corrections: Array<
    Pick<
      ScanCorrectionRecord,
      'game' | 'ai_prediction' | 'corrected_values' | 'error_types'
    >
  >,
): string {
  if (!corrections || corrections.length === 0) {
    return '';
  }
  const lines = corrections.slice(0, 3).map((c) => {
    const ai = c.ai_prediction ?? {};
    const fix = c.corrected_values ?? {};
    const tags = (c.error_types ?? []).join(', ');
    return `- Past correction (${c.game}${tags ? ` · ${tags}` : ''}): AI read name="${ai.name ?? ''}", set="${ai.set_code ?? ai.set_name ?? ''}", #="${ai.collector_number ?? ''}", finish="${ai.finish ?? ''}", lang="${ai.language ?? ''}" -> User corrected to name="${fix.name ?? ''}", set="${fix.set_code ?? fix.set_name ?? ''}", #="${fix.collector_number ?? ''}", finish="${fix.finish ?? ''}", lang="${fix.language ?? ''}".`;
  });
  return [
    'RECENT SHOP CORRECTIONS (avoid repeating these mistakes):',
    ...lines,
  ].join('\n');
}

export async function fetchRecentCorrectionHints(params: {
  game: string;
  supabase?: SupabaseClient | null;
  limit?: number;
}): Promise<string> {
  if (!params.supabase || !params.game) {
    return '';
  }
  try {
    const {data, error} = await params.supabase
      .from('scan_corrections')
      .select('game, ai_prediction, corrected_values, error_types')
      .eq('game', params.game)
      .order('created_at', {ascending: false})
      .limit(params.limit ?? 3);
    if (error || !Array.isArray(data) || data.length === 0) {
      return '';
    }
    return formatCorrectionExamplesForPrompt(
      data as Array<
        Pick<
          ScanCorrectionRecord,
          'game' | 'ai_prediction' | 'corrected_values' | 'error_types'
        >
      >,
    );
  } catch {
    return '';
  }
}

export function summarizeScanCorrections(
  rows: Array<Pick<ScanCorrectionRecord, 'game' | 'error_types'>>,
): {
  total: number;
  byErrorType: Record<string, number>;
  byGame: Record<string, number>;
} {
  const byErrorType: Record<string, number> = {};
  const byGame: Record<string, number> = {};
  for (const row of rows) {
    const g = row.game || 'Unknown';
    byGame[g] = (byGame[g] ?? 0) + 1;
    for (const err of row.error_types ?? []) {
      byErrorType[err] = (byErrorType[err] ?? 0) + 1;
    }
  }
  return {
    total: rows.length,
    byErrorType,
    byGame,
  };
}
