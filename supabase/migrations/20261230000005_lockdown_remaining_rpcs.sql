-- Lock down remaining SECURITY DEFINER RPCs against anon/cross-tenant invocation (N-01)

-- 1. seed_default_platform_fee_configs: require authenticated org member or service_role; revoke anon/PUBLIC
CREATE OR REPLACE FUNCTION public.seed_default_platform_fee_configs(p_org_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.role() <> 'service_role' AND (auth.uid() IS NULL OR NOT public.is_org_member(p_org_id)) THEN
    RAISE EXCEPTION 'Access denied for organization';
  END IF;

  INSERT INTO public.platform_fee_configs (org_id, platform, percent_fee, fixed_fee)
  VALUES
    (p_org_id, 'ebay', 13.2500, 0.40),
    (p_org_id, 'shopify', 2.9000, 0.30),
    (p_org_id, 'wix', 2.9000, 0.30),
    (p_org_id, 'square', 2.9000, 0.30),
    (p_org_id, 'mana_pool', 8.5000, 0.30),
    (p_org_id, 'woocommerce', 2.9000, 0.30),
    (p_org_id, 'tcgplayer', 10.2500, 0.30),
    (p_org_id, 'cardmarket', 5.0000, 0.00)
  ON CONFLICT (org_id, platform) DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.seed_default_platform_fee_configs(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.seed_default_platform_fee_configs(uuid) TO authenticated, service_role;

-- 2. claim_marketplace_sync_jobs: server-only (service_role)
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
  IF auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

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

REVOKE ALL ON FUNCTION public.claim_marketplace_sync_jobs(integer, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_marketplace_sync_jobs(integer, text, uuid) TO service_role;
