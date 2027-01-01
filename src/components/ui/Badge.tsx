import type {HTMLAttributes} from 'react';

export type BadgeVariant = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const VARIANT_CLASS: Record<BadgeVariant, string> = {
  neutral: 'border-slate-200 bg-slate-100 text-slate-700',
  success: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  warning: 'border-amber-200 bg-amber-50 text-amber-800',
  danger: 'border-red-200 bg-red-50 text-red-700',
  info: 'border-sky-200 bg-sky-50 text-sky-700',
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export function badgeClassName({
  variant = 'neutral',
  className,
}: {variant?: BadgeVariant; className?: string} = {}) {
  return `inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${VARIANT_CLASS[variant]}${className ? ` ${className}` : ''}`;
}

export function Badge({variant = 'neutral', className, ...rest}: BadgeProps) {
  return <span className={badgeClassName({variant, className})} {...rest} />;
}
