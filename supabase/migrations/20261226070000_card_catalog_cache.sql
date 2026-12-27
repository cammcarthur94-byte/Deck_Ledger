-- Shared card catalog cache populated daily from TCGCSV public endpoints
-- Readable by authenticated users; writable strictly by server service_role (no client write policies)

create table if not exists public.card_catalog_cache (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'tcgcsv',
  tcgplayer_product_id integer not null,
  category_id integer not null,
  group_id integer not null,
  game text not null,
  card_name text not null,
  set_name text not null,
  set_code text,
  collector_number text,
  rarity text,
  release_year integer,
  finish text not null default 'unknown'
    check (finish in ('normal', 'holo', 'reverse_holo', 'etched', 'unknown')),
  allowed_finishes text[] not null default '{}',
  image_url text,
  market_price_usd numeric(10, 2),
  low_price_usd numeric(10, 2),
  mid_price_usd numeric(10, 2),
  high_price_usd numeric(10, 2),
  direct_low_price_usd numeric(10, 2),
  metadata_updated_at timestamptz not null default now(),
  price_updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Ensure columns exist cleanly when upgrading an earlier card_catalog_cache table
alter table public.card_catalog_cache
  add column if not exists source text not null default 'tcgcsv',
  add column if not exists tcgplayer_product_id integer,
  add column if not exists category_id integer,
  add column if not exists group_id integer,
  add column if not exists release_year integer,
  add column if not exists finish text not null default 'unknown',
  add column if not exists allowed_finishes text[] not null default '{}',
  add column if not exists image_url text,
  add column if not exists market_price_usd numeric(10, 2),
  add column if not exists low_price_usd numeric(10, 2),
  add column if not exists mid_price_usd numeric(10, 2),
  add column if not exists high_price_usd numeric(10, 2),
  add column if not exists direct_low_price_usd numeric(10, 2),
  add column if not exists metadata_updated_at timestamptz not null default now(),
  add column if not exists price_updated_at timestamptz not null default now();

-- Idempotent daily upsert key
create unique index if not exists idx_card_catalog_cache_source_product_finish
  on public.card_catalog_cache (source, tcgplayer_product_id, finish);

-- Fast lookup index for scanner verification and pricing queries
create index if not exists idx_card_catalog_cache_lookup
  on public.card_catalog_cache (game, set_code, collector_number, finish);

alter table public.card_catalog_cache enable row level security;

-- Read-only access for authenticated DeckLedger users; writes require service_role
drop policy if exists "Authenticated users can read catalog cache" on public.card_catalog_cache;
create policy "Authenticated users can read catalog cache"
  on public.card_catalog_cache
  for select
  to authenticated
  using (true);
