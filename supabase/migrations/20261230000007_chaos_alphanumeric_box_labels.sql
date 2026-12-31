-- Additive, idempotent migration to support numerical, alphabetical, and alphanumeric Box IDs.

ALTER TABLE public.chaos_streams
  ADD COLUMN IF NOT EXISTS current_box_label text;

UPDATE public.chaos_streams
SET current_box_label = COALESCE(current_box_label, current_box_number::text, '1')
WHERE current_box_label IS NULL;

ALTER TABLE public.chaos_streams
  ALTER COLUMN current_box_label SET DEFAULT '1';

ALTER TABLE public.chaos_streams
  ALTER COLUMN current_box_label SET NOT NULL;

ALTER TABLE public.storage_locations
  ADD COLUMN IF NOT EXISTS box_label text;

UPDATE public.storage_locations
SET box_label = COALESCE(box_label, box_number::text)
WHERE box_label IS NULL AND box_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_storage_locations_chaos_walk_label
  ON public.storage_locations (org_id, prefix, box_label, bin_number);

ALTER TABLE public.chaos_streams ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.chaos_streams TO authenticated;

DROP POLICY IF EXISTS chaos_streams_tenant ON public.chaos_streams;
CREATE POLICY chaos_streams_tenant
  ON public.chaos_streams
  FOR ALL
  TO authenticated
  USING (public.is_org_member(org_id))
  WITH CHECK (public.is_org_member(org_id));
