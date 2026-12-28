import {
  detectUnionArenaLanguageFromPrefix,
  isUnionArenaGame,
} from '@/src/lib/scanning/unionarenaReferences';

export const CANONICAL_CARD_LANGUAGES = [
  'EN',
  'JP',
  'KR',
  'ZH-CN',
  'ZH-TW',
  'FR',
  'DE',
  'ES',
  'IT',
  'PT',
  'OTHER',
  'UNKNOWN',
] as const;

export type CardLanguageCode = (typeof CANONICAL_CARD_LANGUAGES)[number];

export const QUICK_PICK_CARD_LANGUAGES: readonly CardLanguageCode[] = [
  'EN',
  'JP',
  'FR',
  'DE',
  'ES',
  'KR',
];

export const CARD_LANGUAGE_LABELS: Record<CardLanguageCode, string> = {
  EN: 'English',
  JP: 'Japanese',
  KR: 'Korean',
  'ZH-CN': 'Chinese (Simplified)',
  'ZH-TW': 'Chinese (Traditional)',
  FR: 'French',
  DE: 'German',
  ES: 'Spanish',
  IT: 'Italian',
  PT: 'Portuguese',
  OTHER: 'Other',
  UNKNOWN: 'Unknown',
};

export const CARD_LANGUAGE_BADGES: Record<CardLanguageCode, string> = {
  EN: 'EN',
  JP: 'JP',
  KR: 'KR',
  'ZH-CN': 'ZH-CN',
  'ZH-TW': 'ZH-TW',
  FR: 'FR',
  DE: 'DE',
  ES: 'ES',
  IT: 'IT',
  PT: 'PT',
  OTHER: 'OTHER',
  UNKNOWN: '?',
};

const LANGUAGE_SYNONYMS: Record<string, CardLanguageCode> = {
  en: 'EN',
  eng: 'EN',
  english: 'EN',
  us: 'EN',
  uk: 'EN',
  jp: 'JP',
  jpn: 'JP',
  ja: 'JP',
  japanese: 'JP',
  nihongo: 'JP',
  kr: 'KR',
  kor: 'KR',
  ko: 'KR',
  korean: 'KR',
  'zh-cn': 'ZH-CN',
  zh_cn: 'ZH-CN',
  zhcn: 'ZH-CN',
  chs: 'ZH-CN',
  'simplified chinese': 'ZH-CN',
  'chinese (simplified)': 'ZH-CN',
  'chinese simplified': 'ZH-CN',
  'zh-tw': 'ZH-TW',
  zh_tw: 'ZH-TW',
  zhtw: 'ZH-TW',
  cht: 'ZH-TW',
  zh: 'ZH-TW',
  'traditional chinese': 'ZH-TW',
  'chinese (traditional)': 'ZH-TW',
  'chinese traditional': 'ZH-TW',
  chinese: 'ZH-TW',
  fr: 'FR',
  fra: 'FR',
  fre: 'FR',
  french: 'FR',
  francais: 'FR',
  français: 'FR',
  de: 'DE',
  deu: 'DE',
  ger: 'DE',
  german: 'DE',
  deutsch: 'DE',
  es: 'ES',
  spa: 'ES',
  esp: 'ES',
  spanish: 'ES',
  espanol: 'ES',
  español: 'ES',
  it: 'IT',
  ita: 'IT',
  italian: 'IT',
  italiano: 'IT',
  pt: 'PT',
  por: 'PT',
  ptg: 'PT',
  'pt-br': 'PT',
  portuguese: 'PT',
  portugues: 'PT',
  português: 'PT',
  other: 'OTHER',
  unknown: 'UNKNOWN',
  unclear: 'UNKNOWN',
  unreadable: 'UNKNOWN',
  illegible: 'UNKNOWN',
  none: 'UNKNOWN',
  'n/a': 'UNKNOWN',
  na: 'UNKNOWN',
  '?': 'UNKNOWN',
};

/**
 * Normalizes raw card language strings or model outputs into a canonical code.
 * Unreadable, empty, or unrecognized values return 'UNKNOWN' rather than defaulting to 'EN'.
 */
export function normalizeLanguage(raw: string | null | undefined): CardLanguageCode {
  if (!raw) {
    return 'UNKNOWN';
  }
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) {
    return 'UNKNOWN';
  }
  if (cleaned in LANGUAGE_SYNONYMS) {
    return LANGUAGE_SYNONYMS[cleaned];
  }
  const upper = cleaned.toUpperCase();
  if ((CANONICAL_CARD_LANGUAGES as readonly string[]).includes(upper)) {
    return upper as CardLanguageCode;
  }
  if (cleaned.includes('simplified') && cleaned.includes('chinese')) {
    return 'ZH-CN';
  }
  if (cleaned.includes('traditional') && cleaned.includes('chinese')) {
    return 'ZH-TW';
  }
  if (cleaned.includes('japan')) {
    return 'JP';
  }
  if (cleaned.includes('korea')) {
    return 'KR';
  }
  if (cleaned.includes('english')) {
    return 'EN';
  }
  if (cleaned.includes('french') || cleaned.includes('fran')) {
    return 'FR';
  }
  if (cleaned.includes('german') || cleaned.includes('deutsch')) {
    return 'DE';
  }
  if (cleaned.includes('spanish') || cleaned.includes('espa')) {
    return 'ES';
  }
  if (cleaned.includes('italian')) {
    return 'IT';
  }
  if (cleaned.includes('portugu')) {
    return 'PT';
  }
  return 'UNKNOWN';
}

export function getLanguageLabel(code: string | null | undefined): string {
  const canonical = normalizeLanguage(code);
  return CARD_LANGUAGE_LABELS[canonical];
}

export function getLanguageShortBadge(code: string | null | undefined): string {
  const canonical = normalizeLanguage(code);
  return CARD_LANGUAGE_BADGES[canonical];
}

export function isLanguageUncertain(
  language: string | null | undefined,
  languageConfidence?: number | null,
): boolean {
  const canonical = normalizeLanguage(language);
  if (canonical === 'UNKNOWN') {
    return true;
  }
  if (typeof languageConfidence === 'number' && Number.isFinite(languageConfidence)) {
    const pct = languageConfidence <= 1 ? languageConfidence * 100 : languageConfidence;
    return pct < 80;
  }
  return false;
}

export const CARD_LANGUAGE_OPTIONS = CANONICAL_CARD_LANGUAGES.map((code) => ({
  value: code,
  label: code === 'UNKNOWN' ? 'Unknown' : `${code} · ${CARD_LANGUAGE_LABELS[code]}`,
}));

export function resolveCardLanguageWithGameHints(params: {
  game?: string | null;
  language?: string | null;
  setCode?: string | null;
  collectorNumber?: string | null;
}): CardLanguageCode {
  if (isUnionArenaGame(params.game)) {
    const fromPrefix =
      detectUnionArenaLanguageFromPrefix(params.setCode) ??
      detectUnionArenaLanguageFromPrefix(params.collectorNumber);
    if (fromPrefix) {
      return fromPrefix;
    }
  }
  return normalizeLanguage(params.language);
}
