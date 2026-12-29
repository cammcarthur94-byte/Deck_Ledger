-- Chaos Inventory Workflow: pick_sequence, warehouse zones, slot capacity, internal copy SKU & slot_position

ALTER TABLE public.storage_locations
  ADD COLUMN IF NOT EXISTS pick_sequence integer NOT NULL DEFAULT 1000,
  ADD COLUMN IF NOT EXISTS slot_capacity integer,
  ADD COLUMN IF NOT EXISTS current_slot_count integer NOT NULL DEFAULT 0;

ALTER TABLE public.storage_locations
  ALTER COLUMN zone SET DEFAULT 'pick_face';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'storage_locations_zone_chaos_check'
  ) THEN
    ALTER TABLE public.storage_locations
      ADD CONSTRAINT storage_locations_zone_chaos_check
      CHECK (zone IN ('pick_face', 'overstock', 'buylist', 'bulk')) NOT VALID;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_storage_locations_org_pick_seq
  ON public.storage_locations (org_id, pick_sequence ASC, name ASC);

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS internal_sku text,
  ADD COLUMN IF NOT EXISTS slot_position integer;

CREATE INDEX IF NOT EXISTS idx_inventory_items_org_internal_sku
  ON public.inventory_items (org_id, internal_sku)
  WHERE internal_sku IS NOT NULL;
