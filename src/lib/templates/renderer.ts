import {optimizeListingTitle} from '@/src/lib/marketplaces/titleOptimizer';
import {DEFAULT_MAX_TITLE_LENGTH} from '@/src/lib/templates/defaults';
import type {InventoryItem, ListingTemplate} from '@/src/types/domain';

export const LISTING_MERGE_TOKENS = [
  '{{card_name}}',
  '{{game}}',
  '{{set_name}}',
  '{{set_code}}',
  '{{collector_number}}',
  '{{rarity}}',
  '{{finish}}',
  '{{condition}}',
  '{{condition_mapped}}',
  '{{language}}',
  '{{year}}',
  '{{sku}}',
  '{{location_code}}',
  '{{notes}}',
] as const;

export interface TemplateCardInput {
  cardName: string;
  game: string;
  setName?: string | null;
  setCode?: string | null;
  collectorNumber?: string | null;
  rarity?: string | null;
  finish?: string | null;
  condition?: string | null;
  grade?: string | null;
  gradingCompany?: string | null;
  gradeValue?: string | null;
  language?: string | null;
  year?: number | string | null;
  sku?: string | null;
  locationCode?: string | null;
  notes?: string | null;
}

export interface RenderedListingOutput {
  title: string;
  wasTruncated: boolean;
  description: string;
  tags: string[];
  condition: string;
  categoryConfig: Record<string, unknown>;
  shippingConfig: Record<string, unknown>;
  platformAttributes: Record<string, unknown>;
  warnings: string[];
}

export function inventoryItemToTemplateInput(item: InventoryItem): TemplateCardInput {
  const skuParts = item.sku.split('-');
  const inferredSetCode = skuParts.length >= 2 ? skuParts[1] : '';
  return {
    cardName: item.title,
    game: item.category,
    setName: item.set_name,
    setCode: inferredSetCode,
    collectorNumber: item.card_number,
    rarity: '',
    finish: item.finish,
    condition: item.condition,
    gradingCompany: item.grading_company ?? null,
    gradeValue: item.grade_value ?? null,
    language: 'English',
    year: '',
    sku: item.sku,
    locationCode: item.location_slot ?? '',
    notes: item.notes,
  };
}

export function resolveConditionMapping(
  rawCondition: string | null | undefined,
  mapping?: Record<string, string> | null,
): string {
  const base = (rawCondition ?? '').trim() || 'NM';
  if (!mapping) {
    return base;
  }
  const exact = mapping[base] ?? mapping[base.toUpperCase()];
  if (typeof exact === 'string' && exact.trim()) {
    return exact.trim();
  }
  return base;
}

function buildTokenValues(
  card: TemplateCardInput,
  conditionMapped: string,
): Record<string, string> {
  const cardName = (card.cardName ?? '').trim();
  const game = (card.game ?? '').trim();
  const setName = (card.setName ?? '').trim();
  const setCode = (card.setCode ?? '').trim();
  const collectorNumber = (card.collectorNumber ?? '').trim();
  const rarity = (card.rarity ?? '').trim();
  const finish = (card.finish ?? '').trim();
  const condition = (card.condition ?? '').trim() || 'NM';
  const language = (card.language ?? '').trim();
  const year = card.year !== null && card.year !== undefined ? String(card.year).trim() : '';
  const sku = (card.sku ?? '').trim();
  const locationCode = (card.locationCode ?? '').trim();
  const notes = (card.notes ?? '').trim();

  return {
    card_name: cardName,
    title: cardName,
    game,
    set_name: setName,
    set_code: setCode,
    collector_number: collectorNumber,
    card_number: collectorNumber,
    rarity,
    finish,
    condition,
    condition_mapped: conditionMapped,
    language,
    year,
    sku,
    location_code: locationCode,
    location_slot: locationCode,
    notes,
  };
}

export function cleanupRenderedString(raw: string): string {
  return raw
    .split(/\r?\n/)
    .map((line) =>
      line
        // Remove empty parentheses/brackets left behind by empty optional tokens
        .replace(/\(\s*\)/g, '')
        .replace(/\[\s*\]/g, '')
        // Remove orphan '#' markers when collector_number was empty
        .replace(/#(?=\s|$|[),|·—-])/g, '')
        // Collapse repeated horizontal spaces
        .replace(/[^\S\r\n]+/g, ' ')
        // Collapse repeated separators like " -  - ", " |  | ", " ·  · "
        .replace(/\s*([-—|·,])(?:\s*\1)+\s*/g, ' $1 ')
        // Remove space before commas/periods
        .replace(/\s+([,.;:!?])/g, '$1')
        // Strip dangling separators at line start/end
        .replace(/^[\s\-—|·,]+|[\s\-—|·,]+$/g, '')
        .trim(),
    )
    .filter((line) => line.length > 0)
    .join('\n');
}

function substituteTokens(templateStr: string, tokens: Record<string, string>): string {
  const replaced = templateStr.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    return tokens[key] ?? '';
  });
  return cleanupRenderedString(replaced);
}

export function truncateOnWordBoundary(
  text: string,
  maxLength: number,
): {text: string; wasTruncated: boolean} {
  const clean = text.trim();
  if (maxLength <= 0 || clean.length <= maxLength) {
    return {text: clean, wasTruncated: false};
  }
  const slice = clean.slice(0, maxLength);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(maxLength * 0.4) ? slice.slice(0, lastSpace) : slice;
  return {
    text: cut.replace(/[\s\-—|·,:]+$/g, '').trim(),
    wasTruncated: true,
  };
}

function renderObjectStrings(
  obj: Record<string, unknown> | undefined,
  tokens: Record<string, string>,
): Record<string, unknown> {
  if (!obj) {
    return {};
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (typeof val === 'string') {
      out[key] = substituteTokens(val, tokens);
    } else if (Array.isArray(val)) {
      out[key] = val.map((item) => (typeof item === 'string' ? substituteTokens(item, tokens) : item));
    } else if (val && typeof val === 'object') {
      out[key] = renderObjectStrings(val as Record<string, unknown>, tokens);
    } else {
      out[key] = val;
    }
  }
  return out;
}

export function renderListingTemplate(
  template: Pick<
    ListingTemplate,
    | 'platform'
    | 'title_template'
    | 'description_template'
    | 'tags_template'
    | 'category_config'
    | 'condition_mapping'
    | 'shipping_config'
    | 'platform_attributes'
    | 'max_title_length'
  >,
  card: TemplateCardInput,
): RenderedListingOutput {
  const warnings: string[] = [];
  const condition = resolveConditionMapping(card.condition, template.condition_mapping);
  const tokens = buildTokenValues(card, condition);

  const rawTitle = substituteTokens(template.title_template || '{{card_name}}', tokens);
  const maxLength =
    template.max_title_length > 0
      ? template.max_title_length
      : DEFAULT_MAX_TITLE_LENGTH[template.platform];
  let title: string;
  let wasTruncated: boolean;
  if (
    (template.platform === 'ebay' || maxLength <= 80) &&
    rawTitle.length > maxLength
  ) {
    const optimized = optimizeListingTitle(
      {
        cardName: card.cardName,
        cardNumber: card.collectorNumber,
        setName: card.setName,
        setCode: card.setCode,
        finish: card.finish,
        grade: card.grade,
        gradingCompany: card.gradingCompany,
        gradeValue: card.gradeValue,
        condition,
        game: card.game,
        rarity: card.rarity,
        year: card.year,
      },
      {maxLength},
    );
    title = optimized.title;
    wasTruncated = optimized.wasTruncated || rawTitle.length > title.length;
  } else {
    const truncated = truncateOnWordBoundary(rawTitle, maxLength);
    title = truncated.text;
    wasTruncated = truncated.wasTruncated;
  }

  if (wasTruncated) {
    warnings.push(
      `Title truncated from ${rawTitle.length} to ${title.length} characters (max ${maxLength} for ${template.platform}).`,
    );
  }

  const description = substituteTokens(template.description_template || '', tokens);

  const rawTags = substituteTokens(template.tags_template || '', tokens);
  const seenTags = new Set<string>();
  const tags = rawTags
    .split(',')
    .map((t) => t.trim())
    .filter((t) => {
      if (!t) {
        return false;
      }
      const lower = t.toLowerCase();
      if (seenTags.has(lower)) {
        return false;
      }
      seenTags.add(lower);
      return true;
    });

  return {
    title,
    wasTruncated,
    description,
    tags,
    condition,
    categoryConfig: renderObjectStrings(template.category_config, tokens),
    shippingConfig: renderObjectStrings(template.shipping_config, tokens),
    platformAttributes: renderObjectStrings(template.platform_attributes, tokens),
    warnings,
  };
}

const ALLOWED_HTML_TAGS = new Set([
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'ul',
  'ol',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'span',
  'div',
  'hr',
]);

export function sanitizeTemplateHtml(html: string): string {
  // Remove dangerous blocks and inline event attributes before stripping disallowed tags
  const strippedDangerous = html
    .replace(/<(script|style|iframe|object|embed|svg|math)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|svg|math)[^>]*\/?>/gi, '');

  return strippedDangerous.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (full, tagName: string) => {
    const lower = tagName.toLowerCase();
    if (!ALLOWED_HTML_TAGS.has(lower)) {
      return '';
    }
    const isClosing = full.startsWith('</');
    if (isClosing) {
      return `</${lower}>`;
    }
    if (lower === 'br' || lower === 'hr') {
      return `<${lower} />`;
    }
    return `<${lower}>`;
  });
}
