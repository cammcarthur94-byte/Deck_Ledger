export interface TitleOptimizerInput {
  cardName?: string | null;
  title?: string | null;
  cardNumber?: string | null;
  collectorNumber?: string | null;
  setName?: string | null;
  setCode?: string | null;
  finish?: string | null;
  grade?: string | null;
  gradingCompany?: string | null;
  gradeValue?: string | null;
  grading_company?: string | null;
  grade_value?: string | null;
  condition?: string | null;
  game?: string | null;
  category?: string | null;
  rarity?: string | null;
  year?: string | number | null;
}

export interface OptimizeListingTitleOptions {
  maxLength?: number;
}

export interface OptimizedListingTitle {
  title: string;
  wasTruncated: boolean;
  appliedTokens: string[];
}

const DEFAULT_MAX_LENGTH = 80;

const FINISH_LABELS: Record<string, string> = {
  holo: 'Holo',
  holographic: 'Holo',
  holofoil: 'Holo',
  foil: 'Foil',
  reverse_holo: 'Reverse Holo',
  'reverse holo': 'Reverse Holo',
  reverse: 'Reverse Holo',
  etched: 'Etched',
  etched_holo: 'Etched Holo',
  normal: '',
  regular: '',
  nonfoil: '',
  'non-foil': '',
  'non foil': '',
  unknown: '',
};

const CONDITION_LABELS: Record<string, string> = {
  nm: 'NM',
  'near mint': 'NM',
  lp: 'LP',
  'lightly played': 'LP',
  mp: 'MP',
  'moderately played': 'MP',
  hp: 'HP',
  'heavily played': 'HP',
  dmg: 'DMG',
  damaged: 'DMG',
};

function cleanText(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\S\r\n]+/g, ' ')
    .trim()
    .replace(/^[-—|/,;:.\s]+|[-—|/,;:.\s]+$/g, '')
    .trim();
}

function wordKey(word: string): string {
  return word
    .toLowerCase()
    .replace(/^[^a-z0-9#]+/g, '')
    .replace(/[^a-z0-9#]+$/g, '');
}

function normalizeFinish(raw: string | null | undefined): string {
  const key = cleanText(raw).toLowerCase();
  if (!key) return '';
  if (key in FINISH_LABELS) return FINISH_LABELS[key];
  if (key.includes('reverse')) return 'Reverse Holo';
  if (key.includes('etched')) return 'Etched';
  if (key.includes('holo') || key.includes('foil')) return 'Holo';
  if (key.includes('normal') || key.includes('regular') || key.includes('non')) return '';
  return cleanText(raw);
}

function normalizeCondition(raw: string | null | undefined): string {
  const key = cleanText(raw).toLowerCase();
  if (!key) return '';
  return CONDITION_LABELS[key] ?? key.toUpperCase();
}

function normalizeGame(raw: string | null | undefined): string {
  const clean = cleanText(raw);
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (lower.includes('pok')) return 'Pokemon';
  if (lower === 'mtg' || lower.includes('magic') || lower.includes('gathering')) return 'MTG';
  if (lower.includes('yu-gi-oh') || lower.includes('yugioh')) return 'Yu-Gi-Oh!';
  if (lower.includes('one piece')) return 'One Piece';
  if (lower.includes('digimon')) return 'Digimon';
  if (lower.includes('lorcana')) return 'Lorcana';
  if (lower.includes('flesh and blood')) return 'Flesh and Blood';
  if (lower.includes('dragon ball')) return 'Dragon Ball';
  if (lower.includes('union arena')) return 'Union Arena';
  if (lower.includes('gundam')) return 'Gundam';
  return clean;
}

function normalizeCardNumber(raw: string | null | undefined): string {
  const clean = cleanText(raw).replace(/^#+/, '');
  if (!clean) return '';
  return `#${clean}`;
}

function buildGradeLabel(input: TitleOptimizerInput): string {
  const direct = cleanText(input.grade);
  if (direct) return direct;
  const company = cleanText(
    input.gradingCompany ?? input.grading_company ?? undefined,
  );
  const value = cleanText(input.gradeValue ?? input.grade_value ?? undefined);
  if (company && value) {
    const companyUpper =
      company.toLowerCase() === 'psa'
        ? 'PSA'
        : company.toLowerCase() === 'bgs'
          ? 'BGS'
          : company.toLowerCase() === 'cgc'
            ? 'CGC'
            : company;
    return value.toLowerCase().startsWith(company.toLowerCase())
      ? value
      : `${companyUpper} ${value}`;
  }
  return company || value;
}

function splitWords(value: string): string[] {
  return cleanText(value).split(' ').filter(Boolean);
}

/**
 * Deterministic, word-boundary-safe listing title optimizer.
 * Uses priority-ordered tokens and never cuts a word in half.
 */
export function optimizeListingTitle(
  input: TitleOptimizerInput,
  options: OptimizeListingTitleOptions = {},
): OptimizedListingTitle {
  const maxLength =
    typeof options.maxLength === 'number' &&
    Number.isFinite(options.maxLength) &&
    options.maxLength > 0
      ? Math.floor(options.maxLength)
      : DEFAULT_MAX_LENGTH;

  const cardNameRaw = cleanText(input.cardName ?? input.title ?? '');
  const cardNameWords = splitWords(cardNameRaw);
  const cardNumberToken = normalizeCardNumber(
    input.cardNumber ?? input.collectorNumber ?? '',
  );
  const setCodeToken = cleanText(input.setCode);
  const setNameRaw = cleanText(input.setName);
  const finishToken = normalizeFinish(input.finish);
  const gradeToken = buildGradeLabel(input);
  const conditionToken = normalizeCondition(input.condition);
  const gameToken = normalizeGame(input.game ?? input.category ?? '');
  const rarityToken = cleanText(input.rarity);
  const yearToken = cleanText(input.year);

  const resultWords: string[] = [];
  const usedWords = new Set<string>();
  let wasTruncated = false;

  const currentText = () => resultWords.join(' ');

  const appendWords = (
    rawToken: string,
    reserveChars = 0,
  ): 'added' | 'duplicate' | 'overflow' => {
    const words = splitWords(rawToken);
    if (words.length === 0) return 'duplicate';
    const remainingWords = words.filter((word) => {
      const key = wordKey(word);
      return key.length > 0 && !usedWords.has(key);
    });
    if (remainingWords.length === 0) return 'duplicate';
    const token = remainingWords.join(' ');
    const base = currentText();
    const separator = base ? ' ' : '';
    const candidate = `${base}${separator}${token}`;
    if (candidate.length + (separator ? reserveChars : reserveChars) > maxLength) {
      return 'overflow';
    }
    resultWords.push(token);
    for (const word of token.split(' ')) {
      const key = wordKey(word);
      if (key) usedWords.add(key);
    }
    return 'added';
  };

  const appendOptional = (token: string) => {
    if (!token) return;
    const result = appendWords(token);
    if (result === 'overflow') wasTruncated = true;
  };

  // Priority 1: Card name + card number. Reserve room for the number first.
  const numberReserve =
    cardNumberToken && cardNumberToken.length + 1 < maxLength
      ? cardNumberToken.length + 1
      : 0;

  if (cardNameWords.length > 0) {
    for (let index = 0; index < cardNameWords.length; index += 1) {
      const word = cardNameWords[index];
      const status = appendWords(word, numberReserve);
      if (status === 'overflow') {
        wasTruncated = true;
        // Skip one oversized word and keep scanning later shorter words.
        continue;
      }
    }
  }

  if (cardNumberToken) {
    const numberStatus = appendWords(cardNumberToken);
    if (numberStatus === 'overflow') {
      wasTruncated = true;
    }
  }

  // Priority 2: Full set name, falling back to official set code if it does not fit.
  if (setNameRaw) {
    const setStatus = appendWords(setNameRaw);
    if (setStatus === 'overflow') {
      wasTruncated = true;
      if (setCodeToken) {
        const codeStatus = appendWords(setCodeToken);
        if (codeStatus === 'overflow') wasTruncated = true;
      }
    }
  } else if (setCodeToken) {
    appendOptional(setCodeToken);
  }

  // Priority 3: Finish + Grade.
  if (finishToken) appendOptional(finishToken);
  if (gradeToken) appendOptional(gradeToken);

  // Priority 4: Condition.
  if (conditionToken) appendOptional(conditionToken);

  // Priority 5: Game.
  if (gameToken) appendOptional(gameToken);

  // Priority 6: Rarity / Year if there is room.
  if (rarityToken) appendOptional(rarityToken);
  if (yearToken) appendOptional(yearToken);

  if (resultWords.length === 0) {
    for (const word of splitWords('Trading Card')) {
      if (appendWords(word) === 'overflow') {
        wasTruncated = true;
        continue;
      }
    }
  }

  let title = resultWords
    .join(' ')
    .replace(/\s+/g, ' ')
    .replace(/[\s\-—|/,;:.]+$/g, '')
    .trim();

  if (!title) {
    // Very small custom limits: use whole words first, then only hard-cut if even
    // the shortest fallback word cannot fit.
    const fallbackWords = ['Trading', 'Card'].filter((word) => word.length <= maxLength);
    title = fallbackWords.join(' ');
    if (!title) {
      title = 'Trading Card'.slice(0, maxLength).replace(/[\s\-—|/,;:.]+$/g, '').trim();
    }
  } else if (title.length > maxLength) {
    // Final safety net: drop whole trailing words only.
    const words = title.split(' ');
    while (words.length > 1 && words.join(' ').length > maxLength) {
      words.pop();
    }
    title = words.join(' ').replace(/[\s\-—|/,;:.]+$/g, '').trim();
    wasTruncated = true;
  }

  return {
    title,
    wasTruncated,
    appliedTokens: title ? title.split(' ') : [],
  };
}
