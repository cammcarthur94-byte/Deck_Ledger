# Stages 5 & 6 — Listing Templates, Live Marketplaces, Repricing, Pick Lists & Analytics

This plan completes DeckLedger's multichannel commerce engine and operational analytics: per-marketplace listing templates with live preview, encrypted server-side marketplace adapters, raw-body HMAC webhooks, an atomic anti-oversell sync queue, guardrailed repricing rules, location-sorted order pick lists, and a five-tab Recharts analytics suite.

### User Review & Critical Decisions

> [!IMPORTANT]
> All preferences below were confirmed across clarification turns and govern the unified Stage 5 and Stage 6 implementation.

- **Listing Templates Placement & Multi-Channel Push**: The Template Builder lives in a dedicated **Templates** tab inside Listings (linked from Marketplaces). Creating a listing or using Scan & Sift **Add & List** pre-selects connected channels and applies each channel's default template with per-channel override support.
- **Template Defaults & Shopify Preview**: New templates default condition mappings to abbreviated TCG grades (`NM`, `LP`, `MP`, `HP`, `DMG`) and render Shopify HTML descriptions via a safe formatted preview with a raw HTML toggle.
- **Anti-Oversell Propagation & Dead-Letter Recovery**: Order webhooks and stock updates atomically enqueue cross-channel sync jobs (`1m → 5m → 15m → 1h → 4h`), surfacing exhausted `dead_letter` items with an alert badge and one-click **Retry Sync**.
- **Repricing Defaults & Guardrails**: New Price Rules default to **Manual Approval** and **Charm pricing (`.99` or `.49`)** rounding, skip cards with missing market prices, and preserve cards marked with manual price overrides.
- **Pick Lists & Analytics Scope**: The Pick List Generator includes **paid and pending orders across all channels** by default, and Analytics opens on **Last 30 days** with **7d** and **90d** timeframe toggles.

---

### 1. Overview & Core Concept

- **What It Delivers**:
  - **Stage 5 (Templates & Live Marketplaces)**: Pure listing template renderer (14 merge tokens, empty-token cleanup, word-boundary truncation at `80`/`255`/`100` chars, condition translation), dynamic per-platform Template Builder with live card preview, AES-256-GCM server-side adapter layer (full Shopify Admin GraphQL + Square/Wix/eBay + honest `SimulatedAdapter` fallback), raw-body HMAC webhook endpoints, OAuth stubs, and a retry/backoff sync worker.
  - **Stage 6 (Repricing, Pick Lists, Analytics & QA)**: Guardrailed repricing rule engine (`pct_above`, `pct_below`, `flat_above`, `flat_below`, floor/ceiling limits, charm/quarter/exact rounding, `manual_price_override` protection), unified Order Management with a sortable/printable Pick List Generator, five-tab Recharts Analytics (`Overview`, `Sales & Profit`, `Inventory`, `Marketplaces`, `Scanning`), and setup documentation.
- **Target Audience / Persona**: Multi-channel TCG and sports card shops scaling high-volume scanning, automated repricing, order picking, and financial margin tracking.
- **Key Value**: Automates channel-specific listing formatting, price protection, cross-channel stock locking, and physical bin picking in a single tenant-isolated ledger.

---

### 2. User Experience & Visual Design

- **Key User Flows**:
  1. **Listing Templates & Multi-Channel Push (`/listings`, `/marketplaces`, `/scan-sift`)**: Sellers configure one default template per channel with clickable token chips, inspect live character counts and sanitized Shopify HTML previews against real inventory cards, and push formatted payloads from Create Listing or Scan & Sift.
  2. **Live Channels & Sync Recovery (`/marketplaces`)**: Displays server-verified connection statuses (`Live Connected`, `Simulated`, `Missing Key`, `Auth Error`), **Verify Live Status**, OAuth connect triggers, and the durable sync queue with one-click **Retry Sync** on failed/dead-letter items.
  3. **Repricing Guardrails (`/price-rules`)**: Sellers build rules defaulting to Manual Approval and charm rounding, generate proposals excluding null-priced or hand-overridden cards, and approve/reject updates with live fee/net calculations; manual inline price edits on Listings or Inventory automatically set `manual_price_override = true`.
  4. **Pick List Generator (`/orders`)**: Operators switch between **Sort by Location** (`A-012` → `B-003`) and **Group by Order**, check off pulled cards, export a `.csv` pull sheet, and launch a clean print view.
  5. **Five-Tab Analytics (`/analytics`)**: Single-row `whitespace-nowrap` scrollable tab strip (*Overview*, *Sales & Profit*, *Inventory*, *Marketplaces*, *Scanning*) paired with `7d` / `30d` / `90d` timeframe buttons, responsive Recharts visualizations with angled/abbreviated X-axis labels so game names never overlap, and two-decimal tabular summary tables.
- **Visual Identity & Theme**:
  - *Palette*: Neutral slate canvas (`#F8FAFC`), single-elevation white cards (`#FFFFFF`) with hairline `border-slate-200` borders, `#0F172A` headings, cobalt blue `#2563EB` primary buttons, and semantic emerald/amber/crimson indicators paired with text/icons.
  - *Typography*: `Plus Jakarta Sans` headers, `DM Sans` body text, and `JetBrains Mono` (`tabular-nums`) across all `$0.00` prices, retry counts, character counters, and chart tooltips.
  - *Restraint*: Zero nested cards-in-cards, zero `border-l-4` accent stripes, unboxed `·`-separated metadata, and zero text truncation on controls.

---

### 3. Key Product Decisions & Trade-Offs

- **Decision 1: Word-Boundary Template Engine + Safe HTML Preview**
  - *Chosen Approach*: Strip empty optional tokens and dangling separators before word-boundary truncation (`80` / `255` / `100`), and render Shopify HTML through an allowlisted tag sanitizer alongside a Raw HTML toggle.
  - *Why*: Eliminates broken card titles on eBay/Square and previews rich Shopify descriptions without script-injection exposure.
- **Decision 2: Honest Server-Side Adapter Factory + Raw-Body HMAC Webhooks**
  - *Chosen Approach*: Encrypt tokens server-side with AES-256-GCM, check live keys/tokens before selecting a live adapter (otherwise using `SimulatedAdapter`), and disable automatic JSON parsing on webhook endpoints to verify raw byte streams with constant-time HMAC comparison.
  - *Why*: Prevents false live status indicators and guarantees authentic, idempotent order ingestion.
- **Decision 3: Opt-Out Manual Price Override Flag on Hand-Priced Cards**
  - *Chosen Approach*: Any inline price edit sets `manual_price_override = true`, and repricing rule evaluation skips overridden items and null `market_price` rows while enforcing floor/ceiling guardrails and Manual Approval by default.
  - *Why*: Protects collector slabs and custom-priced showcase singles from accidental automated repricing.

---

### 4. Technical Architecture & Data Strategy

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ Client Workspace (Listings + Templates, Marketplaces, Price Rules, Orders,  │
│                   5-Tab Recharts Analytics, Scan & Sift)                    │
│  • Pure Template Renderer & Safe HTML Preview                               │
│  • Repricing Guardrail Engine (manual_price_override + charm/quarter/exact) │
│  • Pick List Generator (Location-sorted & Order-grouped + CSV + Print)      │
└───────────────┬──────────────────────────────────────────┬──────────────────┘
                │ Verified API calls                       │ RLS-scoped state
                ▼                                          ▼
┌────────────────────────────────────┐  ┌─────────────────────────────────────┐
│ Server API Surface (Express/Vercel)│  │ Supabase Postgres + RLS (org_id)    │
│  • Raw-Body HMAC Order Webhooks    │  │  • listing_templates & listings     │
│    (Shopify, Square, Wix, eBay)    ├─▶│  • marketplace_connections_safe     │
│  • Verify Live, OAuth & Sync Worker│  │  • marketplace_webhook_events & queue│
│    (CRON_SECRET / Admin Auth)      │  │  • repricing_rules/proposals/orders │
└───────────────┬────────────────────┘  └─────────────────────────────────────┘
                │
                ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ Server-Only Marketplace Adapters & AES-256-GCM Crypto Layer                 │
│  • Shopify GraphQL | Square | Wix | eBay | honest SimulatedAdapter fallback │
└─────────────────────────────────────────────────────────────────────────────┘
```

- **Data Model & State**:
  - `listing_templates` adds `tags_template`, `category_config`, `condition_mapping`, `shipping_config`, `platform_attributes`, and `max_title_length`; `marketplace_listings` and `inventory_items` track `manual_price_override`; `repricing_rules` adds `ceiling_price`, `rounding_mode`, and `pct_above`/`pct_below`/`flat_above`/`flat_below` strategies.
  - `marketplace_webhook_events` deduplicates provider webhooks; `marketplace_sync_queue` manages `1m → 5m → 15m → 1h → 4h → dead_letter` retries.
- **Interactive Component & State Mapping**:
  - **Template Builder & Create Listing** render templates live, store rendered snapshots onto listings, and invoke `MarketplaceAdapter.createListing()`.
  - **Marketplaces Console** runs live verification, OAuth connect/callback, and dead-letter **Retry Sync** actions.
  - **Price Rules, Orders Pick List & Analytics** read live workspace tables, persist rule approvals and manual overrides via `persistWorkspaceDiff`, compute Recharts aggregates for `7d` / `30d` / `90d` windows, and export clean CSV/printable pick sheets.
- **Security Safeguards**:
  - **Server-Only Secrets & AES-256-GCM Encryption**: Marketplace credentials and `MARKETPLACE_ENCRYPTION_KEY` remain strictly server-side, omitted from client-readable views (`marketplace_connections_safe`).
  - **Raw-Body Constant-Time Webhook Verification**: Order webhooks inspect exact raw streams, reject invalid signatures with HTTP `401`, and prevent duplicate order processing.
  - **Authenticated Worker, Safe Previews & Tenant Isolation**: Sync execution enforces `CRON_SECRET` or org-admin verification, Shopify HTML preview sanitizes markup, and every table enforces `org_id` RLS.
