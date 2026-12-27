-- 0004_listing_templates.sql: Platform listing templates and rendered listing payload columns
CREATE TABLE IF NOT EXISTS public.listing_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ebay', 'shopify', 'wix', 'square')),
  name text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  title_template text NOT NULL,
  description_template text NOT NULL,
  tags_template text NOT NULL DEFAULT '',
  category_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  condition_mapping jsonb NOT NULL DEFAULT '{"NM":"NM","LP":"LP","MP":"MP","HP":"HP","DMG":"DMG"}'::jsonb,
  shipping_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  platform_attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
  payload_template jsonb NOT NULL DEFAULT '{}'::jsonb,
  max_title_length integer NOT NULL DEFAULT 100 CHECK (max_title_length > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.listing_templates
  ADD COLUMN IF NOT EXISTS tags_template text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS category_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS condition_mapping jsonb NOT NULL DEFAULT '{"NM":"NM","LP":"LP","MP":"MP","HP":"HP","DMG":"DMG"}'::jsonb,
  ADD COLUMN IF NOT EXISTS shipping_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS platform_attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS payload_template jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS max_title_length integer NOT NULL DEFAULT 100;

CREATE UNIQUE INDEX IF NOT EXISTS idx_listing_templates_one_default_per_platform
  ON public.listing_templates (org_id, platform)
  WHERE is_default = true;

ALTER TABLE public.marketplace_listings
  ADD COLUMN IF NOT EXISTS template_id uuid REFERENCES public.listing_templates(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rendered_title text,
  ADD COLUMN IF NOT EXISTS rendered_description text,
  ADD COLUMN IF NOT EXISTS rendered_payload jsonb;

DROP TRIGGER IF EXISTS trg_listing_templates_updated_at ON public.listing_templates;
CREATE TRIGGER trg_listing_templates_updated_at BEFORE UPDATE ON public.listing_templates FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.listing_templates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS listing_templates_tenant ON public.listing_templates;
CREATE POLICY listing_templates_tenant ON public.listing_templates FOR ALL USING (public.is_org_member(org_id)) WITH CHECK (public.is_org_member(org_id));
