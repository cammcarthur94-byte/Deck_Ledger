-- 20261226060000_buylist_intake.sql: Buylist & Trade-In payout rules, sessions, line items, and inventory purchase_cost tracking

-- Ensure inventory_items also stores purchase_cost synced with cost_basis for exact buylist COGS reporting
ALTER TABLE public.inventory_items
  ADD COLUMN IF NOT EXISTS purchase_cost numeric(12,2);

UPDATE public.inventory_items
SET purchase_cost = cost_basis
WHERE purchase_cost IS NULL;

-- 1. Buylist payout rules (strict org_id RLS)
CREATE TABLE IF NOT EXISTS public.buylist_payout_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  priority integer NOT NULL DEFAULT 100,
  game text,
  min_market_price numeric(12,2) CHECK (min_market_price IS NULL OR min_market_price >= 0),
  max_market_price numeric(12,2) CHECK (max_market_price IS NULL OR max_market_price >= 0),
  cash_pct numeric(5,2) NOT NULL DEFAULT 50.00 CHECK (cash_pct >= 0 AND cash_pct <= 200),
  credit_pct numeric(5,2) NOT NULL DEFAULT 65.00 CHECK (credit_pct >= 0 AND credit_pct <= 200),
  condition_multipliers jsonb NOT NULL DEFAULT '{"NM": 1.0, "LP": 0.85, "MP": 0.70, "HP": 0.50, "DMG": 0.25}'::jsonb,
  min_payout numeric(10,2) NOT NULL DEFAULT 0.00 CHECK (min_payout >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_buylist_payout_rules_org_priority
  ON public.buylist_payout_rules(org_id, is_active, priority);

ALTER TABLE public.buylist_payout_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS buylist_payout_rules_tenant ON public.buylist_payout_rules;
CREATE POLICY buylist_payout_rules_tenant ON public.buylist_payout_rules
  FOR ALL
  USING (public.is_org_member(org_id))
  WITH CHECK (public.is_org_member(org_id));

DROP TRIGGER IF EXISTS trg_buylist_payout_rules_updated_at ON public.buylist_payout_rules;
CREATE TRIGGER trg_buylist_payout_rules_updated_at
  BEFORE UPDATE ON public.buylist_payout_rules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2. Buylist trade-in sessions (strict org_id RLS)
CREATE TABLE IF NOT EXISTS public.buylist_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  reference_code text NOT NULL,
  customer_name text NOT NULL DEFAULT '',
  customer_email text NOT NULL DEFAULT '',
  payout_type text NOT NULL DEFAULT 'store_credit' CHECK (payout_type IN ('cash', 'store_credit', 'split')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'quoted', 'accepted', 'cancelled')),
  total_market_value numeric(12,2) NOT NULL DEFAULT 0.00,
  total_cash_offer numeric(12,2) NOT NULL DEFAULT 0.00,
  total_credit_offer numeric(12,2) NOT NULL DEFAULT 0.00,
  final_payout_amount numeric(12,2) NOT NULL DEFAULT 0.00,
  split_cash_amount numeric(12,2),
  notes text NOT NULL DEFAULT '',
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, reference_code)
);

CREATE INDEX IF NOT EXISTS idx_buylist_sessions_org_status
  ON public.buylist_sessions(org_id, status, created_at DESC);

ALTER TABLE public.buylist_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS buylist_sessions_tenant ON public.buylist_sessions;
CREATE POLICY buylist_sessions_tenant ON public.buylist_sessions
  FOR ALL
  USING (public.is_org_member(org_id))
  WITH CHECK (public.is_org_member(org_id));

DROP TRIGGER IF EXISTS trg_buylist_sessions_updated_at ON public.buylist_sessions;
CREATE TRIGGER trg_buylist_sessions_updated_at
  BEFORE UPDATE ON public.buylist_sessions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. Buylist line items (strict org_id RLS)
CREATE TABLE IF NOT EXISTS public.buylist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.buylist_sessions(id) ON DELETE CASCADE,
  game text NOT NULL DEFAULT 'Pokémon',
  card_name text NOT NULL,
  set_name text NOT NULL DEFAULT '',
  set_code text NOT NULL DEFAULT '',
  collector_number text NOT NULL DEFAULT '',
  rarity text NOT NULL DEFAULT '',
  finish text NOT NULL DEFAULT 'Regular',
  condition text NOT NULL DEFAULT 'NM' CHECK (condition IN ('NM', 'LP', 'MP', 'HP', 'DMG')),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  market_price numeric(12,2) CHECK (market_price IS NULL OR market_price >= 0),
  cash_offer numeric(12,2) CHECK (cash_offer IS NULL OR cash_offer >= 0),
  credit_offer numeric(12,2) CHECK (credit_offer IS NULL OR credit_offer >= 0),
  manual_offer_override boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  inventory_item_id uuid REFERENCES public.inventory_items(id) ON DELETE SET NULL,
  scan_item_id uuid REFERENCES public.scan_items(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_buylist_items_org_session
  ON public.buylist_items(org_id, session_id);

ALTER TABLE public.buylist_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS buylist_items_tenant ON public.buylist_items;
CREATE POLICY buylist_items_tenant ON public.buylist_items
  FOR ALL
  USING (public.is_org_member(org_id))
  WITH CHECK (public.is_org_member(org_id));

DROP TRIGGER IF EXISTS trg_buylist_items_updated_at ON public.buylist_items;
CREATE TRIGGER trg_buylist_items_updated_at
  BEFORE UPDATE ON public.buylist_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
