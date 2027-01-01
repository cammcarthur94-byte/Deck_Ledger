export type ShopifyCategoryKind = 'sports' | 'tcg';

export interface ShopifyTaxonomyCategoryCandidate {
  id: string;
  name?: string | null;
  fullName?: string | null;
  level?: number | null;
  isLeaf?: boolean | null;
  parentId?: string | null;
}

export interface ShopifyTaxonomyMapperInput {
  game?: string | null;
  condition?: string | null;
  finish?: string | null;
  rarity?: string | null;
  gradingCompany?: string | null;
  gradeValue?: string | null;
  grade?: string | null;
}

export type ShopifyTaxonomyAttributeKey =
  | 'condition'
  | 'finish'
  | 'grading'
  | 'rarity'
  | 'game';

export interface MappedShopifyTaxonomyAttribute {
  key: ShopifyTaxonomyAttributeKey;
  attributeName: string;
  value: string;
  handle: string;
  metaobjectType: string;
}

const SPORTS_GAME_PATTERN =
  /\b(nhl|nba|nfl|mlb|sports?|hockey|basketball|baseball|football|soccer|boxing|ufc|wnba|mls|nascar|f1|tennis|golf)\b/i;

function titleCase(value: string): string {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .map((word) =>
      word.length <= 3 && word === word.toUpperCase()
        ? word
        : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
    )
    .join(' ');
}

export function toShopifyHandle(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

export function isSportsCardGame(game: string | null | undefined): boolean {
  return SPORTS_GAME_PATTERN.test((game ?? '').trim());
}

export function resolveShopifyCategoryKind(
  game: string | null | undefined,
): ShopifyCategoryKind {
  return isSportsCardGame(game) ? 'sports' : 'tcg';
}

export function mapShopifyCondition(raw: string | null | undefined): string {
  const key = (raw ?? '').trim().toLowerCase().replace(/[._-]+/g, ' ');
  if (!key) return 'Near Mint';
  if (key === 'nm' || key.includes('near mint')) return 'Near Mint';
  if (key === 'lp' || key.includes('lightly played')) return 'Lightly Played';
  if (key === 'mp' || key.includes('moderately played')) return 'Moderately Played';
  if (key === 'hp' || key.includes('heavily played')) return 'Heavily Played';
  if (key === 'dmg' || key === 'damaged' || key.includes('damaged')) return 'Damaged';
  if (key === 'mint' || key === 'm') return 'Mint';
  if (key.includes('sealed')) return 'Sealed';
  if (key.includes('graded')) return 'Graded';
  return titleCase(raw ?? '');
}

export function mapShopifyFinish(raw: string | null | undefined): string {
  const key = (raw ?? '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!key || key === 'normal' || key === 'regular' || key.includes('non foil') || key === 'nonfoil') {
    return 'Non-Foil';
  }
  if (key.includes('reverse')) return 'Reverse Holo';
  if (key.includes('etched')) return 'Etched';
  if (key.includes('holo')) return 'Holo';
  if (key.includes('foil')) return 'Foil';
  return titleCase(raw ?? '');
}

export function mapShopifyGrading(input: {
  gradingCompany?: string | null;
  gradeValue?: string | null;
  grade?: string | null;
}): string {
  const company = (input.gradingCompany ?? '').trim();
  const value = (input.gradeValue ?? '').trim();
  const direct = (input.grade ?? '').trim();
  if (direct) {
    const upper = direct.toUpperCase();
    if (upper === 'RAW') return 'Raw';
    if (company && !direct.toLowerCase().includes(company.toLowerCase())) {
      return `${company.toUpperCase() === 'PSA' ? 'PSA' : company} ${direct}`;
    }
    return /^psa|^bgs|^cgc|^tag|^sgc/i.test(direct) ? direct.toUpperCase() : direct;
  }
  if (!company && !value) return 'Raw';
  const normalizedCompany =
    company.toLowerCase() === 'psa'
      ? 'PSA'
      : company.toLowerCase() === 'bgs'
        ? 'BGS'
        : company.toLowerCase() === 'cgc'
          ? 'CGC'
          : company.toLowerCase() === 'tag'
            ? 'TAG'
            : company.toLowerCase() === 'sgc'
              ? 'SGC'
              : company;
  if (normalizedCompany && value) {
    return value.toLowerCase().startsWith(normalizedCompany.toLowerCase())
      ? value.toUpperCase()
      : `${normalizedCompany} ${value}`;
  }
  if (normalizedCompany) return `${normalizedCompany} Graded`;
  return value;
}

export function mapShopifyRarity(raw: string | null | undefined): string {
  const cleaned = (raw ?? '').trim().replace(/[_-]+/g, ' ');
  if (!cleaned) return '';
  const key = cleaned.toLowerCase();
  const known: Record<string, string> = {
    c: 'Common',
    common: 'Common',
    u: 'Uncommon',
    uncommon: 'Uncommon',
    r: 'Rare',
    rare: 'Rare',
    'holo rare': 'Holo Rare',
    'rare holo': 'Holo Rare',
    'reverse holo rare': 'Reverse Holo Rare',
    'ultra rare': 'Ultra Rare',
    'rare ultra': 'Ultra Rare',
    ur: 'Ultra Rare',
    'illustration rare': 'Illustration Rare',
    ir: 'Illustration Rare',
    'special illustration rare': 'Special Illustration Rare',
    sir: 'Special Illustration Rare',
    'secret rare': 'Secret Rare',
    sr: 'Secret Rare',
    'hyper rare': 'Hyper Rare',
    'gold rare': 'Hyper Rare',
    'double rare': 'Double Rare',
    rr: 'Double Rare',
    promo: 'Promo',
    'promotional': 'Promo',
    'full art': 'Full Art',
    'alt art': 'Alternate Art',
    'alternate art': 'Alternate Art',
  };
  return known[key] ?? titleCase(cleaned);
}

export function mapShopifyGame(raw: string | null | undefined): string {
  const cleaned = (raw ?? '').trim();
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  if (lower.includes('pok')) return 'Pokemon';
  if (lower === 'mtg' || lower.includes('magic')) return 'MTG';
  if (lower.includes('yu-gi-oh') || lower.includes('yugioh')) return 'Yu-Gi-Oh!';
  if (lower.includes('one piece')) return 'One Piece';
  if (isSportsCardGame(cleaned)) return 'Sports Cards';
  return titleCase(cleaned);
}

export function buildDeterministicHandle(
  value: string | null | undefined,
  fallback = 'unknown',
): string {
  const handle = toShopifyHandle(value);
  return handle || fallback;
}

export function mapDeckLedgerCardToShopifyAttributes(
  input: ShopifyTaxonomyMapperInput,
): MappedShopifyTaxonomyAttribute[] {
  const result: MappedShopifyTaxonomyAttribute[] = [];
  const push = (
    key: ShopifyTaxonomyAttributeKey,
    attributeName: string,
    value: string,
  ) => {
    if (!value) return;
    result.push({
      key,
      attributeName,
      value,
      handle: buildDeterministicHandle(`${key} ${value}`),
      metaobjectType: `shopify--${key}`,
    });
  };

  push('condition', 'Condition', mapShopifyCondition(input.condition));
  push('finish', 'Finish', mapShopifyFinish(input.finish));
  push('grading', 'Grading', mapShopifyGrading(input));
  push('rarity', 'Rarity', mapShopifyRarity(input.rarity));
  push('game', 'Game', mapShopifyGame(input.game));
  return result;
}

export function selectShopifyTradingCardCategory(
  categories: ShopifyTaxonomyCategoryCandidate[],
  game: string | null | undefined,
): ShopifyTaxonomyCategoryCandidate | null {
  if (!Array.isArray(categories) || categories.length === 0) return null;
  const leaves = categories.filter((c) => c.isLeaf !== false);
  const pool = leaves.length > 0 ? leaves : categories;
  const kind = resolveShopifyCategoryKind(game);
  const text = (c: ShopifyTaxonomyCategoryCandidate) =>
    `${c.fullName ?? ''} ${c.name ?? ''}`.toLowerCase();

  const find = (pattern: RegExp) =>
    pool.find((c) => pattern.test(text(c)) && /trading card/i.test(text(c)));

  if (kind === 'sports') {
    return (
      find(/sports?\s+trading\s+cards?/i) ??
      find(/trading\s+cards?/i) ??
      pool.find((c) => /trading card/i.test(text(c))) ??
      pool[0] ??
      null
    );
  }

  return (
    find(/collectible\s+trading\s+cards?/i) ??
    find(/\btrading\s+cards?\b/i) ??
    find(/trading card/i) ??
    pool[0] ??
    null
  );
}
