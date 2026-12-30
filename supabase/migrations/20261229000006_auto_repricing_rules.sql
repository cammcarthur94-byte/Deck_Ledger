-- Automatic Repricing Rules, Pending Price Changes Queue & Price Change Log

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS last_repriced_at timestamptz,
  ADD COLUMN IF NOT EXISTS listed_at timestamptz;

CREATE TABLE IF NOT EXISTS public.price_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  priority integer NOT NULL DEFAULT 100,
  trigger_type text NOT NULL CHECK (trigger_type IN ('aging_unsold', 'market_delta_pct', 'market_drift')),
  scope jsonb NOT NULL DEFAULT '{"exclude_bulk": true}'::jsonb,
  trigger_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  approval_mode text NOT NULL DEFAULT 'queue' CHECK (approval_mode IN ('queue', 'auto')),
  guardrails jsonb NOT NULL DEFAULT '{"max_single_drop_pct": 25, "cooldown_days": 7, "min_delta_amount": 0.10, "min_delta_pct": 2}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_price_rules_org_priority
  ON public.price_rules (org_id, priority ASC, created_at ASC);

ALTER TABLE public.price_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS price_rules_tenant ON public.price_rules;
CREATE POLICY price_rules_tenant
  ON public.price_rules
  FOR ALL
  USING (public.is_org_member(org_id))
  WITH CHECK (public.is_org_member(org_id));

CREATE TABLE IF NOT EXISTS public.pending_price_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  rule_id uuid NOT NULL REFERENCES public.price_rules(id) ON DELETE CASCADE,
  old_price numeric(12,2) NOT NULL,
  proposed_price numeric(12,2) NOT NULL,
  market_price_at_eval numeric(12,2),
  reason text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'applied')),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pending_price_changes_item_pending
  ON public.pending_price_changes (inventory_item_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_pending_price_changes_org_status
  ON public.pending_price_changes (org_id, status, created_at DESC);

ALTER TABLE public.pending_price_changes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pending_price_changes_tenant ON public.pending_price_changes;
CREATE POLICY pending_price_changes_tenant
  ON public.pending_price_changes
  FOR ALL
  USING (public.is_org_member(org_id))
  WITH CHECK (public.is_org_member(org_id));

CREATE TABLE IF NOT EXISTS public.price_change_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  inventory_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  rule_id uuid REFERENCES public.price_rules(id) ON DELETE SET NULL,
  old_price numeric(12,2) NOT NULL,
  new_price numeric(12,2) NOT NULL,
  reason text NOT NULL DEFAULT '',
  applied_by text NOT NULL CHECK (applied_by IN ('rule_auto', 'user_approved')),
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_price_change_log_org_applied
  ON public.price_change_log (org_id, applied_at DESC);

ALTER TABLE public.price_change_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS price_change_log_tenant ON public.price_change_log;
CREATE POLICY price_change_log_tenant
  ON public.price_change_log
  FOR ALL
  USING (public.is_org_member(org_id))
  WITH CHECK (public.is_org_member(org_id));

-- Transactional RPC for applying an auto-reprice or approving a pending price change
CREATE OR REPLACE FUNCTION public.apply_inventory_price_change(
  p_org_id uuid,
  p_inventory_item_id uuid,
  p_rule_id uuid,
  p_new_price numeric,
  p_reason text,
  p_applied_by text,
  p_pending_change_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_price numeric;
  v_now timestamptz := now();
BEGIN
  SELECT list_price INTO v_old_price
  FROM public.inventory_items
  WHERE id = p_inventory_item_id AND org_id = p_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inventory item % not found in org %', p_inventory_item_id, p_org_id;
  END IF;

  UPDATE public.inventory_items
  SET list_price = p_new_price,
      last_repriced_at = v_now,
      updated_at = v_now
  WHERE id = p_inventory_item_id AND org_id = p_org_id;

  IF p_pending_change_id IS NOT NULL THEN
    UPDATE public.pending_price_changes
    SET status = CASE WHEN p_applied_by = 'rule_auto' THEN 'applied' ELSE 'approved' END,
        reviewed_at = v_now
    WHERE id = p_pending_change_id AND org_id = p_org_id;
  END IF;

  INSERT INTO public.price_change_log (
    org_id,
    inventory_item_id,
    rule_id,
    old_price,
    new_price,
    reason,
    applied_by,
    applied_at
  ) VALUES (
    p_org_id,
    p_inventory_item_id,
    p_rule_id,
    COALESCE(v_old_price, 0),
    p_new_price,
    COALESCE(p_reason, ''),
    p_applied_by,
    v_now
  );
END;
$$;
