import type {InventoryItem} from '@/src/types/domain';
import {sanitizeRarityValue} from '@/src/lib/scanning/decode-card-identifiers';

/**
 * Strips trailing collector numbers baked into card names, e.g.:
 *   "Kommo-o - 143/128" -> "Kommo-o"
 *   "Probopass – 096/088" -> "Probopass"
 */
export function stripTrailingCollectorNumber(name: string | null | undefined): string {
  return (name ?? '').replace(/\s*[-–]\s*\d+\/\d+\s*$/, '').trim();
}

/**
 * Strips leading `#` from collector numbers, e.g. "#024/128" -> "024/128".
 */
export function cleanCollectorNumber(num: string | null | undefined): string {
  return (num ?? '').trim().replace(/^#+/, '').trim();
}

/**
 * Strips trailing parenthetical set codes from set names when normalizing for catalog lookup,
 * e.g. "30th Celebration (30C)" -> "30th Celebration".
 */
export function stripTrailingSetCode(setName: string | null | undefined): string {
  return (setName ?? '').replace(/\s*\([^)]+\)\s*$/, '').trim();
}

/**
 * Reads the canonical card name from an InventoryItem, falling back cleanly
 * between `card_name` and `title`.
 */
export function getInventoryCardName(
  item: Pick<InventoryItem, 'card_name' | 'title'>,
): string {
  const raw = item.card_name?.trim() || item.title?.trim() || '';
  return stripTrailingCollectorNumber(raw) || raw;
}

/**
 * Reads the canonical collector number from an InventoryItem, falling back cleanly
 * between `collector_number` and `card_number`.
 */
export function getInventoryCollectorNumber(
  item: Pick<InventoryItem, 'collector_number' | 'card_number'>,
): string {
  const raw = item.collector_number?.trim() || item.card_number?.trim() || '';
  return cleanCollectorNumber(raw);
}

/**
 * Normalizes `card_name` / `title`, `collector_number` / `card_number`, `set_name`,
 * and `rarity` on an InventoryItem before persisting to Supabase or local store.
 */
export function normalizeInventoryItemForWrite<
  T extends Partial<InventoryItem> & Pick<InventoryItem, 'title' | 'card_number'>,
>(
  item: T,
): T & {
  card_name: string;
  title: string;
  collector_number: string;
  card_number: string;
} {
  const cleanedName =
    stripTrailingCollectorNumber(item.card_name ?? item.title) ||
    (item.card_name ?? item.title ?? '').trim();
  const cleanedNum = cleanCollectorNumber(item.collector_number ?? item.card_number);
  const cleanedRarity =
    item.rarity !== undefined ? sanitizeRarityValue(item.rarity) : undefined;

  return {
    ...item,
    card_name: cleanedName,
    title: cleanedName,
    collector_number: cleanedNum,
    card_number: cleanedNum,
    ...(cleanedRarity !== undefined ? {rarity: cleanedRarity} : {}),
  };
}
