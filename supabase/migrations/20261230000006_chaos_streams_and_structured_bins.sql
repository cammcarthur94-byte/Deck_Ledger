-- Additive, idempotent migration for structured [PREFIX]-[BOX#]-[BIN#] Chaos Streams & Bins.

CREATE TABLE IF NOT EXISTS public.chaos_streams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  prefix text NOT NULL,
  name text NOT NULL,
  current_box_number integer NOT NULL DEFAULT 1 CHECK (current_box_number >= 1),
  current_bin_number integer NOT NULL DEFAULT 1 CHECK (current_bin_number >= 1),
  bin_padding smallint NOT NULL DEFAULT 4 CHECK (bin_padding BETWEEN 1 AND 8),
  max_cards_per_bin integer NOT NULL DEFAULT 50 CHECK (max_cards_per_bin >= 1),
  max_bins_per_box integer CHECK (max_bins_per_box IS NULL OR max_bins_per_box >= 1),
  routing_rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  priority integer NOT NULL DEFAULT 100,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, prefix)
);

ALTER TABLE public.chaos_streams ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS chaos_streams_tenant ON public.chaos_streams;
CREATE POLICY chaos_streams_tenant
  ON public.chaos_streams
  FOR ALL
  USING (public.is_org_member(org_id))
  WITH CHECK (public.is_org_member(org_id));

CREATE INDEX IF NOT EXISTS idx_chaos_streams_org_priority
  ON public.chaos_streams (org_id, is_active, priority);

ALTER TABLE public.storage_locations
  ADD COLUMN IF NOT EXISTS stream_id uuid REFERENCES public.chaos_streams(id) ON DELETE SET NULL;

ALTER TABLE public.storage_locations
  ADD COLUMN IF NOT EXISTS prefix text;

ALTER TABLE public.storage_locations
  ADD COLUMN IF NOT EXISTS box_number integer;

ALTER TABLE public.storage_locations
  ADD COLUMN IF NOT EXISTS bin_number integer;

ALTER TABLE public.storage_locations
  ADD COLUMN IF NOT EXISTS max_capacity integer;

ALTER TABLE public.storage_locations
  ADD COLUMN IF NOT EXISTS is_closed boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_storage_locations_chaos_walk
  ON public.storage_locations (org_id, prefix, box_number, bin_number);
