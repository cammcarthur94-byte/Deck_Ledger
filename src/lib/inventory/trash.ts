import type {InventoryItem, ScanSession} from '@/src/types/domain';

export const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export function isWithinTrashWindow(
  deletedAt: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!deletedAt) {
    return false;
  }
  const ts = new Date(deletedAt).getTime();
  if (!Number.isFinite(ts)) {
    return false;
  }
  return nowMs - ts <= THIRTY_DAYS_MS;
}

export function filterActiveInventory(items: InventoryItem[]): InventoryItem[] {
  return items.filter((i) => !i.deleted_at);
}

export function filterTrashedInventory(
  items: InventoryItem[],
  nowMs: number = Date.now(),
): InventoryItem[] {
  return items.filter((i) => isWithinTrashWindow(i.deleted_at, nowMs));
}

export function softDeleteInventoryItem(
  item: InventoryItem,
  nowIso: string = new Date().toISOString(),
): InventoryItem {
  return {
    ...item,
    deleted_at: nowIso,
    updated_at: nowIso,
  };
}

export function restoreInventoryItem(
  item: InventoryItem,
  nowIso: string = new Date().toISOString(),
): InventoryItem {
  return {
    ...item,
    deleted_at: null,
    updated_at: nowIso,
  };
}

export function filterActiveScanSessions(sessions: ScanSession[]): ScanSession[] {
  return sessions.filter((s) => !s.deleted_at);
}

export function filterTrashedScanSessions(
  sessions: ScanSession[],
  nowMs: number = Date.now(),
): ScanSession[] {
  return sessions.filter((s) => isWithinTrashWindow(s.deleted_at, nowMs));
}

export function softDeleteScanSession(
  session: ScanSession,
  nowIso: string = new Date().toISOString(),
): ScanSession {
  return {
    ...session,
    is_active: false,
    deleted_at: nowIso,
    updated_at: nowIso,
  };
}

export function restoreScanSession(
  session: ScanSession,
  nowIso: string = new Date().toISOString(),
): ScanSession {
  return {
    ...session,
    deleted_at: null,
    updated_at: nowIso,
  };
}
