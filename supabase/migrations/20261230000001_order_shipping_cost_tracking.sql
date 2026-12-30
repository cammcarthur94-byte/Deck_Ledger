-- Order Shipping Cost Tracking (buyer-paid shipping_charged vs seller shipping_cost & source)

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS shipping_charged numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS shipping_cost numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS shipping_currency text,
  ADD COLUMN IF NOT EXISTS shipping_cost_source text NOT NULL DEFAULT 'rule_estimate';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_shipping_cost_source_check'
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_shipping_cost_source_check
      CHECK (shipping_cost_source IN ('api_actual', 'rule_estimate', 'manual', 'csv'));
  END IF;
END $$;

UPDATE public.orders
SET shipping_charged = COALESCE(shipping_amount, 0)
WHERE shipping_charged = 0 AND COALESCE(shipping_amount, 0) > 0;
