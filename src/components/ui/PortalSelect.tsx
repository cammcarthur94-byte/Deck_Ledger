import {Check, ChevronDown} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {createPortal} from 'react-dom';

export interface PortalSelectOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  diffHint?: string;
  iconUrl?: string;
  disabled?: boolean;
  dotColor?: 'amber' | 'emerald' | 'slate';
}

interface PortalSelectProps {
  value: string;
  options: PortalSelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  borderless?: boolean;
  menuMinWidth?: number;
  leadingIcon?: ReactNode;
  openSignal?: number;
  onCloseMenu?: () => void;
}

export function PortalSelect({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = 'Select...',
  disabled = false,
  className = '',
  borderless = false,
  menuMinWidth = 180,
  leadingIcon,
  openSignal,
  onCloseMenu,
}: PortalSelectProps) {
  const [open, setOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    placeAbove: boolean;
  }>({top: 0, left: 0, width: menuMinWidth, placeAbove: false});

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selectedOption = options.find((o) => o.value === value);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) {
      return;
    }
    const rect = el.getBoundingClientRect();
    const estimatedMenuHeight = Math.min(264, options.length * 36 + 16);
    const spaceBelow = window.innerHeight - rect.bottom;
    const placeAbove = spaceBelow < estimatedMenuHeight && rect.top > estimatedMenuHeight;

    setCoords({
      top: placeAbove ? rect.top - 6 : rect.bottom + 6,
      left: Math.min(
        Math.max(8, rect.left),
        Math.max(8, window.innerWidth - Math.max(rect.width, menuMinWidth) - 8),
      ),
      width: Math.max(rect.width, menuMinWidth),
      placeAbove,
    });
  }, [options.length, menuMinWidth]);

  useEffect(() => {
    if (openSignal && openSignal > 0 && !disabled) {
      const idx = Math.max(
        0,
        options.findIndex((o) => o.value === value),
      );
      setHighlightedIdx(idx);
      setOpen(true);
    }
  }, [openSignal, disabled, options, value]);

  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
      onCloseMenu?.();
    };
    const handleScrollOrResize = () => updatePosition();
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [open, updatePosition, onCloseMenu]);

  const handleToggle = () => {
    if (disabled) {
      return;
    }
    if (!open) {
      const idx = Math.max(
        0,
        options.findIndex((o) => o.value === value),
      );
      setHighlightedIdx(idx);
      setOpen(true);
    } else {
      setOpen(false);
      onCloseMenu?.();
    }
  };

  const commitOption = (opt: PortalSelectOption | undefined) => {
    if (!opt || opt.disabled) {
      return;
    }
    onChange(opt.value);
    setOpen(false);
    onCloseMenu?.();
    triggerRef.current?.focus();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          handleToggle();
        }}
        onKeyDown={(e) => {
          if (!open) {
            if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
              e.preventDefault();
              e.stopPropagation();
              handleToggle();
            }
            return;
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
            onCloseMenu?.();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            e.stopPropagation();
            setHighlightedIdx((prev) => Math.min(options.length - 1, prev + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            setHighlightedIdx((prev) => Math.max(0, prev - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            commitOption(options[highlightedIdx]);
          }
        }}
        className={`group/select inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-between gap-1.5 rounded-xl px-2 py-1 text-left text-xs font-medium text-slate-800 focus:border-emerald-600 focus:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-60 whitespace-nowrap motion-safe:transition-colors ${
          borderless
            ? 'border border-transparent bg-transparent hover:border-slate-200 hover:bg-slate-100/70'
            : 'border border-slate-200 bg-white px-2.5 py-1.5 hover:border-slate-300'
        } ${className}`}
      >
        <span className="flex items-center gap-1.5 min-w-0">
          {leadingIcon}
          {selectedOption?.dotColor && (
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                selectedOption.dotColor === 'amber'
                  ? 'bg-amber-500'
                  : selectedOption.dotColor === 'emerald'
                    ? 'bg-emerald-500'
                    : 'bg-slate-400'
              }`}
            />
          )}
          <span>{selectedOption?.label ?? placeholder}</span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 motion-safe:transition-all motion-safe:duration-150 ${
            borderless
              ? 'text-slate-300 opacity-0 group-hover/select:opacity-100 group-focus/select:opacity-100'
              : 'text-slate-400'
          } ${
            open ? 'rotate-180 !opacity-100' : ''
          }`}
        />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              minWidth: coords.width,
              transform: coords.placeAbove ? 'translateY(-100%)' : undefined,
            }}
            className="z-50 max-h-64 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl animate-modal-in"
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === highlightedIdx;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={opt.disabled}
                  onMouseEnter={() => setHighlightedIdx(idx)}
                  onClick={(e) => {
                    e.stopPropagation();
                    commitOption(opt);
                  }}
                  className={`flex w-full min-h-[44px] sm:min-h-[36px] items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 motion-safe:transition-colors ${
                    opt.description ? 'whitespace-normal' : 'whitespace-nowrap'
                  } ${
                    opt.disabled
                      ? 'text-slate-300 cursor-not-allowed'
                      : isSelected
                        ? 'bg-emerald-50 font-semibold text-emerald-800'
                        : isHighlighted
                          ? 'bg-slate-100 text-slate-900'
                          : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex items-start gap-2 min-w-0 flex-1">
                    {opt.iconUrl && (
                      <img
                        src={opt.iconUrl}
                        alt=""
                        className="mt-0.5 h-4 w-4 shrink-0 object-contain"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    )}
                    {opt.dotColor && (
                      <span
                        className={`mt-1 h-2 w-2 rounded-full shrink-0 ${
                          opt.dotColor === 'amber'
                            ? 'bg-amber-500'
                            : opt.dotColor === 'emerald'
                              ? 'bg-emerald-500'
                              : 'bg-slate-400'
                        }`}
                      />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className={opt.description ? 'font-semibold text-slate-900' : ''}>
                          {opt.label}
                        </span>
                        {opt.badge && (
                          <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                            {opt.badge}
                          </span>
                        )}
                        {opt.diffHint && (
                          <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 tabular-nums">
                            {opt.diffHint}
                          </span>
                        )}
                      </span>
                      {opt.description && (
                        <span className="mt-0.5 block text-[11px] font-normal text-slate-500 tabular-nums">
                          {opt.description}
                        </span>
                      )}
                    </span>
                  </span>
                  {isSelected && <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
