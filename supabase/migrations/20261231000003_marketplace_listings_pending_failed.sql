-- Live listings start as pending in the UI and only become active when the
-- server-side sync worker receives a real external listing ID. Failed live
-- publishes store the adapter error so operators can see why sync failed.
ALTER TABLE IF EXISTS public.marketplace_listings
  ADD COLUMN IF NOT EXISTS last_error text;

ALTER TABLE public.marketplace_listings
  DROP CONSTRAINT IF EXISTS marketplace_listings_status_check;

ALTER TABLE public.marketplace_listings
  ADD CONSTRAINT marketplace_listings_status_check
  CHECK (status IN ('draft', 'pending', 'active', 'paused', 'ended', 'error', 'failed', 'sold_out'));
