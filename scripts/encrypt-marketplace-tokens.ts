import {createClient} from '@supabase/supabase-js';
import {
  encryptToken,
  isEncryptedToken,
  parseMarketplaceEncryptionKey,
} from '../src/lib/security/marketplaceCrypto';

interface ConnectionTokenRow {
  id: string;
  encrypted_access_token: string | null;
  encrypted_refresh_token: string | null;
  encrypted_webhook_secret: string | null;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  parseMarketplaceEncryptionKey();

  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: {persistSession: false, autoRefreshToken: false},
  });

  const {data, error} = await supabase
    .from('marketplace_connections')
    .select('id, encrypted_access_token, encrypted_refresh_token, encrypted_webhook_secret');

  if (error) {
    throw new Error(`Failed to query marketplace_connections: ${error.message}`);
  }

  const rows = (data ?? []) as ConnectionTokenRow[];
  let plaintextTokensFound = 0;
  let encryptedCount = 0;
  let skippedCount = 0;

  for (const row of rows) {
    const updates: Partial<ConnectionTokenRow> = {};
    const fields: Array<
      keyof Pick<
        ConnectionTokenRow,
        'encrypted_access_token' | 'encrypted_refresh_token' | 'encrypted_webhook_secret'
      >
    > = ['encrypted_access_token', 'encrypted_refresh_token', 'encrypted_webhook_secret'];

    for (const field of fields) {
      const val = row[field];
      if (!val) {
        continue;
      }
      if (isEncryptedToken(val)) {
        skippedCount += 1;
      } else {
        plaintextTokensFound += 1;
        if (!dryRun) {
          updates[field] = encryptToken(val);
        }
      }
    }

    if (!dryRun && Object.keys(updates).length > 0) {
      const {error: updateErr} = await supabase
        .from('marketplace_connections')
        .update(updates)
        .eq('id', row.id);
      if (updateErr) {
        throw new Error(`Failed to update connection ${row.id}: ${updateErr.message}`);
      }
      encryptedCount += Object.keys(updates).length;
    }
  }

  if (dryRun) {
    console.log(
      `[dry-run] Found ${plaintextTokensFound} plaintext token(s) across ${rows.length} connection row(s).`,
    );
    return;
  }

  console.log(`Encrypted ${encryptedCount} tokens · Skipped ${skippedCount} already encrypted`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : 'Backfill failed');
  process.exit(1);
});
