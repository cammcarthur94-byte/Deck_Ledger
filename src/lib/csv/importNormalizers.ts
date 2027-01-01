export type NormalizedCondition = 'NM' | 'LP' | 'MP' | 'HP' | 'DMG';
export type NormalizedFinish = 'normal' | 'holo' | 'reverse_holo' | 'etched' | 'cold_foil';

const GAME_ALIASES: Array<{match: RegExp; game: string}> = [
  {match: /^(mtg|magic|magic the gathering|magic gathering|magicthegathering)$/i, game: 'Magic: The Gathering'},
  {match: /^(pokemon|pokémon|pokemon tcg|pkmn|pkm)$/i, game: 'Pokémon'},
  {match: /^(ygo|yugioh|yu gi oh|yu-gi-oh|yu-gi-oh!)$/i, game: 'Yu-Gi-Oh!'},
  {match: /^(lorcana|disney lorcana)$/i, game: 'Disney Lorcana'},
  {match: /^(one piece|opcg|one-piece)$/i, game: 'One Piece'},
  {match: /^(fab|flesh and blood|flesh & blood)$/i, game: 'Flesh and Blood'},
  {match: /^(digimon|digimon card game)$/i, game: 'Digimon'},
  {match: /^(union arena)$/i, game: 'Union Arena'},
  {match: /^(swu|star wars unlimited|star wars: unlimited)$/i, game: 'Star Wars: Unlimited'},
  {match: /^(riftbound|riftbound league of legends)$/i, game: 'Riftbound'},
  {match: /^(dragon ball super|dbs|dragon ball)$/i, game: 'Dragon Ball Super'},
  {match: /^(sports|sports cards|sports card)$/i, game: 'Sports Cards'},
  {match: /^(gundam|gundam card game)$/i, game: 'Gundam Card Game'},
  {match: /^(grand archive)$/i, game: 'Grand Archive'},
  {match: /^(final fantasy|final fantasy tcg|fftcg)$/i, game: 'Final Fantasy TCG'},
];

const FINISH_ALIASES: Array<{match: RegExp; finish: NormalizedFinish}> = [
  {match: /reverse[\s_-]*holo(?:foil)?|reverse[\s_-]*foil/i, finish: 'reverse_holo'},
  {match: /cold[\s_-]*foil/i, finish: 'cold_foil'},
  {match: /etched(?:\s*foil)?|foil\s*etched/i, finish: 'etched'},
  {match: /^(foil|holofoil|holo|holo foil|true|yes|1)$/i, finish: 'holo'},
  {match: /^(normal|non[\s_-]*foil|nonfoil|regular|none|false|no|0|)$/i, finish: 'normal'},
];

export function normalizeFinish(raw?: string | null): NormalizedFinish {
  const value = (raw ?? '').trim();
  if (!value) return 'normal';
  if (/^(normal|non[\s_-]*foil|nonfoil|regular|none|false|no|0)$/i.test(value)) return 'normal';
  if (/reverse[\s_-]*(holo|foil)/i.test(value) || /^reverse$/i.test(value)) return 'reverse_holo';
  if (/cold[\s_-]*foil/i.test(value)) return 'cold_foil';
  if (/etched/i.test(value)) return 'etched';
  if (/^(foil|holofoil|holo|holo foil|true|yes|1)$/i.test(value) || /\b(foil|holo)\b/i.test(value)) {
    return 'holo';
  }
  if (FINISH_ALIASES.some((entry) => entry.finish === 'normal' && entry.match.test(value))) {
    return 'normal';
  }
  return 'normal';
}

function normalizeConditionToken(raw: string): NormalizedCondition | null {
  const value = raw.trim().toLowerCase();
  if (!value) return null;
  if (/^(nm|near[\s_-]*mint|nm[\s_-]*mt|mt|mint|m)$/i.test(value)) return 'NM';
  if (/^(lp|light[\s_-]*ly?[\s_-]*played|light play|ex|excellent)$/i.test(value)) return 'LP';
  if (/^(mp|moderately[\s_-]*played|moderate play|pl|played)$/i.test(value)) return 'MP';
  if (/^(hp|heavily[\s_-]*played|heavy play|poor)$/i.test(value)) return 'HP';
  if (/^(dmg|damaged|damage)$/i.test(value)) return 'DMG';
  if (/^near[\s_-]*mint/.test(value)) return 'NM';
  if (/^light/.test(value)) return 'LP';
  if (/^moderate/.test(value)) return 'MP';
  if (/^heavy/.test(value)) return 'HP';
  if (/^damaged/.test(value)) return 'DMG';
  return null;
}

export function normalizeConditionAndFinish(
  rawCondition?: string | null,
  rawFinish?: string | null,
): {condition: NormalizedCondition; inferredFinish?: NormalizedFinish} {
  const condRaw = (rawCondition ?? '').trim();
  const finishRaw = (rawFinish ?? '').trim();
  let inferredFinish: NormalizedFinish | undefined;
  let conditionSource = condRaw;

  if (condRaw) {
    const hasFinishToken = /(reverse[\s_-]*(holo|foil)|cold[\s_-]*foil|etched(?:\s*foil)?|holofoil|foil|holo)/i.test(
      condRaw,
    );
    if (hasFinishToken) {
      inferredFinish = normalizeFinish(condRaw);
      conditionSource = condRaw
        .replace(/(reverse[\s_-]*(?:holo(?:foil)?|foil)|cold[\s_-]*foil|etched(?:\s*foil)?|holofoil|foil|holo)/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }
    if (finishRaw) {
      const explicit = normalizeFinish(finishRaw);
      if (explicit !== 'normal' || !inferredFinish) inferredFinish = explicit;
    }
  } else if (finishRaw) {
    inferredFinish = normalizeFinish(finishRaw);
  }

  const condition = normalizeConditionToken(conditionSource) ?? 'NM';
  return inferredFinish === undefined ? {condition} : {condition, inferredFinish};
}

export function normalizeGame(raw?: string | null, fallback = 'Magic: The Gathering'): string {
  const value = (raw ?? '').trim();
  if (!value) return fallback;
  const cleaned = value.replace(/\s+/g, ' ');
  for (const alias of GAME_ALIASES) {
    if (alias.match.test(cleaned)) return alias.game;
  }
  if (/magic/i.test(cleaned)) return 'Magic: The Gathering';
  if (/pok[eé]mon/i.test(cleaned)) return 'Pokémon';
  if (/yu[\s-]*gi[\s-]*oh|yugioh/i.test(cleaned)) return 'Yu-Gi-Oh!';
  if (/lorcana/i.test(cleaned)) return 'Disney Lorcana';
  if (/one piece/i.test(cleaned)) return 'One Piece';
  if (/flesh\s*(and|&)\s*blood/i.test(cleaned)) return 'Flesh and Blood';
  if (/star wars/i.test(cleaned)) return 'Star Wars: Unlimited';
  if (/dragon ball/i.test(cleaned)) return 'Dragon Ball Super';
  if (/sports/i.test(cleaned)) return 'Sports Cards';
  return cleaned;
}

export function parseMoney(raw?: string | number | null): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw : null;
  }
  let value = (raw ?? '').trim();
  if (!value) return null;
  const negative = /^\(.*\)$/.test(value) || /^-/.test(value);
  value = value
    .replace(/^(CA\$|US\$|C\$|AU\$|A\$|\$|€|£)\s*/i, '')
    .replace(/\s*(USD|CAD|EUR|GBP)$/i, '')
    .replace(/[,$€£\s]/g, '')
    .replace(/^\((.*)\)$/, '$1')
    .replace(/^-/, '');
  if (!value || !/^\d+(\.\d+)?$/.test(value)) return null;
  if (negative) return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function parseQuantity(raw?: string | number | null): {quantity: number; warning?: string} {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return {quantity: 0, warning: 'Invalid quantity'};
    if (raw < 0) return {quantity: 0, warning: 'Negative quantity rejected'};
    return {quantity: Math.floor(raw)};
  }
  const value = (raw ?? '').trim();
  if (!value) return {quantity: 1, warning: 'Missing quantity; defaulted to 1'};
  const cleaned = value.replace(/[,\s]/g, '');
  if (/^-/.test(cleaned)) return {quantity: 0, warning: 'Negative quantity rejected'};
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return {quantity: 0, warning: 'Invalid quantity'};
  const parsed = Number.parseFloat(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return {quantity: 0, warning: 'Invalid quantity'};
  return {quantity: Math.floor(parsed)};
}

export function normalizeImageUrl(raw?: string | null): string | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  if (/^data:/i.test(value)) return null;
  if (/^https:\/\//i.test(value)) {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'https:' ? value : null;
    } catch {
      return null;
    }
  }
  // Reject local paths, windows paths, and http URLs.
  return null;
}

export interface ImportLocationInput {
  remarks?: string | null;
  location?: string | null;
  binIndex?: string | null;
  batch?: string | null;
  position?: string | null;
}

export interface NormalizedImportLocation {
  locationName: string | null;
  locationSlot: string | null;
  coordinate: string | null;
  pickSequence: number | null;
}

export function buildImportLocation(input: ImportLocationInput): NormalizedImportLocation {
  const locationRaw = (input.location ?? input.remarks ?? '').trim();
  const slotRaw = (input.binIndex ?? input.position ?? '').trim();
  const batchRaw = (input.batch ?? '').trim();

  let locationName = locationRaw || null;
  if (batchRaw) {
    locationName = /^batch[\s_-]*/i.test(batchRaw) ? batchRaw : `Batch-${batchRaw}`;
  }
  const locationSlot = slotRaw || null;
  const coordinate =
    locationName && locationSlot
      ? `${locationName} / ${locationSlot}`
      : locationName ?? locationSlot ?? null;

  let pickSequence: number | null = null;
  const numericCandidate = slotRaw.replace(/[^0-9]/g, '');
  if (slotRaw && /^\d+$/.test(slotRaw.trim())) {
    pickSequence = Number.parseInt(slotRaw.trim(), 10);
  } else if (slotRaw && /^#?\d+$/i.test(numericCandidate)) {
    pickSequence = Number.parseInt(numericCandidate, 10);
  }

  return {locationName, locationSlot, coordinate, pickSequence};
}

export function formatConditionAndFinishPreview(
  rawCondition?: string | null,
  rawFinish?: string | null,
): string {
  const parsed = normalizeConditionAndFinish(rawCondition, rawFinish);
  return parsed.inferredFinish
    ? `${parsed.condition} · ${parsed.inferredFinish}`
    : parsed.condition;
}
