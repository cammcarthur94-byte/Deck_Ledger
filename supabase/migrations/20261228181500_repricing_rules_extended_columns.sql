-- Add extended RepricingRule columns to public.repricing_rules so rules saved from
-- PriceRulesView (including condition_filter, language_filter, min_market_price, etc.)
-- persist without schema-cache errors.

ALTER TABLE public.repricing_rules
  ADD COLUMN IF NOT EXISTS platforms text[],
  ADD COLUMN IF NOT EXISTS condition_filter text,
  ADD COLUMN IF NOT EXISTS language_filter text,
  ADD COLUMN IF NOT EXISTS min_market_price numeric(12,2),
  ADD COLUMN IF NOT EXISTS skip_non_english boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fee_percent_override numeric(6,4),
  ADD COLUMN IF NOT EXISTS fixed_fee_override numeric(10,2),
  ADD COLUMN IF NOT EXISTS priority integer NOT NULL DEFAULT 10;

DO $$
BEGIN
  -- Drop the old constraint first so normalizing legacy rows doesn't trip it
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'repricing_rules_rounding_mode_check'
  ) THEN
    ALTER TABLE public.repricing_rules DROP CONSTRAINT repricing_rules_rounding_mode_check;
  END IF;

  -- Normalize any legacy or null rounding_mode values before enforcing the updated check constraint
  UPDATE public.repricing_rules
  SET rounding_mode = CASE
    WHEN rounding_mode IN ('charm', 'nearest_dollar', 'quarter', 'exact') THEN rounding_mode
    WHEN rounding_mode IN ('none', 'raw') THEN 'exact'
    WHEN rounding_mode ILIKE '%nearest%' OR rounding_mode ILIKE '%dollar%' THEN 'nearest_dollar'
    WHEN rounding_mode ILIKE '%quarter%' THEN 'quarter'
    ELSE 'charm'
  END
  WHERE rounding_mode IS NULL
     OR rounding_mode NOT IN ('charm', 'nearest_dollar', 'quarter', 'exact');

  ALTER TABLE public.repricing_rules
    ADD CONSTRAINT repricing_rules_rounding_mode_check
    CHECK (rounding_mode IN ('charm', 'nearest_dollar', 'quarter', 'exact'));
END $$;
