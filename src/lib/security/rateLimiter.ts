import type {Request} from 'express';

export interface RateLimitCheckResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

const windowStore = new Map<string, number[]>();

export function getClientIp(req: Request): string {
  const forwarded = req.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded[0]) {
    return String(forwarded[0]).split(',')[0].trim();
  }
  const realIp = req.headers?.['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  return req.ip || 'unknown-ip';
}

export function getScanUploadRateLimitPerMinute(): number {
  const raw = Number(process.env.RATE_LIMIT_SCAN_UPLOADS_PER_MINUTE);
  if (Number.isFinite(raw) && raw > 0) {
    return Math.floor(raw);
  }
  return 60;
}

export function getShortCodeRateLimitPerMinute(): number {
  const raw = Number(process.env.RATE_LIMIT_SHORT_CODE_ATTEMPTS_PER_MINUTE);
  if (Number.isFinite(raw) && raw > 0) {
    return Math.floor(raw);
  }
  return 8;
}

export function checkSlidingWindowRateLimit(params: {
  key: string;
  maxRequests: number;
  windowMs?: number;
  nowMs?: number;
}): RateLimitCheckResult {
  const windowMs = params.windowMs ?? 60_000;
  const nowMs = params.nowMs ?? Date.now();
  const maxRequests = Math.max(1, Math.floor(params.maxRequests));
  const cutoff = nowMs - windowMs;

  const existing = windowStore.get(params.key) ?? [];
  const active = existing.filter((ts) => ts > cutoff);

  if (active.length >= maxRequests) {
    windowStore.set(params.key, active);
    const oldest = active[0] ?? nowMs;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + windowMs - nowMs) / 1000),
    );
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  active.push(nowMs);
  windowStore.set(params.key, active);
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - active.length),
    retryAfterSeconds: 0,
  };
}

export function resetRateLimitersForTest(): void {
  windowStore.clear();
}
