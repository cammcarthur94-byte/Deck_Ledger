import {getDaysInInventory} from '@/src/lib/catalog/intelligence';
import type {InventoryItem} from '@/src/types/domain';

export const AGING_THRESHOLDS = [60, 90, 180] as const;
export type AgingThresholdDays = (typeof AGING_THRESHOLDS)[number];

export type AgingBulkAction = 'drop_10' | 'drop_15' | 'drop_25' | 'liquidation';

export interface AgingMarkdownRuleTier {
  minDays: AgingThresholdDays;
  discountPct: number;
  label: string;
}

export const DEFAULT_AGING_MARKDOWN_RULES: AgingMarkdownRuleTier[] = [
  {minDays: 60, discountPct: 10, label: '60+ days → -10%'},
  {minDays: 90, discountPct: 15, label: '90+ days → -15%'},
  {minDays: 180, discountPct: 25, label: '180+ days → -25%'},
];

function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}

function appendNoteTag(existing: string, tag: string): string {
  if (!existing) return tag;
  if (existing.includes(tag)) return existing;
  return `${existing} · ${tag}`;
}

export function computeBulkAgingMarkdown(
  items: InventoryItem[],
  action: AgingBulkAction,
  nowIso = new Date().toISOString(),
): {updatedItems: InventoryItem[]; actionLabel: string} {
  const discountFactor =
    action === 'drop_10'
      ? 0.9
      : action === 'drop_15'
        ? 0.85
        : action === 'drop_25'
          ? 0.75
          : 0.8;

  const actionLabel =
    action === 'drop_10'
      ? 'Markdown -10%'
      : action === 'drop_15'
        ? 'Markdown -15%'
        : action === 'drop_25'
          ? 'Markdown -25%'
          : 'Auction / Liquidation (-20%)';

  const updatedItems = items.map((item) => {
    const nextPrice = Math.max(0.25, roundCurrency(item.list_price * discountFactor));
    return {
      ...item,
      list_price: nextPrice,
      manual_price_override: true,
      notes:
        action === 'liquidation'
          ? appendNoteTag(item.notes, 'Queued for Auction / Liquidation')
          : item.notes,
      updated_at: nowIso,
    };
  });

  return {updatedItems, actionLabel};
}

export function applyTieredAgingRules(
  inventoryItems: InventoryItem[],
  rules: AgingMarkdownRuleTier[] = DEFAULT_AGING_MARKDOWN_RULES,
  nowMs = Date.now(),
  nowIso = new Date(nowMs).toISOString(),
): {
  updatedItems: InventoryItem[];
  appliedCount: number;
  tierCounts: Record<AgingThresholdDays, number>;
} {
  const sortedRules = [...rules].sort((a, b) => b.minDays - a.minDays);
  const tierCounts: Record<AgingThresholdDays, number> = {60: 0, 90: 0, 180: 0};
  const updatedItems: InventoryItem[] = [];

  for (const item of inventoryItems) {
    if (item.quantity <= 0 || item.status === 'sold_out' || item.is_bulk) {
      continue;
    }
    const days = getDaysInInventory(item, nowMs);
    const matched = sortedRules.find((rule) => days >= rule.minDays);
    if (!matched) {
      continue;
    }
    const nextPrice = Math.max(
      0.25,
      roundCurrency(item.list_price * (1 - matched.discountPct / 100)),
    );
    if (nextPrice >= item.list_price) {
      continue;
    }
    tierCounts[matched.minDays] += 1;
    updatedItems.push({
      ...item,
      list_price: nextPrice,
      manual_price_override: true,
      notes: appendNoteTag(item.notes, `Auto-markdown ${matched.minDays}d (-${matched.discountPct}%)`),
      updated_at: nowIso,
    });
  }

  return {
    updatedItems,
    appliedCount: updatedItems.length,
    tierCounts,
  };
}

export interface BundleComponentSpec {
  itemId: string;
  quantityPerLot: number;
}

export interface BuildBundleLotInput {
  title: string;
  sku?: string;
  category: string;
  setName?: string;
  listPrice: number;
  lotCopies: number;
  locationId?: string | null;
  locationSlot?: string | null;
  notes?: string;
  components: BundleComponentSpec[];
}

export function generateBundleSku(now = new Date()): string {
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `LOT-${yyyy}${mm}${dd}-${rand}`;
}

export function buildBundleLotPlan(
  inventoryItems: InventoryItem[],
  input: BuildBundleLotInput,
  orgId: string,
  nowIso = new Date().toISOString(),
): {
  bundleItem: InventoryItem;
  updatedComponents: InventoryItem[];
  totalCardsConsumed: number;
} {
  const trimmedTitle = input.title.trim();
  if (!trimmedTitle) {
    throw new Error('Bundle lot title is required.');
  }
  const lotCopies = Math.max(1, Math.floor(input.lotCopies));
  if (input.components.length === 0) {
    throw new Error('Select at least one card to include in the lot.');
  }
  if (!Number.isFinite(input.listPrice) || input.listPrice <= 0) {
    throw new Error('Lot list price must be greater than zero.');
  }

  const byId = new Map(inventoryItems.map((item) => [item.id, item]));
  let unitCostBasis = 0;
  let unitMarketPrice = 0;
  let totalCardsConsumed = 0;
  const manifestParts: string[] = [];
  const updatedComponents: InventoryItem[] = [];

  for (const spec of input.components) {
    const qtyPerLot = Math.max(1, Math.floor(spec.quantityPerLot));
    const source = byId.get(spec.itemId);
    if (!source) {
      throw new Error(`Component card ${spec.itemId} was not found in inventory.`);
    }
    const totalNeeded = qtyPerLot * lotCopies;
    if (source.quantity < totalNeeded) {
      throw new Error(
        `Not enough stock for "${source.title}" (need ${totalNeeded}, have ${source.quantity}).`,
      );
    }

    unitCostBasis += source.cost_basis * qtyPerLot;
    unitMarketPrice += (source.market_price ?? source.list_price) * qtyPerLot;
    totalCardsConsumed += totalNeeded;
    manifestParts.push(`${qtyPerLot}x ${source.title}`);

    const nextQty = source.quantity - totalNeeded;
    updatedComponents.push({
      ...source,
      quantity: nextQty,
      status: nextQty === 0 ? 'sold_out' : source.status,
      notes: appendNoteTag(source.notes, `Allocated to ${trimmedTitle}`),
      updated_at: nowIso,
    });
  }

  const manifestSummary = `Bundle Manifest (per lot): ${manifestParts.join(', ')}`;
  const combinedNotes = [input.notes?.trim(), manifestSummary].filter(Boolean).join(' · ');

  const bundleItem: InventoryItem = {
    id: crypto.randomUUID(),
    org_id: orgId,
    sku: input.sku?.trim() || generateBundleSku(),
    category: input.category.trim() || 'Magic: The Gathering',
    title: trimmedTitle,
    set_name: input.setName?.trim() || 'Custom Bundle / Lot',
    card_number: 'LOT',
    condition: 'NM',
    finish: 'Mixed',
    grading_company: null,
    grade_value: null,
    quantity: lotCopies,
    is_bulk: true,
    cost_basis: roundCurrency(unitCostBasis),
    market_price: roundCurrency(unitMarketPrice),
    list_price: roundCurrency(input.listPrice),
    location_id: input.locationId ?? null,
    location_slot: input.locationSlot ?? null,
    image_url: null,
    status: 'in_stock',
    notes: combinedNotes,
    manual_price_override: true,
    created_at: nowIso,
    updated_at: nowIso,
  };

  return {
    bundleItem,
    updatedComponents,
    totalCardsConsumed,
  };
}
