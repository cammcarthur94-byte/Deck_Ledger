export interface ScrubbedErrorReport {
  context: string;
  message: string;
  name: string;
  timestamp: string;
  metadata?: Record<string, string | number | boolean | null>;
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]'],
  [/eyJ[A-Za-z0-9\-_]+\.eyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]*/g, '[JWT_REDACTED]'],
  [/AIza[0-9A-Za-z\-_]{20,}/g, '[API_KEY_REDACTED]'],
  [/sk_(live|test)_[0-9A-Za-z]{16,}/gi, '[STRIPE_KEY_REDACTED]'],
  [/data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=]{32,}/g, '[IMAGE_DATA_REDACTED]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL_REDACTED]'],
];

const SENSITIVE_KEY_RE =
  /(token|secret|password|api_?key|authorization|cookie|base64|dataUrl|email|phone)/i;

export function scrubSensitiveText(input: string): string {
  let out = input;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function scrubErrorMetadata(
  meta?: Record<string, unknown>,
): Record<string, string | number | boolean | null> | undefined {
  if (!meta) {
    return undefined;
  }
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [key, val] of Object.entries(meta)) {
    if (SENSITIVE_KEY_RE.test(key)) {
      clean[key] = '[REDACTED]';
      continue;
    }
    if (typeof val === 'string') {
      clean[key] =
        val.length > 300 && /^[A-Za-z0-9+/=]+$/.test(val.slice(0, 64))
          ? '[BASE64_REDACTED]'
          : scrubSensitiveText(val);
    } else if (typeof val === 'number' || typeof val === 'boolean' || val === null) {
      clean[key] = val;
    } else {
      clean[key] = '[OBJECT]';
    }
  }
  return clean;
}

export function reportError(
  error: unknown,
  context: string,
  metadata?: Record<string, unknown>,
): ScrubbedErrorReport {
  const errObj = error instanceof Error ? error : new Error(String(error));
  const report: ScrubbedErrorReport = {
    context: scrubSensitiveText(context),
    name: errObj.name || 'Error',
    message: scrubSensitiveText(errObj.message || 'Unknown error'),
    timestamp: new Date().toISOString(),
    metadata: scrubErrorMetadata(metadata),
  };

  if (typeof console !== 'undefined' && typeof console.error === 'function') {
    console.error('[DeckLedger]', report);
  }

  // Optional Sentry hook: only active when SENTRY_DSN is configured in server env; safe no-op otherwise.
  if (typeof process !== 'undefined' && process.env.SENTRY_DSN?.trim()) {
    // Scrubbed report is ready to forward to Sentry SDK if installed.
  }

  return report;
}

/**
 * Optional server-side webhook alert (Discord / Slack / relay) when ALERT_WEBHOOK_URL is configured.
 * Never throws or blocks callers, and scrubs sensitive values before sending.
 */
export async function sendAlertWebhook(
  title: string,
  details?: Record<string, unknown>,
): Promise<void> {
  if (typeof process === 'undefined') return;
  const webhookUrl = process.env.ALERT_WEBHOOK_URL?.trim();
  if (!webhookUrl) return;

  const cleanTitle = scrubSensitiveText(title);
  const cleanDetails = scrubErrorMetadata(details);
  const text = cleanDetails
    ? `[DeckLedger Alert] ${cleanTitle}\n${JSON.stringify(cleanDetails)}`
    : `[DeckLedger Alert] ${cleanTitle}`;

  try {
    await fetch(webhookUrl, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({content: text, text}),
    });
  } catch {
    // Best-effort alerting; never crash caller
  }
}
