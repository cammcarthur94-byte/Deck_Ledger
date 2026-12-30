import {PAID_SUBSCRIPTION_PLANS, type BillingPlanConfig} from '@/src/lib/billing/plans';
import type {PlanTier} from '@/src/types/domain';

export type PlaygroundCurrency = 'USD' | 'CAD' | 'EUR';
export type PlaygroundTimeframe = 'monthly' | 'annual';
export type AvgCardValueTier = 5 | 15 | 40;

export interface PlaygroundMarketplace {
  id:
    | 'shopify'
    | 'ebay'
    | 'tcgplayer'
    | 'cardmarket'
    | 'mana_pool'
    | 'square'
    | 'wix'
    | 'woocommerce';
  name: string;
  /** Extra minutes saved per card via automated cross-listing & oversell sync */
  syncMinutesPerCard: number;
  /** Extra margin protected per card via channel fee-buffer & rounding */
  feeBufferPct: number;
}

export const PLAYGROUND_MARKETPLACES: PlaygroundMarketplace[] = [
  {id: 'shopify', name: 'Shopify', syncMinutesPerCard: 0.35, feeBufferPct: 0.004},
  {id: 'ebay', name: 'eBay', syncMinutesPerCard: 0.45, feeBufferPct: 0.007},
  {id: 'tcgplayer', name: 'TCGplayer', syncMinutesPerCard: 0.4, feeBufferPct: 0.006},
  {id: 'cardmarket', name: 'Cardmarket', syncMinutesPerCard: 0.4, feeBufferPct: 0.005},
  {id: 'mana_pool', name: 'Mana Pool', syncMinutesPerCard: 0.3, feeBufferPct: 0.004},
  {id: 'square', name: 'Square', syncMinutesPerCard: 0.3, feeBufferPct: 0.004},
  {id: 'wix', name: 'Wix', syncMinutesPerCard: 0.3, feeBufferPct: 0.004},
  {id: 'woocommerce', name: 'WooCommerce', syncMinutesPerCard: 0.35, feeBufferPct: 0.004},
];

export type MarketplaceId = PlaygroundMarketplace['id'];

export interface SellerPreset {
  id: string;
  label: string;
  cardsPerMonth: number;
  channels: MarketplaceId[];
  avgCardValue: AvgCardValueTier;
}

export const SELLER_PRESETS: SellerPreset[] = [
  {
    id: 'weekend_dealer',
    label: 'Weekend Dealer',
    cardsPerMonth: 400,
    channels: ['ebay', 'tcgplayer'],
    avgCardValue: 15,
  },
  {
    id: 'active_online',
    label: 'Active Online Seller',
    cardsPerMonth: 1800,
    channels: ['shopify', 'ebay', 'tcgplayer'],
    avgCardValue: 15,
  },
  {
    id: 'lgs',
    label: 'Local Game Store',
    cardsPerMonth: 5500,
    channels: ['shopify', 'ebay', 'tcgplayer', 'square'],
    avgCardValue: 15,
  },
  {
    id: 'high_volume',
    label: 'High-Volume Breaker',
    cardsPerMonth: 12000,
    channels: ['shopify', 'ebay', 'tcgplayer', 'cardmarket', 'mana_pool'],
    avgCardValue: 40,
  },
];

export const CURRENCY_CONFIG: Record<
  PlaygroundCurrency,
  {symbol: string; rateFromUsd: number}
> = {
  USD: {symbol: '$', rateFromUsd: 1},
  CAD: {symbol: 'CA$', rateFromUsd: 1.38},
  EUR: {symbol: '€', rateFromUsd: 0.92},
};

export interface RoiEstimatorInput {
  cardsPerMonth: number;
  selectedChannels: MarketplaceId[];
  avgCardValue: AvgCardValueTier;
  currency: PlaygroundCurrency;
  timeframe: PlaygroundTimeframe;
}

export interface RoiEstimatorResult {
  hoursSaved: number;
  timeBreakdown: {
    scanningHours: number;
    repricingHours: number;
    crossListingHours: number;
  };
  protectedMargin: number;
  protectedMarginMonthlyUsd: number;
  currencySymbol: string;
  recommendedPlan: BillingPlanConfig;
  recommendedLegacyTier: PlanTier;
  roiMultiple: number;
}

export function recommendPlanForVolume(
  cardsPerMonth: number,
  channelCount: number,
): BillingPlanConfig {
  const byId = new Map(PAID_SUBSCRIPTION_PLANS.map((p) => [p.id, p]));
  if (cardsPerMonth <= 3000 && channelCount <= 2) {
    return byId.get('starter') ?? PAID_SUBSCRIPTION_PLANS[0];
  }
  if (cardsPerMonth <= 8000 && channelCount <= 4) {
    return byId.get('shop_pro') ?? PAID_SUBSCRIPTION_PLANS[1];
  }
  if (cardsPerMonth <= 20000) {
    return byId.get('store') ?? PAID_SUBSCRIPTION_PLANS[2];
  }
  return byId.get('scale') ?? PAID_SUBSCRIPTION_PLANS[3];
}

export function computeRoiPlayground(input: RoiEstimatorInput): RoiEstimatorResult {
  const cards = Math.max(100, input.cardsPerMonth);
  const channels = input.selectedChannels.length > 0 ? input.selectedChannels : ['ebay'];
  const selectedMeta = PLAYGROUND_MARKETPLACES.filter((m) => channels.includes(m.id));
  const multiplier = input.timeframe === 'annual' ? 12 : 1;

  // Minutes saved per card across the 3 workflow pillars
  const scanningMinutesPerCard = 1.35; // manual lookup/typing vs AI scan + catalog backstop
  const repricingMinutesPerCard = 0.55; // manual market checks vs automated price rules
  const crossListingMinutesPerCard = selectedMeta.reduce(
    (sum, ch) => sum + ch.syncMinutesPerCard,
    0,
  );

  const scanningHours = Math.max(1, Math.round(((scanningMinutesPerCard * cards) / 60) * multiplier));
  const repricingHours = Math.max(
    1,
    Math.round(((repricingMinutesPerCard * cards) / 60) * multiplier),
  );
  const crossListingHours = Math.max(
    1,
    Math.round(((crossListingMinutesPerCard * cards) / 60) * multiplier),
  );
  const hoursSaved = scanningHours + repricingHours + crossListingHours;

  // Protected margin: 3% floor-guardrail protection on avgCardValue + channel fee-buffer protection
  const baseProtectionPct = 0.022;
  const channelFeeBufferPct = selectedMeta.reduce((sum, ch) => sum + ch.feeBufferPct, 0);
  const effectiveProtectionPct = baseProtectionPct + channelFeeBufferPct;
  const protectedMarginMonthlyUsd = Math.round(
    cards * input.avgCardValue * effectiveProtectionPct,
  );

  const {symbol, rateFromUsd} = CURRENCY_CONFIG[input.currency];
  const protectedMargin = Math.round(protectedMarginMonthlyUsd * rateFromUsd * multiplier);

  const recommendedPlan = recommendPlanForVolume(cards, channels.length);
  const roiMultiple = Math.max(
    1,
    Math.round((protectedMarginMonthlyUsd / recommendedPlan.monthlyPriceUsd) * 10) / 10,
  );

  return {
    hoursSaved,
    timeBreakdown: {
      scanningHours,
      repricingHours,
      crossListingHours,
    },
    protectedMargin,
    protectedMarginMonthlyUsd,
    currencySymbol: symbol,
    recommendedPlan,
    recommendedLegacyTier: recommendedPlan.legacyTier,
    roiMultiple,
  };
}

// --- Tab 2: Interactive Price Rules & True Net Profit Sandbox ---

export interface SandboxCard {
  id: string;
  title: string;
  game: string;
  marketPriceUsd: number;
  defaultCostUsd: number;
}

export const SANDBOX_CARDS: SandboxCard[] = [
  {
    id: 'charizard-sir',
    title: 'Charizard ex (SIR)',
    game: 'Pokémon',
    marketPriceUsd: 48.0,
    defaultCostUsd: 28.0,
  },
  {
    id: 'orcish-bowmasters',
    title: 'Orcish Bowmasters (Foil)',
    game: 'Magic: The Gathering',
    marketPriceUsd: 38.0,
    defaultCostUsd: 22.0,
  },
  {
    id: 'gundam-aerial',
    title: 'Gundam Aerial (LR+)',
    game: 'Gundam Card Game',
    marketPriceUsd: 24.0,
    defaultCostUsd: 12.0,
  },
];

export interface SandboxChannel {
  id: 'ebay' | 'tcgplayer' | 'shopify' | 'cardmarket';
  label: string;
  feePct: number;
  feeFixedUsd: number;
}

export const SANDBOX_CHANNELS: SandboxChannel[] = [
  {id: 'ebay', label: 'eBay (13.25% + $0.30)', feePct: 0.1325, feeFixedUsd: 0.3},
  {id: 'tcgplayer', label: 'TCGplayer (10.75% + $0.30)', feePct: 0.1075, feeFixedUsd: 0.3},
  {id: 'shopify', label: 'Shopify (2.9% + $0.30)', feePct: 0.029, feeFixedUsd: 0.3},
  {id: 'cardmarket', label: 'Cardmarket (5%)', feePct: 0.05, feeFixedUsd: 0},
];

export interface PriceRuleSandboxInput {
  marketPriceUsd: number;
  costBasisUsd: number;
  channelId: SandboxChannel['id'];
  shippingCostUsd: number;
  markdownPct: number;
  floorGuardrailEnabled: boolean;
}

export interface PriceRuleSandboxResult {
  rawTargetPrice: number;
  protectedFloorPrice: number;
  listPrice: number;
  channelFees: number;
  shippingCost: number;
  costBasis: number;
  netProfit: number;
  netMarginPct: number;
  guardrailTriggered: boolean;
}

function roundCents(n: number): number {
  return Math.round(n * 100) / 100;
}

export function computePriceRuleSandbox(
  input: PriceRuleSandboxInput,
): PriceRuleSandboxResult {
  const channel =
    SANDBOX_CHANNELS.find((c) => c.id === input.channelId) ?? SANDBOX_CHANNELS[0];
  const costBasis = Math.max(0, input.costBasisUsd);
  const shippingCost = Math.max(0, input.shippingCostUsd);

  const rawTargetPrice = roundCents(
    Math.max(0.5, input.marketPriceUsd * (1 + input.markdownPct / 100)),
  );

  // Floor enforces BOTH >= 20% net margin AND >= $2.00 net profit after fees, shipping, and cost basis
  const floorForMinMargin =
    (costBasis + shippingCost + channel.feeFixedUsd) / (1 - channel.feePct - 0.2);
  const floorForMinProfit =
    (costBasis + shippingCost + channel.feeFixedUsd + 2.0) / (1 - channel.feePct);
  const protectedFloorPrice = roundCents(Math.max(floorForMinMargin, floorForMinProfit));

  const guardrailTriggered =
    input.floorGuardrailEnabled && rawTargetPrice < protectedFloorPrice;
  const listPrice = guardrailTriggered ? protectedFloorPrice : rawTargetPrice;

  const channelFees = roundCents(listPrice * channel.feePct + channel.feeFixedUsd);
  const netProfit = roundCents(listPrice - channelFees - shippingCost - costBasis);
  const netMarginPct = listPrice > 0 ? Math.round((netProfit / listPrice) * 1000) / 10 : 0;

  return {
    rawTargetPrice,
    protectedFloorPrice,
    listPrice,
    channelFees,
    shippingCost,
    costBasis,
    netProfit,
    netMarginPct,
    guardrailTriggered,
  };
}

// --- Tab 3: Click-to-Scan & Catalog Backstop Mini Demo ---

export interface ScanDemoCard {
  id: string;
  game: string;
  title: string;
  setCode: string;
  collectorCode: string;
  rarity: string;
  lockedFinish: string;
  backstopNote: string;
  priceUsd: number;
  accentClass: string;
}

export const SCAN_DEMO_CARDS: ScanDemoCard[] = [
  {
    id: 'umbreon-ex',
    game: 'Pokémon',
    title: 'Umbreon ex',
    setCode: 'PRE',
    collectorCode: '161/131',
    rarity: 'Special Illustration Rare',
    lockedFinish: 'Holofoil (Auto-Locked)',
    backstopNote: 'Single-finish SIR verified',
    priceUsd: 825.0,
    accentClass: 'from-slate-900 to-indigo-950 text-white border-indigo-400/40',
  },
  {
    id: 'ichigo-ua',
    game: 'Union Arena',
    title: 'Ichigo Kurosaki',
    setCode: 'BLC-1',
    collectorCode: 'UE01BT/BLC-1-085',
    rarity: 'SR★★ Parallel',
    lockedFinish: 'Parallel Foil',
    backstopNote: 'Star count (★★) verified',
    priceUsd: 64.5,
    accentClass: 'from-slate-900 to-amber-950 text-white border-amber-400/40',
  },
  {
    id: 'gundam-rx78',
    game: 'Gundam Card Game',
    title: 'RX-78-2 Gundam',
    setCode: 'GD01',
    collectorCode: 'GD01-001',
    rarity: 'LR+',
    lockedFinish: 'Alt-Art Foil',
    backstopNote: 'Top-right ROI code + "+" variant',
    priceUsd: 112.0,
    accentClass: 'from-slate-900 to-sky-950 text-white border-sky-400/40',
  },
  {
    id: 'cloud-ff',
    game: 'Final Fantasy TCG',
    title: 'Cloud',
    setCode: 'Opus XXII',
    collectorCode: '22-045L',
    rarity: 'Legend',
    lockedFinish: 'Full Art Foil',
    backstopNote: 'Fused Opus code verified',
    priceUsd: 38.75,
    accentClass: 'from-slate-900 to-emerald-950 text-white border-emerald-400/40',
  },
];

// --- Tab 4: Chaos Bin -> Walk-Order Pick List Demo ---

export interface PickListItem {
  id: string;
  orderNumber: string;
  channel: 'Shopify' | 'eBay' | 'TCGplayer' | 'Mana Pool';
  cardTitle: string;
  game: string;
  binSlot: string;
}

export const INITIAL_PICK_ITEMS: PickListItem[] = [
  {
    id: 'pick-1',
    orderNumber: '#4081',
    channel: 'Shopify',
    cardTitle: 'Sheoldred, the Apocalypse',
    game: 'MTG',
    binSlot: 'C-#042',
  },
  {
    id: 'pick-2',
    orderNumber: '#4082',
    channel: 'eBay',
    cardTitle: 'Charizard ex (SIR)',
    game: 'Pokémon',
    binSlot: 'A-#008',
  },
  {
    id: 'pick-3',
    orderNumber: '#4083',
    channel: 'TCGplayer',
    cardTitle: 'Command and Conquer',
    game: 'FaB',
    binSlot: 'B-#115',
  },
  {
    id: 'pick-4',
    orderNumber: '#4084',
    channel: 'Mana Pool',
    cardTitle: 'The One Ring (Bundle)',
    game: 'MTG',
    binSlot: 'A-#003',
  },
  {
    id: 'pick-5',
    orderNumber: '#4085',
    channel: 'eBay',
    cardTitle: 'Monkey D. Luffy (Alt Art)',
    game: 'One Piece',
    binSlot: 'C-#019',
  },
  {
    id: 'pick-6',
    orderNumber: '#4086',
    channel: 'Shopify',
    cardTitle: 'Elsa - Spirit of Winter',
    game: 'Lorcana',
    binSlot: 'B-#014',
  },
];

function parseBinSlotKey(binSlot: string): [string, number] {
  const match = binSlot.trim().match(/^([A-Za-z]+)-?#?(\d+)$/);
  if (!match) return [binSlot, 0];
  return [match[1].toUpperCase(), Number(match[2])];
}

export function sortPickListWalkOrder(items: PickListItem[]): PickListItem[] {
  return [...items].sort((a, b) => {
    const [binA, numA] = parseBinSlotKey(a.binSlot);
    const [binB, numB] = parseBinSlotKey(b.binSlot);
    if (binA !== binB) return binA.localeCompare(binB);
    return numA - numB;
  });
}
