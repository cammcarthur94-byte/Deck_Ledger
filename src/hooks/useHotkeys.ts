import {useCallback, useEffect, useRef, useState} from 'react';
import {FINISH_LABELS, type NormalizedFinish} from '@/src/lib/scanning/foil-detection';
import type {BuylistCondition} from '@/src/types/domain';

export const HOTKEYS_STORAGE_KEY = 'deckledger.hotkeysEnabled';
const HOTKEYS_CHANGE_EVENT = 'deckledger:hotkeys-enabled-change';

export const CONDITION_HOTKEY_MAP: Record<string, BuylistCondition> = {
  '1': 'NM',
  '2': 'LP',
  '3': 'MP',
  '4': 'HP',
  '5': 'DMG',
};

export const FINISH_HOTKEY_MAP: Record<string, NormalizedFinish> = {
  n: 'normal',
  h: 'holo',
  r: 'reverse_holo',
  e: 'etched',
};

const FINISH_SHORT_LABELS: Record<NormalizedFinish, string> = {
  normal: 'Normal',
  holo: 'Holo',
  reverse_holo: 'Reverse Holo',
  etched: 'Etched',
  unknown: 'Unknown',
};

export function getFinishShortLabel(finish: NormalizedFinish): string {
  return FINISH_SHORT_LABELS[finish] ?? FINISH_LABELS[finish] ?? finish;
}

export function readHotkeysEnabled(): boolean {
  if (typeof window === 'undefined') {
    return true;
  }
  try {
    const raw = window.localStorage.getItem(HOTKEYS_STORAGE_KEY);
    if (raw === null) {
      return true;
    }
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function writeHotkeysEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(HOTKEYS_STORAGE_KEY, enabled ? 'true' : 'false');
    window.dispatchEvent(
      new CustomEvent<boolean>(HOTKEYS_CHANGE_EVENT, {detail: enabled}),
    );
  } catch {
    // Ignore storage quota errors in restricted sandboxes
  }
}

export function useHotkeysEnabled(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabledState] = useState<boolean>(readHotkeysEnabled);

  useEffect(() => {
    const onCustom = (ev: Event) => {
      const custom = ev as CustomEvent<boolean>;
      if (typeof custom.detail === 'boolean') {
        setEnabledState(custom.detail);
      } else {
        setEnabledState(readHotkeysEnabled());
      }
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === HOTKEYS_STORAGE_KEY) {
        setEnabledState(readHotkeysEnabled());
      }
    };
    window.addEventListener(HOTKEYS_CHANGE_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(HOTKEYS_CHANGE_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setEnabled = useCallback((next: boolean) => {
    setEnabledState(next);
    writeHotkeysEnabled(next);
  }, []);

  return [enabled, setEnabled];
}

/**
 * Returns true if the event target is an editable field or inside an open text-entry modal.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') {
    return false;
  }
  const el = target as HTMLElement;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (el.isContentEditable) {
    return true;
  }
  if (typeof el.getAttribute === 'function') {
    const ce = el.getAttribute('contenteditable');
    if (ce !== null && ce.toLowerCase() !== 'false') {
      return true;
    }
  }
  if (typeof el.closest === 'function') {
    if (el.closest('[contenteditable="true"], [contenteditable=""]')) {
      return true;
    }
    if (el.closest('[data-text-entry-modal="true"]')) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true when Cmd, Ctrl, or Alt is held so browser shortcuts always work normally.
 */
export function hasBlockingModifier(event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey'>): boolean {
  return Boolean(event.ctrlKey || event.metaKey || event.altKey);
}

/**
 * Clamped row navigation helper:
 * - Empty list (totalCount <= 0) -> -1
 * - Single-row list (totalCount === 1) -> 0
 * - Clamps strictly to [0, totalCount - 1] (stops cleanly at first and last row).
 */
export function stepRowIndex(currentIndex: number, delta: number, totalCount: number): number {
  if (totalCount <= 0) {
    return -1;
  }
  if (totalCount === 1) {
    return 0;
  }
  if (currentIndex < 0 || currentIndex >= totalCount) {
    return delta >= 0 ? 0 : totalCount - 1;
  }
  const next = currentIndex + delta;
  if (next < 0) {
    return 0;
  }
  if (next >= totalCount) {
    return totalCount - 1;
  }
  return next;
}

export interface FinishGuardRow {
  allowedFinishes: NormalizedFinish[];
  finish: NormalizedFinish;
}

export interface FinishHotkeyValidationResult {
  allowed: boolean;
  finish: NormalizedFinish;
  label: string;
  errorMessage?: string;
}

/**
 * Validates a finish shortcut against the card's allowedFinishes without mutating the row.
 */
export function validateFinishHotkey(
  row: FinishGuardRow,
  finish: NormalizedFinish,
): FinishHotkeyValidationResult {
  const label = getFinishShortLabel(finish);
  if (!row.allowedFinishes.includes(finish)) {
    return {
      allowed: false,
      finish: row.finish,
      label,
      errorMessage: `${label} isn't available for this game.`,
    };
  }
  return {
    allowed: true,
    finish,
    label,
  };
}

export interface HotkeyBinding {
  /** Key match: lowercase single letter ('a'), special key ('arrowdown', 'enter', 'escape', '/', '?', '[', ']', '+', '-', '1'..'5') */
  key: string;
  /** Require Shift key (default false; ignored automatically for shifted punctuation like '?' and '+') */
  shift?: boolean;
  handler: (event: KeyboardEvent) => void;
}

export interface UseHotkeysOptions {
  enabled: boolean;
  /** True while a text-entry modal/dialog is open; blocks single-key shortcuts while still allowing Escape */
  textEntryModalOpen?: boolean;
  /** Always fires on Escape even when typing or when a modal is open; return true if handled */
  onEscape?: (event: KeyboardEvent) => boolean | void;
}

const SHIFT_IMPLIED_KEYS = new Set(['?', '+']);

export function normalizeEventKey(key: string): string {
  if (key.length === 1) {
    return key.toLowerCase();
  }
  return key.toLowerCase();
}

export function dispatchHotkeyEvent(
  event: KeyboardEvent,
  bindings: HotkeyBinding[],
  options: UseHotkeysOptions,
): boolean {
  const normKey = normalizeEventKey(event.key);

  // Escape always works to close modals/drawers or blur active inputs
  if (normKey === 'escape') {
    const handledByModal = options.onEscape?.(event);
    if (handledByModal) {
      event.preventDefault();
      return true;
    }
    const active = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    if (active && isTypingTarget(active) && typeof active.blur === 'function') {
      active.blur();
      event.preventDefault();
      return true;
    }
    return false;
  }

  if (!options.enabled) {
    return false;
  }

  if (hasBlockingModifier(event)) {
    return false;
  }

  if (options.textEntryModalOpen) {
    return false;
  }

  if (isTypingTarget(event.target)) {
    return false;
  }

  if (
    typeof document !== 'undefined' &&
    document.querySelector('[data-text-entry-modal="true"]')
  ) {
    return false;
  }

  for (const binding of bindings) {
    const targetKey = normalizeEventKey(binding.key);
    if (normKey !== targetKey) {
      continue;
    }
    const requiresShift = Boolean(binding.shift);
    if (!SHIFT_IMPLIED_KEYS.has(targetKey)) {
      if (requiresShift !== Boolean(event.shiftKey)) {
        continue;
      }
    }
    event.preventDefault();
    binding.handler(event);
    return true;
  }

  return false;
}

export function useHotkeys(bindings: HotkeyBinding[], options: UseHotkeysOptions): void {
  const bindingsRef = useRef(bindings);
  const optionsRef = useRef(options);
  bindingsRef.current = bindings;
  optionsRef.current = options;

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      dispatchHotkeyEvent(event, bindingsRef.current, optionsRef.current);
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);
}

export function useRowFlash(durationMs = 260) {
  const [flashedRowId, setFlashedRowId] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  const triggerRowFlash = useCallback(
    (rowId: string) => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      setFlashedRowId(null);
      window.requestAnimationFrame(() => {
        setFlashedRowId(rowId);
        timerRef.current = window.setTimeout(() => {
          setFlashedRowId(null);
          timerRef.current = null;
        }, durationMs);
      });
    },
    [durationMs],
  );

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  return {flashedRowId, triggerRowFlash};
}
