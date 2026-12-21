/** The top of a page: what it is, one sentence about it, and its main buttons (children). */
import type { ReactNode } from 'react';

export function PageHeader({ title, subtitle, badge, children }: {
  title: ReactNode;
  subtitle?: ReactNode;
  /** A count or a status next to the title. */
  badge?: ReactNode;
  children?: ReactNode;
}) {
  return (
    // Buttons that do not fit next to the title get a row of their own.
    <header className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
      <div className="min-w-0 sm:flex-1 sm:basis-80">
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight sm:text-2xl">
          {title}
          {badge}
        </h1>
        {subtitle && <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {children && (
        <div className="flex flex-wrap items-center gap-2 max-sm:*:data-[slot=button]:h-10 max-sm:*:data-[slot=button]:flex-1">
          {children}
        </div>
      )}
    </header>
  );
}
