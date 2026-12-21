import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** A label and its value, read only. An empty value shows a dash. */
export function InfoItem({ label, className, children }: {
  label: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  const empty = children === undefined || children === null || children === '' || children === false;
  return (
    <dl className={cn('min-w-0', className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium break-words whitespace-pre-line tabular-nums">{empty ? '—' : children}</dd>
    </dl>
  );
}

/** A name and a small second line under it (a code, a store…). */
export function TwoLines({ title, note }: { title: ReactNode; note: ReactNode }) {
  return (
    <span className="block min-w-0 text-sm">
      <span className="block font-medium break-words">{title}</span>
      <span className="block text-xs break-words text-muted-foreground">{note}</span>
    </span>
  );
}
