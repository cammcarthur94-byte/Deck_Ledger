import {optimizeListingTitle} from '@/src/lib/marketplaces/titleOptimizer';
import type {LotPricingMode} from '@/src/types/domain';

export interface LotTitleComponent {
  cardName?: string | null;
  title?: string | null;
  setName?: string | null;
  condition?: string | null;
  finish?: string | null;
  quantity?: number;
  marketPrice?: number | null;
  unitMarketPrice?: number | null;
}

export interface LotTitleInput {
  title?: string | null;
  game?: string | null;
  category?: string | null;
  setName?: string | null;
  conditionSummary?: string | null;
  lot_card_count?: number | null;
  lotCardCount?: number | null;
  pricingMode?: LotPricingMode | null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function displayGame(raw: string | null | undefined): string {
  const game = (raw ?? '').trim();
  if (!game) return 'TCG';
  if (game.toLowerCase() === 'pokémon' || game.toLowerCase() === 'pokemon') return 'Pokemon';
  return game;
}

function titleCaseCondition(summary: string): string {
  return summary
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\b(nm|lp|mp|hp|dmg)\b/gi, (m) => m.toUpperCase());
}

function finishPhrase(components: LotTitleComponent[]): string {
  const values = components.map((c) => (c.finish ?? '').toLowerCase());
  const hasHolo = values.some((v) => /holo|foil|etched|reverse/.test(v));
  if (!hasHolo) return '';
  const allHolo = values.length > 0 && values.every((v) => /holo|foil|etched|reverse/.test(v));
  return allHolo ? 'Holo' : 'Holo/Mixed';
}

function conditionPhrase(lot: LotTitleInput, components: LotTitleComponent[]): string {
  const explicit = (lot.conditionSummary ?? '').trim();
  if (explicit) return titleCaseCondition(explicit);
  const counts = new Map<string, number>();
  for (const component of components) {
    const cond = (component.condition ?? 'NM').trim().toUpperCase() || 'NM';
    counts.set(cond, (counts.get(cond) ?? 0) + (component.quantity ?? 1));
  }
  const ordered = ['NM', 'LP', 'MP', 'HP', 'DMG'].filter((c) => counts.has(c));
  if (ordered.length === 0) return 'NM';
  if (ordered.length === 1) return ordered[0];
  return `${ordered[0]}/${ordered[1]}`;
}

function componentValue(component: LotTitleComponent): number {
  return component.marketPrice ?? component.unitMarketPrice ?? 0;
}

function componentName(component: LotTitleComponent): string {
  return (component.cardName ?? component.title ?? '').trim() || 'Card';
}

function totalCardCount(lot: LotTitleInput, components: LotTitleComponent[]): number {
  const explicit = lot.lot_card_count ?? lot.lotCardCount;
  if (typeof explicit === 'number' && explicit > 0) return Math.floor(explicit);
  return components.reduce((sum, c) => sum + Math.max(1, Math.floor(c.quantity ?? 1)), 0);
}

/**
 * Builds a marketplace-ready lot title and enforces the max length through
 * DeckLedger's whole-word title optimizer.
 */
export function buildLotTitle(
  lot: LotTitleInput,
  components: LotTitleComponent[],
  maxLength = 80,
): string {
  const max = Math.max(12, Math.floor(maxLength));
  const count = Math.max(1, totalCardCount(lot, components));
  const game = displayGame(lot.game ?? lot.category);
  const setName = (lot.setName ?? components.find((c) => c.setName?.trim())?.setName ?? '').trim();
  const finish = finishPhrase(components);
  const condition = conditionPhrase(lot, components);
  const sorted = [...components].sort((a, b) => componentValue(b) - componentValue(a));
  const top = sorted[0] ? componentName(sorted[0]) : '';
  const remaining = Math.max(0, count - (sorted[0]?.quantity ?? 1));
  const prefix = [`${count}x ${game}`, setName, finish, 'Lot', condition]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const topClause = top ? `— ${top}` : '';
  const moreClause = remaining > 0 ? `+ ${remaining} More` : '';
  const explicitTitle = lot.title?.trim() ?? '';
  const raw = explicitTitle || [prefix, topClause, moreClause].filter(Boolean).join(' ').trim();

  // Keep generated titles readable with em-dash and plus separators, while
  // explicit titles still use the shared priority/word-deduping optimizer.
  const optimized = explicitTitle
    ? optimizeListingTitle(
        {
          cardName: raw,
          game,
          setName: setName || undefined,
          condition,
          finish: finish || undefined,
        },
        {maxLength: max},
      ).title.trim()
    : raw;

  const candidate = (optimized || raw).replace(/\s+/g, ' ').trim();
  if (candidate.length <= max) return candidate;

  // Whole-word fallback: never cut a word in half.
  const words = candidate.split(/\s+/);
  const kept: string[] = [];
  for (const word of words) {
    const next = [...kept, word].join(' ');
    if (next.length > max) break;
    kept.push(word);
  }
  const result = kept
    .join(' ')
    .replace(/[\s\-—–|/,;:+·]+$/g, '')
    .trim();
  if (result) return result;
  return candidate.slice(0, max).trim();
}

export interface LotDescriptionComponent extends LotTitleComponent {
  quantity?: number;
  setName?: string | null;
  condition?: string | null;
}

export function buildLotDescriptionHtml(
  lot: LotTitleInput & {notes?: string | null},
  components: LotDescriptionComponent[],
): string {
  const count = Math.max(1, totalCardCount(lot, components));
  const title = (lot.title ?? '').trim() || buildLotTitle(lot, components);
  const games = Array.from(
    new Set(components.map((c) => displayGame(lot.game ?? lot.category)).filter(Boolean)),
  );
  const setNames = Array.from(
    new Set(
      components
        .map((c) => (c.setName ?? '').trim())
        .filter((value): value is string => value.length > 0),
    ),
  );
  const conditionCounts = new Map<string, number>();
  for (const component of components) {
    const cond = (component.condition ?? 'NM').trim().toUpperCase() || 'NM';
    conditionCounts.set(cond, (conditionCounts.get(cond) ?? 0) + (component.quantity ?? 1));
  }
  const conditionBreakdown = Array.from(conditionCounts.entries())
    .map(([cond, qty]) => `${cond}: ${qty}`)
    .join(', ');

  const aggregated = new Map<string, {name: string; setName: string; condition: string; quantity: number; value: number}>();
  for (const component of components) {
    const name = componentName(component);
    const setName = (component.setName ?? '').trim();
    const condition = (component.condition ?? 'NM').trim().toUpperCase() || 'NM';
    const key = `${name}|${setName}|${condition}`;
    const existing = aggregated.get(key);
    const quantity = Math.max(1, Math.floor(component.quantity ?? 1));
    const value = componentValue(component);
    if (existing) {
      existing.quantity += quantity;
      existing.value = Math.max(existing.value, value);
    } else {
      aggregated.set(key, {name, setName, condition, quantity, value});
    }
  }
  const uniqueRows = Array.from(aggregated.values());
  const totalUniqueCards = uniqueRows.reduce((sum, row) => sum + row.quantity, 0);
  let manifestRows = uniqueRows;
  let additionalCards = 0;
  if (uniqueRows.length > 50) {
    manifestRows = [...uniqueRows].sort((a, b) => b.value - a.value).slice(0, 15);
    additionalCards = uniqueRows
      .slice()
      .sort((a, b) => b.value - a.value)
      .slice(15)
      .reduce((sum, row) => sum + row.quantity, 0);
  }

  const summaryParts = [
    `${count} cards`,
    games.length > 0 ? games.join(' / ') : '',
    setNames.length > 0 ? setNames.join(' / ') : '',
    conditionBreakdown ? `Conditions: ${conditionBreakdown}` : '',
  ].filter(Boolean);

  const listItems = manifestRows
    .map((row) => {
      const meta = [row.setName, row.condition].filter(Boolean).join(', ');
      const price = row.value > 0 ? ` — $${row.value.toFixed(2)}` : '';
      return `<li>${row.quantity}x ${escapeHtml(row.name)}${meta ? ` (${escapeHtml(meta)})` : ''}${price}</li>`;
    })
    .join('');

  const additionalLine = additionalCards > 0 ? `<p>+ ${additionalCards} additional cards</p>` : '';

  return [
    `<h3>${escapeHtml(title)}</h3>`,
    `<p>${escapeHtml(summaryParts.join(' · '))}</p>`,
    ...(lot.notes?.trim() ? `<p>${escapeHtml(lot.notes.trim())}</p>` : []),
    `<h4>Manifest (${totalUniqueCards} cards)</h4>`,
    `<ul>${listItems}</ul>`,
    additionalLine,
  ]
    .filter(Boolean)
    .join('\n');
}
