import type {
  ChaosRoutingRules,
  ChaosStream,
  StorageLocation,
} from '@/src/types/domain';

export interface ChaosCardInput {
  game?: string | null;
  marketPrice?: number | null;
  finish?: string | null;
  isGraded?: boolean | null;
}

export interface ParsedChaosCode {
  prefix: string;
  boxLabel: string;
  boxNumber: number;
  binNumber: number;
}

export interface ChaosAllocationChunk {
  bin: StorageLocation;
  slotCode: string;
  quantity: number;
}

export interface ChaosAllocationResult {
  allocations: ChaosAllocationChunk[];
  primaryBin: StorageLocation;
  primarySlotCode: string;
  updatedStream: ChaosStream;
  upsertedBins: StorageLocation[];
}

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

/**
 * Normalizes a box label (integer or string) to a clean uppercase alphanumeric string.
 */
export function normalizeBoxLabel(
  label: string | number | null | undefined,
): string {
  if (typeof label === 'number') {
    if (!Number.isFinite(label)) return '1';
    return String(Math.max(1, Math.floor(label)));
  }
  const cleaned = String(label ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return cleaned || '1';
}

export function getStreamBoxLabel(
  stream: Pick<ChaosStream, 'current_box_label' | 'current_box_number'>,
): string {
  if (stream.current_box_label && stream.current_box_label.trim()) {
    return normalizeBoxLabel(stream.current_box_label);
  }
  return normalizeBoxLabel(stream.current_box_number ?? 1);
}

function boxLabelToLegacyNumber(label: string, fallback = 1): number {
  if (/^\d+$/.test(label)) {
    const parsed = Number.parseInt(label, 10);
    if (Number.isFinite(parsed) && parsed >= 1) return parsed;
  }
  return Math.max(1, fallback);
}

function incrementLettersOnly(letters: string): {next: string; overflow: boolean} {
  const chars = letters.split('');
  let carry = true;
  for (let i = chars.length - 1; i >= 0 && carry; i -= 1) {
    const code = chars[i].charCodeAt(0);
    if (code < 90) {
      // 'A' (65) .. 'Y' (89)
      chars[i] = String.fromCharCode(code + 1);
      carry = false;
    } else {
      chars[i] = 'A';
    }
  }
  if (carry) {
    return {next: 'A' + chars.join(''), overflow: true};
  }
  return {next: chars.join(''), overflow: false};
}

function incrementDigitsPreservingPadding(digits: string): string {
  const nextVal = Number.parseInt(digits, 10) + 1;
  return String(nextVal).padStart(digits.length, '0');
}

/**
 * Smart alphanumeric box label incrementer:
 * - Pure numbers: `1` → `2`, `34` → `35`, `01` → `02`
 * - Pure letters: `A` → `B`, `C` → `D`, `Z` → `AA`, `AZ` → `BA`
 * - Number + Letter: `1A` → `1B`, `1Z` → `2A`
 * - Letter + Number: `A1` → `A2`, `B09` → `B10`
 */
export function incrementBoxLabel(label: string): string {
  const clean = normalizeBoxLabel(label);

  if (/^\d+$/.test(clean)) {
    return incrementDigitsPreservingPadding(clean);
  }

  if (/^[A-Z]+$/.test(clean)) {
    return incrementLettersOnly(clean).next;
  }

  const numLetterMatch = clean.match(/^(\d+)([A-Z]+)$/);
  if (numLetterMatch) {
    const [, numPart, letterPart] = numLetterMatch;
    const inc = incrementLettersOnly(letterPart);
    if (!inc.overflow) {
      return `${numPart}${inc.next}`;
    }
    const nextNum = incrementDigitsPreservingPadding(numPart);
    return `${nextNum}${'A'.repeat(letterPart.length)}`;
  }

  const letterNumMatch = clean.match(/^([A-Z]+)(\d+)$/);
  if (letterNumMatch) {
    const [, letterPart, numPart] = letterNumMatch;
    return `${letterPart}${incrementDigitsPreservingPadding(numPart)}`;
  }

  // Fallback for mixed patterns like 1A2B: increment trailing segment
  const trailingDigits = clean.match(/^(.*?)(\d+)$/);
  if (trailingDigits) {
    return `${trailingDigits[1]}${incrementDigitsPreservingPadding(trailingDigits[2])}`;
  }
  const trailingLetters = clean.match(/^(.*?)([A-Z]+)$/);
  if (trailingLetters) {
    return `${trailingLetters[1]}${incrementLettersOnly(trailingLetters[2]).next}`;
  }

  return `${clean}1`;
}

/**
 * Formats a structured chaos storage code: `[PREFIX]-[BOX]-[BIN#]`
 * e.g. `MTG-1A-001`, `MTG-A-001`, `MTG-63-0031`.
 */
export function formatChaosCode(
  prefix: string,
  boxLabel: string | number,
  binNumber: number,
  binPadding = 4,
): string {
  const cleanPrefix = (prefix || 'BOX').trim().toUpperCase();
  const safeBox = normalizeBoxLabel(boxLabel);
  const safeBin = Math.max(1, Math.floor(binNumber || 1));
  const safePad = Math.max(1, Math.min(8, Math.floor(binPadding || 4)));
  return `${cleanPrefix}-${safeBox}-${String(safeBin).padStart(safePad, '0')}`;
}

/**
 * Parses a structured `[PREFIX]-[BOX]-[BIN#]` code such as `MTG-63-0031` or `MTG-1A-001`.
 */
export function parseChaosCode(code: string | null | undefined): ParsedChaosCode | null {
  if (!code) return null;
  const trimmed = code.trim();
  const match = trimmed.match(/^([A-Za-z0-9]+)-([A-Za-z0-9]+)-(\d+)$/);
  if (!match) return null;
  const boxLabel = match[2].toUpperCase();
  const binNumber = Number.parseInt(match[3], 10);
  if (!Number.isFinite(binNumber)) return null;
  return {
    prefix: match[1].toUpperCase(),
    boxLabel,
    boxNumber: boxLabelToLegacyNumber(boxLabel, 1),
    binNumber,
  };
}

const GAME_ALIASES: Record<string, string[]> = {
  'magic: the gathering': ['mtg', 'magic', 'magic: the gathering'],
  pokemon: ['pkm', 'pokemon', 'pokémon', 'pokémon tcg', 'pokemon tcg'],
  'yu-gi-oh!': ['ygo', 'yugioh', 'yu-gi-oh', 'yu-gi-oh!'],
  'one piece': ['op', 'one piece', 'one piece card game'],
  'disney lorcana': ['lor', 'lorcana', 'disney lorcana'],
  'flesh and blood': ['fab', 'flesh and blood'],
  'star wars: unlimited': ['swu', 'star wars', 'star wars: unlimited'],
  'dragon ball super': ['dbs', 'dragon ball super'],
  'sports cards': ['spt', 'sports', 'sports cards'],
};

function normalizeGameToken(game: string): string {
  const lower = game.trim().toLowerCase();
  for (const [canonical, aliases] of Object.entries(GAME_ALIASES)) {
    if (aliases.includes(lower)) return canonical;
  }
  return lower;
}

function hasExplicitCriteria(rules: ChaosRoutingRules | null | undefined): boolean {
  if (!rules) return false;
  return Boolean(
    (rules.games && rules.games.length > 0) ||
      rules.minMarket != null ||
      rules.maxMarket != null ||
      (rules.finishes && rules.finishes.length > 0) ||
      rules.isGraded != null,
  );
}

function matchesRoutingRules(
  rules: ChaosRoutingRules | null | undefined,
  card: ChaosCardInput,
): boolean {
  if (!rules) return false;

  if (rules.games && rules.games.length > 0) {
    if (!card.game) return false;
    const cardGame = normalizeGameToken(card.game);
    const allowed = rules.games.some((g) => normalizeGameToken(g) === cardGame);
    if (!allowed) return false;
  }

  if (rules.minMarket != null) {
    const price = card.marketPrice ?? 0;
    if (price < rules.minMarket) return false;
  }

  if (rules.maxMarket != null) {
    const price = card.marketPrice ?? 0;
    if (price > rules.maxMarket) return false;
  }

  if (rules.finishes && rules.finishes.length > 0) {
    if (!card.finish) return false;
    const cardFinish = card.finish.trim().toLowerCase();
    const allowed = rules.finishes.some((f) => f.trim().toLowerCase() === cardFinish);
    if (!allowed) return false;
  }

  if (rules.isGraded != null) {
    const graded = Boolean(card.isGraded);
    if (graded !== rules.isGraded) return false;
  }

  return true;
}

/**
 * Evaluates active chaos streams by `priority ASC` against card metadata,
 * falling back to the stream marked `isDefault: true` when no specific rule matches.
 */
export function resolveChaosStreamForCard(
  streams: ChaosStream[],
  card: ChaosCardInput,
): ChaosStream | null {
  const active = streams
    .filter((s) => s.is_active)
    .slice()
    .sort((a, b) => a.priority - b.priority);

  if (active.length === 0) return null;

  for (const stream of active) {
    if (hasExplicitCriteria(stream.routing_rules) && matchesRoutingRules(stream.routing_rules, card)) {
      return stream;
    }
  }

  return active.find((s) => Boolean(s.routing_rules?.isDefault)) ?? null;
}

/**
 * Computes the next `(box, bin)` position for a stream, advancing `current_box_label`
 * via `incrementBoxLabel()` when `mode === 'new_box'` or when `max_bins_per_box` is exceeded.
 */
export function advanceChaosStreamPosition(
  stream: ChaosStream,
  mode: 'next_bin' | 'new_box' = 'next_bin',
  now = new Date().toISOString(),
): ChaosStream {
  const currentLabel = getStreamBoxLabel(stream);

  if (mode === 'new_box') {
    const nextLabel = incrementBoxLabel(currentLabel);
    return {
      ...stream,
      current_box_label: nextLabel,
      current_box_number: boxLabelToLegacyNumber(nextLabel, stream.current_box_number + 1),
      current_bin_number: 1,
      updated_at: now,
    };
  }

  const nextBin = stream.current_bin_number + 1;
  if (stream.max_bins_per_box != null && nextBin > stream.max_bins_per_box) {
    const nextLabel = incrementBoxLabel(currentLabel);
    return {
      ...stream,
      current_box_label: nextLabel,
      current_box_number: boxLabelToLegacyNumber(nextLabel, stream.current_box_number + 1),
      current_bin_number: 1,
      updated_at: now,
    };
  }

  return {
    ...stream,
    current_box_label: currentLabel,
    current_bin_number: nextBin,
    updated_at: now,
  };
}

export function createInitialStreamBin(
  stream: ChaosStream,
  now = new Date().toISOString(),
): StorageLocation {
  return makeBinLocation(
    stream,
    getStreamBoxLabel(stream),
    stream.current_bin_number,
    0,
    now,
  );
}

function makeBinLocation(
  stream: ChaosStream,
  boxLabel: string,
  binNumber: number,
  usedCount: number,
  now: string,
): StorageLocation {
  const cleanBox = normalizeBoxLabel(boxLabel);
  const code = formatChaosCode(
    stream.prefix,
    cleanBox,
    binNumber,
    stream.bin_padding,
  );
  const numericBox = /^\d+$/.test(cleanBox) ? Number.parseInt(cleanBox, 10) : null;
  return {
    id: crypto.randomUUID(),
    org_id: stream.org_id,
    name: `${stream.name} · ${code}`,
    prefix: code,
    zone: 'pick_face',
    stream_id: stream.id,
    box_number: numericBox,
    box_label: cleanBox,
    bin_number: binNumber,
    is_closed: false,
    pick_sequence: stream.priority * 100 + (numericBox ?? 1) * 10 + binNumber,
    slot_capacity: stream.max_cards_per_bin,
    current_slot_count: usedCount,
    max_capacity: stream.max_cards_per_bin,
    last_sequence_num: usedCount,
    next_prefix: null,
    is_active: true,
    created_at: now,
    updated_at: now,
  };
}

function findStreamBin(
  bins: StorageLocation[],
  stream: ChaosStream,
  boxLabel: string,
  binNumber: number,
): StorageLocation | undefined {
  const cleanBox = normalizeBoxLabel(boxLabel);
  const code = formatChaosCode(
    stream.prefix,
    cleanBox,
    binNumber,
    stream.bin_padding,
  );
  return bins.find((b) => {
    const bLabel =
      b.box_label ?? (b.box_number != null ? String(b.box_number) : null);
    return (
      (b.stream_id === stream.id &&
        bLabel != null &&
        bLabel.toUpperCase() === cleanBox &&
        b.bin_number === binNumber) ||
      b.prefix.toUpperCase() === code.toUpperCase()
    );
  });
}

/**
 * Allocates `incomingQty` cards into a chaos stream's active bin, automatically
 * closing full bins and rolling over to the next bin (or next box when `max_bins_per_box`
 * is reached). Splits stacks larger than `max_cards_per_bin` across consecutive bins.
 */
export function allocateChaosSlot(params: {
  stream: ChaosStream;
  locations: StorageLocation[];
  incomingQty?: number;
  now?: string;
}): ChaosAllocationResult {
  const now = params.now ?? new Date().toISOString();
  const totalIncoming = Math.max(1, Math.floor(params.incomingQty ?? 1));
  const cap = Math.max(1, params.stream.max_cards_per_bin);

  let workingStream: ChaosStream = {
    ...params.stream,
    current_box_label: getStreamBoxLabel(params.stream),
  };
  const workingBins = params.locations.map((b) => ({...b}));
  const upsertedMap = new Map<string, StorageLocation>();
  const allocations: ChaosAllocationChunk[] = [];

  const getOrCreateActiveBin = (): StorageLocation => {
    const activeBoxLabel = getStreamBoxLabel(workingStream);
    const existing = findStreamBin(
      workingBins,
      workingStream,
      activeBoxLabel,
      workingStream.current_bin_number,
    );
    if (existing) return existing;
    const created = makeBinLocation(
      workingStream,
      activeBoxLabel,
      workingStream.current_bin_number,
      0,
      now,
    );
    workingBins.push(created);
    upsertedMap.set(created.id, created);
    return created;
  };

  const closeAndAdvance = (bin: StorageLocation) => {
    bin.is_closed = true;
    bin.updated_at = now;
    upsertedMap.set(bin.id, {...bin});
    workingStream = advanceChaosStreamPosition(workingStream, 'next_bin', now);
  };

  let remaining = totalIncoming;
  while (remaining > 0) {
    let bin = getOrCreateActiveBin();
    const used = Math.max(0, bin.last_sequence_num ?? bin.current_slot_count ?? 0);
    const available = Math.max(0, cap - used);

    // If bin is closed or cannot fit an atomic stack (when stack <= cap), roll over first
    if (bin.is_closed || available === 0 || (remaining <= cap && remaining > available)) {
      closeAndAdvance(bin);
      bin = getOrCreateActiveBin();
    }

    const binUsed = Math.max(0, bin.last_sequence_num ?? bin.current_slot_count ?? 0);
    const binAvailable = Math.max(0, cap - binUsed);
    const take = Math.min(remaining, binAvailable);

    const nextUsed = binUsed + take;
    bin.last_sequence_num = nextUsed;
    bin.current_slot_count = nextUsed;
    bin.max_capacity = cap;
    bin.slot_capacity = cap;
    bin.updated_at = now;
    upsertedMap.set(bin.id, {...bin});

    const slotCode = formatChaosCode(
      workingStream.prefix,
      bin.box_label ?? bin.box_number ?? getStreamBoxLabel(workingStream),
      bin.bin_number ?? workingStream.current_bin_number,
      workingStream.bin_padding,
    );

    allocations.push({
      bin: {...bin},
      slotCode,
      quantity: take,
    });

    remaining -= take;
  }

  return {
    allocations,
    primaryBin: allocations[0].bin,
    primarySlotCode: allocations[0].slotCode,
    updatedStream: workingStream,
    upsertedBins: Array.from(upsertedMap.values()),
  };
}

export interface ChaosSortableTarget {
  prefix?: string | null;
  box_label?: string | null;
  box_number?: number | null;
  bin_number?: number | null;
  location_slot?: string | null;
  locationSlot?: string | null;
  slotCode?: string | null;
}

function extractChaosSortKey(
  input: ChaosSortableTarget | string,
): {
  isChaos: boolean;
  prefix: string;
  boxLabel: string;
  binNumber: number;
  raw: string;
} {
  if (typeof input === 'string') {
    const parsed = parseChaosCode(input);
    if (parsed) {
      return {
        isChaos: true,
        prefix: parsed.prefix,
        boxLabel: parsed.boxLabel,
        binNumber: parsed.binNumber,
        raw: input,
      };
    }
    const legacy = input.trim().match(/^([A-Za-z0-9]+?)-(\d+)$/);
    if (legacy) {
      return {
        isChaos: false,
        prefix: legacy[1].toUpperCase(),
        boxLabel: '0',
        binNumber: Number.parseInt(legacy[2], 10),
        raw: input,
      };
    }
    return {
      isChaos: false,
      prefix: input.toUpperCase(),
      boxLabel: '',
      binNumber: Number.MAX_SAFE_INTEGER,
      raw: input,
    };
  }

  const rawBoxLabel =
    input.box_label ?? (input.box_number != null ? String(input.box_number) : null);

  if (rawBoxLabel != null && input.bin_number != null) {
    const rawCode = input.location_slot ?? input.locationSlot ?? input.slotCode ?? input.prefix ?? '';
    const parsedFromRaw = parseChaosCode(rawCode);
    const prefix =
      parsedFromRaw?.prefix ??
      (input.prefix ? input.prefix.split('-')[0].toUpperCase() : '');
    return {
      isChaos: true,
      prefix,
      boxLabel: normalizeBoxLabel(rawBoxLabel),
      binNumber: input.bin_number,
      raw: rawCode,
    };
  }

  const candidate =
    input.location_slot ?? input.locationSlot ?? input.slotCode ?? input.prefix ?? '';
  return extractChaosSortKey(candidate);
}

function compareBoxLabels(a: string, b: string): number {
  if (a === b) return 0;
  const aIsAlpha = /^[A-Z]+$/.test(a);
  const bIsAlpha = /^[A-Z]+$/.test(b);
  if (aIsAlpha && bIsAlpha && a.length !== b.length) {
    return a.length - b.length;
  }
  return naturalCollator.compare(a, b);
}

/**
 * Natural walk-order comparator for pick lists and bin tables:
 * sorts by `prefix ASC` (natural), `box_label ASC` (natural alphanumeric,
 * so `1A`, `1B`, `2A`, `10A` and `A`, `B`, `AA` sort in physical walk order),
 * and `bin_number ASC` numerically.
 */
export function compareChaosLocations(
  a: ChaosSortableTarget | string,
  b: ChaosSortableTarget | string,
): number {
  const ka = extractChaosSortKey(a);
  const kb = extractChaosSortKey(b);

  const prefixCmp = naturalCollator.compare(ka.prefix, kb.prefix);
  if (prefixCmp !== 0) return prefixCmp;

  const boxCmp = compareBoxLabels(ka.boxLabel, kb.boxLabel);
  if (boxCmp !== 0) return boxCmp;

  if (ka.binNumber !== kb.binNumber) {
    return ka.binNumber - kb.binNumber;
  }

  return naturalCollator.compare(ka.raw, kb.raw);
}
