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
      setToasts((prev) => [...prev.slice(-3), {...toast, id}]);
      const dwellMs = toast.action ? 5500 : 3400;
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, dwellMs);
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
        className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2.5rem)] pointer-events-none"
      >
        {toasts.map((toast) => {
          const toneClasses =
            toast.tone === 'success'
              ? 'border-emerald-200 bg-white text-slate-900'
              : toast.tone === 'warning'
                ? 'border-amber-200 bg-white text-slate-900'
                : toast.tone === 'error'
                  ? 'border-red-200 bg-white text-slate-900'
                  : 'border-blue-200 bg-white text-slate-900';
          const icon =
            toast.tone === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : toast.tone === 'warning' ? (
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            ) : toast.tone === 'error' ? (
              <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
            ) : (
              <Info className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
            );

          return (
            <div
              key={toast.id}
              role="status"
              className={`pointer-events-auto animate-toast-in flex items-start gap-3 rounded-xl border px-4 py-3 shadow-lg ${toneClasses}`}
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
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap transition-colors shrink-0"
                >
                  {toast.action.label}
                </button>
              )}
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
                aria-label="Dismiss notification"
              >
                <X className="h-3.5 w-3.5" />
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
