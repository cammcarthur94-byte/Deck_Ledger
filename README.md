# DeckLedger — Multi-Channel Trading Card Shop Platform

DeckLedger helps trading card shops scan, price, organize, buy in, and list singles across eBay, Shopify, Square, Wix, TCGplayer, and Mana Pool from a single workspace.

---

## Local Development & Offline Demo Fallback

```bash
npm install
npm run dev
```

When `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are left blank, DeckLedger runs seamlessly in **Local Demo Mode** with pre-seeded inventory, storage locations, marketplace listings, orders, repricing rules, scan bins, and a ready-to-test Buylist & Trade-In quote (`BL-1042`).

---

## Required Environment Variables (`.env.local` & Vercel)

Copy `.env.example` to `.env.local` (or configure in Vercel Project Settings):

### Client-Safe (`VITE_*` — exposed to browser bundle)
| Variable | Purpose |
| --- | --- |
| `VITE_SUPABASE_URL` | Your Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Your Supabase publishable/anon key |
| `VITE_APP_URL` | Public app URL (e.g., `http://localhost:3000` or your Vercel domain) |

### Server-Only (Vercel Serverless Functions under `api/` — never expose in client bundles)
| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | Supabase project URL for server routes |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key for authenticated server RPCs & sorter bridge |
| `GEMINI_API_KEY` | Google Gemini API key powering card scanning (`/api/scan`, `/api/sorter/scan`) |
| `MARKETPLACE_ENCRYPTION_KEY` | AES-GCM key for encrypting marketplace OAuth tokens at rest |
| `CRON_SECRET` | Bearer secret authorizing scheduled sync worker runs |
| `APP_URL` | Canonical server URL for OAuth redirect URIs |

### Optional Live Marketplace OAuth & Webhook Secrets (Server-Only)
- `SHOPIFY_API_VERSION`, `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET`, `SHOPIFY_WEBHOOK_SECRET`
- `SQUARE_APPLICATION_ID`, `SQUARE_WEBHOOK_SIGNATURE_KEY`
- `WIX_APP_ID`, `WIX_WEBHOOK_SECRET`
- `EBAY_CLIENT_ID`, `EBAY_RUNAME`, `EBAY_WEBHOOK_SECRET`

---

## Supabase SQL Migrations (Run in Exact Order)

Apply the migrations in `supabase/migrations/` in chronological order via the Supabase CLI (`supabase db push`) or the SQL Editor:

1. `0001_init.sql` — Core shop organizations, members, RLS helpers, storage locations, inventory items, listings, orders, and activity log
2. `0002_repricing_fees.sql` — Marketplace fee configurations, repricing rules, and repricing proposals
3. `0003_scan_sift_bins.sql` — Scan sessions, scan items, sift bins, and automated sorting rules
4. `0004_listing_templates.sql` — Reusable marketplace listing title & description templates
5. `0005_live_marketplace_wiring.sql` — Encrypted marketplace connections, webhook idempotency, and sync job queue
6. `0006_multi_currency.sql` — Multi-currency (`CAD` / `USD` / `EUR`), FX buffer, reference rates, and preserved USD market pricing
7. `0007_sorter_bridge.sql` — Hardware sorter bin chute codes (`BIN_1`–`BIN_8`, `BIN_MANUAL`) and paired `sorter_devices` tokens
8. `20261226060000_buylist_intake.sql` — Buylist & Trade-In payout rules, sessions, line items, and `inventory_items.purchase_cost`
9. `20261226070000_card_catalog_cache.sql` — Shared TCGCSV card catalog & daily USD market price cache (authenticated read-only, server `service_role` write)
10. `20261226090000_storage_realtime_setup.sql` — Private shop-scoped `card-photos` Storage bucket with RLS policies and Realtime streams for `scan_items`, `inventory_items`, and `orders`

---

## Daily TCGCSV Catalog & Market-Price Sync

DeckLedger syncs single-card metadata and daily USD market prices directly from TCGCSV's free public JSON endpoints (no paid API key required) for the Big 5 games by default: **Pokémon (`3`)**, **Magic: The Gathering (`1`)**, **Yu-Gi-Oh! (`2`)**, **Disney Lorcana (`71`)**, and **One Piece (`68`)**.

### Local CLI & Smoke Tests
```bash
# Dry-run smoke test (5 sets per game, no Supabase writes)
npm run sync:tcgcsv -- --categories=3,1,2 --limit-groups=5 --dry-run

# Live sync for selected games (requires SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY)
npm run sync:tcgcsv -- --categories=3,1,2,71,68
```

### Automated Daily Scheduling
- **GitHub Actions (Recommended for full multi-game sweeps):** Add `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to your repository Actions Secrets. The included `.github/workflows/sync-tcgcsv.yml` workflow runs daily at `09:00 UTC` and also supports manual dispatch with optional category/limit/dry-run overrides.
- **Vercel Cron (Optional single-category staggered runs):** Because syncing all 5 games in one invocation can exceed serverless function timeouts, invoke `/api/cron/sync-tcgcsv?categoryId=<id>` one game per cron slot with `Authorization: Bearer ${CRON_SECRET}` (e.g., `?categoryId=3` for Pokémon, `?categoryId=1` for MTG, `?categoryId=2` for Yu-Gi-Oh!, `?categoryId=71` for Lorcana, `?categoryId=68` for One Piece).

---

## Verification Scripts

```bash
npx tsc -b      # TypeScript strict check
npm test        # Vitest unit test suite
npm run lint    # Type-check & lint verification
npm run build   # Production Vite build
```
