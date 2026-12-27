# DeckLedger Database Backup & Restore Runbook

## 1. Required GitHub Actions Secrets
Configure both repository secrets in **Settings → Secrets and variables → Actions**:

- **`SUPABASE_DB_URL`**: Direct PostgreSQL connection string for the production Supabase database (Session/Direct pooler URI with `sslmode=require`, never the anon/service HTTP key).
- **`BACKUP_ENCRYPTION_KEY`**: Strong random passphrase (e.g., 32+ random characters generated via `openssl rand -base64 32`) used by OpenSSL `aes-256-cbc` + PBKDF2 to encrypt every dump before artifact upload.

If either secret is missing or empty, `.github/workflows/db-backup.yml` fails immediately on the first step with a clear error message.

---

## 2. Triggering a Manual Backup Workflow Run
1. Open the repository on GitHub and go to **Actions → Automated Database Backup**.
2. Click **Run workflow** (leave branch on `main`) and confirm **Run workflow**.
3. Wait for the job to complete and download the `deckledger-<TIMESTAMP>.dump.enc` artifact from the workflow summary page.

---

## 3. Decrypting & Test-Restoring into a Scratch Supabase Project
Never test-restore against production. Create a disposable scratch Supabase project and obtain its direct Postgres URI (`SCRATCH_DB_URL`):

```bash
# 1. Decrypt the downloaded artifact
export BACKUP_ENCRYPTION_KEY="<your-backup-encryption-key>"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 \
  -in deckledger-20261227T033000Z.dump.enc \
  -out deckledger-restored.dump \
  -pass env:BACKUP_ENCRYPTION_KEY

# 2. Restore into the scratch database
pg_restore \
  --clean \
  --if-exists \
  --no-owner \
  --no-acl \
  --dbname="$SCRATCH_DB_URL" \
  deckledger-restored.dump

# 3. Verify core tables and row counts
psql "$SCRATCH_DB_URL" -c "
  SELECT 'organizations' AS tbl, count(*) FROM public.organizations
  UNION ALL SELECT 'inventory_items', count(*) FROM public.inventory_items
  UNION ALL SELECT 'scan_sessions', count(*) FROM public.scan_sessions
  UNION ALL SELECT 'scan_items', count(*) FROM public.scan_items
  UNION ALL SELECT 'org_billing', count(*) FROM public.org_billing;
"

# 4. Remove the unencrypted dump from disk
rm -f deckledger-restored.dump
```
