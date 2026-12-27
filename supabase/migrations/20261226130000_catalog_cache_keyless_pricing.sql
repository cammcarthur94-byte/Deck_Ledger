-- Extend card_catalog_cache to support free keyless pricing sources
-- (Scryfall, YGOProDeck, TCGdex, Lorcast, SWU-DB) alongside TCGCSV with 24h price TTL.

ALTER TABLE public.card_catalog_cache
  ALTER COLUMN tcgplayer_product_id DROP NOT NULL,
  ALTER COLUMN category_id DROP NOT NULL,
  ALTER COLUMN group_id DROP NOT NULL;

ALTER TABLE public.card_catalog_cache
  ADD COLUMN IF NOT EXISTS card_key text,
  ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS currency_raw text NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS price_type text NOT NULL DEFAULT 'market',
  ADD COLUMN IF NOT EXISTS condition_basis text NOT NULL DEFAULT 'NM',
  ADD COLUMN IF NOT EXISTS sample_size integer,
  ADD COLUMN IF NOT EXISTS confidence text NOT NULL DEFAULT 'high',
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS idx_card_catalog_cache_card_key
  ON public.card_catalog_cache (card_key)
  WHERE card_key IS NOT NULL;
