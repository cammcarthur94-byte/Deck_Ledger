-- 0007_sorter_bridge.sql: Physical Card Sorter chute mapping and hardware device authentication

-- 1. Map Scan & Sift bins to deterministic physical sorter chute codes (BIN_1..BIN_8, BIN_MANUAL)
ALTER TABLE public.sift_bins
  ADD COLUMN IF NOT EXISTS sorter_bin_code text;

UPDATE public.sift_bins
SET sorter_bin_code = 'BIN_MANUAL'
WHERE (is_system_locked = true OR name = 'Manual Review')
  AND (sorter_bin_code IS NULL OR trim(sorter_bin_code) = '');

-- 2. Physical sorter devices authenticated via SHA-256 hashed Bearer tokens (strict org_id RLS)
CREATE TABLE IF NOT EXISTS public.sorter_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  is_active boolean NOT NULL DEFAULT true,
  default_session_id uuid REFERENCES public.scan_sessions(id) ON DELETE SET NULL,
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sorter_devices_org_active
  ON public.sorter_devices(org_id, is_active);

CREATE INDEX IF NOT EXISTS idx_sorter_devices_token_hash
  ON public.sorter_devices(token_hash);

ALTER TABLE public.sorter_devices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sorter_devices_tenant ON public.sorter_devices;
CREATE POLICY sorter_devices_tenant ON public.sorter_devices
  FOR ALL
  USING (public.is_org_member(org_id))
  WITH CHECK (public.is_org_member(org_id));
