import {forwardRef} from 'react';
import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

export const FIELD_CONTROL_CLASS =
  'w-full min-h-[44px] sm:min-h-[40px] rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs leading-normal text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)] focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/15 motion-safe:transition-colors disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500';

export const TEXTAREA_CLASS =
  'w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs leading-relaxed text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)] focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/15 motion-safe:transition-colors disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500';

function joinClass(base: string, className?: string, invalid?: boolean) {
  return `${base}${invalid ? ' border-red-300 focus:border-red-500 focus:ring-red-500/15' : ''}${className ? ` ${className}` : ''}`;
}

export interface FieldProps {
  label: ReactNode;
  htmlFor?: string;
  helper?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  className?: string;
  children: ReactNode;
}

export function Field({
  label,
  htmlFor,
  helper,
  error,
  required,
  className,
  children,
}: FieldProps) {
  return (
    <label
      htmlFor={htmlFor}
      className={`block text-xs font-medium text-slate-700${className ? ` ${className}` : ''}`}
    >
      <span>
        {label}
        {required && <span className="ml-0.5 text-red-500">*</span>}
      </span>
      {children}
      {error ? (
        <span className="mt-1 block text-[11px] font-normal text-red-600">{error}</span>
      ) : helper ? (
        <span className="mt-1 block text-[11px] font-normal text-slate-500">{helper}</span>
      ) : null}
    </label>
  );
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
  numeric?: boolean;
}

const NUMERIC_CONTROL_CLASS = FIELD_CONTROL_CLASS
  .replace('text-xs', 'text-base sm:text-sm')
  .replace('sm:min-h-[40px]', 'sm:min-h-[36px]');

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {className, invalid, numeric, inputMode, type = 'text', ...rest},
  ref,
) {
  return (
    <input
      ref={ref}
      type={type}
      inputMode={inputMode ?? (numeric ? 'decimal' : undefined)}
      aria-invalid={invalid || undefined}
      className={joinClass(
        numeric ? NUMERIC_CONTROL_CLASS : FIELD_CONTROL_CLASS,
        `${numeric ? 'tabular-nums' : ''} ${className ?? ''}`.trim(),
        invalid,
      )}
      {...rest}
    />
  );
});

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  invalid?: boolean;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  {className, invalid, children, ...rest},
  ref,
) {
  return (
    <select
      ref={ref}
      aria-invalid={invalid || undefined}
      className={joinClass(FIELD_CONTROL_CLASS, className, invalid)}
      {...rest}
    >
      {children}
    </select>
  );
});

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  {className, invalid, rows = 4, ...rest},
  ref,
) {
  return (
    <textarea
      ref={ref}
      rows={rows}
      aria-invalid={invalid || undefined}
      className={joinClass(TEXTAREA_CLASS, className, invalid)}
      {...rest}
    />
  );
});
