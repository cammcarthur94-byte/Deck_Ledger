import {useCallback, useEffect, useState} from 'react';

const STORAGE_PREFIX = 'deckledger_dismissed_alerts_';
const CHANGE_EVENT = 'deckledger:dismissed-alerts-changed';

function storageKey(orgId: string): string {
  return `${STORAGE_PREFIX}${orgId || 'default'}`;
}

export function getDismissedAlertIds(orgId: string): Set<string> {
  if (typeof window === 'undefined' || !orgId) {
    return new Set();
  }
  try {
    const raw = window.localStorage.getItem(storageKey(orgId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === 'string'));
    }
  } catch {
    // Ignore malformed storage
  }
  return new Set();
}

function writeDismissedAlertIds(orgId: string, ids: Set<string>): void {
  if (typeof window === 'undefined' || !orgId) {
    return;
  }
  try {
    window.localStorage.setItem(storageKey(orgId), JSON.stringify(Array.from(ids)));
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, {detail: {orgId}}));
  } catch {
    // Ignore storage quota errors
  }
}

export function dismissAlertIds(orgId: string, idsToDismiss: string[]): void {
  if (!orgId || idsToDismiss.length === 0) return;
  const next = getDismissedAlertIds(orgId);
  for (const id of idsToDismiss) {
    if (id) next.add(id);
  }
  writeDismissedAlertIds(orgId, next);
}

export function restoreDismissedAlerts(orgId: string): void {
  if (!orgId) return;
  writeDismissedAlertIds(orgId, new Set());
}

export function useDismissedAlerts(orgId: string) {
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() =>
    getDismissedAlertIds(orgId),
  );

  useEffect(() => {
    setDismissedIds(getDismissedAlertIds(orgId));
  }, [orgId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sync = () => setDismissedIds(getDismissedAlertIds(orgId));
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [orgId]);

  const dismissAlert = useCallback(
    (id: string) => {
      dismissAlertIds(orgId, [id]);
    },
    [orgId],
  );

  const dismissAlerts = useCallback(
    (ids: string[]) => {
      dismissAlertIds(orgId, ids);
    },
    [orgId],
  );

  const restoreAll = useCallback(() => {
    restoreDismissedAlerts(orgId);
  }, [orgId]);

  return {
    dismissedIds,
    dismissedCount: dismissedIds.size,
    dismissAlert,
    dismissAlerts,
    restoreAll,
  };
}
