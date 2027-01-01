import {useId} from 'react';
import type {InputHTMLAttributes, ReactNode} from 'react';

export interface CheckboxProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: ReactNode;
  description?: ReactNode;
}

export function Checkbox({
  label,
  description,
  className,
  id,
  ...rest
}: CheckboxProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const input = (
    <input
      id={inputId}
      type="checkbox"
      className={`h-4 w-4 shrink-0 rounded border-slate-300 accent-emerald-600 text-emerald-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50${className ? ` ${className}` : ''}`}
      {...rest}
    />
  );

  if (!label && !description) return input;

  return (
    <label
      htmlFor={inputId}
      className="inline-flex cursor-pointer items-start gap-2 text-xs text-slate-700"
    >
      <span className="mt-0.5">{input}</span>
      <span className="min-w-0">
        {label && <span className="block font-medium text-slate-700">{label}</span>}
        {description && (
          <span className="mt-0.5 block text-[11px] text-slate-500">{description}</span>
        )}
      </span>
    </label>
  );
}

export interface SwitchProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  checked: boolean;
  onChange: (next: boolean) => void;
}

export function Switch({
  checked,
  onChange,
  disabled,
  className,
  ...rest
}: SwitchProps) {
  return (
    <span
      className={`relative inline-flex shrink-0 items-center ${className ?? ''}`}
    >
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
        {...rest}
      />
      <span
        aria-hidden="true"
        className={`relative inline-flex h-6 w-11 items-center rounded-full border-2 border-transparent motion-safe:transition-colors duration-200 peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-600/30 peer-focus-visible:ring-offset-2 peer-disabled:cursor-not-allowed peer-disabled:opacity-50 ${
          checked ? 'bg-emerald-600' : 'bg-slate-300'
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 motion-safe:transition duration-200 ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </span>
    </span>
  );
}

export interface ToggleRowProps {
  label: ReactNode;
  description?: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  className?: string;
}

export function ToggleRow({
  label,
  description,
  checked,
  onChange,
  disabled,
  className,
}: ToggleRowProps) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={`flex w-full cursor-pointer items-center justify-between gap-4 rounded-xl border border-slate-200/80 bg-slate-50/50 px-3.5 py-3${
        disabled ? ' cursor-not-allowed opacity-60' : ''
      }${className ? ` ${className}` : ''}`}
    >
      <span className="min-w-0">
        <span className="block text-xs font-semibold text-slate-800">{label}</span>
        {description && (
          <span className="mt-0.5 block text-[11px] text-slate-500">{description}</span>
        )}
      </span>
      <Switch id={id} checked={checked} onChange={onChange} disabled={disabled} />
    </label>
  );
}
