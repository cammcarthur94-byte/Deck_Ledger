-- First-class inventory lots: inventory_items.item_type = 'lot' backed by inventory_lot_items.
-- Idempotent: safe to run multiple times.

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS item_type text NOT NULL DEFAULT 'single';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.inventory_items'::regclass
      AND conname = 'inventory_items_item_type_check'
  ) THEN
    ALTER TABLE public.inventory_items
      ADD CONSTRAINT inventory_items_item_type_check
      CHECK (item_type IN ('single', 'lot'));
  END IF;
END $$;

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS lot_card_count integer;

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS lot_pricing_mode text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.inventory_items'::regclass
      AND conname = 'inventory_items_lot_pricing_mode_check'
  ) THEN
    ALTER TABLE public.inventory_items
      ADD CONSTRAINT inventory_items_lot_pricing_mode_check
      CHECK (lot_pricing_mode IS NULL OR lot_pricing_mode IN ('flat', 'percent_of_market', 'per_card'));
  END IF;
END $$;

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS lot_config jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS public.inventory_lot_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  lot_item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
  component_item_id uuid REFERENCES public.inventory_items(id) ON DELETE SET NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_market_price_snapshot numeric(12,2),
  unit_cost_snapshot numeric(12,2),
  card_name_snapshot text,
  set_name_snapshot text,
  condition_snapshot text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_inventory_lot_items_org_lot
  ON public.inventory_lot_items (org_id, lot_item_id);

CREATE INDEX IF NOT EXISTS idx_inventory_lot_items_org_component
  ON public.inventory_lot_items (org_id, component_item_id);

ALTER TABLE public.inventory_lot_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS inventory_lot_items_select ON public.inventory_lot_items;
CREATE POLICY inventory_lot_items_select ON public.inventory_lot_items
  FOR SELECT USING (public.is_org_member(org_id));

DROP POLICY IF EXISTS inventory_lot_items_insert ON public.inventory_lot_items;
CREATE POLICY inventory_lot_items_insert ON public.inventory_lot_items
  FOR INSERT WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS inventory_lot_items_update ON public.inventory_lot_items;
CREATE POLICY inventory_lot_items_update ON public.inventory_lot_items
  FOR UPDATE USING (public.is_org_member(org_id))
  WITH CHECK (public.is_org_member(org_id));

DROP POLICY IF EXISTS inventory_lot_items_delete ON public.inventory_lot_items;
CREATE POLICY inventory_lot_items_delete ON public.inventory_lot_items
  FOR DELETE USING (public.is_org_member(org_id));
