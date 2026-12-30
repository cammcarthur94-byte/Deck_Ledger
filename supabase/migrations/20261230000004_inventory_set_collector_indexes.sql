-- Add partial hot-query indexes on inventory_items for set_name and collector_number (F-25)

CREATE INDEX IF NOT EXISTS idx_inventory_items_org_set_name_active
  ON public.inventory_items (org_id, set_name)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_inventory_items_org_collector_number_active
  ON public.inventory_items (org_id, collector_number)
  WHERE deleted_at IS NULL;
