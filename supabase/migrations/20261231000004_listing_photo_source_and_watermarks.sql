-- Per-card listing image source, preserved scan/catalog URLs, and watermarked output URL.
-- Idempotent: safe to run multiple times in Supabase SQL editor.

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS listing_image_source text NOT NULL DEFAULT 'auto';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.inventory_items'::regclass
      AND conname = 'inventory_items_listing_image_source_check'
  ) THEN
    ALTER TABLE public.inventory_items
      ADD CONSTRAINT inventory_items_listing_image_source_check
      CHECK (listing_image_source IN ('auto', 'scan', 'catalog'));
  END IF;
END $$;

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS watermarked_image_url text;

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS scan_image_url text;

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS catalog_image_url text;

-- Org-level defaults live in organizations.settings JSONB:
--   photoSourceThreshold (default 20)
--   watermarkEnabled (default false)
--   watermarkText (defaults to shop name)
--   watermarkPosition ('bottom-right' | 'bottom-left' | 'top-right' | 'center-subtle')
--   watermarkOpacity (default 0.35, clamped 0.15-0.65)
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS settings jsonb NOT NULL DEFAULT '{}'::jsonb;
