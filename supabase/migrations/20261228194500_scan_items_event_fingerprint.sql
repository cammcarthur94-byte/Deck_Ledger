-- Add event_fingerprint to scan_items for per-session idempotent deduplication
-- Derived from session_id + per-capture idempotency_key (never card name or filename alone),
-- so 5+ physical copies of the same card in one batch are preserved while retries stay idempotent.

ALTER TABLE public.scan_items
  ADD COLUMN IF NOT EXISTS event_fingerprint text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_scan_items_session_event_fingerprint
  ON public.scan_items (session_id, event_fingerprint)
  WHERE event_fingerprint IS NOT NULL;
