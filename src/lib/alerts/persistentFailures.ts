import {useCallback, useEffect, useState} from 'react';

export interface PersistentFailure {
  key: string;
  title: string;
  summary: string;
  details?: string;
  createdAt: string;
}

const STORAGE_KEY = 'deckledger_persistent_failures_v1';
const CHANGE_EVENT = 'deckledger:persistent-failures-changed';

function readFailures(): PersistentFailure[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PersistentFailure =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.key === 'string' &&
        typeof item.title === 'string' &&
        typeof item.summary === 'string',
    );
  } catch {
    return [];
  }
}

function writeFailures(failures: PersistentFailure[]): void {
  if (typeof window === 'undefined') return;
  try {
    if (failures.length === 0) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(failures.slice(0, 6)));
    }
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  } catch {
    // Ignore storage quota errors.
  }
}

export function recordPersistentFailure(
  failure: Omit<PersistentFailure, 'createdAt'> & {createdAt?: string},
): void {
  const next: PersistentFailure = {
    ...failure,
    createdAt: failure.createdAt ?? new Date().toISOString(),
  };
  const existing = readFailures().filter((item) => item.key !== next.key);
  writeFailures([next, ...existing]);
}

export function dismissPersistentFailure(key: string): void {
  writeFailures(readFailures().filter((item) => item.key !== key));
}

export function clearPersistentFailures(): void {
  writeFailures([]);
}

export function usePersistentFailures() {
  const [failures, setFailures] = useState<PersistentFailure[]>(() => readFailures());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sync = () => setFailures(readFailures());
    sync();
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const record = useCallback(
    (failure: Omit<PersistentFailure, 'createdAt'> & {createdAt?: string}) => {
      recordPersistentFailure(failure);
      setFailures(readFailures());
    },
    [],
  );

  const dismiss = useCallback((key: string) => {
    dismissPersistentFailure(key);
    setFailures(readFailures());
  }, []);

  return {failures, record, dismiss};
}
