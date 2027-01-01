const TITLE_CASE_OVERRIDES: Record<string, string> = {
  ebay: 'eBay',
  woocommerce: 'WooCommerce',
  tcgplayer: 'TCGplayer',
  mana_pool: 'Mana Pool',
  shopify: 'Shopify',
  wix: 'Wix',
  square: 'Square',
  cardmarket: 'Cardmarket',
  manual: 'In-Store POS',
  in_store: 'In-Store POS',
  pos: 'In-Store POS',
  nm: 'Near Mint',
  lp: 'Lightly Played',
  mp: 'Moderately Played',
  hp: 'Heavily Played',
  dmg: 'Damaged',
};

function titleCase(value: string): string {
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function normalizeKey(value?: string | null): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\(lock\)/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export const FINISH_MERCHANT_LABELS: Record<string, string> = {
  normal: 'Non-Foil',
  regular: 'Non-Foil',
  non_foil: 'Non-Foil',
  holo: 'Holo / Foil',
  foil: 'Foil',
  reverse_holo: 'Reverse Holo',
  reverse: 'Reverse Holo',
  etched: 'Etched Foil',
  etched_foil: 'Etched Foil',
  glossy: 'Glossy',
  textured: 'Textured',
  unknown: 'Needs Review',
};

export function formatFinishLabel(value?: string | null): string {
  const key = normalizeKey(value);
  if (!key) return 'Non-Foil';
  return FINISH_MERCHANT_LABELS[key] ?? titleCase(value ?? '');
}

export const IMAGE_QUALITY_MERCHANT_LABELS: Record<string, string> = {
  clear: 'Clear image',
  good: 'Good',
  fair: 'Fair',
  glare: 'Glare detected',
  blur: 'Blurry',
  blurry: 'Blurry',
  poor: 'Poor lighting',
  dark: 'Too dark',
  unknown: 'Needs review',
};

export function formatImageQualityLabel(value?: string | null): string {
  const key = normalizeKey(value).replace(/_lock$/, '');
  if (!key) return 'Needs review';
  return (
    IMAGE_QUALITY_MERCHANT_LABELS[key] ??
    IMAGE_QUALITY_MERCHANT_LABELS[key.replace(/^unknown_/, 'unknown')] ??
    titleCase(value ?? '')
  );
}

export const REPRICING_STRATEGY_MERCHANT_LABELS: Record<string, string> = {
  pct_above: '% Above Market',
  pct_above_market: '% Above Market',
  percentage_above_market: '% Above Market',
  pct_below: '% Below Market',
  pct_below_market: '% Below Market',
  percentage_below_market: '% Below Market',
  fixed_above: 'Fixed Above Market',
  fixed_above_market: 'Fixed Above Market',
  fixed_below: 'Fixed Below Market',
  fixed_below_market: 'Fixed Below Market',
  match_market: 'Match Market',
  match: 'Match Market',
  manual: 'Manual Price',
};

export function formatRepricingStrategyLabel(value?: string | null): string {
  const key = normalizeKey(value);
  if (!key) return 'Match Market';
  return REPRICING_STRATEGY_MERCHANT_LABELS[key] ?? titleCase(value ?? '');
}

export const ROUNDING_MODE_MERCHANT_LABELS: Record<string, string> = {
  none: 'No rounding',
  nearest_cent: 'Nearest cent',
  nearest_05: 'Nearest $0.05',
  nearest_10: 'Nearest $0.10',
  nearest_dollar: 'Nearest dollar',
  up: 'Round up',
  down: 'Round down',
  whole_dollar: 'Whole dollar',
  whole_number: 'Whole number',
  ending_99: 'End with .99',
};

export function formatRoundingModeLabel(value?: string | null): string {
  const key = normalizeKey(value);
  if (!key) return 'No rounding';
  return ROUNDING_MODE_MERCHANT_LABELS[key] ?? titleCase(value ?? '');
}

export const PRICING_SOURCE_MERCHANT_LABELS: Record<string, string> = {
  market: 'Market price',
  manual: 'Manual price',
  rule: 'Price rule',
  repricing_rule: 'Repricing rule',
  price_rule: 'Price rule',
  template: 'Listing template',
  suggested: 'Suggested price',
  marketplace: 'Marketplace',
};

export function formatPricingSourceLabel(value?: string | null): string {
  const key = normalizeKey(value);
  if (!key) return 'Market price';
  return PRICING_SOURCE_MERCHANT_LABELS[key] ?? titleCase(value ?? '');
}

export const CONDITION_MERCHANT_LABELS: Record<string, string> = {
  nm: 'Near Mint',
  near_mint: 'Near Mint',
  lp: 'Lightly Played',
  lightly_played: 'Lightly Played',
  mp: 'Moderately Played',
  moderately_played: 'Moderately Played',
  hp: 'Heavily Played',
  heavily_played: 'Heavily Played',
  dmg: 'Damaged',
  damaged: 'Damaged',
  sealed: 'Sealed',
  graded: 'Graded',
  all: 'Any condition',
};

export function formatConditionLabel(value?: string | null): string {
  const key = normalizeKey(value);
  if (!key) return 'Any condition';
  return CONDITION_MERCHANT_LABELS[key] ?? titleCase(value ?? '');
}

export const PLATFORM_MERCHANT_LABELS: Record<string, string> = {
  ...TITLE_CASE_OVERRIDES,
};

export function formatPlatformLabel(value?: string | null): string {
  const key = normalizeKey(value);
  if (!key) return 'Unknown channel';
  return PLATFORM_MERCHANT_LABELS[key] ?? titleCase(value ?? '');
}

export const SESSION_STATUS_MERCHANT_LABELS: Record<string, string> = {
  draft: 'Draft',
  open: 'Open',
  active: 'Active',
  accepted: 'Accepted',
  completed: 'Completed',
  closed: 'Closed',
  archived: 'Archived',
  pending: 'Pending',
};

export function formatSessionStatusLabel(value?: string | null): string {
  const key = normalizeKey(value);
  if (!key) return 'Draft';
  return SESSION_STATUS_MERCHANT_LABELS[key] ?? titleCase(value ?? '');
}

export function formatMerchantEnum(value?: string | null, fallback = 'Not set'): string {
  if (value === null || value === undefined || !String(value).trim()) return fallback;
  return titleCase(String(value));
}
