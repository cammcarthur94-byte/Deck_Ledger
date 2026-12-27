-- 20261226140000_mobile_pairing_pipeline.sql
-- Dedicated mobile pairing sessions + extended scan_items statuses for live pipeline

CREATE TABLE IF NOT EXISTS public.mobile_pairing_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  batch_id uuid NOT NULL REFERENCES public.scan_sessions(id) ON DELETE CASCADE,
  pairing_token text NOT NULL UNIQUE,
  short_code text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'ended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mobile_pairing_short_code
  ON public.mobile_pairing_sessions (short_code, status);

CREATE INDEX IF NOT EXISTS idx_mobile_pairing_batch
  ON public.mobile_pairing_sessions (batch_id);

ALTER TABLE public.mobile_pairing_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mobile_pairing_select_org_member" ON public.mobile_pairing_sessions;
CREATE POLICY "mobile_pairing_select_org_member"
  ON public.mobile_pairing_sessions
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.org_members m
      WHERE m.org_id = mobile_pairing_sessions.org_id
        AND m.user_id = auth.uid()
    )
  );

-- Extend scan_items with batch_id, diagnostic_reason, and live pipeline statuses
ALTER TABLE public.scan_items
  ADD COLUMN IF NOT EXISTS batch_id uuid,
  ADD COLUMN IF NOT EXISTS diagnostic_reason text;

CREATE INDEX IF NOT EXISTS idx_scan_items_batch_id
  ON public.scan_items (batch_id, created_at DESC);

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
