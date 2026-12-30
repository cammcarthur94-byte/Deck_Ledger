-- Backfill missing card_name, collector_number, and rarity on active inventory_items
-- Safe, idempotent migration with a dry-run preview query included below.

ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS card_name text,
  ADD COLUMN IF NOT EXISTS collector_number text,
  ADD COLUMN IF NOT EXISTS rarity text;

/*
-- ============================================================================
-- DRY-RUN PREVIEW (Run this SELECT alone before executing the transaction)
-- ============================================================================
WITH cleaned_items AS (
  SELECT
    i.id,
    i.org_id,
    i.category,
    i.title,
    i.card_name,
    i.card_number,
    i.collector_number,
    i.set_name,
    i.rarity,
    NULLIF(btrim(regexp_replace(COALESCE(NULLIF(btrim(i.card_name), ''), i.title), '\s*[-–]\s*\d+/\d+\s*$', '')), '') AS next_card_name,
    NULLIF(btrim(regexp_replace(btrim(COALESCE(NULLIF(btrim(i.collector_number), ''), i.card_number)), '^#+', '')), '') AS next_collector_number,
    btrim(regexp_replace(i.set_name, '\s*\([^)]+\)\s*$', '')) AS clean_set_name
  FROM public.inventory_items i
  WHERE i.deleted_at IS NULL
    AND (
      i.card_name IS NULL OR btrim(i.card_name) = ''
      OR i.collector_number IS NULL OR btrim(i.collector_number) = ''
      OR i.rarity IS NULL OR btrim(i.rarity) IN ('', '—', '-')
    )
)
SELECT
  c.id,
  c.category,
  c.title,
  c.next_card_name,
  c.card_number,
  c.next_collector_number,
  c.set_name,
  c.rarity AS current_rarity,
  (
    SELECT CASE WHEN count(*) = 1 THEN max(btrim(cat.rarity)) ELSE NULL END
    FROM public.card_catalog_cache cat
    WHERE lower(btrim(cat.game)) = lower(btrim(c.category))
      AND lower(btrim(cat.card_name)) = lower(c.next_card_name)
      AND lower(btrim(regexp_replace(COALESCE(cat.collector_number, ''), '^#+', ''))) = lower(c.next_collector_number)
      AND (c.clean_set_name = '' OR lower(btrim(cat.set_name)) = lower(c.clean_set_name))
      AND cat.rarity IS NOT NULL
      AND btrim(cat.rarity) <> ''
  ) AS matched_catalog_rarity
FROM cleaned_items c;
*/

BEGIN;

-- 1. Backfill card_name from cleaned title and collector_number from cleaned card_number
UPDATE public.inventory_items
SET
  card_name = COALESCE(
    NULLIF(btrim(regexp_replace(card_name, '\s*[-–]\s*\d+/\d+\s*$', '')), ''),
    NULLIF(btrim(regexp_replace(title, '\s*[-–]\s*\d+/\d+\s*$', '')), ''),
    title
  ),
  title = COALESCE(
    NULLIF(btrim(regexp_replace(title, '\s*[-–]\s*\d+/\d+\s*$', '')), ''),
    title
  ),
  collector_number = COALESCE(
    NULLIF(btrim(regexp_replace(btrim(collector_number), '^#+', '')), ''),
    NULLIF(btrim(regexp_replace(btrim(card_number), '^#+', '')), ''),
    ''
  ),
  card_number = COALESCE(
    NULLIF(btrim(regexp_replace(btrim(card_number), '^#+', '')), ''),
    card_number
  ),
  updated_at = now()
WHERE deleted_at IS NULL
  AND (
    card_name IS NULL
    OR btrim(card_name) = ''
    OR card_name ~ '\s*[-–]\s*\d+/\d+\s*$'
    OR title ~ '\s*[-–]\s*\d+/\d+\s*$'
    OR collector_number IS NULL
    OR btrim(collector_number) = ''
    OR collector_number ~ '^#+'
    OR card_number ~ '^#+'
  );

-- 2. Backfill rarity from card_catalog_cache ONLY on unambiguous (COUNT(*) = 1) matches
WITH unique_catalog_rarities AS (
  SELECT
    i.id AS inventory_id,
    max(btrim(cat.rarity)) AS catalog_rarity
  FROM public.inventory_items i
  JOIN public.card_catalog_cache cat
    ON lower(btrim(cat.game)) = lower(btrim(i.category))
   AND lower(btrim(cat.card_name)) = lower(btrim(regexp_replace(COALESCE(NULLIF(btrim(i.card_name), ''), i.title), '\s*[-–]\s*\d+/\d+\s*$', '')))
   AND lower(btrim(regexp_replace(COALESCE(cat.collector_number, ''), '^#+', ''))) = lower(btrim(regexp_replace(btrim(COALESCE(NULLIF(btrim(i.collector_number), ''), i.card_number)), '^#+', '')))
   AND (
     btrim(regexp_replace(i.set_name, '\s*\([^)]+\)\s*$', '')) = ''
     OR lower(btrim(cat.set_name)) = lower(btrim(regexp_replace(i.set_name, '\s*\([^)]+\)\s*$', '')))
   )
  WHERE i.deleted_at IS NULL
    AND (i.rarity IS NULL OR btrim(i.rarity) IN ('', '—', '-'))
    AND cat.rarity IS NOT NULL
    AND btrim(cat.rarity) <> ''
  GROUP BY i.id
  HAVING count(*) = 1
)
UPDATE public.inventory_items i
SET
  rarity = u.catalog_rarity,
  updated_at = now()
FROM unique_catalog_rarities u
WHERE i.id = u.inventory_id;

COMMIT;
