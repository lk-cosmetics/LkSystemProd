import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';

/**
 * Keeps what is open on a list page in its URL (`?doc=12`, `?edit=new`).
 *
 * Opening adds one history entry, so the phone's Back button closes the panel
 * instead of leaving the page, and a refresh or a shared link reopens it.
 * Going from one panel to another replaces that entry: Back always returns
 * to the list.
 */
export function useUrlPanel<K extends string>(names: readonly K[]) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const state = useLocation().state as { panel?: boolean } | null;

  const name = names.find(key => params.has(key)) ?? null;
  const panel = name ? { name, value: params.get(name) ?? '' } : null;

  const open = (key: K, value: string | number) =>
    setParams({ [key]: String(value) }, panel ? { replace: true, state } : { state: { panel: true } });

  const close = () => {
    if (!panel) return;
    if (state?.panel) void navigate(-1);
    else setParams({}, { replace: true });
  };

  return { panel, open, close };
}

/** A panel value as a record id, or null when it is not one. */
export const panelId = (value: string | undefined) => (value && /^\d+$/.test(value) ? Number(value) : null);
