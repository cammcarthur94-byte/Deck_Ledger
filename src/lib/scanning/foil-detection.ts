export type NormalizedFinish = 'normal' | 'holo' | 'reverse_holo' | 'etched' | 'unknown';

export const NORMALIZED_FINISH_OPTIONS: NormalizedFinish[] = [
  'normal',
  'holo',
  'reverse_holo',
  'etched',
  'unknown',
];

export const FINISH_LABELS: Record<NormalizedFinish, string> = {
  normal: 'Normal (Non-Foil)',
  holo: 'Holo / Foil',
  reverse_holo: 'Reverse Holo',
  etched: 'Etched / Textured',
  unknown: 'Unknown',
};

export function normalizeFinish(raw: string | null | undefined): NormalizedFinish {
  if (!raw) {
    return 'unknown';
  }
  const value = raw.trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!value || value === 'unknown' || value === 'uncertain' || value === 'ambiguous') {
    return 'unknown';
  }
  if (
    value.includes('reverse') ||
    value.includes('pokeball') ||
    value.includes('poke ball') ||
    value.includes('masterball') ||
    value.includes('master ball')
  ) {
    return 'reverse_holo';
  }
  if (
    value.includes('etched') ||
    value.includes('textured') ||
    value.includes('cracked ice') ||
    value.includes('gold etched')
  ) {
    return 'etched';
  }
  if (
    value.includes('holo') ||
    value.includes('foil') ||
    value.includes('refractor') ||
    value.includes('prizm') ||
    value.includes('silver') ||
    value.includes('shiny') ||
    value.includes('enchanted') ||
    value.includes('secret') ||
    value.includes('alt art')
  ) {
    return 'holo';
  }
  if (
    value === 'normal' ||
    value === 'regular' ||
    value.includes('non foil') ||
    value.includes('nonfoil') ||
    value === 'base' ||
    value === 'matte' ||
    value === 'standard'
  ) {
    return 'normal';
  }
  return 'unknown';
}

export function getAllowedFinishes(params: {
  game: string;
  rarity?: string | null;
  cardName?: string | null;
  catalogFinishes?: string[] | null;
}): NormalizedFinish[] {
  // 1. Catalog match takes precedence when provided
  if (params.catalogFinishes && params.catalogFinishes.length > 0) {
    const normalized = Array.from(
      new Set(
        params.catalogFinishes
          .map((f) => normalizeFinish(f))
          .filter((f): f is NormalizedFinish => f !== 'unknown'),
      ),
    );
    if (normalized.length > 0) {
      if (params.game === 'Magic: The Gathering') {
        return normalized.filter((f) => f !== 'reverse_holo');
      }
      return normalized;
    }
  }

  const game = params.game.trim();
  const rarity = (params.rarity ?? '').trim().toLowerCase();
  const cardName = (params.cardName ?? '').trim();

  if (game === 'Pokémon') {
    const isFoilSuffixCard = /\b(ex|EX|GX|V|VMAX|VSTAR|BREAK)\b/.test(cardName);
    if (rarity.includes('illustration rare') && !rarity.includes('special')) {
      return ['holo'];
    }
    if (
      rarity.includes('special illustration') ||
      rarity.includes('hyper rare') ||
      rarity.includes('gold') ||
      rarity.includes('shiny ultra') ||
      rarity.includes('full art')
    ) {
      return ['holo', 'etched'];
    }
    if (
      rarity.includes('holo rare') ||
      rarity.includes('double rare') ||
      rarity.includes('ultra rare') ||
      rarity.includes('vmax') ||
      rarity.includes('vstar') ||
      /\b(ex|gx|v)\b/i.test(rarity) ||
      rarity.includes('promo') ||
      isFoilSuffixCard
    ) {
      return ['holo'];
    }
    if (rarity.includes('common') || rarity.includes('uncommon')) {
      return ['normal', 'reverse_holo'];
    }
    if (rarity.includes('rare')) {
      return ['normal', 'holo', 'reverse_holo'];
    }
    return ['normal', 'holo', 'reverse_holo', 'etched'];
  }

  if (game === 'Magic: The Gathering') {
    if (rarity.includes('etched')) {
      return ['etched'];
    }
    if (rarity.includes('mythic') || rarity.includes('rare') || rarity.includes('special')) {
      return ['normal', 'holo', 'etched'];
    }
    return ['normal', 'holo'];
  }

  if (game === 'Yu-Gi-Oh!') {
    if (rarity.includes('collector') || rarity.includes('ultimate') || rarity.includes('prismatic')) {
      return ['holo', 'etched'];
    }
    if (
      rarity.includes('super') ||
      rarity.includes('ultra') ||
      rarity.includes('secret') ||
      rarity.includes('starlight') ||
      rarity.includes('quarter century')
    ) {
      return ['holo'];
    }
    if (rarity === 'common' || rarity.includes('short print')) {
      return ['normal'];
    }
    return ['normal', 'holo', 'etched'];
  }

  if (game === 'Disney Lorcana') {
    if (rarity.includes('enchanted')) {
      return ['holo'];
    }
    return ['normal', 'holo'];
  }

  if (game === 'One Piece') {
    if (rarity.includes('manga') || rarity.includes('sp') || rarity.includes('leader')) {
      return ['holo', 'etched'];
    }
    if (rarity.includes('super rare') || rarity.includes('secret') || rarity === 'sr' || rarity === 'sec') {
      return ['holo'];
    }
    if (rarity === 'common' || rarity === 'uncommon' || rarity === 'c' || rarity === 'uc') {
      return ['normal'];
    }
    return ['normal', 'holo', 'etched'];
  }

  if (game === 'Sports Cards') {
    if (rarity.includes('prizm') || rarity.includes('refractor') || rarity.includes('holo') || rarity.includes('chrome')) {
      return ['holo', 'etched'];
    }
    return ['normal', 'holo', 'etched'];
  }

  if (game === 'Riftbound') {
    if (
      rarity.includes('epic') ||
      rarity.includes('showcase') ||
      rarity.includes('overnumbered') ||
      rarity.includes('alternate art')
    ) {
      return ['holo', 'etched'];
    }
    return ['normal', 'holo'];
  }

  return ['normal', 'holo', 'etched'];
}

export interface FinishLockResult {
  finish: NormalizedFinish;
  allowedFinishes: NormalizedFinish[];
  autoLocked: boolean;
  needsFinishReview: boolean;
  reason?: string;
}

export function resolveFinishLock(params: {
  game: string;
  rarity?: string | null;
  cardName?: string | null;
  rawFinish?: string | null;
  imageQuality?: string | null;
  catalogFinishes?: string[] | null;
}): FinishLockResult {
  const allowedFinishes = getAllowedFinishes({
    game: params.game,
    rarity: params.rarity,
    cardName: params.cardName,
    catalogFinishes: params.catalogFinishes,
  });

  // Single-finish auto-lock: skip any second pass
  if (allowedFinishes.length === 1) {
    return {
      finish: allowedFinishes[0],
      allowedFinishes,
      autoLocked: true,
      needsFinishReview: false,
      reason: `Auto-locked to ${allowedFinishes[0]} (single finish allowed for ${params.game} ${params.rarity || 'card'}).`,
    };
  }

  const normalized = normalizeFinish(params.rawFinish);
  const quality = (params.imageQuality ?? '').trim().toLowerCase();
  const hasGlareOrBlur =
    quality.includes('glare') ||
    quality.includes('blur') ||
    quality.includes('poor') ||
    quality.includes('low');

  // Rarity-to-finish sanity check: guaranteed foil rarities cannot default to normal
  if (normalized === 'normal' && !allowedFinishes.includes('normal')) {
    const upgradedFinish: NormalizedFinish = allowedFinishes.includes('holo')
      ? 'holo'
      : allowedFinishes[0];
    return {
      finish: upgradedFinish,
      allowedFinishes,
      autoLocked: false,
      needsFinishReview: false,
      reason: `Auto-upgraded from normal to ${upgradedFinish} based on foil-only rarity (${params.rarity || params.cardName || 'card'}).`,
    };
  }

  if (normalized === 'unknown' || !allowedFinishes.includes(normalized) || hasGlareOrBlur) {
    return {
      finish: 'unknown',
      allowedFinishes,
      autoLocked: false,
      needsFinishReview: true,
      reason: hasGlareOrBlur
        ? 'Surface glare or blur prevented confident foil verification.'
        : 'Multiple finishes are valid for this rarity; confirm finish manually.',
    };
  }

  return {
    finish: normalized,
    allowedFinishes,
    autoLocked: false,
    needsFinishReview: false,
  };
}
