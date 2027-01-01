export interface MerchantError {
  summary: string;
  details?: string;
}

function rawErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || '';
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const record = err as {message?: unknown; error?: unknown; details?: unknown};
    if (typeof record.message === 'string') return record.message;
    if (typeof record.error === 'string') return record.error;
    if (typeof record.details === 'string') return record.details;
    try {
      return JSON.stringify(err);
    } catch {
      return '';
    }
  }
  return '';
}

export function sanitizeErrorDetails(raw: string): string {
  return raw
    .replace(/(authorization\s*[:=]\s*)(bearer\s+)?[^\s,;]+/gi, '$1[redacted]')
    .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[redacted]')
    .replace(
      /((?:access_token|refresh_token|api[_-]?key|apikey|token|secret|password)\s*["']?\s*[:=]\s*["']?)[^"'\s,}&]+/gi,
      '$1[redacted]',
    )
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, '[redacted-token]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);
}

export function formatMerchantError(err: unknown, fallbackSummary: string): MerchantError {
  const raw = rawErrorMessage(err).trim();
  if (!raw) {
    return {summary: fallbackSummary};
  }
  const lower = raw.toLowerCase();
  const statusMatch = raw.match(/\b(?:http\s*)?([45]\d\d)\b/i);
  const status = statusMatch ? Number(statusMatch[1]) : null;

  let summary = fallbackSummary;
  if (
    status === 401 ||
    status === 403 ||
    /session expired|jwt|invalid token|refresh token|not authenticated|unauthenticated|unauthorized/.test(
      lower,
    )
  ) {
    summary = 'Session expired — please reconnect your account.';
  } else if (
    status === 429 ||
    /rate limit|too many requests|throttl/.test(lower)
  ) {
    summary = 'Too many requests right now. Please wait a moment and try again.';
  } else if (
    /failed to fetch|networkerror|network error|load failed|fetch failed|econnrefused|etimedout|timeout|aborted|offline|dns/.test(
      lower,
    )
  ) {
    summary = 'Could not reach the server. Please try again.';
  } else if (status !== null && status >= 500) {
    summary = 'The server had a problem. Please try again.';
  } else if (
    /unexpected token|json|syntaxerror|not valid json|unexpected end of input|parse error/.test(
      lower,
    )
  ) {
    summary = 'The server returned an unexpected response. Please try again.';
  } else if (status === 400 || status === 422) {
    summary = fallbackSummary;
  }

  const details = sanitizeErrorDetails(raw);
  return details && details !== summary ? {summary, details} : {summary};
}
