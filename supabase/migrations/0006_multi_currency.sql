-- 0006_multi_currency.sql: Multi-Currency & FX Buffer (CAD / USD / EUR) support

-- 1. Organization base currency, FX buffer %, cached/editable reference rates, and last refresh timestamp
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS base_currency text NOT NULL DEFAULT 'CAD'
    CHECK (base_currency IN ('CAD', 'USD', 'EUR')),
  ADD COLUMN IF NOT EXISTS fx_buffer_pct numeric(5,2) NOT NULL DEFAULT 2.00
    CHECK (fx_buffer_pct >= 0 AND fx_buffer_pct <= 50),
  ADD COLUMN IF NOT EXISTS fx_rates_json jsonb NOT NULL DEFAULT '{"USD": 1, "CAD": 1.38, "EUR": 0.92}'::jsonb,
  ADD COLUMN IF NOT EXISTS fx_updated_at timestamptz;

-- Backfill base_currency from legacy currency column where valid
UPDATE public.organizations
SET base_currency = CASE
  WHEN upper(coalesce(currency, '')) IN ('CAD', 'USD', 'EUR') THEN upper(currency)
  ELSE 'CAD'
END
WHERE base_currency IS NULL;

-- 2. Inventory items: preserve original USD reference market value alongside converted market_price
ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS source_currency text NOT NULL DEFAULT 'USD'
    CHECK (source_currency IN ('CAD', 'USD', 'EUR')),
  ADD COLUMN IF NOT EXISTS market_price_usd numeric(10,2)
    CHECK (market_price_usd IS NULL OR market_price_usd >= 0);

UPDATE public.inventory_items
SET market_price_usd = market_price
WHERE market_price_usd IS NULL AND market_price IS NOT NULL AND market_price > 0;

-- 3. Per-channel currency on platform fee configs & marketplace listings
ALTER TABLE public.platform_fee_configs
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'USD'
    CHECK (currency IN ('CAD', 'USD', 'EUR'));

ALTER TABLE public.marketplace_listings
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'USD'
    CHECK (currency IN ('CAD', 'USD', 'EUR'));

CREATE INDEX IF NOT EXISTS idx_marketplace_listings_org_currency
  ON public.marketplace_listings(org_id, currency);
