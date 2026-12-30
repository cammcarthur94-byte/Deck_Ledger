import {createHash} from 'crypto';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {PlanTier} from '@/src/types/domain';

export const PLAN_MONTHLY_SCAN_LIMITS: Record<PlanTier, number> = {
  starter: 3000,
  pro: 8000,
  business: 20000,
  scale: 50000,
};

export function getMonthlyScanLimit(planTier: PlanTier | string | null | undefined): number {
  if (planTier === 'scale') return PLAN_MONTHLY_SCAN_LIMITS.scale;
  if (planTier === 'pro') return PLAN_MONTHLY_SCAN_LIMITS.pro;
  if (planTier === 'business') return PLAN_MONTHLY_SCAN_LIMITS.business;
  return PLAN_MONTHLY_SCAN_LIMITS.starter;
}

export interface ScanQuotaCheckResult {
  allowed: boolean;
  status: 200 | 429;
  remaining: number;
  limit: number;
  used: number;
  message?: string;
}

export interface DuplicateScanCheckResult<T = unknown> {
  duplicate: boolean;
  key: string;
  existingResult?: T;
}

// In-memory atomic store for demo / local / unit-test execution
const monthlyUsageStore = new Map<string, number>();
const sessionDedupeStore = new Map<string, unknown>();

function getMonthBucketKey(orgId: string, now = new Date()): string {
  const ym = now.toISOString().slice(0, 7);
  return `${orgId}:${ym}`;
}

export function computeImageContentHash(parts: string[]): string {
  const hash = createHash('sha256');
  for (const part of parts) {
    hash.update(part);
  }
  return hash.digest('hex');
}

export function resetScanGuardrailsStoreForTest(): void {
  monthlyUsageStore.clear();
  sessionDedupeStore.clear();
}

export function setOrgMonthlyScanUsageForTest(
  orgId: string,
  usedCount: number,
  now = new Date(),
): void {
  monthlyUsageStore.set(getMonthBucketKey(orgId, now), Math.max(0, usedCount));
}

export function checkDuplicateScanInMemory<T = unknown>(params: {
  orgId: string;
  sessionId?: string | null;
  imageHash?: string | null;
  idempotencyKey?: string | null;
}): DuplicateScanCheckResult<T> {
  const scope = params.sessionId?.trim() || 'default';
  if (params.idempotencyKey?.trim()) {
    const idemKey = `idem:${params.orgId}:${scope}:${params.idempotencyKey.trim()}`;
    if (sessionDedupeStore.has(idemKey)) {
      return {
        duplicate: true,
        key: idemKey,
        existingResult: sessionDedupeStore.get(idemKey) as T,
      };
    }
  }
  if (params.imageHash?.trim()) {
    const imgKey = `img:${params.orgId}:${scope}:${params.imageHash.trim()}`;
    if (sessionDedupeStore.has(imgKey)) {
      return {
        duplicate: true,
        key: imgKey,
        existingResult: sessionDedupeStore.get(imgKey) as T,
      };
    }
    return {duplicate: false, key: imgKey};
  }
  return {
    duplicate: false,
    key: params.idempotencyKey?.trim()
      ? `idem:${params.orgId}:${scope}:${params.idempotencyKey.trim()}`
      : '',
  };
}

export function deriveDeterministicScanKey(params: {
  idempotencyKey?: string | null;
  clientScanId?: string | null;
  imageHash?: string | null;
}): string | null {
  if (params.idempotencyKey?.trim()) return params.idempotencyKey.trim();
  if (params.clientScanId?.trim()) return params.clientScanId.trim();
  if (params.imageHash?.trim()) return `hash:${params.imageHash.trim()}`;
  return null;
}

export async function checkDuplicateScanPersistent<T = unknown>(params: {
  supabase?: SupabaseClient | null;
  orgId: string;
  sessionId?: string | null;
  imageHash?: string | null;
  idempotencyKey?: string | null;
}): Promise<DuplicateScanCheckResult<T>> {
  const effectiveKey = deriveDeterministicScanKey({
    idempotencyKey: params.idempotencyKey,
    imageHash: params.imageHash,
  });
  if (params.supabase && params.sessionId?.trim() && effectiveKey) {
    try {
      const fingerprint = `${params.sessionId.trim()}:${effectiveKey}`;
      const {data} = await params.supabase
        .from('scan_items')
        .select('*')
        .eq('org_id', params.orgId)
        .eq('session_id', params.sessionId.trim())
        .eq('event_fingerprint', fingerprint)
        .maybeSingle();
      if (data && typeof data === 'object') {
        const row = data as {raw_ai_payload?: unknown; status?: string};
        const existingResult = (row.raw_ai_payload ?? row) as T;
        return {
          duplicate: true,
          key: fingerprint,
          existingResult,
        };
      }
      return {duplicate: false, key: fingerprint};
    } catch {
      // Fall through to in-memory store if scan_items/event_fingerprint is unavailable
    }
  }
  return checkDuplicateScanInMemory<T>({
    orgId: params.orgId,
    sessionId: params.sessionId,
    imageHash: params.imageHash,
    idempotencyKey: effectiveKey,
  });
}

export function recordCompletedScanInMemory(params: {
  orgId: string;
  sessionId?: string | null;
  imageHash?: string | null;
  idempotencyKey?: string | null;
  result: unknown;
}): void {
  const scope = params.sessionId?.trim() || 'default';
  if (params.idempotencyKey?.trim()) {
    sessionDedupeStore.set(
      `idem:${params.orgId}:${scope}:${params.idempotencyKey.trim()}`,
      params.result,
    );
  }
  if (params.imageHash?.trim()) {
    sessionDedupeStore.set(
      `img:${params.orgId}:${scope}:${params.imageHash.trim()}`,
      params.result,
    );
  }
}

/**
 * Atomic monthly scan allowance check & increment.
 * Rejects with HTTP 429 before calling Gemini when remaining allowance is 0.
 */
export function consumeMonthlyScanQuota(params: {
  orgId: string;
  planTier?: PlanTier | string | null;
  explicitRemaining?: number | null;
  now?: Date;
}): ScanQuotaCheckResult {
  const limit = getMonthlyScanLimit(params.planTier);
  const bucketKey = getMonthBucketKey(params.orgId, params.now);

  if (typeof params.explicitRemaining === 'number' && params.explicitRemaining <= 0) {
    return {
      allowed: false,
      status: 429,
      remaining: 0,
      limit,
      used: limit,
      message:
        "You've reached this month's scan limit. Existing inventory is still available — upgrade your plan or add a scan pack to keep scanning.",
    };
  }

  const currentUsed = monthlyUsageStore.get(bucketKey) ?? 0;
  if (currentUsed >= limit) {
    return {
      allowed: false,
      status: 429,
      remaining: 0,
      limit,
      used: currentUsed,
      message:
        "You've reached this month's scan limit. Existing inventory is still available — upgrade your plan or add a scan pack to keep scanning.",
    };
  }

  const nextUsed = currentUsed + 1;
  monthlyUsageStore.set(bucketKey, nextUsed);
  return {
    allowed: true,
    status: 200,
    remaining: Math.max(0, limit - nextUsed),
    limit,
    used: nextUsed,
  };
}
