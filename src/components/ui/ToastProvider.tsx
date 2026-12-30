import {AlertTriangle, Check, CheckCircle2, Info, X} from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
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
}

interface ToastContextValue {
  pushToast: (
    toastOrTitle: Omit<ToastItem, 'id'> | string,
    tone?: ToastTone,
    description?: string,
    action?: ToastAction,
  ) => void;
  showToast: (
    title: string,
    tone?: ToastTone,
    description?: string,
    action?: ToastAction,
  ) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue>({
  pushToast: () => {},
  showToast: () => {},
  dismissToast: () => {},
});

export function ToastProvider({children}: {children: ReactNode}) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (
      toastOrTitle: Omit<ToastItem, 'id'> | string,
      tone: ToastTone = 'info',
      description?: string,
      action?: ToastAction,
    ) => {
      const toast: Omit<ToastItem, 'id'> =
        typeof toastOrTitle === 'string'
          ? {title: toastOrTitle, tone, description, action}
          : toastOrTitle;
      const id = crypto.randomUUID();
      setToasts((prev) => {
        if (toast.groupKey) {
          const idx = prev.findIndex((t) => t.groupKey === toast.groupKey);
          if (idx >= 0) {
            const copy = [...prev];
            copy[idx] = {...toast, id};
            return copy;
          }
        }
        return [...prev.slice(-3), {...toast, id}];
      });
      if (toast.tone !== 'error') {
        const dwellMs = toast.action ? 5500 : 3400;
        window.setTimeout(() => {
          setToasts((prev) => prev.filter((t) => t.id !== id));
        }, dwellMs);
      }
    },
    [],
  );

  const showToast = useCallback(
    (title: string, tone: ToastTone = 'info', description?: string, action?: ToastAction) => {
      pushToast({title, tone, description, action});
    },
    [pushToast],
  );

  const value = useMemo(
    () => ({pushToast, showToast, dismissToast}),
    [pushToast, showToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="fixed top-[calc(3.75rem+env(safe-area-inset-top,0px))] sm:top-[4.25rem] left-1/2 -translate-x-1/2 z-50 flex flex-col gap-2.5 max-w-md w-[calc(100vw-1.5rem)] pointer-events-none"
      >
        {toasts.map((toast) => {
          const toneClasses =
            toast.tone === 'success'
              ? 'border-emerald-300 bg-white/95 ring-1 ring-emerald-500/15 backdrop-blur-sm text-slate-900'
              : toast.tone === 'warning'
                ? 'border-amber-200 bg-white/95 backdrop-blur-sm text-slate-900'
                : toast.tone === 'error'
                  ? 'border-rose-200 bg-white/95 backdrop-blur-sm text-slate-900'
                  : 'border-slate-200 bg-white/95 backdrop-blur-sm text-slate-900';
          const icon =
            toast.tone === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : toast.tone === 'warning' ? (
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            ) : toast.tone === 'error' ? (
              <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
            ) : (
              <Info className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            );

          return (
            <div
              key={toast.id}
              role={toast.tone === 'error' ? 'alert' : 'status'}
              className={`pointer-events-auto animate-toast-in flex items-start gap-3 rounded-2xl border px-4 py-3 shadow-xl ${toneClasses}`}
            >
              {icon}
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-slate-900 leading-snug">
                  {toast.title}
                </div>
                {toast.description && (
                  <p className="mt-0.5 text-xs text-slate-600 leading-relaxed">
                    {toast.description}
                  </p>
                )}
              </div>
              {toast.action && (
                <button
                  type="button"
                  onClick={() => {
                    toast.action?.onClick();
                    dismissToast(toast.id);
                  }}
                  className={`rounded-md border px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors shrink-0 ${
                    toast.tone === 'success'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                      : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  {toast.action.label}
                </button>
              )}
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 motion-safe:transition-colors"
                aria-label="Dismiss notification"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          );
        })}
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
