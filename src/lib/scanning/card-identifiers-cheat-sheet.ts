export type CheatSheetGameKey =
  | 'pokemon'
  | 'magic_the_gathering'
  | 'yugioh'
  | 'one_piece'
  | 'disney_lorcana'
  | 'riftbound'
  | 'flesh_and_blood'
  | 'digimon'
  | 'dragon_ball_super'
  | 'star_wars_unlimited'
  | 'union_arena'
  | 'gundam_card_game'
  | 'grand_archive'
  | 'final_fantasy_tcg'
  | 'naruto'
  | 'sports';

export interface CheatSheetGlobalRules {
  preserve_collector_slash: boolean;
  ignore_copyright_years_for_number: boolean;
  ignore_gameplay_stats: string[];
  default_language: 'EN';
  raw_transcription_only: boolean;
  rules: string[];
}

export interface PokemonEraZone {
  era: string;
  set_symbol_location: string;
  notes: string;
}

export interface GameIdentifierSpec {
  key: CheatSheetGameKey;
  canonical_name: string;
  identifier_zones: string[];
  collector_number_format: string;
  rarity_decoder: Record<string, string>;
  always_foil_rarities: string[];
  transcription_rules: string[];
  era_zones?: PokemonEraZone[];
  reprint_tie_breakers?: string[];
}

export interface CardIdentifiersCheatSheet {
  version: string;
  global_rules: CheatSheetGlobalRules;
  games: Record<CheatSheetGameKey, GameIdentifierSpec>;
}

export const CARD_IDENTIFIERS_CHEAT_SHEET: CardIdentifiersCheatSheet = {
  version: '2026.12',
  global_rules: {
    preserve_collector_slash: true,
    ignore_copyright_years_for_number: true,
    ignore_gameplay_stats: [
      'HP',
      'ATK',
      'DEF',
      'Power',
      'Cost',
      'Mana',
      'CP',
      'DP',
      'Level',
      'Jersey Number',
    ],
    default_language: 'EN',
    raw_transcription_only: true,
    rules: [
      'Transcribe raw printed characters and visual symbol facts (shape, color, count, edition stamp, star next to rarity) — never guess marketing rarity names.',
      'Preserve "/" in collector numbers (e.g., "232/091", never "232091").',
      'Save copyright years separately as printed_copyright_year / release_year; never confuse copyright years with collector numbers.',
      'Ignore gameplay stats (HP, ATK, DEF, Power, Cost, Mana, CP, DP, Level, jersey numbers).',
      'Default language to "EN" unless non-Latin script or clearly non-English printed rules/title text appears on the card.',
    ],
  },
  games: {
    pokemon: {
      key: 'pokemon',
      canonical_name: 'Pokémon',
      identifier_zones: [
        'Bottom-left (SVI+ 3-letter set code, regulation mark, collector number XXX/YYY, rarity symbol)',
        'Bottom-right (EX/DP/Platinum/HGSS/BW/XY set symbol & collector number; modern copyright year)',
        'Below right corner of art box (WotC Base–Neo / e-Card set symbol)',
      ],
      collector_number_format: 'XXX/YYY (e.g. 232/091, 054/165, TG01/TG30, SV001/SV122)',
      era_zones: [
        {
          era: 'Wizards of the Coast (Base–Neo, e-Card)',
          set_symbol_location: 'Below right corner of art box (Base Set has no symbol)',
          notes: 'Check 1st Edition stamp (left below art box) and art box drop shadow (shadow vs no_shadow).',
        },
        {
          era: 'EX / DP / Platinum / HGSS / BW / XY',
          set_symbol_location: 'Bottom-right corner next to collector number',
          notes: 'Set symbol sits directly beside XXX/YYY in bottom-right.',
        },
        {
          era: 'Sun & Moon / Sword & Shield',
          set_symbol_location: 'Bottom-left corner next to collector number',
          notes: 'SWSH adds regulation mark letter (D, E, F) next to set symbol.',
        },
        {
          era: 'Scarlet & Violet onward',
          set_symbol_location: 'Printed 3-letter set code in bottom-left (e.g., MEW, PAF, TWM, SSP)',
          notes: 'Regulation mark (G, H, I) + 3-letter set code + language + XXX/YYY + color/count rarity stars.',
        },
      ],
      reprint_tie_breakers: ['first_edition_stamp', 'art_box_shadow', 'copyright_years'],
      rarity_decoder: {
        'circle': 'Common',
        'black circle': 'Common',
        'diamond': 'Uncommon',
        'black diamond': 'Uncommon',
        '1 black star': 'Rare',
        'black star': 'Rare',
        '1 silver star': 'Double Rare',
        '2 black stars': 'Double Rare',
        'double black star': 'Double Rare',
        '2 silver stars': 'Ultra Rare',
        'double silver star': 'Ultra Rare',
        '1 gold star': 'Illustration Rare',
        'gold star': 'Illustration Rare',
        'single gold star': 'Illustration Rare',
        '2 gold stars': 'Special Illustration Rare',
        'double gold star': 'Special Illustration Rare',
        'two gold stars': 'Special Illustration Rare',
        '3 gold stars': 'Hyper Rare',
        'triple gold star': 'Hyper Rare',
        'three gold stars': 'Hyper Rare',
        '1 pink star': 'ACE SPEC Rare',
        '2 white stars': 'Shiny Rare',
        'shiny star': 'Shiny Ultra Rare',
      },
      always_foil_rarities: [
        'Special Illustration Rare',
        'Illustration Rare',
        'Ultra Rare',
        'Hyper Rare',
        'Full Art',
        'Double Rare',
        'ACE SPEC Rare',
        'Shiny Ultra Rare',
        'Holo Rare',
      ],
      transcription_rules: [
        'Report exact rarity symbol shape, color, and count (e.g., "2 gold stars", "1 silver star", "black diamond").',
        'For WotC vintage cards, report first_edition_stamp, art_box_shadow ("shadow" | "no_shadow"), and exact copyright_years.',
      ],
    },
    magic_the_gathering: {
      key: 'magic_the_gathering',
      canonical_name: 'Magic: The Gathering',
      identifier_zones: [
        'Mid-right type line (expansion symbol + fill color)',
        'Bottom-left (3-4 letter set code, collector number, foil star vs non-foil dot, language)',
        'Bottom-right (Wizards of the Coast copyright year)',
      ],
      collector_number_format: 'NNNN or NNN/MMM (e.g., 0214, 145/281)',
      rarity_decoder: {
        'black': 'Common',
        'c': 'Common',
        'silver': 'Uncommon',
        'u': 'Uncommon',
        'gold': 'Rare',
        'r': 'Rare',
        'orange-red': 'Mythic Rare',
        'orange': 'Mythic Rare',
        'red-orange': 'Mythic Rare',
        'm': 'Mythic Rare',
        'purple': 'Special',
        's': 'Special',
      },
      always_foil_rarities: ['Mythic Foil Etched'],
      transcription_rules: [
        'Classify Universes Beyond crossovers as Magic: The Gathering.',
        'Check bottom-left dot (non-foil) vs star (foil) between set code and language.',
      ],
    },
    yugioh: {
      key: 'yugioh',
      canonical_name: 'Yu-Gi-Oh!',
      identifier_zones: [
        'Mid-right below artwork box (alphanumeric set code e.g. LOB-EN001)',
        'Bottom-left (8-digit passcode)',
        'Bottom-right (Konami / Kazuki Takahashi copyright)',
      ],
      collector_number_format: 'XXXX-LLNNN (e.g., LOB-EN001, BLCR-EN015)',
      rarity_decoder: {
        'plain title': 'Common',
        'silver lettering': 'Rare',
        'foil art only': 'Super Rare',
        'gold lettering + foil art': 'Ultra Rare',
        'diagonal sparkle + silver lettering': 'Secret Rare',
        '25th stamp + sparkle': 'Quarter Century Secret Rare',
        'textured border': 'Collector Rare',
      },
      always_foil_rarities: [
        'Super Rare',
        'Ultra Rare',
        'Secret Rare',
        'Quarter Century Secret Rare',
        'Collector Rare',
        'Ultimate Rare',
        'Starlight Rare',
      ],
      transcription_rules: [
        'Read the mid-right set code beneath the artwork box verbatim.',
        'Language tag is embedded in the set code (EN, JP, FR, DE, IT, SP, PT).',
      ],
    },
    one_piece: {
      key: 'one_piece',
      canonical_name: 'One Piece',
      identifier_zones: [
        'Bottom-right (card number e.g. OP05-119, rarity code C/UC/R/SR/SEC/L/SP, block icon)',
      ],
      collector_number_format: 'SET-NNN (e.g., OP05-119, ST01-001, EB01-012)',
      rarity_decoder: {
        'c': 'Common',
        'uc': 'Uncommon',
        'r': 'Rare',
        'sr': 'Super Rare',
        'sec': 'Secret Rare',
        'l': 'Leader',
        'sp': 'Special Rare',
        'p': 'Promo',
      },
      always_foil_rarities: ['Super Rare', 'Secret Rare', 'Special Rare', 'Leader', 'Manga Rare'],
      transcription_rules: [
        'Note any star (*) printed above/beside the rarity code (indicates Parallel / Alt Art).',
      ],
    },
    disney_lorcana: {
      key: 'disney_lorcana',
      canonical_name: 'Disney Lorcana',
      identifier_zones: [
        'Bottom-left (collector number XXX/204 · language · set number)',
        'Bottom-center (rarity icon shape)',
        'Bottom-right (Disney / Ravensburger copyright)',
      ],
      collector_number_format: 'NNN/MMM (e.g., 207/204, 042/204)',
      rarity_decoder: {
        'circle': 'Common',
        'open book': 'Uncommon',
        'triangle': 'Rare',
        'diamond': 'Super Rare',
        'pentagon': 'Legendary',
        'hexagon': 'Enchanted',
        'rainbow hexagon': 'Enchanted',
      },
      always_foil_rarities: ['Enchanted'],
      transcription_rules: [
        'Report exact bottom-center geometric icon shape (circle, open book, triangle, diamond, pentagon, hexagon).',
      ],
    },
    riftbound: {
      key: 'riftbound',
      canonical_name: 'Riftbound',
      identifier_zones: [
        'Bottom-left / Bottom-center (set code + collector number + rarity gem)',
      ],
      collector_number_format: 'SET-NNN or NNN/MMM',
      rarity_decoder: {
        'grey_circle': 'Common',
        'green_diamond': 'Uncommon',
        'blue_triangle': 'Rare',
        'gold_or_orange_pentagon_gem': 'Epic',
        'orange pentagon': 'Epic',
        'gold pentagon': 'Epic',
        'showcase_star': 'Showcase',
        'overnumbered': 'Overnumbered',
      },
      always_foil_rarities: ['Epic', 'Showcase', 'Overnumbered', 'Alternate Art'],
      transcription_rules: [
        'Report the exact bottom rarity gem color and shape (e.g., "gold_or_orange_pentagon_gem").',
      ],
    },
    flesh_and_blood: {
      key: 'flesh_and_blood',
      canonical_name: 'Flesh and Blood',
      identifier_zones: ['Bottom-left / Bottom-center (SETNNN + rarity circle letter C/R/S/M/L/F/V)'],
      collector_number_format: 'SETNNN (e.g., WTR001, HVY101)',
      rarity_decoder: {
        'c': 'Common',
        'r': 'Rare',
        's': 'Super Rare',
        'm': 'Majestic',
        'l': 'Legendary',
        'f': 'Fabled',
        'v': 'Marvel',
        'p': 'Promo',
      },
      always_foil_rarities: ['Fabled', 'Marvel'],
      transcription_rules: ['Read the 3-letter set + 3-digit collector number and single-letter rarity code.'],
    },
    digimon: {
      key: 'digimon',
      canonical_name: 'Digimon',
      identifier_zones: ['Bottom-right / Mid-right (BT/EX/ST code + rarity C/U/R/SR/SEC/P)'],
      collector_number_format: 'BTNN-NNN or EXNN-NNN (e.g., BT14-001)',
      rarity_decoder: {
        'c': 'Common',
        'u': 'Uncommon',
        'r': 'Rare',
        'sr': 'Super Rare',
        'sec': 'Secret Rare',
        'p': 'Promo',
      },
      always_foil_rarities: ['Super Rare', 'Secret Rare'],
      transcription_rules: ['Ignore Digimon Level (Lv.) and DP values when reading collector numbers.'],
    },
    dragon_ball_super: {
      key: 'dragon_ball_super',
      canonical_name: 'Dragon Ball Super',
      identifier_zones: ['Bottom-right (BT/FB/SD card code + rarity C/UC/R/SR/SPR/SCR)'],
      collector_number_format: 'BTNN-NNN or FBNN-NNN',
      rarity_decoder: {
        'c': 'Common',
        'uc': 'Uncommon',
        'r': 'Rare',
        'sr': 'Super Rare',
        'spr': 'Special Rare',
        'scr': 'Secret Rare',
      },
      always_foil_rarities: ['Super Rare', 'Special Rare', 'Secret Rare', 'God Rare'],
      transcription_rules: ['Ignore Power and Combo Power (CP) numbers.'],
    },
    star_wars_unlimited: {
      key: 'star_wars_unlimited',
      canonical_name: 'Star Wars: Unlimited',
      identifier_zones: ['Bottom strip (3-letter set code, NNN/MMM, rarity C/U/R/L/S)'],
      collector_number_format: 'SET NNN/MMM (e.g., SOR 014/252)',
      rarity_decoder: {
        'c': 'Common',
        'u': 'Uncommon',
        'r': 'Rare',
        'l': 'Legendary',
        's': 'Special',
      },
      always_foil_rarities: ['Showcase'],
      transcription_rules: ['Ignore Cost, Power, and HP values.'],
    },
    naruto: {
      key: 'naruto',
      canonical_name: 'Naruto',
      identifier_zones: ['Bottom strip (card code e.g. N-001 and rarity dot/star)'],
      collector_number_format: 'N-NNN or PR-NNN',
      rarity_decoder: {
        'c': 'Common',
        'u': 'Uncommon',
        'r': 'Rare',
        'sr': 'Super Rare',
      },
      always_foil_rarities: ['Super Rare'],
      transcription_rules: ['Read bottom collector code verbatim without ATK/DEF stats.'],
    },
    sports: {
      key: 'sports',
      canonical_name: 'Sports Cards',
      identifier_zones: [
        'Front (player, team, brand/subset, RC badge, autograph/parallel cue)',
        'Back (printed card number, copyright year, serial number e.g. 12/99)',
      ],
      collector_number_format: 'Alphanumeric or #NNN (nullable on front-only)',
      rarity_decoder: {
        'prizm': 'Prizm',
        'refractor': 'Refractor',
        'holo': 'Holo',
        'chrome': 'Chrome',
      },
      always_foil_rarities: ['Prizm', 'Refractor', 'Holo'],
      transcription_rules: [
        'Never confuse jersey numbers with the printed card number.',
        'Return null for back-only fields when only the front is visible.',
      ],
    },
    union_arena: {
      key: 'union_arena',
      canonical_name: 'Union Arena',
      identifier_zones: [
        'Bottom-left corner (full set/IP code e.g. UE01BT/BLC-1-085, UE##ST/..., UP##BT/..., rarity letter, and exact star count)',
        'Art/signature area (foil signatures and serial numbers e.g. 01/50)',
      ],
      collector_number_format: 'UE##BT/XXX-#-###, UE##ST/XXX-#-###, or UP##BT/XXX-#-###',
      rarity_decoder: {
        'c': 'Common',
        'c★': 'C★',
        'u': 'Uncommon',
        'u★': 'U★',
        'r': 'Rare',
        'r★': 'R★',
        'r★★': 'R★★',
        'sr': 'Super Rare',
        'sr★': 'SR★',
        'sr★★': 'SR★★',
        'sr★★★': 'SR★★★',
        'pcc': 'PcC',
        'pcr': 'PcR',
        'pcsr': 'PcSR',
        'pcsr★★★': 'PcSR★★★',
        'ap': 'AP',
        'ap★': 'AP★',
      },
      always_foil_rarities: ['Super Rare', 'SR★', 'SR★★', 'SR★★★', 'PcSR', 'PcSR★★★', 'AP', 'AP★'],
      transcription_rules: [
        'Preserve the full Union Arena code including slashes and hyphens (e.g. UE01BT/BLC-1-085).',
        'Explicitly count stars next to rarity (0, 1=★, 2=★★, 3=★★★, e.g. SR, SR★, SR★★, SR★★★, PcSR★★★, AP★).',
        'Flag foil signatures and serial numbers (e.g. 01/50) as variant cues. Never misclassify as Weiß Schwarz or Naruto.',
      ],
    },
    gundam_card_game: {
      key: 'gundam_card_game',
      canonical_name: 'Gundam Card Game',
      identifier_zones: [
        'Top-right corner (card code GD##-###, ST##-###, EB##-###, EXBP-###, EXB-###, EXR-###, rarity, +/++, and β Edition Beta symbol)',
        'Top card title bar (UNIT, PILOT, COMMAND, BASE, RESOURCE)',
      ],
      collector_number_format: 'GD##-###, ST##-###, EB##-###, EXBP-###, EXB-###, or EXR-###',
      rarity_decoder: {
        'c': 'Common',
        'c+': 'C+',
        'u': 'Uncommon',
        'u+': 'U+',
        'r': 'Rare',
        'r+': 'R+',
        'lr': 'LR',
        'lr+': 'LR+',
        'lr++': 'LR++',
        'sp': 'SP',
        'p': 'Promo',
      },
      always_foil_rarities: ['LR', 'LR+', 'LR++', 'C+', 'U+', 'R+', 'SP'],
      transcription_rules: [
        'Distinguish Gundam Card Game (top-right GD##-###, ST##-###, EB##-###, EXBP-###) from One Piece (OP##-### bottom-right) and Digimon (BT##-### bottom-right).',
        'Inspect closely for + or ++ next to rarity (C+, U+, R+, LR+, LR++) and report the β symbol as Edition Beta.',
      ],
    },
    grand_archive: {
      key: 'grand_archive',
      canonical_name: 'Grand Archive',
      identifier_zones: [
        'Bottom-left metadata strip (3-letter set code, 1st vs Alter edition mark, card number, colored rarity badge)',
        'Full art frame (over-frame art, gold artist signature for CSR/CPR, engraved serial number for CUR e.g. 1/70)',
      ],
      collector_number_format: 'SET ### or SET-###',
      rarity_decoder: {
        'c': 'Common',
        'u': 'Uncommon',
        'r': 'Rare',
        'sr': 'Super Rare',
        'ur': 'Ultra Rare',
        'csr': 'CSR',
        'cur': 'CUR',
        'cpr': 'CPR',
        'a-csr': 'A-CSR',
        'b-csr': 'B-CSR',
        'pr': 'Promo',
      },
      always_foil_rarities: ['CSR', 'CUR', 'CPR', 'A-CSR', 'B-CSR'],
      transcription_rules: [
        'Detect over-frame art + gold artist signature (CSR, CPR) or engraved serial number (CUR e.g. 1/70).',
        'Extract 1st Edition vs Alter Edition whenever visible, and detect Foil vs Normal finish independently of rarity.',
      ],
    },
    final_fantasy_tcg: {
      key: 'final_fantasy_tcg',
      canonical_name: 'Final Fantasy TCG',
      identifier_zones: [
        'Bottom-center code strip (exact fused Opus-number-rarity code e.g. 22-045L, 1-001H, PR-001)',
        'Top card name bar & border area (check borderless Full Art behind floating text and Foil vs Normal)',
      ],
      collector_number_format: 'Opus-Number+RarityLetter (e.g. 22-045L, 1-001H, PR-001)',
      rarity_decoder: {
        'c': 'Common',
        'r': 'Rare',
        'h': 'Hero',
        'l': 'Legend',
        's': 'Starter',
        'b': 'Boss',
        'pr': 'Promo',
      },
      always_foil_rarities: [],
      transcription_rules: [
        'Read the exact fused code at bottom-center (22-045L, 1-001H, PR-001) as collectorNumber and map trailing letter (C/R/H/L/S/B/PR).',
        'Explicitly check whether artwork is borderless behind floating text (Full Art) and whether surface is Foil vs Normal.',
      ],
    },
  },
};

export function resolveCheatSheetGameKey(
  game: string | null | undefined,
): CheatSheetGameKey | null {
  const g = (game ?? '').trim().toLowerCase().replace(/é/g, 'e');
  if (!g) return null;
  if (g.includes('pokemon')) return 'pokemon';
  if (g.includes('magic') || g === 'mtg') return 'magic_the_gathering';
  if (g.includes('yu-gi-oh') || g.includes('yugioh')) return 'yugioh';
  if (g.includes('one piece')) return 'one_piece';
  if (g.includes('lorcana')) return 'disney_lorcana';
  if (g.includes('riftbound')) return 'riftbound';
  if (g.includes('flesh and blood') || g === 'fab') return 'flesh_and_blood';
  if (g.includes('digimon')) return 'digimon';
  if (g.includes('dragon ball')) return 'dragon_ball_super';
  if (g.includes('star wars') || g === 'swu') return 'star_wars_unlimited';
  if (g.includes('union arena')) return 'union_arena';
  if (g.includes('gundam')) return 'gundam_card_game';
  if (g.includes('grand archive')) return 'grand_archive';
  if (g.includes('final fantasy') || g === 'fftcg') return 'final_fantasy_tcg';
  if (g.includes('naruto')) return 'naruto';
  if (g.includes('sport')) return 'sports';
  return null;
}

/**
 * Builds a lean prompt section containing ONLY `global_rules` and the single
 * detected game's cheat-sheet entry so Gemini token costs stay low.
 */
export function buildGameCheatSheetPromptSection(
  game: string | null | undefined,
): string {
  const key = resolveCheatSheetGameKey(game);
  const lines: string[] = [
    'GLOBAL TRANSCRIPTION RULES:',
    ...CARD_IDENTIFIERS_CHEAT_SHEET.global_rules.rules.map((r) => `- ${r}`),
  ];

  if (!key) {
    return lines.join('\n');
  }

  const spec = CARD_IDENTIFIERS_CHEAT_SHEET.games[key];
  lines.push(
    '',
    `GAME IDENTIFIER GUIDE (${spec.canonical_name}):`,
    `- Identifier zones: ${spec.identifier_zones.join('; ')}`,
    `- Collector number format: ${spec.collector_number_format}`,
    ...spec.transcription_rules.map((r) => `- ${r}`),
  );
  if (spec.era_zones?.length) {
    lines.push('- Era-based set symbol zones:');
    for (const era of spec.era_zones) {
      lines.push(`  * ${era.era}: ${era.set_symbol_location} (${era.notes})`);
    }
  }
  if (spec.reprint_tie_breakers?.length) {
    lines.push(`- Classic reprint tie-breakers: ${spec.reprint_tie_breakers.join(', ')}`);
  }

  return lines.join('\n');
}
