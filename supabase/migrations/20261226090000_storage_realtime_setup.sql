-- 20261226090000_storage_realtime_setup.sql
-- Configures private shop-scoped card photo storage (`card-photos`) and enables
-- Supabase Realtime change streams for scan_items, inventory_items, and orders.

-- 1. Create private `card-photos` Storage bucket (10 MB max, WebP / JPEG / PNG)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'card-photos',
  'card-photos',
  false,
  10485760,
  ARRAY['image/webp', 'image/jpeg', 'image/png']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 2. Strict org_id folder isolation on storage.objects (path format: {org_id}/{item_id}.{ext})
DROP POLICY IF EXISTS "Org members can view their shop card photos" ON storage.objects;
CREATE POLICY "Org members can view their shop card photos"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'card-photos'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.is_org_member(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS "Org members can upload their shop card photos" ON storage.objects;
CREATE POLICY "Org members can upload their shop card photos"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'card-photos'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.is_org_member(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS "Org members can update their shop card photos" ON storage.objects;
CREATE POLICY "Org members can update their shop card photos"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'card-photos'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.is_org_member(((storage.foldername(name))[1])::uuid)
  );

DROP POLICY IF EXISTS "Org members can delete their shop card photos" ON storage.objects;
CREATE POLICY "Org members can delete their shop card photos"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'card-photos'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.is_org_member(((storage.foldername(name))[1])::uuid)
  );

-- 3. Enable Realtime streams idempotently for live scan queue, inventory, and orders
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'scan_items'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.scan_items;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'inventory_items'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.inventory_items;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'orders'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
    END IF;
  END IF;
END
$$;
