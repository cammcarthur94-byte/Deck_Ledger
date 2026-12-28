-- TCGplayer CSV round-trip sync:
-- 1. Add tcgplayer_id + fallback match metadata to inventory_items
-- 2. Add shipping weight, value of products, tracking, carrier, and import metadata to orders

ALTER TABLE IF EXISTS public.inventory_items
  ADD COLUMN IF NOT EXISTS tcgplayer_id TEXT,
  ADD COLUMN IF NOT EXISTS tcgplayer_match_meta JSONB;

CREATE INDEX IF NOT EXISTS idx_inventory_items_org_tcgplayer_id
  ON public.inventory_items (org_id, tcgplayer_id)
  WHERE tcgplayer_id IS NOT NULL;

ALTER TABLE IF EXISTS public.orders
  ADD COLUMN IF NOT EXISTS product_weight_oz numeric(10,2),
  ADD COLUMN IF NOT EXISTS value_of_products numeric(12,2),
  ADD COLUMN IF NOT EXISTS tracking_number text,
  ADD COLUMN IF NOT EXISTS carrier text,
  ADD COLUMN IF NOT EXISTS shipping_address text,
  ADD COLUMN IF NOT EXISTS import_meta jsonb;
