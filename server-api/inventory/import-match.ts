import type {Request, Response} from 'express';
import {getServiceSupabase} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';

async function resolveAuthenticatedOrg(
  req: Request,
  supabase: NonNullable<ReturnType<typeof getServiceSupabase>>,
): Promise<
  {ok: true; orgId: string; userId: string} | {ok: false; status: number; error: string}
> {
  const authHeader =
    typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;
  const token = authHeader?.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return {ok: false, status: 401, error: 'Missing Authorization Bearer token.'};
  }
  const {data: userData, error: userErr} = await supabase.auth.getUser(token);
  if (userErr || !userData.user) {
    return {ok: false, status: 401, error: 'Invalid or expired session token.'};
  }
  const {data: member, error: memberErr} = await supabase
    .from('org_members')
    .select('org_id')
    .eq('user_id', userData.user.id)
    .limit(1)
    .maybeSingle();
  if (memberErr || !member) {
    return {ok: false, status: 403, error: 'User does not belong to an organization.'};
  }
  return {
    ok: true,
    orgId: (member as {org_id: string}).org_id,
    userId: userData.user.id,
  };
}

interface MatchRequestRow {
  rowNumber: number;
  title: string;
  game: string;
  set_name: string;
  set_code: string;
  collector_number: string;
  finish: string;
  language: string;
  tcgplayer_id?: string | null;
}

interface CatalogCacheRow {
  tcgplayer_product_id: number | null;
  game: string;
  card_name: string;
  set_name: string;
  set_code: string | null;
  collector_number: string | null;
  rarity: string | null;
  finish: string;
  image_url: string | null;
  market_price_usd: number | null;
  mid_price_usd: number | null;
  low_price_usd: number | null;
}

function norm(v?: string | null): string {
  return (v ?? '').trim().toLowerCase();
}

function normFinish(raw?: string | null): string {
  const f = norm(raw);
  if (f === 'foil' || f === 'holo' || f === 'holofoil') return 'holo';
  if (f === 'reverse holo' || f === 'reverse_holo') return 'reverse_holo';
  if (f === 'etched') return 'etched';
  return 'normal';
}

function normGame(raw?: string | null): string {
  const g = norm(raw);
  if (g.includes('magic') || g === 'mtg') return 'magic: the gathering';
  if (g.includes('pokemon') || g.includes('pokémon')) return 'pokémon';
  if (g.includes('yugioh') || g.includes('yu-gi-oh')) return 'yu-gi-oh!';
  if (g.includes('lorcana')) return 'disney lorcana';
  if (g.includes('one piece')) return 'one piece';
  return g;
}

function pickBestUsdPrice(c: CatalogCacheRow): number | null {
  const candidates = [c.market_price_usd, c.mid_price_usd, c.low_price_usd];
  for (const val of candidates) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return val;
    }
  }
  return null;
}

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
    res.status(405).json({error: 'Method not allowed'});
    return;
  }

  const supabase = getServiceSupabase();
  if (!supabase) {
    res.status(503).json({error: 'Database service unavailable'});
    return;
  }

  const auth = await resolveAuthenticatedOrg(req, supabase);
  if (!auth.ok) {
    res.status(auth.status).json({error: auth.error});
    return;
  }

  const body = (req.body ?? {}) as {rows?: MatchRequestRow[]};
  const rows = Array.isArray(body.rows) ? body.rows.slice(0, 250) : [];
  if (rows.length === 0) {
    res.status(200).json({results: []});
    return;
  }

  try {
    const selectCols =
      'tcgplayer_product_id, game, card_name, set_name, set_code, collector_number, rarity, finish, image_url, market_price_usd, mid_price_usd, low_price_usd';

    // 1. Batch lookup by TCGplayer product IDs
    const tcgIds = Array.from(
      new Set(
        rows
          .map((r) => (r.tcgplayer_id ? Number.parseInt(r.tcgplayer_id, 10) : NaN))
          .filter((n) => Number.isFinite(n) && n > 0),
      ),
    );

    // 2. Batch lookup by collector_number
    const collectorNumbers = Array.from(
      new Set(rows.map((r) => r.collector_number?.trim()).filter(Boolean)),
    );

    // 3. Batch lookup by exact card_name for rows lacking collector_number
    const cardNamesWithoutNumber = Array.from(
      new Set(
        rows
          .filter((r) => !r.collector_number?.trim() && r.title?.trim())
          .map((r) => r.title.trim()),
      ),
    );

    const [byTcgRes, byNumRes, byNameRes] = await Promise.all([
      tcgIds.length > 0
        ? supabase
            .from('card_catalog_cache')
            .select(selectCols)
            .in('tcgplayer_product_id', tcgIds.slice(0, 250))
            .limit(500)
        : Promise.resolve({data: [] as CatalogCacheRow[], error: null}),
      collectorNumbers.length > 0
        ? supabase
            .from('card_catalog_cache')
            .select(selectCols)
            .in('collector_number', collectorNumbers.slice(0, 250))
            .limit(1000)
        : Promise.resolve({data: [] as CatalogCacheRow[], error: null}),
      cardNamesWithoutNumber.length > 0
        ? supabase
            .from('card_catalog_cache')
            .select(selectCols)
            .in('card_name', cardNamesWithoutNumber.slice(0, 250))
            .limit(1000)
        : Promise.resolve({data: [] as CatalogCacheRow[], error: null}),
    ]);

    const allCandidates: CatalogCacheRow[] = [
      ...((byTcgRes.data ?? []) as CatalogCacheRow[]),
      ...((byNumRes.data ?? []) as CatalogCacheRow[]),
      ...((byNameRes.data ?? []) as CatalogCacheRow[]),
    ];

    const byTcgId = new Map<number, CatalogCacheRow[]>();
    const byCollectorNum = new Map<string, CatalogCacheRow[]>();
    const byCardName = new Map<string, CatalogCacheRow[]>();

    for (const c of allCandidates) {
      if (c.tcgplayer_product_id) {
        const list = byTcgId.get(c.tcgplayer_product_id) ?? [];
        list.push(c);
        byTcgId.set(c.tcgplayer_product_id, list);
      }
      if (c.collector_number) {
        const key = norm(c.collector_number);
        const list = byCollectorNum.get(key) ?? [];
        list.push(c);
        byCollectorNum.set(key, list);
      }
      if (c.card_name) {
        const key = norm(c.card_name);
        const list = byCardName.get(key) ?? [];
        list.push(c);
        byCardName.set(key, list);
      }
    }

    const results = rows.map((row) => {
      const finishSlug = normFinish(row.finish);
      const rowGame = normGame(row.game);
      const rowSetCode = norm(row.set_code);
      const rowSetName = norm(row.set_name);
      const rowNum = norm(row.collector_number);
      const rowTitle = norm(row.title);

      // Priority 1: TCGplayer ID
      const tcgIdNum = row.tcgplayer_id ? Number.parseInt(row.tcgplayer_id, 10) : NaN;
      if (Number.isFinite(tcgIdNum) && tcgIdNum > 0) {
        const tcgMatches = byTcgId.get(tcgIdNum) ?? [];
        if (tcgMatches.length > 0) {
          const exactFinish =
            tcgMatches.find((m) => m.finish === finishSlug) ?? tcgMatches[0];
          return {
            rowNumber: row.rowNumber,
            matchStatus: 'matched' as const,
            game: exactFinish.game,
            set_name: exactFinish.set_name,
            set_code: exactFinish.set_code ?? row.set_code,
            rarity: exactFinish.rarity ?? '',
            market_price_usd: pickBestUsdPrice(exactFinish),
            image_url: exactFinish.image_url ?? null,
            tcgplayer_id: String(tcgIdNum),
            matchReason: 'Matched via TCGplayer ID',
          };
        }
      }

      // Priority 2: Collector number + set/game
      if (rowNum) {
        const numPool = byCollectorNum.get(rowNum) ?? [];
        const scoped = numPool.filter((c) => {
          const cGame = normGame(c.game);
          const gameOk = !rowGame || cGame === rowGame;
          const setOk =
            (rowSetCode && norm(c.set_code) === rowSetCode) ||
            (rowSetName &&
              rowSetName !== 'unknown set' &&
              (norm(c.set_name) === rowSetName || norm(c.set_code) === rowSetName));
          return gameOk && setOk;
        });

        if (scoped.length > 0) {
          const exactFinish =
            scoped.find((m) => m.finish === finishSlug) ?? scoped[0];
          return {
            rowNumber: row.rowNumber,
            matchStatus: 'matched' as const,
            game: exactFinish.game,
            set_name: exactFinish.set_name,
            set_code: exactFinish.set_code ?? row.set_code,
            rarity: exactFinish.rarity ?? '',
            market_price_usd: pickBestUsdPrice(exactFinish),
            image_url: exactFinish.image_url ?? null,
            tcgplayer_id: exactFinish.tcgplayer_product_id
              ? String(exactFinish.tcgplayer_product_id)
              : row.tcgplayer_id ?? null,
            matchReason: 'Matched via set & collector number',
          };
        }
      }

      // Priority 3: Title + set fallback
      const titlePool = byCardName.get(rowTitle) ?? [];
      const titleMatches = titlePool.filter((c) => {
        const cGame = normGame(c.game);
        const gameOk = !rowGame || cGame === rowGame;
        const setOk =
          !rowSetName ||
          rowSetName === 'unknown set' ||
          norm(c.set_name) === rowSetName ||
          (rowSetCode && norm(c.set_code) === rowSetCode);
        return gameOk && setOk;
      });

      const uniqueSets = new Set(titleMatches.map((m) => `${m.game}|${m.set_code ?? m.set_name}`));
      if (titleMatches.length > 0 && uniqueSets.size === 1) {
        const exactFinish =
          titleMatches.find((m) => m.finish === finishSlug) ?? titleMatches[0];
        return {
          rowNumber: row.rowNumber,
          matchStatus: 'matched' as const,
          game: exactFinish.game,
          set_name: exactFinish.set_name,
          set_code: exactFinish.set_code ?? row.set_code,
          rarity: exactFinish.rarity ?? '',
          market_price_usd: pickBestUsdPrice(exactFinish),
          image_url: exactFinish.image_url ?? null,
          tcgplayer_id: exactFinish.tcgplayer_product_id
            ? String(exactFinish.tcgplayer_product_id)
            : row.tcgplayer_id ?? null,
          matchReason: 'Matched via title & set',
        };
      }

      if (uniqueSets.size > 1) {
        return {
          rowNumber: row.rowNumber,
          matchStatus: 'needs_review' as const,
          matchReason: `Multiple printings (${uniqueSets.size} sets) — specify set or import for manual review`,
        };
      }

      return {
        rowNumber: row.rowNumber,
        matchStatus: 'needs_review' as const,
        matchReason: 'No exact catalog match — will import with manual review note',
      };
    });

    res.status(200).json({results});
  } catch (err) {
    reportError(err, 'api/inventory/import-match', {orgId: auth.orgId, count: rows.length});
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Catalog match failed.',
    });
  }
}
