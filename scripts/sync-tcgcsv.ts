#!/usr/bin/env tsx
import dotenv from 'dotenv';
import {DEFAULT_TCGCSV_CATEGORY_IDS} from '../src/lib/catalog/tcgcsvMapper';
import {formatSyncSummary, runTcgcsvSync} from '../src/lib/catalog/tcgcsvSync';

// Load local overrides first, then fallback to .env (server-only CLI)
dotenv.config({path: '.env.local'});
dotenv.config();

interface ParsedCliArgs {
  categoryIds: number[];
  limitGroups?: number;
  dryRun: boolean;
  concurrency?: number;
}

function parseCliArgs(argv: string[]): ParsedCliArgs {
  let categoryIds = [...DEFAULT_TCGCSV_CATEGORY_IDS];
  let limitGroups: number | undefined;
  let dryRun = false;
  let concurrency: number | undefined;

  for (const arg of argv) {
    if (arg === '--dry-run') {
      dryRun = true;
      continue;
    }

    if (arg.startsWith('--categories=')) {
      const raw = arg.slice('--categories='.length).trim();
      const parsed = raw
        .split(',')
        .map((part) => Number.parseInt(part.trim(), 10))
        .filter((n) => Number.isInteger(n) && n > 0);
      if (parsed.length === 0) {
        throw new Error(`Invalid --categories value "${raw}". Example: --categories=3,1,2`);
      }
      categoryIds = parsed;
      continue;
    }

    if (arg.startsWith('--limit-groups=')) {
      const raw = arg.slice('--limit-groups='.length).trim();
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`Invalid --limit-groups value "${raw}". Must be a positive integer.`);
      }
      limitGroups = parsed;
      continue;
    }

    if (arg.startsWith('--concurrency=')) {
      const raw = arg.slice('--concurrency='.length).trim();
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 4) {
        throw new Error(`Invalid --concurrency value "${raw}". Choose an integer between 1 and 4.`);
      }
      concurrency = parsed;
      continue;
    }

    if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: npx tsx scripts/sync-tcgcsv.ts [options]',
          '',
          'Options:',
          '  --categories=3,1,2    Comma-separated TCGCSV category IDs (default: Big 5: 3,1,2,71,68)',
          '  --limit-groups=5      Limit sets fetched per category (useful for fast smoke tests)',
          '  --concurrency=3       Parallel group fetches (1-4, default: 3)',
          '  --dry-run             Fetch and parse without writing to Supabase',
        ].join('\n'),
      );
      process.exit(0);
    }
  }

  return {categoryIds, limitGroups, dryRun, concurrency};
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const summary = await runTcgcsvSync({
    categoryIds: args.categoryIds,
    limitGroups: args.limitGroups,
    dryRun: args.dryRun,
    concurrency: args.concurrency,
    logger: (msg) => console.log(msg),
  });

  console.log(formatSyncSummary(summary));

  if (summary.errors.length > 0 && summary.groupsFetched === 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[tcgcsv] Fatal sync error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
