import type {ReactNode} from 'react';

interface PageHeaderCardProps {
  children: ReactNode;
  className?: string;
}

/**
 * Shared page header card used across all top-level pages.
 * Keeps title, subtitle, tabs, and page actions in one white rounded surface.
 */
export function PageHeaderCard({children, className = ''}: PageHeaderCardProps) {
  return (
    <section
      className={`rounded-2xl border border-slate-200/80 bg-white px-4 py-3.5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] sm:px-5 ${className}`}
    >
      {children}
    </section>
  );
}
