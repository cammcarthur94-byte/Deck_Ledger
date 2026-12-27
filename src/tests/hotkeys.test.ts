import {beforeEach, describe, expect, it, vi} from 'vitest';
import {
  CONDITION_HOTKEY_MAP,
  dispatchHotkeyEvent,
  FINISH_HOTKEY_MAP,
  hasBlockingModifier,
  HOTKEYS_STORAGE_KEY,
  isTypingTarget,
  readHotkeysEnabled,
  stepRowIndex,
  validateFinishHotkey,
  writeHotkeysEnabled,
  type FinishGuardRow,
  type HotkeyBinding,
} from '@/src/hooks/useHotkeys';

interface MockEventInit {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  target?: unknown;
}

function makeKeyboardEvent(init: MockEventInit): KeyboardEvent & {preventDefault: ReturnType<typeof vi.fn>} {
  return {
    key: init.key,
    shiftKey: Boolean(init.shiftKey),
    ctrlKey: Boolean(init.ctrlKey),
    metaKey: Boolean(init.metaKey),
    altKey: Boolean(init.altKey),
    target: init.target ?? null,
    preventDefault: vi.fn(),
  } as unknown as KeyboardEvent & {preventDefault: ReturnType<typeof vi.fn>};
}

function makeMockElement(
  tagName: string,
  options?: {contentEditable?: string | null; isContentEditable?: boolean; inTextModal?: boolean},
) {
  const blur = vi.fn();
  return {
    tagName,
    isContentEditable: Boolean(options?.isContentEditable),
    blur,
    getAttribute: (attr: string) => {
      if (attr === 'contenteditable') {
        return options?.contentEditable ?? null;
      }
      return null;
    },
    closest: (selector: string) => {
      if (selector.includes('contenteditable') && (options?.isContentEditable || options?.contentEditable === 'true')) {
        return {};
      }
      if (selector.includes('data-text-entry-modal') && options?.inTextModal) {
        return {};
      }
      return null;
    },
  };
}

describe('Keyboard-First Shortcuts (useHotkeys helpers)', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
      dispatchEvent: vi.fn(),
    });
    vi.stubGlobal('CustomEvent', class MockCustomEvent {
      type: string;
      detail: unknown;
      constructor(type: string, init?: {detail?: unknown}) {
        this.type = type;
        this.detail = init?.detail;
      }
    });
    vi.stubGlobal('document', {
      activeElement: null,
      querySelector: () => null,
    });
  });

  it('ignores single-letter hotkeys inside input, textarea, select, and contenteditable while allowing Escape', () => {
    const fired: string[] = [];
    const bindings: HotkeyBinding[] = ['n', 'h', 'r', 'a', 'x'].map((key) => ({
      key,
      handler: () => fired.push(key),
    }));

    const targets = [
      makeMockElement('INPUT'),
      makeMockElement('TEXTAREA'),
      makeMockElement('SELECT'),
      makeMockElement('DIV', {contentEditable: 'true', isContentEditable: true}),
      makeMockElement('BUTTON', {inTextModal: true}),
    ];

    for (const target of targets) {
      expect(isTypingTarget(target as unknown as EventTarget)).toBe(true);
      for (const key of ['n', 'h', 'r', 'a', 'x']) {
        const ev = makeKeyboardEvent({key, target});
        const handled = dispatchHotkeyEvent(ev, bindings, {enabled: true});
        expect(handled).toBe(false);
        expect(ev.preventDefault).not.toHaveBeenCalled();
      }
    }
    expect(fired).toEqual([]);

    // Escape still runs modal callback even when typing inside an input
    const onEscape = vi.fn(() => true);
    const escEvent = makeKeyboardEvent({key: 'Escape', target: targets[0]});
    expect(dispatchHotkeyEvent(escEvent, bindings, {enabled: true, onEscape})).toBe(true);
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(escEvent.preventDefault).toHaveBeenCalledTimes(1);

    // Escape blurs an active input when no modal consumed Escape
    const activeInput = makeMockElement('INPUT');
    vi.stubGlobal('document', {
      activeElement: activeInput,
      querySelector: () => null,
    });
    const blurEvent = makeKeyboardEvent({key: 'Escape', target: activeInput});
    expect(dispatchHotkeyEvent(blurEvent, bindings, {enabled: true, onEscape: () => false})).toBe(true);
    expect(activeInput.blur).toHaveBeenCalledTimes(1);
  });

  it('bypasses single-key handlers whenever Cmd, Ctrl, or Alt modifiers are held', () => {
    const handler = vi.fn();
    const bindings: HotkeyBinding[] = [
      {key: 'r', handler},
      {key: 'a', handler},
      {key: 'h', handler},
    ];

    const ctrlA = makeKeyboardEvent({key: 'a', ctrlKey: true});
    const metaR = makeKeyboardEvent({key: 'r', metaKey: true});
    const altH = makeKeyboardEvent({key: 'h', altKey: true});

    expect(hasBlockingModifier(ctrlA)).toBe(true);
    expect(hasBlockingModifier(metaR)).toBe(true);
    expect(hasBlockingModifier(altH)).toBe(true);

    expect(dispatchHotkeyEvent(ctrlA, bindings, {enabled: true})).toBe(false);
    expect(dispatchHotkeyEvent(metaR, bindings, {enabled: true})).toBe(false);
    expect(dispatchHotkeyEvent(altH, bindings, {enabled: true})).toBe(false);
    expect(handler).not.toHaveBeenCalled();

    // Without modifiers, handler fires normally
    const plainA = makeKeyboardEvent({key: 'a'});
    expect(dispatchHotkeyEvent(plainA, bindings, {enabled: true})).toBe(true);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(plainA.preventDefault).toHaveBeenCalledTimes(1);
  });

  it('prevents handlers from firing when hotkeysEnabled is false and persists toggle in localStorage', () => {
    expect(readHotkeysEnabled()).toBe(true);
    writeHotkeysEnabled(false);
    expect(window.localStorage.getItem(HOTKEYS_STORAGE_KEY)).toBe('false');
    expect(readHotkeysEnabled()).toBe(false);

    const handler = vi.fn();
    const bindings: HotkeyBinding[] = [
      {key: 'a', handler},
      {key: 'j', handler},
      {key: '?', handler},
    ];

    expect(dispatchHotkeyEvent(makeKeyboardEvent({key: 'a'}), bindings, {enabled: readHotkeysEnabled()})).toBe(false);
    expect(dispatchHotkeyEvent(makeKeyboardEvent({key: 'j'}), bindings, {enabled: readHotkeysEnabled()})).toBe(false);
    expect(dispatchHotkeyEvent(makeKeyboardEvent({key: '?', shiftKey: true}), bindings, {enabled: readHotkeysEnabled()})).toBe(false);
    expect(handler).not.toHaveBeenCalled();

    // Re-enabling restores shortcut execution
    writeHotkeysEnabled(true);
    expect(readHotkeysEnabled()).toBe(true);
    expect(dispatchHotkeyEvent(makeKeyboardEvent({key: '?', shiftKey: true}), bindings, {enabled: readHotkeysEnabled()})).toBe(true);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid finishes via validateFinishHotkey without mutating the row', () => {
    // MTG cards allow normal, holo, etched — NOT reverse_holo
    const mtgRow: FinishGuardRow = {
      allowedFinishes: ['normal', 'holo', 'etched'],
      finish: 'normal',
    };

    const invalidResult = validateFinishHotkey(mtgRow, FINISH_HOTKEY_MAP.r);
    expect(invalidResult.allowed).toBe(false);
    expect(invalidResult.finish).toBe('normal');
    expect(invalidResult.errorMessage).toBe("Reverse Holo isn't available for this game.");
    // Original row remains untouched
    expect(mtgRow.finish).toBe('normal');

    const validResult = validateFinishHotkey(mtgRow, FINISH_HOTKEY_MAP.e);
    expect(validResult.allowed).toBe(true);
    expect(validResult.finish).toBe('etched');
    expect(validResult.label).toBe('Etched');
    expect(validResult.errorMessage).toBeUndefined();
    expect(CONDITION_HOTKEY_MAP['1']).toBe('NM');
    expect(CONDITION_HOTKEY_MAP['5']).toBe('DMG');
  });

  it('clamps row index navigation safely on empty, single-row, and boundary positions', () => {
    // Empty list
    expect(stepRowIndex(-1, 1, 0)).toBe(-1);
    expect(stepRowIndex(0, -1, 0)).toBe(-1);

    // Single-row list
    expect(stepRowIndex(0, 1, 1)).toBe(0);
    expect(stepRowIndex(0, -1, 1)).toBe(0);
    expect(stepRowIndex(-1, 1, 1)).toBe(0);

    // Multi-row list stops cleanly at first and last row (no wrap-around)
    expect(stepRowIndex(0, -1, 5)).toBe(0);
    expect(stepRowIndex(0, 1, 5)).toBe(1);
    expect(stepRowIndex(3, 1, 5)).toBe(4);
    expect(stepRowIndex(4, 1, 5)).toBe(4);
    expect(stepRowIndex(4, -1, 5)).toBe(3);
  });

  it('distinguishes Shift+Enter from plain Enter and matches shifted punctuation like + and ?', () => {
    const enterHandler = vi.fn();
    const shiftEnterHandler = vi.fn();
    const plusHandler = vi.fn();
    const bindings: HotkeyBinding[] = [
      {key: 'Enter', shift: false, handler: enterHandler},
      {key: 'Enter', shift: true, handler: shiftEnterHandler},
      {key: '+', handler: plusHandler},
    ];

    expect(dispatchHotkeyEvent(makeKeyboardEvent({key: 'Enter', shiftKey: false}), bindings, {enabled: true})).toBe(true);
    expect(enterHandler).toHaveBeenCalledTimes(1);
    expect(shiftEnterHandler).not.toHaveBeenCalled();

    expect(dispatchHotkeyEvent(makeKeyboardEvent({key: 'Enter', shiftKey: true}), bindings, {enabled: true})).toBe(true);
    expect(shiftEnterHandler).toHaveBeenCalledTimes(1);

    expect(dispatchHotkeyEvent(makeKeyboardEvent({key: '+', shiftKey: true}), bindings, {enabled: true})).toBe(true);
    expect(plusHandler).toHaveBeenCalledTimes(1);
  });
});
