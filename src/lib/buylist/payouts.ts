import {escapeSafeCsvCell} from '@/src/lib/catalog/intelligence';
import {computeNextLocationSlot} from '@/src/lib/formatters';
import type {
  ActivityLogEntry,
  BuylistCondition,
  BuylistConditionMultipliers,
  BuylistItem,
  BuylistPayoutRule,
  BuylistPayoutType,
  BuylistSession,
  InventoryItem,
  StorageLocation,
} from '@/src/types/domain';

export const DEFAULT_CONDITION_MULTIPLIERS: BuylistConditionMultipliers = {
  NM: 1.0,
  LP: 0.85,
  MP: 0.7,
  HP: 0.5,
  DMG: 0.25,
};

export const DEFAULT_CASH_PCT = 50.0;
export const DEFAULT_CREDIT_PCT = 65.0;

export const BUYLIST_CONDITIONS: BuylistCondition[] = ['NM', 'LP', 'MP', 'HP', 'DMG'];

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export interface CalculateBuylistOfferInput {
  marketPrice: number | null | undefined;
  game?: string | null;
  condition: BuylistCondition;
  quantity?: number;
}

export interface CalculateBuylistOfferResult {
  matchedRuleId: string | null;
  matchedRuleName: string;
  cashPct: number;
  creditPct: number;
  conditionMultiplier: number;
  unitCashOffer: number | null;
  unitCreditOffer: number | null;
  lineCashOffer: number | null;
  lineCreditOffer: number | null;
  needsManualPrice: boolean;
}

function normalizeGame(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

export function matchBuylistRule(
  game: string | null | undefined,
  marketPrice: number,
  rules: BuylistPayoutRule[],
): BuylistPayoutRule | null {
  const normalizedGame = normalizeGame(game);
  const active = rules.filter((r) => r.is_active);

  const matchesBand = (rule: BuylistPayoutRule): boolean => {
    if (rule.min_market_price !== null && rule.min_market_price !== undefined) {
      if (marketPrice < rule.min_market_price) {
        return false;
      }
    }
    if (rule.max_market_price !== null && rule.max_market_price !== undefined) {
      if (marketPrice > rule.max_market_price) {
        return false;
      }
    }
    return true;
  };

  // Sort by specificity (game-specific beats global) when priority ties,
  // while still allowing explicit lower priority numbers to win within matching rules.
  // Actually: game-specific rule matching the card's game beats global fallback,
  // and within each group lowest priority number wins!
  const gameMatches = active
    .filter(
      (r) =>
        Boolean(r.game && r.game.trim()) &&
        normalizeGame(r.game) === normalizedGame &&
        matchesBand(r),
    )
    .sort((a, b) => a.priority - b.priority);

  if (gameMatches.length > 0) {
    return gameMatches[0];
  }

  const globalMatches = active
    .filter((r) => (!r.game || !r.game.trim()) && matchesBand(r))
    .sort((a, b) => a.priority - b.priority);

  return globalMatches[0] ?? null;
}

/**
 * Pure payout calculator for a single buylist line item.
 * - Game-specific active rule beats global fallback, ordered by priority ascending.
 * - Falls back to 50% cash / 65% store credit with standard NM/LP/MP/HP/DMG multipliers.
 * - If marketPrice is null or <= 0, returns null offers with needsManualPrice: true.
 */
export function calculateBuylistOffer(
  input: CalculateBuylistOfferInput,
  rules: BuylistPayoutRule[],
): CalculateBuylistOfferResult {
  const qty = Math.max(1, Math.floor(input.quantity ?? 1));
  const rawPrice = input.marketPrice;

  if (rawPrice === null || rawPrice === undefined || !Number.isFinite(rawPrice) || rawPrice <= 0) {
    return {
      matchedRuleId: null,
      matchedRuleName: 'Manual Pricing Needed',
      cashPct: DEFAULT_CASH_PCT,
      creditPct: DEFAULT_CREDIT_PCT,
      conditionMultiplier: DEFAULT_CONDITION_MULTIPLIERS[input.condition] ?? 1.0,
      unitCashOffer: null,
      unitCreditOffer: null,
      lineCashOffer: null,
      lineCreditOffer: null,
      needsManualPrice: true,
    };
  }

  const matched = matchBuylistRule(input.game, rawPrice, rules);
  const cashPct = matched ? Number(matched.cash_pct) : DEFAULT_CASH_PCT;
  const creditPct = matched ? Number(matched.credit_pct) : DEFAULT_CREDIT_PCT;
  const multipliers = {
    ...DEFAULT_CONDITION_MULTIPLIERS,
    ...(matched?.condition_multipliers ?? {}),
  };
  const conditionMultiplier = Number(multipliers[input.condition] ?? 1.0);
  const minPayout = matched ? Math.max(0, Number(matched.min_payout ?? 0)) : 0;

  const rawCash = rawPrice * conditionMultiplier * (cashPct / 100);
  const rawCredit = rawPrice * conditionMultiplier * (creditPct / 100);

  const unitCashOffer = roundMoney(Math.max(minPayout, rawCash));
  const unitCreditOffer = roundMoney(Math.max(minPayout, rawCredit));

  return {
    matchedRuleId: matched?.id ?? null,
    matchedRuleName: matched?.name ?? 'Shop Default (50% Cash / 65% Credit)',
    cashPct,
    creditPct,
    conditionMultiplier,
    unitCashOffer,
    unitCreditOffer,
    lineCashOffer: roundMoney(unitCashOffer * qty),
    lineCreditOffer: roundMoney(unitCreditOffer * qty),
    needsManualPrice: false,
  };
}

/**
 * Recalculates an array of buylist items against updated rules while strictly
 * preserving hand-edited prices on any row with manual_offer_override === true.
 */
export function recalculateBuylistItems(
  items: BuylistItem[],
  rules: BuylistPayoutRule[],
): BuylistItem[] {
  return items.map((item) => {
    if (item.manual_offer_override) {
      return item;
    }
    const calc = calculateBuylistOffer(
      {
        marketPrice: item.market_price,
        game: item.game,
        condition: item.condition,
        quantity: item.quantity,
      },
      rules,
    );
    return {
      ...item,
      cash_offer: calc.unitCashOffer,
      credit_offer: calc.unitCreditOffer,
    };
  });
}

export interface BuylistSessionRollup {
  totalMarketValue: number;
  totalCashOffer: number;
  totalCreditOffer: number;
  acceptedCount: number;
  acceptedUnitCount: number;
  declinedCount: number;
  pendingCount: number;
  missingPriceCount: number;
  finalPayoutAmount: number;
  splitCashShare: number;
  splitCreditShare: number;
}

/**
 * Computes session totals over non-declined items (accepted + pending during quoting,
 * or strictly accepted once finalized). Also computes weighted cash/credit ratio for split payouts.
 */
export function computeBuylistSessionRollup(
  items: BuylistItem[],
  payoutType: BuylistPayoutType,
  splitCashAmount?: number | null,
  onlyAccepted = false,
): BuylistSessionRollup {
  let totalMarketValue = 0;
  let totalCashOffer = 0;
  let totalCreditOffer = 0;
  let acceptedCount = 0;
  let acceptedUnitCount = 0;
  let declinedCount = 0;
  let pendingCount = 0;
  let missingPriceCount = 0;

  for (const item of items) {
    const qty = Math.max(1, item.quantity);
    if (item.status === 'declined') {
      declinedCount += 1;
      continue;
    }
    if (item.status === 'accepted') {
      acceptedCount += 1;
      acceptedUnitCount += qty;
    } else {
      pendingCount += 1;
    }

    if (onlyAccepted && item.status !== 'accepted') {
      continue;
    }

    if (item.market_price !== null && item.market_price > 0) {
      totalMarketValue += item.market_price * qty;
    } else if (!item.manual_offer_override && item.cash_offer === null && item.credit_offer === null) {
      missingPriceCount += 1;
    }

    if (item.cash_offer !== null && Number.isFinite(item.cash_offer)) {
      totalCashOffer += item.cash_offer * qty;
    }
    if (item.credit_offer !== null && Number.isFinite(item.credit_offer)) {
      totalCreditOffer += item.credit_offer * qty;
    }
  }

  totalMarketValue = roundMoney(totalMarketValue);
  totalCashOffer = roundMoney(totalCashOffer);
  totalCreditOffer = roundMoney(totalCreditOffer);

  let splitCashShare = payoutType === 'cash' ? 1 : 0;
  let splitCreditShare = payoutType === 'store_credit' ? 1 : 0;
  let finalPayoutAmount =
    payoutType === 'cash'
      ? totalCashOffer
      : payoutType === 'store_credit'
        ? totalCreditOffer
        : totalCashOffer;

  if (payoutType === 'split') {
    const clampedCash =
      totalCashOffer <= 0
        ? 0
        : Math.max(
            0,
            Math.min(
              totalCashOffer,
              splitCashAmount !== null && splitCashAmount !== undefined && Number.isFinite(splitCashAmount)
                ? roundMoney(splitCashAmount)
                : roundMoney(totalCashOffer / 2),
            ),
          );
    splitCashShare = totalCashOffer > 0 ? clampedCash / totalCashOffer : 0.5;
    splitCreditShare = Math.max(0, 1 - splitCashShare);
    const creditPortion = roundMoney(totalCreditOffer * splitCreditShare);
    finalPayoutAmount = roundMoney(clampedCash + creditPortion);
  }

  return {
    totalMarketValue,
    totalCashOffer,
    totalCreditOffer,
    acceptedCount,
    acceptedUnitCount,
    declinedCount,
    pendingCount,
    missingPriceCount,
    finalPayoutAmount,
    splitCashShare,
    splitCreditShare,
  };
}

/**
 * Computes exact per-unit purchase cost for an accepted buylist item:
 * - Cash: unit cash_offer
 * - Store Credit: unit credit_offer
 * - Split: weighted blend of cash_offer and credit_offer matching session split ratio
 */
export function resolvePerUnitPurchaseCost(
  item: BuylistItem,
  payoutType: BuylistPayoutType,
  splitCashShare = 0.5,
): number {
  const cash = item.cash_offer ?? 0;
  const credit = item.credit_offer ?? cash;

  if (payoutType === 'cash') {
    return roundMoney(cash);
  }
  if (payoutType === 'store_credit') {
    return roundMoney(credit);
  }

  const clampedCashShare = Math.max(0, Math.min(1, splitCashShare));
  const creditShare = 1 - clampedCashShare;
  return roundMoney(cash * clampedCashShare + credit * creditShare);
}

export type BuylistLocationAssignmentMode = 'chosen_location' | 'auto_slot' | 'unassigned';

export interface CommitBuylistSessionInput {
  session: BuylistSession;
  sessionItems: BuylistItem[];
  inventoryItems: InventoryItem[];
  storageLocations: StorageLocation[];
  orgId: string;
  actorLabel: string;
  locationMode: BuylistLocationAssignmentMode;
  targetLocationId?: string | null;
  nowIso?: string;
}

export interface CommitBuylistSessionResult {
  updatedSession: BuylistSession;
  updatedSessionItems: BuylistItem[];
  upsertedInventoryItems: InventoryItem[];
  updatedLocations: StorageLocation[];
  activityEntry: ActivityLogEntry;
  committedLineCount: number;
  committedUnitCount: number;
}

function buildBuylistSku(item: BuylistItem): string {
  const gameCode = item.game
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 3) || 'TCG';
  const setPart = (item.set_code || item.set_name || 'SET')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 4);
  const numPart = (item.collector_number || '001')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 6);
  const suffix = Math.random().toString(36).slice(2, 5).toUpperCase();
  return `${gameCode}-${setPart}-${numPart}-${suffix}`;
}

/**
 * Pure atomic commit engine that moves every 'accepted' line item from a Buylist session
 * into inventory_items with exact per-unit purchase_cost & cost_basis.
 *
 * Guardrails:
 * - Throws if session is already 'accepted' (blocks double-commit).
 * - Skips all 'declined' (and non-accepted) rows.
 * - Increments matching existing inventory rows (weighted average cost) or creates new rows.
 * - Writes an immutable activity_log entry summarizing reference code, count, and final payout.
 */
export function commitBuylistSessionToInventory(
  input: CommitBuylistSessionInput,
): CommitBuylistSessionResult {
  const {
    session,
    sessionItems,
    inventoryItems,
    storageLocations,
    orgId,
    actorLabel,
    locationMode,
    targetLocationId,
  } = input;

  if (session.status === 'accepted' || session.accepted_at) {
    throw new Error(
      `Trade-in ${session.reference_code} has already been completed and locked to prevent double-committing.`,
    );
  }
  if (session.status === 'cancelled') {
    throw new Error(`Trade-in ${session.reference_code} is cancelled and cannot be committed.`);
  }

  const acceptedRows = sessionItems.filter((item) => item.status === 'accepted');
  if (acceptedRows.length === 0) {
    throw new Error('Accept at least one card before completing intake.');
  }

  for (const row of acceptedRows) {
    const unitCheck =
      session.payout_type === 'cash'
        ? row.cash_offer
        : session.payout_type === 'store_credit'
          ? row.credit_offer
          : row.cash_offer ?? row.credit_offer;
    if (unitCheck === null || unitCheck === undefined || !Number.isFinite(unitCheck)) {
      throw new Error(
        `Enter an offer price for "${row.card_name}" before completing intake.`,
      );
    }
  }

  const now = input.nowIso ?? new Date().toISOString();
  const rollup = computeBuylistSessionRollup(
    sessionItems,
    session.payout_type,
    session.split_cash_amount,
    true,
  );

  let workingLocations = [...storageLocations];
  const workingInventory = [...inventoryItems];
  const touchedInventoryIds = new Set<string>();
  const itemInventoryMap = new Map<string, string>();
  let committedUnitCount = 0;

  for (const row of acceptedRows) {
    const qty = Math.max(1, row.quantity);
    committedUnitCount += qty;
    const unitPurchaseCost = resolvePerUnitPurchaseCost(
      row,
      session.payout_type,
      rollup.splitCashShare,
    );

    // Check if an identical card already exists in inventory (same title, set, number, condition, finish)
    const matchIndex = workingInventory.findIndex(
      (inv) =>
        inv.org_id === orgId &&
        inv.title.trim().toLowerCase() === row.card_name.trim().toLowerCase() &&
        inv.set_name.trim().toLowerCase() === row.set_name.trim().toLowerCase() &&
        inv.card_number.trim().toLowerCase() === row.collector_number.trim().toLowerCase() &&
        inv.condition.trim().toLowerCase() === row.condition.trim().toLowerCase() &&
        inv.finish.trim().toLowerCase() === row.finish.trim().toLowerCase() &&
        inv.status !== 'archived',
    );

    if (matchIndex >= 0) {
      const existing = workingInventory[matchIndex];
      const existingQty = Math.max(0, existing.quantity);
      const nextQty = existingQty + qty;
      const existingUnitCost = existing.purchase_cost ?? existing.cost_basis ?? 0;
      const blendedCost =
        existingQty === 0
          ? unitPurchaseCost
          : roundMoney((existingQty * existingUnitCost + qty * unitPurchaseCost) / nextQty);

      const updated: InventoryItem = {
        ...existing,
        quantity: nextQty,
        cost_basis: blendedCost,
        purchase_cost: blendedCost,
        market_price: row.market_price ?? existing.market_price,
        status: existing.status === 'sold_out' ? 'in_stock' : existing.status,
        notes: [existing.notes, `Buylist ${session.reference_code}`].filter(Boolean).join(' · '),
        updated_at: now,
      };
      workingInventory[matchIndex] = updated;
      touchedInventoryIds.add(updated.id);
      itemInventoryMap.set(row.id, updated.id);
      continue;
    }

    // Assign storage location per selected mode
    let assignedLocationId: string | null = null;
    let assignedSlot: string | null = null;

    if (locationMode === 'chosen_location' && targetLocationId) {
      const targetLoc = workingLocations.find((l) => l.id === targetLocationId);
      if (targetLoc) {
        assignedLocationId = targetLoc.id;
        assignedSlot = `${targetLoc.prefix}-BIN`;
      }
    } else if (locationMode === 'auto_slot') {
      const baseLocId = targetLocationId || workingLocations[0]?.id;
      if (baseLocId) {
        const allocation = computeNextLocationSlot(workingLocations, baseLocId);
        workingLocations = allocation.updatedLocations;
        assignedLocationId = allocation.targetLocationId;
        assignedSlot = allocation.slotCode;
      }
    }

    const newItemId = crypto.randomUUID();
    const market = row.market_price ?? null;
    const defaultListPrice = market !== null && market > 0 ? roundMoney(market) : roundMoney(unitPurchaseCost * 1.5);

    const created: InventoryItem = {
      id: newItemId,
      org_id: orgId,
      sku: buildBuylistSku(row),
      category: row.game || 'Pokémon',
      title: row.card_name,
      set_name: row.set_name,
      card_number: row.collector_number,
      condition: row.condition,
      finish: row.finish || 'Regular',
      grading_company: null,
      grade_value: null,
      quantity: qty,
      is_bulk: false,
      cost_basis: unitPurchaseCost,
      purchase_cost: unitPurchaseCost,
      market_price: market,
      market_price_usd: market,
      source_currency: 'USD',
      list_price: defaultListPrice,
      location_id: assignedLocationId,
      location_slot: assignedSlot,
      image_url: null,
      status: 'in_stock',
      notes: `Trade-in ${session.reference_code}${session.customer_name ? ` (${session.customer_name})` : ''}`,
      created_at: now,
      updated_at: now,
    };

    workingInventory.unshift(created);
    touchedInventoryIds.add(created.id);
    itemInventoryMap.set(row.id, created.id);
  }

  const updatedSessionItems: BuylistItem[] = sessionItems.map((item) => {
    const linkedInvId = itemInventoryMap.get(item.id);
    if (!linkedInvId) {
      return item;
    }
    return {
      ...item,
      inventory_item_id: linkedInvId,
      updated_at: now,
    };
  });

  const updatedSession: BuylistSession = {
    ...session,
    status: 'accepted',
    total_market_value: rollup.totalMarketValue,
    total_cash_offer: rollup.totalCashOffer,
    total_credit_offer: rollup.totalCreditOffer,
    final_payout_amount: rollup.finalPayoutAmount,
    accepted_at: now,
    updated_at: now,
  };

  const payoutLabel =
    session.payout_type === 'cash'
      ? 'Cash'
      : session.payout_type === 'store_credit'
        ? 'Store Credit'
        : 'Split Cash/Credit';

  const activityEntry: ActivityLogEntry = {
    id: crypto.randomUUID(),
    org_id: orgId,
    actor_user_id: null,
    actor_label: actorLabel,
    action: 'buylist.committed',
    entity_type: 'buylist_session',
    entity_id: session.id,
    summary: `Completed trade-in ${session.reference_code}: ${committedUnitCount} card(s) added to inventory (${payoutLabel} payout ${rollup.finalPayoutAmount.toFixed(2)}).`,
    metadata: {
      reference_code: session.reference_code,
      accepted_lines: acceptedRows.length,
      accepted_units: committedUnitCount,
      declined_lines: rollup.declinedCount,
      payout_type: session.payout_type,
      final_payout_amount: rollup.finalPayoutAmount,
    },
    created_at: now,
  };

  return {
    updatedSession,
    updatedSessionItems,
    upsertedInventoryItems: workingInventory.filter((inv) => touchedInventoryIds.has(inv.id)),
    updatedLocations: workingLocations,
    activityEntry,
    committedLineCount: acceptedRows.length,
    committedUnitCount,
  };
}

export function exportBuylistReceiptCsv(
  session: BuylistSession,
  items: BuylistItem[],
): string {
  const headers = [
    'Reference',
    'Customer',
    'Card',
    'Game',
    'Set',
    'Number',
    'Condition',
    'Finish',
    'Qty',
    'Market Price',
    'Unit Cash Offer',
    'Unit Credit Offer',
    'Status',
  ];
  const lines = [headers.map(escapeSafeCsvCell).join(',')];
  for (const item of items) {
    lines.push(
      [
        session.reference_code,
        session.customer_name || 'Walk-In Customer',
        item.card_name,
        item.game,
        item.set_name,
        item.collector_number,
        item.condition,
        item.finish,
        String(item.quantity),
        item.market_price !== null ? item.market_price.toFixed(2) : '',
        item.cash_offer !== null ? item.cash_offer.toFixed(2) : '',
        item.credit_offer !== null ? item.credit_offer.toFixed(2) : '',
        item.status,
      ]
        .map(escapeSafeCsvCell)
        .join(','),
    );
  }
  return lines.join('\n');
}
