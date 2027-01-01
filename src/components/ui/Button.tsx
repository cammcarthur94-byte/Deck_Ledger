import type {ButtonHTMLAttributes, ReactNode} from 'react';
import {Loader2} from 'lucide-react';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'soft'
  | 'danger'
  | 'dangerSolid'
  | 'ghost';

export type ButtonSize = 'standard' | 'compact' | 'icon';

const BASE_CLASS =
  'inline-flex items-center justify-center gap-1.5 font-semibold transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50';

const SIZE_CLASS: Record<ButtonSize, string> = {
  standard: 'min-h-[44px] sm:min-h-[38px] rounded-xl px-4 py-2 text-sm',
  compact: 'min-h-[44px] sm:min-h-[36px] rounded-xl px-3 py-1.5 text-xs',
  icon: 'min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] rounded-lg p-2 text-sm',
};

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary:
    'bg-emerald-600 text-white shadow-sm hover:bg-emerald-700 focus-visible:ring-emerald-500/40',
  secondary:
    'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 focus-visible:ring-emerald-500/40',
  soft:
    'border border-emerald-200 bg-emerald-50/70 text-emerald-700 hover:bg-emerald-100 focus-visible:ring-emerald-500/40',
  danger:
    'border border-red-200 bg-white text-red-700 hover:bg-red-50 focus-visible:ring-red-500/40',
  dangerSolid:
    'bg-rose-600 text-white shadow-sm hover:bg-rose-700 focus-visible:ring-rose-500/40',
  ghost:
    'text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:ring-emerald-500/40',
};

export function buttonClassName({
  variant = 'primary',
  size = 'standard',
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}) {
  return `${BASE_CLASS} ${SIZE_CLASS[size]} ${VARIANT_CLASS[variant]}${className ? ` ${className}` : ''}`;
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
}

export function Button({
  variant = 'primary',
  size = 'standard',
  loading = false,
  icon,
  children,
  className,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-loading={loading ? 'true' : undefined}
      className={buttonClassName({variant, size, className})}
      {...rest}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> : icon}
      {children}
    </button>
  );
}
