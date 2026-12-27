# Supabase Migrations & Stripe Test-Mode QA Checklist

## 1. Migration Inventory (`supabase/migrations/`)
Apply in order (`supabase db push` or Supabase SQL Editor):
1. `0001_init.sql` — Core organizations, inventory, storage locations, orders, `scan_sessions`, `scan_items`
2. `0002_repricing_fees.sql` — Repricing rules & platform fee configs
3. `0003_scan_sift_bins.sql` — Scan & Sift bin routing
4. `0004_listing_templates.sql` — Multi-channel listing templates
5. `0005_live_marketplace_wiring.sql` — Marketplace connections, sync queue & webhook events
6. `0006_multi_currency.sql` — Multi-currency FX snapshot columns
7. `0007_sorter_bridge.sql` — Tabletop sorter hardware bridge
8. `20261226060000_buylist_intake.sql` — Buylist sessions & payout rules
9. `20261226070000_card_catalog_cache.sql` — `card_catalog_cache` table & indexes
10. `20261226090000_storage_realtime_setup.sql` — Private `card-scans` bucket & Realtime publication
11. `20261226100000_scan_session_lifecycle.sql` — `scan_sessions` (`status`, `closed_at`, `close_reason`)
12. `20261226110000_card_language.sql` — Card language columns
13. `20261226120000_org_billing_quota.sql` — `org_billing`, `billing_webhook_events`, `consume_scan_quota` & `refund_scan_quota` RPCs
14. `20261226130000_catalog_cache_keyless_pricing.sql` — Keyless pricing TTL & `card_key` columns on `card_catalog_cache`
15. `20261226140000_mobile_pairing_pipeline.sql` — `mobile_pairing_sessions` + `scan_items.batch_id` & `scan_items.diagnostic_reason`

---

## 2. Supabase SQL Editor Verification Query
Run this read-only query in **Supabase → SQL Editor** to confirm all core tables, columns, and RPCs exist:

```sql
SELECT
  to_regclass('public.scan_sessions') IS NOT NULL AS has_scan_sessions,
  to_regclass('public.scan_items') IS NOT NULL AS has_scan_items,
  to_regclass('public.mobile_pairing_sessions') IS NOT NULL AS has_mobile_pairing_sessions,
  to_regclass('public.card_catalog_cache') IS NOT NULL AS has_card_catalog_cache,
  to_regclass('public.org_billing') IS NOT NULL AS has_org_billing,
  to_regclass('public.billing_webhook_events') IS NOT NULL AS has_billing_webhook_events,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'scan_items' AND column_name = 'diagnostic_reason'
  ) AS has_scan_items_diagnostic_reason,
  EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'consume_scan_quota'
  ) AS has_consume_scan_quota_rpc,
  EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'scan_items'
  ) AS has_scan_items_realtime;
```

---

## 3. Stripe Test-Mode QA Checklist
- **Checkout & Customer Portal:** Verify `POST /api/billing/checkout` and `POST /api/billing/portal` with `STRIPE_SECRET_KEY=sk_test_...`.
- **Scan Packs & Webhook Replay Idempotency:** Trigger `checkout.session.completed` twice with the same `event.id` and confirm `billing_webhook_events` deduplicates the second delivery without double-crediting `bonus_scans_balance`.
- **Quota Banners Without Lockout:** At 80% and 100% scan usage, verify `ScanQuotaBanner` appears on `/scanning` while `/inventory`, `/orders`, and Pull Sheet printing remain completely accessible.
