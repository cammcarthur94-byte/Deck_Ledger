-- Pre-publish, queued, failed, and CSV-staged rows can have no external listing ID.
-- DROP NOT NULL is idempotent when the column is already nullable.
ALTER TABLE IF EXISTS public.marketplace_listings
  ALTER COLUMN external_listing_id DROP NOT NULL;
