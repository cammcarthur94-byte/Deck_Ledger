# Connect DeckLedger to Supabase ("Deck_Ledger")

Connect your existing DeckLedger app directly to your hosted **Deck_Ledger** Supabase project (`omuufuvriipyabhtfihu`) with **Auth**, **Realtime**, **Storage**, and **Edge Functions** ready to go—handling all technical setup for you in plain English while keeping every secret private and asking your permission before pushing any changes to your live database.

## User Review & Critical Decisions

> [!IMPORTANT]
> Nothing has been changed yet and nothing will be pushed to your hosted Supabase project without your explicit OK. Review the plan below and click **Proceed** to let me handle the setup inside your codebase.

- **Hands-Off Technical Setup (Confirmed):** I will handle all package installation, configuration, SQL migrations, and app wiring for you, and explain every step in plain English.
- **Direct Connection to Hosted Project (Confirmed):** We will connect directly to your hosted **Deck_Ledger** project (`https://omuufuvriipyabhtfihu.supabase.co`)—no Docker or local database required.
- **All Four Supabase Features Enabled (Confirmed):**
  - **Auth:** Shop owner sign-in, session refresh, and server-side user verification using your project's public JWKS URL.
  - **Realtime:** Live scan queue, inventory, and order updates streamed straight to your screen.
  - **Storage:** Private, shop-isolated card photo bucket (`card-photos`) with automatic access rules per shop.
  - **Edge Functions:** A starter serverless health-check function ready to deploy to Supabase.
- **Zero Secrets in Chat (Strict Rule):** You will never paste a secret key or database password here. Whenever a server secret is needed, I will leave it blank in your git-ignored environment file and give you the direct link to your Supabase dashboard so you can add it privately yourself:
  - [Supabase API Keys (Secret Key)](https://supabase.com/dashboard/project/omuufuvriipyabhtfihu/settings/api-keys)
  - [Supabase Database Settings (Database Password)](https://supabase.com/dashboard/project/omuufuvriipyabhtfihu/database/settings)

---

## 1. Overview & Core Concept

- **What It Does:** Switches DeckLedger from its built-in offline demo store to your real **Deck_Ledger** Supabase backend using your public project URL and publishable key, sets up the Supabase CLI and project configuration inside your repository, adds database migrations for Realtime and private card-photo Storage, creates a starter Edge Function, and adds a simple one-click connection check inside Settings.
- **Target Audience / Persona:** A card shop owner who wants DeckLedger backed by their real Supabase account without having to memorize terminal commands or write SQL by hand.
- **Key Value:** Your shop's accounts, inventory, storage boxes, card scans, photos, and live updates are persisted safely in your own Supabase project—while keeping the offline demo fallback working automatically if credentials are ever removed.

---

## 2. Plain-English Walkthrough (Step by Step)

1. **Install Supabase Tools & Project Settings (I do this for you):**
   - Install the Supabase CLI into your project's dev tools and create your Supabase project configuration (`config.toml`) with Auth redirect URLs, the `card-photos` storage bucket settings, and Edge Function settings.
2. **Connect Your App to `Deck_Ledger` (I do this for you):**
   - Update DeckLedger's Supabase client to support Supabase's modern publishable key (`sb_publishable_...`) as well as legacy keys, with automatic sign-in redirect handling.
   - Create your git-ignored `.env.local` file with your non-secret `Deck_Ledger` URL, publishable key, and JWKS URL—leaving private server secret lines blank so you can fill them in privately from your Supabase dashboard if you use server-side sync or admin routes.
3. **Wire Auth, Realtime, Storage & Edge Functions (I do this for you):**
   - **Auth:** Ready out of the box with DeckLedger's sign-in modal plus a server-side JWT verifier pointed at your project's JWKS URL.
   - **Realtime:** Add an idempotent database migration enabling live change streams for scanned cards, inventory items, and orders.
   - **Storage:** Add the `card-photos` private bucket (images up to 10 MB) with strict shop-only access rules, plus a clean helper so DeckLedger can upload and load card photos securely.
   - **Edge Functions:** Add a clean starter Edge Function (`deckledger-health`) that confirms your signed-in session and live Supabase connection, plus a client helper to call it from the app.
4. **Check Your Live Connection (Read-Only First):**
   - Test connecting to your hosted `Deck_Ledger` project right away in read-only mode to see whether your database already has tables or is brand new.
   - Add a plain-English **Supabase Connection Check** card inside Settings so you can check Database, Auth, Storage, Realtime, and Edge Functions anytime in one click.
5. **Before Pushing Anything to Your Hosted Project (Your Approval Gate):**
   - Because linking and pushing to your hosted Supabase account requires signing into your Supabase account in your own browser, I will pause before anything touches your live database, explain in plain English exactly what each migration/config/function will change, and give you the short copy-paste steps to sign in (`npx supabase login`), link (`npx supabase link --project-ref omuufuvriipyabhtfihu`), preview (`--dry-run`), and push when you give the OK.
   - *(Note on empty databases: If your hosted database has no tables yet and you'd like a quick connection smoke test before pushing DeckLedger's full schema, I will ask before creating a tiny read-only `todos` test table and ask afterward whether to keep or remove it.)*

---

## 3. Key Decisions & Trade-Offs

- **Direct Hosted Connection Over Local Docker**
  - *Chosen Approach:* Connect straight to `https://omuufuvriipyabhtfihu.supabase.co` using your publishable key and keep all schema/config/function definitions versioned cleanly in your codebase.
  - *Why:* Works immediately inside this cloud workspace and on Vercel without needing Docker installed locally, while still keeping every database change tracked in migrations.
  - *Alternatives Considered:* Local Docker Supabase stack — adds setup friction when you prefer not to manage terminal tools or Docker.

- **Modern Publishable Key + Backward Compatibility**
  - *Chosen Approach:* Support `VITE_SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_...`) first while keeping `VITE_SUPABASE_ANON_KEY` working as a fallback.
  - *Why:* Matches Supabase's current API key standard while ensuring existing Vercel or local setups never break.

- **Private Shop-Scoped Photo Storage**
  - *Chosen Approach:* Store uploaded card photos inside a private `card-photos` bucket organized by `{org_id}/...` with Row Level Security policies checking shop membership.
  - *Why:* Ensures one shop can never view, overwrite, or delete another shop's card photos.

---

## 4. Technical Architecture & Safeguards *(Technical Reference)*

### System Connection Architecture

```text
┌────────────────────────────────────────────────────────────────────────────┐
│  DeckLedger Web App (React + Vite)                                         │
│  • Uses VITE_SUPABASE_URL + VITE_SUPABASE_PUBLISHABLE_KEY (safe in browser)│
│  ┌──────────────┐  ┌──────────────┐  ┌───────────────┐  ┌───────────────┐  │
│  │ Auth Sign-In │  │ Realtime Sub │  │ Storage Helper│  │ Edge Function │  │
│  │ & Sessions   │  │ (Scan Queue) │  │ (card-photos) │  │ Health Invoke │  │
│  └──────┬───────┘  └──────┬───────┘  └───────┬───────┘  └───────┬───────┘  │
└─────────┼─────────────────┼──────────────────┼──────────────────┼──────────┘
          │                 │                  │                  │
          ▼                 ▼                  ▼                  ▼
┌────────────────────────────────────────────────────────────────────────────┐
│  Hosted Supabase Project: "Deck_Ledger" (omuufuvriipyabhtfihu)             │
│  • Auth & Public JWKS (.well-known/jwks.json for server JWT checks)        │
│  • Postgres Database (9 DeckLedger migrations + Realtime/Storage migration)│
│  • Storage Bucket: card-photos (private, org_id folder RLS policies)       │
│  • Edge Function: deckledger-health (verify_jwt = true)                    │
└────────────────────────────────────────────────────────────────────────────┘
          ▲
          │ Server-only routes (API & daily TCGCSV sync)
          │ Uses SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (blank until added)
┌─────────┴──────────────────────────────────────────────────────────────────┐
│  DeckLedger Express / Vercel Server                                        │
│  • Never exposes secret keys to the browser; falls back cleanly to demo    │
└────────────────────────────────────────────────────────────────────────────┘
```

### Security & Privacy Safeguards
- **Secrets Stay Private:** `.env.local` is already ignored by Git (`.env*`), will never be read back by the assistant, and will only receive your non-secret project URL, publishable key, and JWKS URL—private secret keys remain blank for you to add directly via the Supabase dashboard.
- **Shop-Level Isolation Everywhere:** Both Postgres tables and the `card-photos` Storage bucket enforce Row Level Security using your shop's `org_id` membership check, and the starter Edge Function enforces signed-in JWT verification (`verify_jwt = true`).
- **Safe Hosted-Project Gate:** No migrations, settings, or functions are pushed to your live `Deck_Ledger` project until you review the plain-English summary and approve them.

### Verification Plan
- Verify TypeScript compilation (`npx tsc -b`), existing + new Supabase connection/storage/JWKS unit tests (`npm test`), production build (`npm run build`), and applet lint/compile checks.
- Run a safe, read-only live reachability check against `https://omuufuvriipyabhtfihu.supabase.co` using your publishable key and report clearly whether tables already exist in your hosted database.
