import { useCallback, useState } from 'react';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** A popup and what it shows: `data` stays while it closes, `key` makes its content start afresh each time it opens. */
export function useDialog<T>(initial: T) {
  const [state, setState] = useState({ open: false, key: 0, data: initial });
  const show = useCallback((data: T) => setState(s => ({ open: true, key: s.key + 1, data })), []);
  const setOpen = useCallback((open: boolean) => setState(s => ({ ...s, open })), []);
  return { ...state, show, setOpen };
}
