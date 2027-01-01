import {Minus, Plus, X} from 'lucide-react';
import {useEffect, useRef, useState, type ReactNode, type TouchEvent} from 'react';
import {useFocusTrap} from '@/src/hooks/useFocusTrap';
import {clampTouchQuantity, stepTouchPrice} from '@/src/lib/responsive';

interface TouchQtyStepperProps {
  value: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  ariaLabel?: string;
  onChange: (next: number) => void;
  compactDesktop?: boolean;
}

export function TouchQtyStepper({
  value,
  min = 1,
  max = 9999,
  disabled = false,
  ariaLabel = 'Quantity',
  onChange,
  compactDesktop = true,
}: TouchQtyStepperProps) {
  const btnSize = compactDesktop
    ? 'min-h-[44px] min-w-[44px] md:min-h-[30px] md:min-w-[30px]'
    : 'min-h-[44px] min-w-[44px]';
  const inputHeight = compactDesktop ? 'min-h-[44px] md:min-h-[30px]' : 'min-h-[44px]';

  return (
    <div
      className="inline-flex items-center overflow-hidden rounded-xl border border-slate-200 bg-white focus-within:border-emerald-600 focus-within:ring-2 focus-within:ring-emerald-600/15 motion-safe:transition-colors"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        disabled={disabled || value <= min}
        onClick={() => onChange(clampTouchQuantity(value, -1, min, max))}
        aria-label={`Decrease ${ariaLabel}`}
        className={`inline-flex ${btnSize} items-center justify-center text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:opacity-35`}
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <input
        type="number"
        inputMode="numeric"
        pattern="[0-9]*"
        min={min}
        max={max}
        disabled={disabled}
        value={value}
        aria-label={ariaLabel}
        onChange={(e) => {
          const parsed = Number.parseInt(e.target.value, 10);
          if (Number.isFinite(parsed)) {
            onChange(Math.max(min, Math.min(max, parsed)));
          }
        }}
        className={`w-12 ${inputHeight} border-x border-slate-200 bg-white text-center font-mono-tabular text-xs font-semibold text-slate-900 focus:outline-none disabled:bg-slate-50`}
      />
      <button
        type="button"
        disabled={disabled || value >= max}
        onClick={() => onChange(clampTouchQuantity(value, 1, min, max))}
        aria-label={`Increase ${ariaLabel}`}
        className={`inline-flex ${btnSize} items-center justify-center text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:opacity-35`}
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

interface TouchPriceStepperProps {
  value: number;
  step?: number;
  min?: number;
  disabled?: boolean;
  ariaLabel?: string;
  currencySymbol?: string;
  onCommit: (next: number) => void;
  showStepButtons?: boolean;
}

export function TouchPriceStepper({
  value,
  step = 1,
  min = 0,
  disabled = false,
  ariaLabel = 'Price',
  currencySymbol = '$',
  onCommit,
  showStepButtons = true,
}: TouchPriceStepperProps) {
  const [draft, setDraft] = useState(() => value.toFixed(2));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(value.toFixed(2));
    }
  }, [value, focused]);

  const commitDraft = () => {
    setFocused(false);
    const parsed = Number.parseFloat(draft);
    if (Number.isFinite(parsed) && parsed >= min) {
      const rounded = Math.round(parsed * 100) / 100;
      setDraft(rounded.toFixed(2));
      if (rounded !== value) {
        onCommit(rounded);
      }
    } else {
      setDraft(value.toFixed(2));
    }
  };

  return (
    <div
      className="inline-flex items-center overflow-hidden rounded-xl border border-slate-200 bg-white focus-within:border-emerald-600 focus-within:ring-2 focus-within:ring-emerald-600/15 motion-safe:transition-colors"
      onClick={(e) => e.stopPropagation()}
    >
      {showStepButtons && (
        <button
          type="button"
          disabled={disabled || value <= min}
          onClick={() => {
            const next = stepTouchPrice(value, -step, min);
            setDraft(next.toFixed(2));
            onCommit(next);
          }}
          aria-label={`Decrease ${ariaLabel}`}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:opacity-35 md:min-h-[30px] md:min-w-[28px]"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
      )}
      <div className="relative flex items-center">
        <span className="pointer-events-none pl-2 font-mono-tabular text-xs text-slate-400">
          {currencySymbol}
        </span>
        <input
          type="number"
          inputMode="decimal"
          step="0.01"
          min={min}
          disabled={disabled}
          value={draft}
          aria-label={ariaLabel}
          onFocus={() => setFocused(true)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              (e.currentTarget as HTMLInputElement).blur();
            }
          }}
          className="w-20 min-h-[44px] bg-white px-1.5 py-1 text-right font-mono-tabular text-xs font-semibold text-slate-900 focus:outline-none disabled:bg-slate-50 md:min-h-[30px]"
        />
      </div>
      {showStepButtons && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            const next = stepTouchPrice(value, step, min);
            setDraft(next.toFixed(2));
            onCommit(next);
          }}
          aria-label={`Increase ${ariaLabel}`}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center border-l border-slate-200 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:opacity-35 md:min-h-[30px] md:min-w-[28px]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

interface ResponsiveModalShellProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  titleId?: string;
  maxWidthClass?: string;
  textEntryModal?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}

export function ResponsiveModalShell({
  open,
  onClose,
  title,
  subtitle,
  titleId,
  maxWidthClass = 'sm:max-w-lg',
  textEntryModal = true,
  children,
  footer,
}: ResponsiveModalShellProps) {
  const dragStartYRef = useRef<number | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, open, onClose);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  if (!open) {
    return null;
  }

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    dragStartYRef.current = e.touches[0]?.clientY ?? null;
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const startY = dragStartYRef.current;
    const endY = e.changedTouches[0]?.clientY ?? null;
    dragStartYRef.current = null;
    if (startY !== null && endY !== null && endY - startY > 72) {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[1px] sm:p-4 pt-[max(0px,env(safe-area-inset-top))] overscroll-contain-strict print:hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-text-entry-modal={textEntryModal ? 'true' : undefined}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className={`w-full ${maxWidthClass} max-h-[100dvh] sm:max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden animate-sheet-up sm:animate-modal-in`}
      >
        {/* Mobile swipe-down drag affordance + sticky header */}
        <div
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className="shrink-0 border-b border-slate-200 bg-white px-4 sm:px-6 pt-2.5 sm:pt-4 pb-3.5"
        >
          <div
            aria-hidden="true"
            className="mx-auto mb-2.5 h-1.5 w-10 rounded-full bg-slate-300 sm:hidden"
          />
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 id={titleId} className="text-base font-semibold text-slate-900 leading-snug">
                {title}
              </h3>
              {subtitle && (
                <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">{subtitle}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={`Close ${title}`}
              className="inline-flex min-h-[44px] min-w-[44px] -mr-2 -mt-1 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto overscroll-contain-strict px-4 sm:px-6 py-4">
          {children}
        </div>

        {footer && (
          <div className="shrink-0 border-t border-slate-200 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
