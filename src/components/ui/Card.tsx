import type {HTMLAttributes, ReactNode} from 'react';

export const CARD_CLASS =
  'rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)]';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {}

export function Card({className, ...rest}: CardProps) {
  return <div className={`${CARD_CLASS}${className ? ` ${className}` : ''}`} {...rest} />;
}

export interface CardHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function CardHeader({title, description, action, className}: CardHeaderProps) {
  return (
    <div
      className={`flex flex-wrap items-start justify-between gap-3${className ? ` ${className}` : ''}`}
    >
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        {description && <p className="mt-0.5 text-xs text-slate-500">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
