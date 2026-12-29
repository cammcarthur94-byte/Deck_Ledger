-- 0005_live_marketplace_wiring.sql: Encrypted credentials, safe projection view, webhook dedupe, and sync queue
ALTER TABLE public.marketplace_connections
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'simulated' CHECK (mode IN ('live', 'simulated')),
  ADD COLUMN IF NOT EXISTS encrypted_access_token text,
  ADD COLUMN IF NOT EXISTS encrypted_refresh_token text,
  ADD COLUMN IF NOT EXISTS encrypted_webhook_secret text,
  ADD COLUMN IF NOT EXISTS token_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS key_version integer NOT NULL DEFAULT 1;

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
  updated_at
FROM public.marketplace_connections;

REVOKE SELECT ON public.marketplace_connections FROM anon, authenticated;
GRANT SELECT (
  id, org_id, platform, account_label, external_store_id,
  status, mode, token_expires_at, last_synced_at, created_at, updated_at
) ON public.marketplace_connections TO authenticated;
GRANT SELECT ON public.marketplace_connections_safe TO authenticated;

CREATE TABLE IF NOT EXISTS public.marketplace_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ebay', 'shopify', 'wix', 'square')),
  external_event_id text NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  processing_status text NOT NULL DEFAULT 'received' CHECK (processing_status IN ('received', 'processed', 'ignored', 'failed')),
  error_message text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE (platform, external_event_id)
);

CREATE TABLE IF NOT EXISTS public.marketplace_sync_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  connection_id uuid REFERENCES public.marketplace_connections(id) ON DELETE CASCADE,
  listing_id uuid REFERENCES public.marketplace_listings(id) ON DELETE SET NULL,
  platform text NOT NULL CHECK (platform IN ('ebay', 'shopify', 'wix', 'square')),
  operation text NOT NULL CHECK (operation IN ('publish_listing', 'update_price', 'sync_quantity', 'end_listing', 'pull_orders')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'succeeded', 'retrying', 'dead_letter')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_marketplace_sync_queue_pending
  ON public.marketplace_sync_queue (status, next_attempt_at)
  WHERE status IN ('queued', 'retrying');

DROP TRIGGER IF EXISTS trg_marketplace_sync_queue_updated_at ON public.marketplace_sync_queue;
CREATE TRIGGER trg_marketplace_sync_queue_updated_at BEFORE UPDATE ON public.marketplace_sync_queue FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.marketplace_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_sync_queue ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS marketplace_webhook_events_tenant ON public.marketplace_webhook_events;
CREATE POLICY marketplace_webhook_events_tenant ON public.marketplace_webhook_events FOR SELECT USING (org_id IS NOT NULL AND public.is_org_member(org_id));

DROP POLICY IF EXISTS marketplace_sync_queue_tenant ON public.marketplace_sync_queue;
CREATE POLICY marketplace_sync_queue_tenant ON public.marketplace_sync_queue FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));
