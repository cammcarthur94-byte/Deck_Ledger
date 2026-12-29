-- 20261228000003_order_tracking_confirmation.sql: Tracking Exported -> Confirmed Shipped fulfillment workflow

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_status_check;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_status_check
  CHECK (
    status IN (
      'open',
      'pending',
      'paid',
      'imported',
      'picked',
      'packed',
      'tracking_exported',
      'confirmed_shipped',
      'shipped',
      'needs_attention',
      'canceled',
      'refunded'
    )
  ) NOT VALID;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS tracking_exported_at timestamptz,
  ADD COLUMN IF NOT EXISTS confirmed_shipped_at timestamptz,
  ADD COLUMN IF NOT EXISTS tracking_export_batch_id text,
  ADD COLUMN IF NOT EXISTS fulfillment_note text;

CREATE INDEX IF NOT EXISTS idx_orders_org_status_ordered
  ON public.orders (org_id, status, ordered_at ASC);

CREATE INDEX IF NOT EXISTS idx_orders_org_tracking_batch
  ON public.orders (org_id, tracking_export_batch_id)
  WHERE tracking_export_batch_id IS NOT NULL;
