-- Draft listings intentionally store no external marketplace ID until published.
-- Restore nullable external_listing_id when a hosted database drifted to NOT NULL.
ALTER TABLE public.marketplace_listings
  ALTER COLUMN external_listing_id DROP NOT NULL;
