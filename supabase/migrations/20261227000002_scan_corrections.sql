-- ---------------------------------------------------------------------------
-- 20261227000002_scan_corrections.sql
-- Durable training/feedback dataset from manual fixes in Scanning Station
-- ---------------------------------------------------------------------------

create table if not exists public.scan_corrections (
  id uuid primary key default gen_random_uuid(),
  scan_item_id uuid references public.scan_items(id) on delete set null,
  workspace_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid,
  game text not null,
  image_url text,
  bottom_strip_url text,
  ai_prediction jsonb not null default '{}'::jsonb,
  corrected_values jsonb not null default '{}'::jsonb,
  error_types text[] not null default '{}',
  created_at timestamptz not null default now()
);

create unique index if not exists idx_scan_corrections_workspace_scan_item
  on public.scan_corrections (workspace_id, scan_item_id)
  where scan_item_id is not null;

create index if not exists idx_scan_corrections_game_created
  on public.scan_corrections (workspace_id, game, created_at desc);

alter table public.scan_corrections enable row level security;

drop policy if exists "scan_corrections_org_select" on public.scan_corrections;
create policy "scan_corrections_org_select"
  on public.scan_corrections
  for select
  using (
    workspace_id in (
      select org_id from public.org_members where user_id = auth.uid()
    )
  );

drop policy if exists "scan_corrections_org_insert" on public.scan_corrections;
create policy "scan_corrections_org_insert"
  on public.scan_corrections
  for insert
  with check (
    workspace_id in (
      select org_id from public.org_members where user_id = auth.uid()
    )
  );

drop policy if exists "scan_corrections_org_update" on public.scan_corrections;
create policy "scan_corrections_org_update"
  on public.scan_corrections
  for update
  using (
    workspace_id in (
      select org_id from public.org_members where user_id = auth.uid()
    )
  )
  with check (
    workspace_id in (
      select org_id from public.org_members where user_id = auth.uid()
    )
  );
