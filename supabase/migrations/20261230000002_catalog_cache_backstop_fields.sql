-- Authoritative catalog backstop columns on public.card_catalog_cache
-- Additive and idempotent only; preserves all earlier migrations.

ALTER TABLE public.card_catalog_cache
  ADD COLUMN IF NOT EXISTS set_code text,
  ADD COLUMN IF NOT EXISTS release_year smallint,
  ADD COLUMN IF NOT EXISTS valid_finishes text[],
  ADD COLUMN IF NOT EXISTS is_sealed boolean NOT NULL DEFAULT false;

-- Lightweight partial index for fast unsealed single-card verification lookups
CREATE INDEX IF NOT EXISTS idx_card_catalog_cache_unsealed_lookup
  ON public.card_catalog_cache (game, set_code, collector_number)
  WHERE is_sealed = false;
