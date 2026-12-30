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

/**
 * Formats a structured chaos storage code: `[PREFIX]-[BOX#]-[BIN#]`
 * e.g. `MTG-63-0031` (padding 4) or `MTG-63-031` (padding 3).
 */
export function formatChaosCode(
  prefix: string,
  boxNumber: number,
  binNumber: number,
  binPadding = 4,
): string {
  const cleanPrefix = (prefix || 'BOX').trim().toUpperCase();
  const safeBox = Math.max(1, Math.floor(boxNumber || 1));
  const safeBin = Math.max(1, Math.floor(binNumber || 1));
  const safePad = Math.max(1, Math.min(8, Math.floor(binPadding || 4)));
  return `${cleanPrefix}-${safeBox}-${String(safeBin).padStart(safePad, '0')}`;
}

/**
 * Parses a structured `[PREFIX]-[BOX#]-[BIN#]` code such as `MTG-63-0031`.
 */
export function parseChaosCode(code: string | null | undefined): ParsedChaosCode | null {
  if (!code) return null;
  const trimmed = code.trim();
  const match = trimmed.match(/^([A-Za-z0-9]+)-(\d+)-(\d+)$/);
  if (!match) return null;
  const boxNumber = Number.parseInt(match[2], 10);
  const binNumber = Number.parseInt(match[3], 10);
  if (!Number.isFinite(boxNumber) || !Number.isFinite(binNumber)) return null;
  return {
    prefix: match[1].toUpperCase(),
    boxNumber,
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
 * Computes the next `(box, bin)` position for a stream, rolling over to `box + 1, bin = 1`
 * when `mode === 'new_box'` or when `max_bins_per_box` is exceeded.
 */
export function advanceChaosStreamPosition(
  stream: ChaosStream,
  mode: 'next_bin' | 'new_box' = 'next_bin',
  now = new Date().toISOString(),
): ChaosStream {
  if (mode === 'new_box') {
    return {
      ...stream,
      current_box_number: stream.current_box_number + 1,
      current_bin_number: 1,
      updated_at: now,
    };
  }

  const nextBin = stream.current_bin_number + 1;
  if (stream.max_bins_per_box != null && nextBin > stream.max_bins_per_box) {
    return {
      ...stream,
      current_box_number: stream.current_box_number + 1,
      current_bin_number: 1,
      updated_at: now,
    };
  }

  return {
    ...stream,
    current_bin_number: nextBin,
    updated_at: now,
  };
}

function makeBinLocation(
  stream: ChaosStream,
  boxNumber: number,
  binNumber: number,
  usedCount: number,
  now: string,
): StorageLocation {
  const code = formatChaosCode(
    stream.prefix,
    boxNumber,
    binNumber,
    stream.bin_padding,
  );
  return {
    id: crypto.randomUUID(),
    org_id: stream.org_id,
    name: `${stream.name} · ${code}`,
    prefix: code,
    zone: 'pick_face',
    stream_id: stream.id,
    box_number: boxNumber,
    bin_number: binNumber,
    is_closed: false,
    pick_sequence: stream.priority * 100 + boxNumber * 10 + binNumber,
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
  boxNumber: number,
  binNumber: number,
): StorageLocation | undefined {
  const code = formatChaosCode(
    stream.prefix,
    boxNumber,
    binNumber,
    stream.bin_padding,
  );
  return bins.find(
    (b) =>
      (b.stream_id === stream.id &&
        b.box_number === boxNumber &&
        b.bin_number === binNumber) ||
      b.prefix.toUpperCase() === code.toUpperCase(),
  );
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

  let workingStream: ChaosStream = {...params.stream};
  const workingBins = params.locations.map((b) => ({...b}));
  const upsertedMap = new Map<string, StorageLocation>();
  const allocations: ChaosAllocationChunk[] = [];

  const getOrCreateActiveBin = (): StorageLocation => {
    const existing = findStreamBin(
      workingBins,
      workingStream,
      workingStream.current_box_number,
      workingStream.current_bin_number,
    );
    if (existing) return existing;
    const created = makeBinLocation(
      workingStream,
      workingStream.current_box_number,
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
      bin.box_number ?? workingStream.current_box_number,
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
  boxNumber: number;
  binNumber: number;
  raw: string;
} {
  if (typeof input === 'string') {
    const parsed = parseChaosCode(input);
    if (parsed) {
      return {isChaos: true, ...parsed, raw: input};
    }
    const legacy = input.trim().match(/^([A-Za-z0-9]+?)-(\d+)$/);
    if (legacy) {
      return {
        isChaos: false,
        prefix: legacy[1].toUpperCase(),
        boxNumber: 0,
        binNumber: Number.parseInt(legacy[2], 10),
        raw: input,
      };
    }
    return {
      isChaos: false,
      prefix: input.toUpperCase(),
      boxNumber: Number.MAX_SAFE_INTEGER,
      binNumber: Number.MAX_SAFE_INTEGER,
      raw: input,
    };
  }

  if (input.box_number != null && input.bin_number != null) {
    const rawCode = input.location_slot ?? input.locationSlot ?? input.slotCode ?? input.prefix ?? '';
    const parsedFromRaw = parseChaosCode(rawCode);
    const prefix =
      parsedFromRaw?.prefix ??
      (input.prefix ? input.prefix.split('-')[0].toUpperCase() : '');
    return {
      isChaos: true,
      prefix,
      boxNumber: input.box_number,
      binNumber: input.bin_number,
      raw: rawCode,
    };
  }

  const candidate =
    input.location_slot ?? input.locationSlot ?? input.slotCode ?? input.prefix ?? '';
  return extractChaosSortKey(candidate);
}

/**
 * Natural walk-order comparator for pick lists and bin tables:
 * sorts by `prefix ASC`, `box_number ASC`, `bin_number ASC` numerically,
 * and falls back cleanly for legacy `[PREFIX]-[NUM]` codes.
 */
export function compareChaosLocations(
  a: ChaosSortableTarget | string,
  b: ChaosSortableTarget | string,
): number {
  const ka = extractChaosSortKey(a);
  const kb = extractChaosSortKey(b);

  const prefixCmp = ka.prefix.localeCompare(kb.prefix);
  if (prefixCmp !== 0) return prefixCmp;

  if (ka.boxNumber !== kb.boxNumber) {
    return ka.boxNumber - kb.boxNumber;
  }

  if (ka.binNumber !== kb.binNumber) {
    return ka.binNumber - kb.binNumber;
  }

  return ka.raw.localeCompare(kb.raw);
}
