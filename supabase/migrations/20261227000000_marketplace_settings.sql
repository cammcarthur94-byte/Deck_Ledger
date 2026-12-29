-- 20261227000000_marketplace_settings.sql: Add per-marketplace settings JSONB column
ALTER TABLE public.marketplace_connections
  ADD COLUMN IF NOT EXISTS settings jsonb NOT NULL DEFAULT '{}'::jsonb;

DROP VIEW IF EXISTS public.marketplace_connections_safe;
CREATE OR REPLACE VIEW public.marketplace_connections_safe
WITH (security_invoker = true) AS
SELECT
  id,
  org_id,
  platform,
  account_label,
  external_store_id,
  status,
  mode,
  token_expires_at,
  last_synced_at,
  created_at,
  updated_at,
  settings
FROM public.marketplace_connections;

GRANT SELECT (
  id, org_id, platform, account_label, external_store_id,
  status, mode, token_expires_at, settings, last_synced_at, created_at, updated_at
) ON public.marketplace_connections TO authenticated;
GRANT SELECT ON public.marketplace_connections_safe TO authenticated;
