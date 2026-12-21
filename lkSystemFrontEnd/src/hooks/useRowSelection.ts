import { useCallback, useEffect, useMemo, useState } from 'react';

/**
 * Ticked rows of the page on screen. A row that leaves the screen (another
 * page, a filter, a deletion) is unticked: a group action never touches a row
 * the user cannot see. The ids are those of the database, or the keys of rows
 * that are not saved yet.
 */
export function useRowSelection<Id extends number | string>(visibleIds: readonly Id[]) {
  const [selected, setSelected] = useState<ReadonlySet<Id>>(new Set());
  const visibleKey = visibleIds.join(',');

  useEffect(() => {
    setSelected(current => {
      const kept = visibleIds.filter(id => current.has(id));
      return kept.length === current.size ? current : new Set(kept);
    });
  }, [visibleKey]);

  const toggle = useCallback((id: Id) => {
    setSelected(current => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);
  const clear = useCallback(() => setSelected(new Set()), []);

  return useMemo(() => {
    const ids = visibleIds.filter(id => selected.has(id));
    const all = visibleIds.length > 0 && ids.length === visibleIds.length;
    return {
      ids,
      count: ids.length,
      has: (id: Id) => selected.has(id),
      toggle,
      clear,
      /** For the checkbox of the table head. */
      headState: all ? true : ids.length > 0 ? ('indeterminate' as const) : false,
      toggleAll: () => setSelected(all ? new Set() : new Set(visibleIds)),
    };
  }, [selected, visibleKey, toggle, clear]);
}

export type RowSelection<Id extends number | string = number> = ReturnType<typeof useRowSelection<Id>>;
