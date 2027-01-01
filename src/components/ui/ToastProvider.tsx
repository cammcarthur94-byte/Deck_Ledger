import {AlertTriangle, Check, CheckCircle2, Info, OctagonAlert, X} from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type ToastTone = 'success' | 'info' | 'warning' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: ToastTone;
  action?: ToastAction;
  groupKey?: string;
  details?: string;
  persistent?: boolean;
}

interface ToastRecord extends ToastItem {
  count: number;
  seq: number;
  timerKey: number;
  durationMs: number;
}

interface ToastInput extends Omit<ToastItem, 'id'> {
  durationMs?: number;
}

interface TimerEntry {
  timeoutId: number;
  remaining: number;
  startedAt: number;
  paused: boolean;
  timerKey: number;
}

interface ToastContextValue {
  pushToast: (
    toastOrTitle: ToastInput | string,
    tone?: ToastTone,
    description?: string,
    action?: ToastAction,
  ) => void;
  showToast: (
    title: string,
    tone?: ToastTone,
    description?: string,
    action?: ToastAction,
    details?: string,
  ) => void;
  dismissToast: (id: string) => void;
  dismissAll: () => void;
}

const ToastContext = createContext<ToastContextValue>({
  pushToast: () => {},
  showToast: () => {},
  dismissToast: () => {},
  dismissAll: () => {},
});

const DEDUPE_WINDOW_MS = 5000;
const EXIT_MS = 140;

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `toast-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function defaultDuration(tone: ToastTone, hasAction: boolean, persistent?: boolean): number {
  if (persistent) return 0;
  if (tone === 'error') return 10000;
  if (hasAction) return 8000;
  if (tone === 'success') return 3000;
  if (tone === 'warning') return 6000;
  return 3500;
}

function normalizeTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

function dedupeKeyFor(toast: Omit<ToastItem, 'id'>): string {
  if (toast.groupKey) return `group|${toast.groupKey}`;
  return `${toast.tone}|${normalizeTitle(toast.title)}|${toast.action?.label ?? ''}|`;
}

function isDesktopViewport(): boolean {
  if (typeof window === 'undefined') return true;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(min-width: 768px)').matches;
  }
  return window.innerWidth >= 768;
}

function getVisibleCap(isDesktop: boolean): number {
  return isDesktop ? 3 : 2;
}

function selectVisible(records: ToastRecord[], cap: number): ToastRecord[] {
  if (records.length <= cap) return [...records].sort((a, b) => a.seq - b.seq);
  const errors = records.filter((record) => record.tone === 'error');
  const others = records.filter((record) => record.tone !== 'error');
  const keptErrors = errors.length >= cap ? errors.slice(-cap) : errors;
  const keptOthers = others.slice(-(cap - keptErrors.length));
  return [...keptErrors, ...keptOthers].sort((a, b) => a.seq - b.seq);
}

interface ToastModalFrame {
  top: number;
  bottomInset: number;
  maxHeight: number;
  desktopMaxHeight: number;
  hasFooter: boolean;
}

function findToastModalFrame(): ToastModalFrame | null {
  if (typeof document === 'undefined' || typeof window === 'undefined') return null;
  const dialogs = Array.from(
    document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'),
  );
  const dialog = dialogs[dialogs.length - 1];
  if (!dialog) return null;
  const dialogRect = dialog.getBoundingClientRect();
  if (dialogRect.width <= 0 || dialogRect.height <= 0) return null;
  const explicitHeader = dialog.querySelector<HTMLElement>('[data-modal-header="true"]');
  const firstChild = dialog.firstElementChild instanceof HTMLElement ? dialog.firstElementChild : null;
  const firstRect = firstChild?.getBoundingClientRect();
  const header =
    explicitHeader ??
    (firstChild && firstRect && firstRect.height > 0 && firstRect.height < dialogRect.height * 0.45
      ? firstChild
      : null);
  const explicitFooter = dialog.querySelector<HTMLElement>('[data-modal-footer="true"]');
  const stickyFooter = Array.from(
    dialog.querySelectorAll<HTMLElement>('[data-modal-footer="true"], [class*="sticky"][class*="bottom-"]'),
  )
    .map((el) => ({el, rect: el.getBoundingClientRect()}))
    .filter(
      ({rect}) =>
        rect.width > 0 &&
        rect.height > 0 &&
        rect.height < dialogRect.height * 0.45 &&
        rect.top >= dialogRect.top + dialogRect.height * 0.35 &&
        rect.bottom <= dialogRect.bottom + 2,
    )
    .sort((a, b) => b.rect.bottom - a.rect.bottom)[0]?.el;
  const lastChild = dialog.lastElementChild instanceof HTMLElement ? dialog.lastElementChild : null;
  const lastRect = lastChild?.getBoundingClientRect();
  const footer =
    explicitFooter ??
    stickyFooter ??
    (lastChild &&
    lastChild !== firstChild &&
    lastRect &&
    lastRect.height > 0 &&
    lastRect.height < dialogRect.height * 0.45 &&
    lastChild.querySelector('button')
      ? lastChild
      : null);
  const headerRect = header?.getBoundingClientRect();
  const footerRect = footer?.getBoundingClientRect();
  const viewportHeight = window.innerHeight;
  const headerBottom = headerRect && headerRect.height > 0 ? headerRect.bottom : dialogRect.top;
  const hasFooter = Boolean(footerRect && footerRect.height > 0);
  const footerTop = hasFooter && footerRect ? footerRect.top : viewportHeight - 8;
  const top = Math.round(Math.max(8, headerBottom + 8));
  const bandBottom = Math.round(Math.max(top + 80, Math.min(viewportHeight - 8, footerTop - 8)));
  return {
    top,
    bottomInset: Math.max(8, Math.round(viewportHeight - bandBottom)),
    maxHeight: Math.max(80, bandBottom - top),
    desktopMaxHeight: Math.max(80, Math.round(viewportHeight - 24 - top)),
    hasFooter,
  };
}

export function ToastProvider({children}: {children: ReactNode}) {
  const [toasts, setToasts] = useState<ToastRecord[]>([]);
  const [exitingIds, setExitingIds] = useState<Set<string>>(() => new Set());
  const [expanded, setExpanded] = useState(false);
  const [isDesktop, setIsDesktop] = useState<boolean>(() => isDesktopViewport());
  const [mobileTopOffset, setMobileTopOffset] = useState<number | null>(null);
  const [modalFrame, setModalFrame] = useState<ToastModalFrame | null>(null);
  const [heldIds, setHeldIds] = useState<Set<string>>(() => new Set());
  const [openDetailsIds, setOpenDetailsIds] = useState<Set<string>>(() => new Set());
  const [documentHidden, setDocumentHidden] = useState(false);

  const timersRef = useRef<Map<string, TimerEntry>>(new Map());
  const exitTimersRef = useRef<Map<string, number>>(new Map());
  const exitingIdsRef = useRef<Set<string>>(new Set());
  exitingIdsRef.current = exitingIds;
  const holdsRef = useRef<Map<string, Set<string>>>(new Map());
  const lastFiredRef = useRef<Map<string, number>>(new Map());
  const seqRef = useRef(0);
  const hoveredRootRef = useRef(false);

  const updateHeldState = useCallback((id: string, held: boolean) => {
    setHeldIds((prev) => {
      const next = new Set(prev);
      if (held) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const clearTimer = useCallback((id: string) => {
    const entry = timersRef.current.get(id);
    if (!entry) return;
    if (entry.timeoutId) window.clearTimeout(entry.timeoutId);
    timersRef.current.delete(id);
  }, []);

  const beginDismiss = useCallback((id: string) => {
    clearTimer(id);
    holdsRef.current.delete(id);
    setExitingIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    const existingExit = exitTimersRef.current.get(id);
    if (existingExit) window.clearTimeout(existingExit);
    const exitId = window.setTimeout(() => {
      exitTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((toast) => toast.id !== id));
      setExitingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      setOpenDetailsIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }, EXIT_MS);
    exitTimersRef.current.set(id, exitId);
  }, [clearTimer]);

  const armTimer = useCallback(
    (id: string, entry: TimerEntry) => {
      if (entry.timeoutId) window.clearTimeout(entry.timeoutId);
      entry.paused = false;
      entry.startedAt = Date.now();
      entry.timeoutId = window.setTimeout(() => beginDismiss(id), Math.max(1, entry.remaining));
    },
    [beginDismiss],
  );

  const pauseTimer = useCallback((id: string) => {
    const entry = timersRef.current.get(id);
    if (!entry || entry.paused) return;
    if (entry.timeoutId) window.clearTimeout(entry.timeoutId);
    entry.remaining = Math.max(0, entry.remaining - (Date.now() - entry.startedAt));
    entry.timeoutId = 0;
    entry.paused = true;
  }, []);

  const resumeTimer = useCallback(
    (id: string) => {
      const entry = timersRef.current.get(id);
      if (!entry || !entry.paused) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      if ((holdsRef.current.get(id)?.size ?? 0) > 0) return;
      if (entry.remaining <= 0) {
        beginDismiss(id);
        return;
      }
      armTimer(id, entry);
    },
    [armTimer, beginDismiss],
  );

  const startTimer = useCallback(
    (id: string, durationMs: number, timerKey: number) => {
      clearTimer(id);
      if (durationMs <= 0) return;
      const entry: TimerEntry = {
        timeoutId: 0,
        remaining: durationMs,
        startedAt: Date.now(),
        paused: true,
        timerKey,
      };
      timersRef.current.set(id, entry);
      if (typeof document !== 'undefined' && document.hidden) return;
      if ((holdsRef.current.get(id)?.size ?? 0) > 0) return;
      armTimer(id, entry);
    },
    [armTimer, clearTimer],
  );

  const addHold = useCallback(
    (id: string, reason: string) => {
      const holds = holdsRef.current.get(id) ?? new Set<string>();
      holds.add(reason);
      holdsRef.current.set(id, holds);
      pauseTimer(id);
      updateHeldState(id, true);
    },
    [pauseTimer, updateHeldState],
  );

  const removeHold = useCallback(
    (id: string, reason: string) => {
      const holds = holdsRef.current.get(id);
      if (!holds) return;
      holds.delete(reason);
      if (holds.size === 0) {
        holdsRef.current.delete(id);
        updateHeldState(id, false);
        resumeTimer(id);
      }
    },
    [resumeTimer, updateHeldState],
  );

  const dismissToast = useCallback(
    (id: string) => {
      beginDismiss(id);
    },
    [beginDismiss],
  );

  const dismissAll = useCallback(() => {
    const ids = toasts.map((toast) => toast.id);
    for (const id of ids) {
      clearTimer(id);
      holdsRef.current.delete(id);
      beginDismiss(id);
    }
  }, [beginDismiss, clearTimer, toasts]);

  const pushToast = useCallback(
    (
      toastOrTitle: ToastInput | string,
      tone: ToastTone = 'info',
      description?: string,
      action?: ToastAction,
    ) => {
      const input: ToastInput =
        typeof toastOrTitle === 'string'
          ? {title: toastOrTitle, tone, description, action}
          : toastOrTitle;
      const dedupeKey = dedupeKeyFor(input);
      const now = Date.now();
      const lastFired = lastFiredRef.current.get(dedupeKey);
      lastFiredRef.current.set(dedupeKey, now);
      const isRepeat = lastFired !== undefined && now - lastFired <= DEDUPE_WINDOW_MS;
      const baseDuration = defaultDuration(
        input.tone,
        Boolean(input.action),
        input.persistent,
      );
      const durationMs = input.durationMs ?? baseDuration;
      const id = makeId();
      const seq = ++seqRef.current;

      setToasts((prev) => {
        const existing = prev.find((toast) => {
          if (exitingIdsRef.current.has(toast.id)) return false;
          const key = toast.groupKey
            ? `group|${toast.groupKey}`
            : `${toast.tone}|${normalizeTitle(toast.title)}|${toast.action?.label ?? ''}|`;
          if (key !== dedupeKey) return false;
          if (toast.groupKey && input.groupKey) return true;
          return isRepeat;
        });
        if (existing) {
          return prev.map((toast) =>
            toast.id === existing.id
              ? {
                  ...toast,
                  ...input,
                  details: input.details ?? toast.details,
                  id: existing.id,
                  seq: toast.seq,
                  count: toast.count + 1,
                  timerKey: toast.timerKey + 1,
                  durationMs,
                }
              : toast,
          );
        }
        return [
          ...prev,
          {
            ...input,
            id,
            count: 1,
            seq,
            timerKey: 1,
            durationMs,
          },
        ];
      });
    },
    [],
  );

  const showToast = useCallback(
    (
      title: string,
      tone: ToastTone = 'info',
      description?: string,
      action?: ToastAction,
      details?: string,
    ) => {
      pushToast({title, tone, description, action, details});
    },
    [pushToast],
  );

  const baseCap = getVisibleCap(isDesktop);
  const baseVisible = useMemo(() => selectVisible(toasts, baseCap), [baseCap, toasts]);
  const queuedCount = Math.max(0, toasts.length - baseVisible.length);
  const visible = useMemo(
    () =>
      expanded
        ? [...toasts].sort((a, b) => a.seq - b.seq)
        : baseVisible,
    [baseVisible, expanded, toasts],
  );
  const visibleSignature = visible
    .map((toast) => `${toast.id}:${toast.timerKey}:${toast.durationMs}`)
    .join('|');

  useEffect(() => {
    const visibleIds = new Set(
      visible.filter((toast) => !exitingIds.has(toast.id)).map((toast) => toast.id),
    );
    for (const toast of toasts) {
      if (visibleIds.has(toast.id) && !exitingIds.has(toast.id) && toast.durationMs > 0) {
        const entry = timersRef.current.get(toast.id);
        if (!entry || entry.timerKey !== toast.timerKey) {
          startTimer(toast.id, toast.durationMs, toast.timerKey);
        } else {
          resumeTimer(toast.id);
        }
      } else {
        pauseTimer(toast.id);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleSignature, exitingIds]);

  useEffect(() => {
    const timerMap = timersRef.current;
    return () => {
      for (const entry of timerMap.values()) {
        if (entry.timeoutId) window.clearTimeout(entry.timeoutId);
      }
      timerMap.clear();
      for (const exitId of exitTimersRef.current.values()) {
        window.clearTimeout(exitId);
      }
      exitTimersRef.current.clear();
      holdsRef.current.clear();
    };
  }, []);

  useEffect(() => {
    if (isDesktop || typeof window === 'undefined') {
      setMobileTopOffset(null);
      return;
    }
    const update = () => {
      const header = document.querySelector('header');
      const bottom = header ? header.getBoundingClientRect().bottom : 64;
      const next = Math.round(Math.max(8, bottom + 8));
      setMobileTopOffset((prev) => (prev === next ? prev : next));
    };
    update();
    window.addEventListener('scroll', update, {passive: true});
    window.addEventListener('resize', update);
    const header = document.querySelector('header');
    const observer =
      typeof ResizeObserver !== 'undefined' && header ? new ResizeObserver(update) : null;
    if (header && observer) {
      observer.observe(header);
      if (header.parentElement) observer.observe(header.parentElement);
    }
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
  }, [isDesktop]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    let timer = 0;
    const measure = () => {
      timer = 0;
      const next = findToastModalFrame();
      setModalFrame((prev) => {
        if (!prev && !next) return prev;
        if (
          prev &&
          next &&
          prev.top === next.top &&
          prev.bottomInset === next.bottomInset &&
          prev.maxHeight === next.maxHeight &&
          prev.desktopMaxHeight === next.desktopMaxHeight &&
          prev.hasFooter === next.hasFooter
        ) {
          return prev;
        }
        return next;
      });
    };
    const schedule = () => {
      if (timer) return;
      timer = window.setTimeout(measure, 0);
    };
    schedule();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {childList: true, subtree: true});
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    return () => {
      if (timer) window.clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const update = () => setIsDesktop(isDesktopViewport());
    window.addEventListener('resize', update);
    let media: MediaQueryList | null = null;
    const onChange = () => update();
    if (typeof window.matchMedia === 'function') {
      media = window.matchMedia('(min-width: 768px)');
      media.addEventListener?.('change', onChange);
    }
    return () => {
      window.removeEventListener('resize', update);
      media?.removeEventListener?.('change', onChange);
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibility = () => {
      setDocumentHidden(Boolean(document.hidden));
      if (document.hidden) {
        for (const id of timersRef.current.keys()) pauseTimer(id);
      } else {
        for (const [id, entry] of timersRef.current.entries()) {
          if (entry.paused && (holdsRef.current.get(id)?.size ?? 0) === 0) {
            resumeTimer(id);
          }
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    onVisibility();
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [pauseTimer, resumeTimer]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const isInsideToastRoot = (node: EventTarget | null): boolean =>
      node instanceof Element && Boolean(node.closest('[data-toast-root="true"]'));

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const active = document.activeElement;
      const targetInside = isInsideToastRoot(event.target);
      const activeInside = isInsideToastRoot(active);
      if (!targetInside && !activeInside && !hoveredRootRef.current) return;
      const newest = [...visible].sort((a, b) => b.seq - a.seq)[0];
      if (!newest) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      beginDismiss(newest.id);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [beginDismiss, visible]);

  const toneClasses = (tone: ToastTone) =>
    tone === 'success'
      ? 'border-emerald-300 bg-white/95 ring-1 ring-emerald-500/15'
      : tone === 'warning'
        ? 'border-amber-300 bg-white/95'
        : tone === 'error'
          ? 'border-red-300 bg-white/95'
          : 'border-sky-200 bg-white/95';

  const toneIcon = (tone: ToastTone) => {
    if (tone === 'success') {
      return <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />;
    }
    if (tone === 'warning') {
      return <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />;
    }
    if (tone === 'error') {
      return <OctagonAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />;
    }
    return <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" aria-hidden="true" />;
  };

  const renderToast = (toast: ToastRecord) => {
    const exiting = exitingIds.has(toast.id);
    const held = heldIds.has(toast.id);
    const detailsOpen = openDetailsIds.has(toast.id);
    const durationMs = toast.durationMs;
    const actionControl = toast.action ? (
      <button
        type="button"
        onClick={() => {
          toast.action?.onClick();
          dismissToast(toast.id);
        }}
        className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 lg:min-h-[36px] lg:min-w-[36px] ${
          toast.tone === 'success'
            ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
            : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
        }`}
      >
        {toast.action.label}
      </button>
    ) : null;

    return (
      <div
        key={toast.id}
        role={toast.tone === 'error' ? 'alert' : 'status'}
        data-toast-tone={toast.tone}
        onMouseEnter={() => addHold(toast.id, 'hover')}
        onMouseLeave={() => removeHold(toast.id, 'hover')}
        onFocusCapture={() => addHold(toast.id, 'focus')}
        onBlurCapture={(event) => {
          if (
            !event.currentTarget.contains(event.relatedTarget as Node | null) &&
            !event.currentTarget.contains(document.activeElement)
          ) {
            removeHold(toast.id, 'focus');
          }
        }}
        onTouchStart={() => addHold(toast.id, 'touch')}
        onTouchEnd={() => removeHold(toast.id, 'touch')}
        onTouchCancel={() => removeHold(toast.id, 'touch')}
        className={`pointer-events-auto relative shrink-0 overflow-hidden flex items-start gap-2.5 rounded-2xl border px-4 py-3 shadow-xl backdrop-blur-sm text-slate-900 transition-colors ${
          exiting ? 'animate-toast-out' : 'animate-toast-in'
        } ${toneClasses(toast.tone)}`}
      >
        {toneIcon(toast.tone)}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="text-sm font-semibold text-slate-900 leading-snug break-words">
              {toast.title}
            </div>
            {toast.count > 1 && (
              <span className="rounded-full border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-slate-700 tabular-nums">
                ×{toast.count}
              </span>
            )}
          </div>
          {toast.description && (
            <p className="mt-0.5 text-xs text-slate-600 leading-relaxed break-words">
              {toast.description}
            </p>
          )}
          {toast.details && (
            <>
              <button
                type="button"
                onClick={() => {
                  const nextOpen = !detailsOpen;
                  setOpenDetailsIds((prev) => {
                    const next = new Set(prev);
                    if (nextOpen) next.add(toast.id);
                    else next.delete(toast.id);
                    return next;
                  });
                  if (nextOpen) addHold(toast.id, 'details');
                  else removeHold(toast.id, 'details');
                }}
                aria-expanded={detailsOpen}
                className="mt-1 inline-flex min-h-[44px] items-center text-[11px] font-semibold text-slate-700 underline underline-offset-2 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 lg:min-h-[30px]"
              >
                {detailsOpen ? 'Hide details' : 'Details'}
              </button>
              {detailsOpen && (
                <pre className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] leading-snug text-slate-700">
                  {toast.details}
                </pre>
              )}
            </>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {actionControl}
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 motion-safe:transition-colors lg:min-h-[36px] lg:min-w-[36px]"
            aria-label="Dismiss notification"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {durationMs > 0 && !toast.persistent && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-slate-100"
          >
            <span
              key={`${toast.id}-${toast.timerKey}`}
              className="animate-toast-progress block h-full bg-current opacity-50"
              style={{
                color:
                  toast.tone === 'success'
                    ? '#059669'
                    : toast.tone === 'warning'
                      ? '#d97706'
                      : toast.tone === 'error'
                        ? '#dc2626'
                        : '#0284c7',
                animationDuration: `${durationMs}ms`,
                animationPlayState: held || documentHidden || exiting ? 'paused' : 'running',
              }}
            />
          </span>
        )}
      </div>
    );
  };

  const politeToasts = visible.filter((toast) => toast.tone !== 'error');
  const errorToasts = visible.filter((toast) => toast.tone === 'error');
  const visibleCount = visible.filter((toast) => !exitingIds.has(toast.id)).length;
  const viewportStyle = modalFrame
    ? isDesktop
      ? {
          ...(modalFrame.hasFooter ? {bottom: `${modalFrame.bottomInset}px`} : {}),
          maxHeight: `${modalFrame.hasFooter ? modalFrame.maxHeight : modalFrame.desktopMaxHeight}px`,
          overflowY: 'auto' as const,
        }
      : {
          top: `${modalFrame.top}px`,
          maxHeight: `${modalFrame.maxHeight}px`,
          overflowY: 'auto' as const,
        }
    : !isDesktop && mobileTopOffset !== null
      ? {top: mobileTopOffset}
      : undefined;

  const value = useMemo(
    () => ({pushToast, showToast, dismissToast, dismissAll}),
    [dismissAll, dismissToast, pushToast, showToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        onMouseEnter={() => {
          hoveredRootRef.current = true;
        }}
        onMouseLeave={() => {
          hoveredRootRef.current = false;
        }}
        data-toast-viewport="true"
        style={viewportStyle}
        className="fixed top-[calc(4rem+env(safe-area-inset-top,0px))] inset-x-3 md:inset-x-auto md:top-auto md:bottom-6 md:right-6 md:w-[380px] md:max-w-[400px] z-[60] flex flex-col gap-2.5 pointer-events-none"
      >
        <div
          data-toast-root="true"
          aria-live="polite"
          aria-atomic="false"
          className="flex shrink-0 flex-col gap-2.5"
        >
          {politeToasts.map(renderToast)}
        </div>
        <div
          data-toast-root="true"
          aria-live="assertive"
          aria-atomic="true"
          className="flex shrink-0 flex-col gap-2.5"
        >
          {errorToasts.map(renderToast)}
        </div>
        {(queuedCount > 0 || visibleCount >= 2) && (
          <div className="pointer-events-auto flex shrink-0 items-center justify-end gap-2">
            {queuedCount > 0 && (
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                aria-expanded={expanded}
                className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-slate-200 bg-white/95 px-3 text-[11px] font-semibold text-slate-700 shadow-md backdrop-blur-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 lg:min-h-[32px]"
              >
                {expanded ? 'Show fewer' : `+${queuedCount} more`}
              </button>
            )}
            {visibleCount >= 2 && (
              <button
                type="button"
                onClick={dismissAll}
                className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-slate-200 bg-white/95 px-3 text-[11px] font-semibold text-slate-700 shadow-md backdrop-blur-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 lg:min-h-[32px]"
              >
                Dismiss all
              </button>
            )}
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

export function InlineSavedCheck({visible, label = 'Saved'}: {visible: boolean; label?: string}) {
  if (!visible) {
    return null;
  }
  return (
    <span
      className="animate-check-pop inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 whitespace-nowrap"
      role="status"
    >
      <Check className="h-3.5 w-3.5 text-emerald-600" />
      <span>{label}</span>
    </span>
  );
}
