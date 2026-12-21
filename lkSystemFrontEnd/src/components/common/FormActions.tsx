/** The buttons of a long form: always in sight at the bottom of the page. The main one comes last. */
import type { ReactNode } from 'react';

export function FormActions({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-4 flex gap-2 border-t bg-background px-4 py-3 sm:-mx-6 sm:justify-end sm:px-6 max-sm:*:h-10 max-sm:*:flex-1">
      {children}
    </div>
  );
}
