import type {CropRegionKey} from '@/src/lib/scanning/cropRegions';
import {normalizeGameClassification} from '@/src/lib/scanning/classification';

export type RoiMode = 'primary' | 'escalation';

export interface RoiRegionSpec {
  id: string;
  regionKey: CropRegionKey;
  label: string;
  /** Normalized 0-1 coordinates relative to the cropped full card */
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  mode: 'primary' | 'escalation' | 'both';
  note?: string;
}

export interface GameRoiProfile {
  canonicalGame: string;
  regions: RoiRegionSpec[];
  diagnosticNote?: string;
}

export interface RoiPixelRect {
  id: string;
  regionKey: CropRegionKey;
  label: string;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  targetWidth: number;
  targetHeight: number;
  note?: string;
}

export interface CroppedRoiCanvasResult {
  id: string;
  region: CropRegionKey;
  label: string;
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  note?: string;
}

const DEFAULT_MAX_ROI_EDGE = 1024;

export const GAME_ROI_PROFILES: Record<string, GameRoiProfile> = {
  'Yu-Gi-Oh!': {
    canonicalGame: 'Yu-Gi-Oh!',
    regions: [
      {
        id: 'yugioh_set_code_mid_right',
        regionKey: 'midRight',
        label: 'Mid-Right Set Code Strip',
        xMin: 0.5,
        xMax: 0.98,
        yMin: 0.57,
        yMax: 0.7,
        mode: 'both',
      },
      {
        id: 'yugioh_passcode_bottom_left',
        regionKey: 'bottomLeft',
        label: 'Bottom-Left Passcode Strip',
        xMin: 0.02,
        xMax: 0.38,
        yMin: 0.9,
        yMax: 0.99,
        mode: 'escalation',
      },
    ],
  },
  'Pokémon': {
    canonicalGame: 'Pokémon',
    regions: [
      {
        id: 'pokemon_bottom_collector_strip',
        regionKey: 'bottomStrip',
        label: 'Bottom Collector & Set Code Strip',
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.8,
        yMax: 0.99,
        mode: 'both',
      },
      {
        id: 'pokemon_vintage_expansion_symbol',
        regionKey: 'midRight',
        label: 'Vintage Expansion Symbol Zone',
        xMin: 0.72,
        xMax: 0.97,
        yMin: 0.52,
        yMax: 0.65,
        mode: 'escalation',
      },
    ],
  },
  'Magic: The Gathering': {
    canonicalGame: 'Magic: The Gathering',
    regions: [
      {
        id: 'mtg_bottom_collector_strip',
        regionKey: 'bottomStrip',
        label: 'MTG Bottom Collector Strip',
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.84,
        yMax: 0.99,
        mode: 'both',
      },
      {
        id: 'mtg_mid_right_expansion_symbol',
        regionKey: 'midRight',
        label: 'MTG Expansion Symbol (Color & Shape)',
        xMin: 0.78,
        xMax: 0.96,
        yMin: 0.54,
        yMax: 0.66,
        mode: 'escalation',
      },
    ],
  },
  'Disney Lorcana': {
    canonicalGame: 'Disney Lorcana',
    regions: [
      {
        id: 'lorcana_bottom_collector_strip',
        regionKey: 'bottomStrip',
        label: 'Lorcana Bottom Collector Strip',
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.86,
        yMax: 0.99,
        mode: 'both',
      },
    ],
  },
  'One Piece': {
    canonicalGame: 'One Piece',
    regions: [
      {
        id: 'one_piece_bottom_right_code',
        regionKey: 'bottomRight',
        label: 'One Piece Card Number & Block Zone',
        xMin: 0.55,
        xMax: 0.99,
        yMin: 0.86,
        yMax: 0.99,
        mode: 'both',
      },
    ],
  },
  'Star Wars: Unlimited': {
    canonicalGame: 'Star Wars: Unlimited',
    regions: [
      {
        id: 'swu_bottom_collector_strip',
        regionKey: 'bottomStrip',
        label: 'SWU Bottom Collector Strip',
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.85,
        yMax: 0.99,
        mode: 'both',
      },
    ],
  },
  Digimon: {
    canonicalGame: 'Digimon',
    regions: [
      {
        id: 'digimon_bottom_strip',
        regionKey: 'bottomStrip',
        label: 'Digimon Bottom 20% Strip',
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.8,
        yMax: 0.99,
        mode: 'both',
      },
    ],
  },
  'Flesh and Blood': {
    canonicalGame: 'Flesh and Blood',
    regions: [
      {
        id: 'fab_bottom_strip',
        regionKey: 'bottomStrip',
        label: 'Flesh and Blood Bottom Set Code, Collector # & Edition Dot',
        xMin: 0.15,
        xMax: 0.85,
        yMin: 0.86,
        yMax: 0.99,
        mode: 'both',
        note: 'Bottom-center set code + collector number (e.g., WTR001) and edition dot/stamp (1st Edition, Unlimited, Alpha)',
      },
      {
        id: 'fab_top_pitch_strip',
        regionKey: 'topLeft',
        label: 'Flesh and Blood Top Pitch Color Strip',
        xMin: 0.05,
        xMax: 0.95,
        yMin: 0.02,
        yMax: 0.12,
        mode: 'both',
        note: 'Top pitch color strip (Red / Yellow / Blue)',
      },
    ],
  },
  'Dragon Ball Super': {
    canonicalGame: 'Dragon Ball Super',
    regions: [
      {
        id: 'dbs_bottom_strip',
        regionKey: 'bottomStrip',
        label: 'Dragon Ball Super Bottom 20% Strip',
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.8,
        yMax: 0.99,
        mode: 'both',
      },
    ],
  },
  Riftbound: {
    canonicalGame: 'Riftbound',
    regions: [
      {
        id: 'riftbound_bottom_strip',
        regionKey: 'bottomStrip',
        label: 'Riftbound Bottom Collector & Rarity Strip',
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.82,
        yMax: 0.99,
        mode: 'both',
        note: 'Primary bottom strip; fall back to bottomLeft/bottomRight/topLeft if glared or blank',
      },
      {
        id: 'riftbound_bottom_corners',
        regionKey: 'bottomRight',
        label: 'Riftbound Corner Fallback',
        xMin: 0.5,
        xMax: 0.98,
        yMin: 0.8,
        yMax: 0.99,
        mode: 'both',
      },
    ],
  },
  Naruto: {
    canonicalGame: 'Naruto',
    regions: [
      {
        id: 'naruto_bottom_strip',
        regionKey: 'bottomStrip',
        label: 'Naruto Bottom Code & Edition Strip',
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.8,
        yMax: 0.99,
        mode: 'both',
      },
    ],
  },
  'Gundam Card Game': {
    canonicalGame: 'Gundam Card Game',
    regions: [
      {
        id: 'gundam_top_right_code_rarity',
        regionKey: 'topRight',
        label: 'Gundam Top-Right Code, Rarity & Edition Beta',
        xMin: 0.58,
        xMax: 0.99,
        yMin: 0.02,
        yMax: 0.22,
        mode: 'both',
        note: 'Top-right card code (GD##-###, ST##-###, EB##-###, EXBP-###, EXB-###, EXR-###), rarity (+/++), and β Edition Beta symbol',
      },
      {
        id: 'gundam_top_title_bar',
        regionKey: 'topLeft',
        label: 'Gundam Top Title & Card Type Bar',
        xMin: 0.02,
        xMax: 0.65,
        yMin: 0.02,
        yMax: 0.16,
        mode: 'escalation',
      },
    ],
  },
  'Union Arena': {
    canonicalGame: 'Union Arena',
    regions: [
      {
        id: 'union_arena_bottom_left_code',
        regionKey: 'bottomLeft',
        label: 'Union Arena Bottom-Left Code, Rarity & Stars',
        xMin: 0.01,
        xMax: 0.55,
        yMin: 0.84,
        yMax: 0.99,
        mode: 'both',
        note: 'Bottom-left code (UE##BT/XXX-#-###, UE##ST/..., UP##BT/...), rarity letter, and exact star count (★/★★/★★★)',
      },
      {
        id: 'union_arena_art_signature_strip',
        regionKey: 'bottomStrip',
        label: 'Union Arena Signature & Serial Strip',
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.72,
        yMax: 0.99,
        mode: 'escalation',
      },
    ],
  },
  'Grand Archive': {
    canonicalGame: 'Grand Archive',
    regions: [
      {
        id: 'grand_archive_bottom_left_strip',
        regionKey: 'bottomLeft',
        label: 'Grand Archive Bottom-Left Set, Edition & Rarity',
        xMin: 0.01,
        xMax: 0.55,
        yMin: 0.84,
        yMax: 0.99,
        mode: 'both',
        note: '3-letter set code, 1st vs Alter edition mark, card number, and colored rarity badge (C/U/R/SR/UR/CSR/CUR/CPR)',
      },
      {
        id: 'grand_archive_bottom_signature_serial',
        regionKey: 'bottomStrip',
        label: 'Grand Archive Serial & Signature Strip',
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.78,
        yMax: 0.99,
        mode: 'escalation',
      },
    ],
  },
  'Final Fantasy TCG': {
    canonicalGame: 'Final Fantasy TCG',
    regions: [
      {
        id: 'fftcg_bottom_center_code',
        regionKey: 'bottomStrip',
        label: 'Final Fantasy TCG Bottom-Center Opus Code',
        xMin: 0.25,
        xMax: 0.75,
        yMin: 0.88,
        yMax: 0.99,
        mode: 'both',
        note: 'Fused Opus-number-rarity code at bottom-center (e.g. 22-045L, 1-001H, PR-001)',
      },
      {
        id: 'fftcg_top_name_bar',
        regionKey: 'topLeft',
        label: 'Final Fantasy TCG Top Name & Element Bar',
        xMin: 0.04,
        xMax: 0.96,
        yMin: 0.02,
        yMax: 0.14,
        mode: 'escalation',
      },
    ],
  },
  'Sports Cards': {
    canonicalGame: 'Sports Cards',
    diagnosticNote: 'Front-only sports scan may not have a printed front card number.',
    regions: [
      {
        id: 'sports_banner_strip',
        regionKey: 'bottomStrip',
        label: 'Sports Card Banner Strip',
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.82,
        yMax: 0.99,
        mode: 'both',
        note: 'No front card number may be present on front-only sports scans.',
      },
    ],
  },
  default: {
    canonicalGame: 'default',
    regions: [
      {
        id: 'default_bottom_strip',
        regionKey: 'bottomStrip',
        label: 'Default Bottom 20% Strip',
        xMin: 0.02,
        xMax: 0.98,
        yMin: 0.8,
        yMax: 0.99,
        mode: 'both',
      },
    ],
  },
};

export function resolveRoiProfileKey(game: string | null | undefined): string {
  const raw = (game ?? '').trim();
  if (!raw || raw.toLowerCase() === 'default') {
    return 'default';
  }
  const lower = raw.toLowerCase();
  if (lower === 'swu' || lower === 'star_wars_unlimited') {
    return 'Star Wars: Unlimited';
  }
  if (lower === 'one_piece' || lower === 'one-piece') {
    return 'One Piece';
  }
  if (lower === 'flesh_and_blood' || lower === 'fab') {
    return 'Flesh and Blood';
  }
  if (lower === 'dragon_ball_super' || lower === 'dbs') {
    return 'Dragon Ball Super';
  }
  if (lower === 'mtg' || lower === 'magic') {
    return 'Magic: The Gathering';
  }
  if (lower === 'yugioh' || lower === 'yu-gi-oh') {
    return 'Yu-Gi-Oh!';
  }
  if (lower === 'pokemon' || lower === 'pokémon') {
    return 'Pokémon';
  }
  if (lower === 'lorcana') {
    return 'Disney Lorcana';
  }
  if (lower === 'digimon') {
    return 'Digimon';
  }
  if (lower === 'sports') {
    return 'Sports Cards';
  }
  if (lower === 'gundam' || lower === 'gundam_card_game') {
    return 'Gundam Card Game';
  }
  if (lower === 'union_arena' || lower === 'union-arena') {
    return 'Union Arena';
  }
  if (lower === 'grand_archive' || lower === 'grand-archive') {
    return 'Grand Archive';
  }
  if (lower === 'fftcg' || lower === 'final_fantasy_tcg' || lower === 'final-fantasy-tcg') {
    return 'Final Fantasy TCG';
  }

  const normalized = normalizeGameClassification({rawGame: raw});
  return GAME_ROI_PROFILES[normalized] ? normalized : 'default';
}

/**
 * Pure helper returning normalized (0-1) ROI crop regions for a given game and mode.
 */
export function getRoiCropRegions(
  game: string,
  mode: RoiMode = 'primary',
): RoiRegionSpec[] {
  const key = resolveRoiProfileKey(game);
  const profile = GAME_ROI_PROFILES[key] ?? GAME_ROI_PROFILES.default;
  if (mode === 'escalation') {
    return profile.regions.map((r) => ({...r}));
  }
  return profile.regions
    .filter((r) => r.mode === 'primary' || r.mode === 'both')
    .map((r) => ({...r}));
}

export function isSportsFrontOnlyGame(game: string | null | undefined): boolean {
  return resolveRoiProfileKey(game) === 'Sports Cards';
}

/**
 * Converts normalized ROI specs into bounded pixel rectangles inside a source card frame.
 */
export function computeRoiPixelRects(
  sourceWidth: number,
  sourceHeight: number,
  game: string,
  mode: RoiMode = 'primary',
  maxLongEdge: number = DEFAULT_MAX_ROI_EDGE,
): RoiPixelRect[] {
  if (
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  ) {
    throw new Error('Source dimensions must be positive numbers');
  }

  const w = Math.floor(sourceWidth);
  const h = Math.floor(sourceHeight);
  const specs = getRoiCropRegions(game, mode);

  return specs.map((spec) => {
    const sx = Math.max(0, Math.min(w - 1, Math.floor(w * spec.xMin)));
    const sy = Math.max(0, Math.min(h - 1, Math.floor(h * spec.yMin)));
    const ex = Math.max(sx + 1, Math.min(w, Math.ceil(w * spec.xMax)));
    const ey = Math.max(sy + 1, Math.min(h, Math.ceil(h * spec.yMax)));
    const sw = Math.max(1, ex - sx);
    const sh = Math.max(1, ey - sy);

    const longEdge = Math.max(sw, sh);
    const scale = Math.min(1, maxLongEdge / longEdge);
    const targetWidth = Math.max(1, Math.round(sw * scale));
    const targetHeight = Math.max(1, Math.round(sh * scale));

    return {
      id: spec.id,
      regionKey: spec.regionKey,
      label: spec.label,
      sx,
      sy,
      sw,
      sh,
      targetWidth,
      targetHeight,
      note: spec.note,
    };
  });
}

/**
 * Shared HTML5 Canvas cropping utility for extracting game-aware ROI strips from
 * an already-cropped card canvas/image (or a sub-rectangle of a video frame).
 */
export function cropRoiRegionsFromSource(params: {
  source: CanvasImageSource;
  sourceWidth: number;
  sourceHeight: number;
  game: string;
  mode?: RoiMode;
  maxLongEdge?: number;
  sourceOffset?: {sx: number; sy: number};
}): CroppedRoiCanvasResult[] {
  const {
    source,
    sourceWidth,
    sourceHeight,
    game,
    mode = 'primary',
    maxLongEdge = DEFAULT_MAX_ROI_EDGE,
    sourceOffset = {sx: 0, sy: 0},
  } = params;

  const rects = computeRoiPixelRects(sourceWidth, sourceHeight, game, mode, maxLongEdge);
  const results: CroppedRoiCanvasResult[] = [];

  for (const rect of rects) {
    const canvas = document.createElement('canvas');
    canvas.width = rect.targetWidth;
    canvas.height = rect.targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('HTML5 Canvas 2D context is unavailable');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      source,
      sourceOffset.sx + rect.sx,
      sourceOffset.sy + rect.sy,
      rect.sw,
      rect.sh,
      0,
      0,
      rect.targetWidth,
      rect.targetHeight,
    );

    results.push({
      id: rect.id,
      region: rect.regionKey,
      label: rect.label,
      canvas,
      width: rect.targetWidth,
      height: rect.targetHeight,
      note: rect.note,
    });
  }

  return results;
}
