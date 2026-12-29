-- P1-1: Composite indexes for inventory_items and scan_items
-- Note: Supabase migrations execute inside a transaction block, so `CONCURRENTLY`
-- cannot be used here. For large live production tables with active writes, run
-- `CREATE INDEX CONCURRENTLY IF NOT EXISTS ...` manually outside a transaction.

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_inventory_items_org_active_created
  ON public.inventory_items (org_id, created_at DESC, id DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_scan_items_org_created
  ON public.scan_items (org_id, created_at DESC, id DESC);

-- P1-4: Atomic job claiming for marketplace_sync_queue using FOR UPDATE SKIP LOCKED
ALTER TABLE public.marketplace_sync_queue
  ADD COLUMN IF NOT EXISTS claimed_by text,
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz;

CREATE OR REPLACE FUNCTION public.claim_marketplace_sync_jobs(
  p_limit integer DEFAULT 25,
  p_worker_id text DEFAULT NULL,
  p_org_id uuid DEFAULT NULL
)
RETURNS SETOF public.marketplace_sync_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
BEGIN
  RETURN QUERY
  WITH candidate AS (
    SELECT q.id
    FROM public.marketplace_sync_queue q
    WHERE q.status IN ('queued', 'retrying')
      AND q.next_attempt_at <= now()
      AND (p_org_id IS NULL OR q.org_id = p_org_id)
    ORDER BY q.created_at ASC, q.id ASC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.marketplace_sync_queue target
  SET
    status = 'processing',
    claimed_by = p_worker_id,
    claimed_at = now(),
    updated_at = now()
  FROM candidate
  WHERE target.id = candidate.id
  RETURNING target.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_marketplace_sync_jobs(integer, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_marketplace_sync_jobs(integer, text, uuid) TO service_role;
