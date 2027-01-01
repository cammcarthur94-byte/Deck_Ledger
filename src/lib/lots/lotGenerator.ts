import type {LotPricingMode} from '@/src/types/domain';

export interface LotPoolItem {
  id: string;
  title: string;
  cardName?: string | null;
  game?: string | null;
  category?: string | null;
  setName?: string | null;
  condition?: string | null;
  finish?: string | null;
  locationId?: string | null;
  marketPrice?: number | null;
  costBasis?: number | null;
  quantity: number;
  status?: string | null;
  itemType?: string | null;
  isBulk?: boolean;
}

export interface LotPricingComponent {
  quantity: number;
  marketPrice?: number | null;
  unitMarketPrice?: number | null;
  costBasis?: number | null;
  unitCostBasis?: number | null;
}

export interface LotPricingResult {
  totalCards: number;
  totalMarketValue: number;
  totalCostBasis: number;
  computedPrice: number;
  estimatedMargin: number;
}

export interface GeneratedLotComponent {
  inventoryItemId: string;
  quantity: number;
  cardName: string;
  setName: string;
  game: string;
  condition: string;
  finish: string;
  unitMarketPrice: number;
  unitCostBasis: number;
  locationId: string | null;
}

export interface GeneratedLot {
  index: number;
  components: GeneratedLotComponent[];
  totalCards: number;
  totalMarketValue: number;
  totalCostBasis: number;
}

export interface GenerateBalancedLotsOptions {
  game?: string | null;
  setName?: string | null;
  conditions?: string[];
  finishes?: string[];
  locationId?: string | null;
  minPrice?: number | null;
  maxPrice?: number | null;
  cardsPerLot: number;
  maxLots: number;
  noDuplicatesPerLot?: boolean;
  balanceValue?: boolean;
  existingLotItemIds?: string[];
}

export interface GenerateBalancedLotsResult {
  lots: GeneratedLot[];
  totalCardsUsed: number;
  leftoverCards: number;
  avgMarketValue: number;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function marketOf(component: LotPricingComponent): number {
  const raw = component.marketPrice ?? component.unitMarketPrice ?? 0;
  return Number.isFinite(raw) ? Math.max(0, raw) : 0;
}

function costOf(component: LotPricingComponent): number {
  const raw = component.costBasis ?? component.unitCostBasis ?? 0;
  return Number.isFinite(raw) ? Math.max(0, raw) : 0;
}

export function calculateLotPricing(
  components: LotPricingComponent[],
  mode: LotPricingMode,
  value: number,
): LotPricingResult {
  let totalCards = 0;
  let totalMarketValue = 0;
  let totalCostBasis = 0;
  for (const component of components) {
    const qty = Math.max(0, Math.floor(component.quantity || 0));
    totalCards += qty;
    totalMarketValue += marketOf(component) * qty;
    totalCostBasis += costOf(component) * qty;
  }
  totalMarketValue = roundMoney(totalMarketValue);
  totalCostBasis = roundMoney(totalCostBasis);
  const numericValue = Number.isFinite(value) ? Math.max(0, value) : 0;
  let computedPrice = 0;
  if (mode === 'percent_of_market') {
    computedPrice = totalMarketValue * (numericValue / 100);
  } else if (mode === 'per_card') {
    computedPrice = numericValue * totalCards;
  } else {
    computedPrice = numericValue;
  }
  computedPrice = roundMoney(computedPrice);
  return {
    totalCards,
    totalMarketValue,
    totalCostBasis,
    computedPrice,
    estimatedMargin: roundMoney(computedPrice - totalCostBasis),
  };
}

function normalizeString(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

export function generateBalancedLots(
  pool: LotPoolItem[],
  options: GenerateBalancedLotsOptions,
): GenerateBalancedLotsResult {
  const cardsPerLot = Math.max(1, Math.floor(options.cardsPerLot || 0));
  const maxLots = Math.max(0, Math.floor(options.maxLots || 0));
  const existingLotIds = new Set(options.existingLotItemIds ?? []);
  const conditionFilter = new Set(
    (options.conditions ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean),
  );
  const finishFilter = new Set(
    (options.finishes ?? []).map((f) => normalizeString(f)).filter(Boolean),
  );
  const gameFilter = normalizeString(options.game);
  const setFilter = normalizeString(options.setName);
  const locationFilter = options.locationId?.trim() || '';

  const eligible = pool.filter((item) => {
    if (!item.id || existingLotIds.has(item.id)) return false;
    if (item.itemType === 'lot') return false;
    if (item.quantity <= 0) return false;
    if (item.status === 'sold_out' || item.status === 'archived') return false;
    const game = normalizeString(item.game ?? item.category);
    if (gameFilter && game !== gameFilter) return false;
    if (setFilter && normalizeString(item.setName) !== setFilter) return false;
    if (
      conditionFilter.size > 0 &&
      !conditionFilter.has((item.condition ?? 'NM').trim().toUpperCase())
    ) {
      return false;
    }
    if (finishFilter.size > 0 && !finishFilter.has(normalizeString(item.finish))) {
      return false;
    }
    if (locationFilter && (item.locationId ?? '') !== locationFilter) return false;
    const market = item.marketPrice ?? 0;
    if (typeof options.minPrice === 'number' && market < options.minPrice) return false;
    if (typeof options.maxPrice === 'number' && market > options.maxPrice) return false;
    return true;
  });

  const units: LotPoolItem[] = [];
  for (const item of eligible) {
    const copies = Math.floor(item.quantity);
    for (let i = 0; i < copies; i += 1) {
      units.push(item);
    }
  }

  if (options.balanceValue) {
    units.sort((a, b) => (b.marketPrice ?? 0) - (a.marketPrice ?? 0));
  }

  const lotCount = Math.min(maxLots, Math.floor(units.length / cardsPerLot));
  if (lotCount <= 0) {
    return {
      lots: [],
      totalCardsUsed: 0,
      leftoverCards: units.length,
      avgMarketValue: 0,
    };
  }

  const lots: GeneratedLot[] = Array.from({length: lotCount}, (_, index) => ({
    index,
    components: [],
    totalCards: 0,
    totalMarketValue: 0,
    totalCostBasis: 0,
  }));
  const lotItemIds: Array<Set<string>> = Array.from({length: lotCount}, () => new Set());
  const remaining = [...units];
  const noDuplicates = options.noDuplicatesPerLot === true;

  const assignUnit = (lotIndex: number, item: LotPoolItem) => {
    const lot = lots[lotIndex];
    const existing = lot.components.find((c) => c.inventoryItemId === item.id);
    const marketPrice = item.marketPrice ?? 0;
    const costBasis = item.costBasis ?? 0;
    if (existing) {
      existing.quantity += 1;
    } else {
      lot.components.push({
        inventoryItemId: item.id,
        quantity: 1,
        cardName: item.cardName?.trim() || item.title,
        setName: item.setName?.trim() || '',
        game: item.game?.trim() || item.category?.trim() || '',
        condition: item.condition?.trim() || 'NM',
        finish: item.finish?.trim() || 'normal',
        unitMarketPrice: marketPrice,
        unitCostBasis: costBasis,
        locationId: item.locationId ?? null,
      });
    }
    lotItemIds[lotIndex].add(item.id);
    lot.totalCards += 1;
    lot.totalMarketValue = roundMoney(lot.totalMarketValue + marketPrice);
    lot.totalCostBasis = roundMoney(lot.totalCostBasis + costBasis);
  };

  const canAssign = (lotIndex: number, item: LotPoolItem): boolean => {
    if (lots[lotIndex].totalCards >= cardsPerLot) return false;
    if (noDuplicates && lotItemIds[lotIndex].has(item.id)) return false;
    return true;
  };

  if (options.balanceValue) {
    let round = 0;
    while (remaining.length > 0 && round < cardsPerLot * 2 + lotCount) {
      const order =
        round % 2 === 0
          ? Array.from({length: lotCount}, (_, i) => i)
          : Array.from({length: lotCount}, (_, i) => lotCount - 1 - i);
      let assignedInRound = 0;
      for (const lotIndex of order) {
        if (lots[lotIndex].totalCards >= cardsPerLot) continue;
        const foundIndex = remaining.findIndex((item) => canAssign(lotIndex, item));
        if (foundIndex < 0) continue;
        const [picked] = remaining.splice(foundIndex, 1);
        assignUnit(lotIndex, picked);
        assignedInRound += 1;
      }
      if (assignedInRound === 0) break;
      round += 1;
    }
  } else {
    for (let lotIndex = 0; lotIndex < lotCount; lotIndex += 1) {
      while (lots[lotIndex].totalCards < cardsPerLot && remaining.length > 0) {
        const foundIndex = remaining.findIndex((item) => canAssign(lotIndex, item));
        if (foundIndex < 0) break;
        const [picked] = remaining.splice(foundIndex, 1);
        assignUnit(lotIndex, picked);
      }
    }
  }

  const nonEmptyLots = lots.filter((lot) => lot.totalCards > 0);
  const totalCardsUsed = nonEmptyLots.reduce((sum, lot) => sum + lot.totalCards, 0);
  const totalMarketUsed = nonEmptyLots.reduce((sum, lot) => sum + lot.totalMarketValue, 0);
  return {
    lots: nonEmptyLots,
    totalCardsUsed,
    leftoverCards: remaining.length + Math.max(0, units.length - totalCardsUsed - remaining.length),
    avgMarketValue: totalCardsUsed > 0 ? roundMoney(totalMarketUsed / totalCardsUsed) : 0,
  };
}
