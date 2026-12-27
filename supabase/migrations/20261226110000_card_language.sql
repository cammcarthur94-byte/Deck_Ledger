-- Add card language tracking to inventory_items and card_catalog_cache

alter table public.inventory_items
  add column if not exists language text not null default 'EN';

alter table public.card_catalog_cache
  add column if not exists language text not null default 'EN';

create index if not exists idx_inventory_items_org_language
  on public.inventory_items (org_id, language);

create index if not exists idx_card_catalog_cache_lookup_lang
  on public.card_catalog_cache (game, set_code, collector_number, finish, language);
