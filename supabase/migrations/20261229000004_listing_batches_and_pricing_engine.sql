-- Bulk Listing Pipeline (listing_batches) & Deterministic Pricing Attribution

CREATE TABLE IF NOT EXISTS public.listing_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  created_by uuid,
  label text,
  target_channels text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'partial_failure', 'failed')),
  total_jobs integer NOT NULL DEFAULT 0,
  published_jobs integer NOT NULL DEFAULT 0,
  failed_jobs integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_listing_batches_org_created
  ON public.listing_batches (org_id, created_at DESC);

ALTER TABLE public.listing_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS listing_batches_tenant ON public.listing_batches;
CREATE POLICY listing_batches_tenant
  ON public.listing_batches
  FOR ALL
  USING (public.is_org_member(org_id))
  WITH CHECK (public.is_org_member(org_id));

ALTER TABLE public.marketplace_sync_queue
  ADD COLUMN IF NOT EXISTS batch_id uuid REFERENCES public.listing_batches(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_marketplace_sync_queue_idempotency
  ON public.marketplace_sync_queue (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_marketplace_sync_queue_batch_status
  ON public.marketplace_sync_queue (batch_id, status)
  WHERE batch_id IS NOT NULL;

ALTER TABLE public.marketplace_listings
  ADD COLUMN IF NOT EXISTS applied_rule_id uuid,
  ADD COLUMN IF NOT EXISTS pricing_source text NOT NULL DEFAULT 'channel_default',
  ADD COLUMN IF NOT EXISTS is_price_locked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS expected_rule_price numeric(12,2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'marketplace_listings_pricing_source_check'
  ) THEN
    ALTER TABLE public.marketplace_listings
      ADD CONSTRAINT marketplace_listings_pricing_source_check
      CHECK (
        pricing_source IN (
          'manual_lock',
          'listing_rule',
          'segment_rule',
          'channel_default',
          'global_floor',
          'missing_price_hold'
        )
      ) NOT VALID;
  END IF;
END $$;
