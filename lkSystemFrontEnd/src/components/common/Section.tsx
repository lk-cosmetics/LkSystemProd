/** The parts of a popup or of a page: a heading, a word of help, then the content. */
import type { ComponentType, ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export function Section({ title, hint, count, action, className, children }: {
  title: ReactNode;
  hint?: ReactNode;
  /** How many things it holds, next to the title. */
  count?: number;
  /** A button on the right. */
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    // globals.css clips every <section>, which would cut the focus ring of its fields.
    <section className={cn('space-y-3 overflow-visible!', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            {title}
            {count !== undefined && <Badge variant="secondary" className="tabular-nums">{count}</Badge>}
          </h3>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The same in a card, for the parts of a page. */
export function SectionCard({ icon: Icon, title, hint, className, children }: {
  icon?: ComponentType<{ className?: string }>;
  title: ReactNode;
  hint?: ReactNode;
  /** Of the content. */
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {Icon && <Icon className="size-5 text-muted-foreground" />}
          {title}
        </CardTitle>
        {hint && <CardDescription>{hint}</CardDescription>}
      </CardHeader>
      <CardContent className={className}>{children}</CardContent>
    </Card>
  );
}
