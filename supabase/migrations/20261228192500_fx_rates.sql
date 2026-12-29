-- Create fx_rates table for daily USD -> CAD/EUR/GBP reference exchange rates
CREATE TABLE IF NOT EXISTS public.fx_rates (
  base_currency text NOT NULL,
  target_currency text NOT NULL,
  rate numeric(12,6) NOT NULL CHECK (rate > 0),
  source text NOT NULL DEFAULT 'frankfurter',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (base_currency, target_currency)
);

ALTER TABLE public.fx_rates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fx_rates_select_authenticated" ON public.fx_rates;
CREATE POLICY "fx_rates_select_authenticated"
  ON public.fx_rates
  FOR SELECT
  TO authenticated
  USING (true);

REVOKE INSERT, UPDATE, DELETE ON public.fx_rates FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.fx_rates TO authenticated;
GRANT ALL ON public.fx_rates TO service_role;

INSERT INTO public.fx_rates (base_currency, target_currency, rate, source)
VALUES
  ('USD', 'CAD', 1.380000, 'seed_default'),
  ('USD', 'EUR', 0.920000, 'seed_default'),
  ('USD', 'GBP', 0.790000, 'seed_default')
ON CONFLICT (base_currency, target_currency) DO NOTHING;
