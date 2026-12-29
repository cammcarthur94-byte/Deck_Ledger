-- 20261226100000_scan_session_lifecycle.sql: Add explicit open/closed status, closed_at, and close_reason to scan_sessions, plus 'dismissed' status on scan_items

ALTER TABLE public.scan_sessions
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'open';

ALTER TABLE public.scan_sessions
  DROP CONSTRAINT IF EXISTS scan_sessions_status_check;

ALTER TABLE public.scan_sessions
  ADD COLUMN IF NOT EXISTS closed_at timestamptz;

ALTER TABLE public.scan_sessions
  ADD COLUMN IF NOT EXISTS close_reason text
    CHECK (close_reason IN ('completed', 'manual_end'));

-- Backfill existing rows cleanly from is_active
UPDATE public.scan_sessions
SET
  status = CASE WHEN is_active THEN 'open' ELSE 'closed' END,
  closed_at = CASE WHEN is_active THEN NULL ELSE COALESCE(closed_at, updated_at) END,
  close_reason = CASE WHEN is_active THEN NULL ELSE COALESCE(close_reason, 'manual_end') END
WHERE status IS DISTINCT FROM CASE WHEN is_active THEN 'open' ELSE 'closed' END;

ALTER TABLE public.scan_sessions
  ADD CONSTRAINT scan_sessions_status_check
  CHECK (status IN ('open', 'closed'));

CREATE INDEX IF NOT EXISTS idx_scan_sessions_org_status_updated
  ON public.scan_sessions (org_id, status, updated_at DESC);

-- Allow 'dismissed' status on scan_items when a user manually ends a session with unadded cards
ALTER TABLE public.scan_items
  DROP CONSTRAINT IF EXISTS scan_items_status_check;

ALTER TABLE public.scan_items
  ADD CONSTRAINT scan_items_status_check
  CHECK (
    status IN (
      'pending',
      'confirmed',
      'manual_review',
      'committed',
      'dismissed',
      'processing',
      'matched',
      'needs_review',
      'failed'
    )
  );
