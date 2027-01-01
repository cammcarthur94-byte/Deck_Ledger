import type {Request, Response} from 'express';
import {
  getServiceSupabase,
  resolveAuthenticatedOrg,
} from '../../src/lib/marketplaces/serverClient';
import {reportError} from '../../src/lib/observability/reportError';

type LotPricingMode = 'flat' | 'percent_of_market' | 'per_card';

interface CreateLotComponentInput {
  inventoryItemId?: unknown;
  quantity?: unknown;
}

interface CreateLotInput {
  title?: unknown;
  game?: unknown;
  setName?: unknown;
  conditionSummary?: unknown;
  pricingMode?: unknown;
  pricingValue?: unknown;
  listPrice?: unknown;
  imageUrl?: unknown;
  uncataloguedCardCount?: unknown;
  notes?: unknown;
  manifestHtml?: unknown;
  clientId?: unknown;
  components?: unknown;
}

class LotRequestError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function sanitizeImageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^https:\/\//i.test(trimmed)) return null;
  return trimmed;
}

function parsePricingMode(value: unknown): LotPricingMode | null {
  return value === 'flat' || value === 'percent_of_market' || value === 'per_card'
    ? value
    : null;
}

function parseRpcError(err: unknown, fallback: string): {status: number; message: string} {
  const raw =
    err && typeof err === 'object' && 'message' in err
      ? String((err as {message?: unknown}).message ?? '')
      : err instanceof Error
        ? err.message
        : '';
  const match = raw.match(/LOT_ERROR:(\d{3}):([\s\S]*)/);
  if (match) {
    return {status: Number(match[1]), message: match[2].trim()};
  }
  return {status: 500, message: fallback};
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

  const body = (req.body ?? {}) as {lots?: unknown};
  const rawLots = Array.isArray(body.lots) ? (body.lots as CreateLotInput[]) : [];
  if (rawLots.length === 0) {
    res.status(400).json({error: 'At least one lot is required.'});
    return;
  }
  if (rawLots.length > 100) {
    res.status(400).json({error: 'Too many lots in one request (max 100).'});
    return;
  }

  try {
    const normalizedLots = rawLots.map((rawLot) => {
      const title = typeof rawLot.title === 'string' ? rawLot.title.trim() : '';
      if (!title) throw new LotRequestError(400, 'Each lot requires a title.');
      const pricingMode = parsePricingMode(rawLot.pricingMode);
      if (!pricingMode) {
        throw new LotRequestError(400, `Invalid lot pricingMode for "${title}".`);
      }
      const pricingValue = Number(rawLot.pricingValue);
      if (!Number.isFinite(pricingValue) || pricingValue < 0) {
        throw new LotRequestError(400, `Invalid pricingValue for "${title}".`);
      }
      const listPrice = Number(rawLot.listPrice);
      if (!Number.isFinite(listPrice) || listPrice < 0) {
        throw new LotRequestError(400, `Invalid listPrice for "${title}".`);
      }

      const game =
        typeof rawLot.game === 'string' && rawLot.game.trim() ? rawLot.game.trim() : 'Mixed';
      const setName =
        typeof rawLot.setName === 'string' && rawLot.setName.trim()
          ? rawLot.setName.trim()
          : 'Mixed Lot';
      const conditionSummary =
        typeof rawLot.conditionSummary === 'string' && rawLot.conditionSummary.trim()
          ? rawLot.conditionSummary.trim()
          : 'NM';
      const notes = typeof rawLot.notes === 'string' ? rawLot.notes.trim() : '';
      const manifestHtml =
        typeof rawLot.manifestHtml === 'string' && rawLot.manifestHtml.trim()
          ? rawLot.manifestHtml.trim()
          : undefined;
      const imageUrl = sanitizeImageUrl(rawLot.imageUrl);

      const rawComponents = Array.isArray(rawLot.components)
        ? (rawLot.components as CreateLotComponentInput[])
        : [];
      const requestedByItem = new Map<string, number>();
      for (const component of rawComponents) {
        const id =
          typeof component?.inventoryItemId === 'string'
            ? component.inventoryItemId.trim()
            : '';
        const qty = Math.floor(Number(component?.quantity));
        if (!id || !Number.isFinite(qty) || qty <= 0) {
          throw new LotRequestError(400, `Invalid component in lot "${title}".`);
        }
        requestedByItem.set(id, (requestedByItem.get(id) ?? 0) + qty);
      }

      let uncataloguedCardCount: number | undefined;
      if (requestedByItem.size === 0) {
        const uncatalogued = Math.floor(Number(rawLot.uncataloguedCardCount));
        if (!Number.isFinite(uncatalogued) || uncatalogued <= 0) {
          throw new LotRequestError(
            400,
            `Quick bulk lot "${title}" needs uncataloguedCardCount or components.`,
          );
        }
        uncataloguedCardCount = uncatalogued;
      }

      const rawClientId = typeof rawLot.clientId === 'string' ? rawLot.clientId.trim() : '';
      const clientId = /^[0-9a-fA-F-]{36}$/.test(rawClientId)
        ? rawClientId
        : crypto.randomUUID();

      return {
        clientId,
        title,
        game,
        setName,
        conditionSummary,
        pricingMode,
        pricingValue,
        listPrice,
        imageUrl: imageUrl ?? undefined,
        notes,
        manifestHtml,
        uncataloguedCardCount,
        components: Array.from(requestedByItem.entries()).map(([inventoryItemId, quantity]) => ({
          inventoryItemId,
          quantity,
        })),
      };
    });

    const {data, error} = await supabase.rpc('create_inventory_lots', {
      p_org_id: auth.orgId,
      p_lots: normalizedLots,
    });
    if (error) {
      const mapped = parseRpcError(error, 'Could not create inventory lot.');
      if (mapped.status >= 500) {
        reportError(error, 'api/inventory/lots', {orgId: auth.orgId});
      }
      res.status(mapped.status).json({error: mapped.message});
      return;
    }

    const result = (data ?? {}) as {
      lots?: Array<Record<string, unknown>>;
      lotItems?: Array<Record<string, unknown>>;
    };
    const createdLots = Array.isArray(result.lots) ? result.lots : [];
    res.status(201).json({
      ok: true,
      lots: createdLots,
      lotIds: createdLots
        .map((lot) => (typeof lot.id === 'string' ? lot.id : ''))
        .filter(Boolean),
      lotItems: Array.isArray(result.lotItems) ? result.lotItems : [],
    });
  } catch (err) {
    if (err instanceof LotRequestError) {
      res.status(err.status).json({error: err.message});
      return;
    }
    reportError(err, 'api/inventory/lots', {orgId: auth.orgId});
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Could not create inventory lot.',
    });
  }
}
