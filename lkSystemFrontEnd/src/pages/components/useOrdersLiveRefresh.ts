import { useCallback, useEffect, useRef, useState } from 'react';

import { useWebSocket } from '@/hooks/useWebSocket';

// Fallback poll cadence: fast while the realtime socket is down, slow while it
// is up (the socket drives immediacy; the slow poll self-heals missed events).
const POLL_MS_WHEN_OFFLINE = 5_000;
const POLL_MS_WHEN_LIVE = 20_000;
// A burst of socket signals (e.g. a large WooCommerce import) is coalesced into
// at most one refresh per window.
const SOCKET_DEBOUNCE_MS = 600;

/**
 * Keeps an order list live without disturbing the user:
 *   - a silent refresh on realtime signals (bursts coalesced),
 *   - a fallback poll, and a refresh when the tab becomes visible again,
 *   - every tick is skipped while the tab is hidden or `isBlocked()` is true
 *     (detail open, rows selected, a mutation in flight…).
 * Always calls the LATEST `refresh` (no stale closures) and cleans every timer
 * and listener up on unmount. Returns whether the realtime socket is connected.
 */
export function useOrdersLiveRefresh(refresh: () => void, isBlocked: () => boolean) {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const blockedRef = useRef(isBlocked);
  blockedRef.current = isBlocked;
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [connected, setConnected] = useState(false);

  const tick = useCallback(() => {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (blockedRef.current()) return;
    refreshRef.current();
  }, []);

  useEffect(() => {
    const id = window.setInterval(tick, connected ? POLL_MS_WHEN_LIVE : POLL_MS_WHEN_OFFLINE);
    const onVisible = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [connected, tick]);

  const onSocketMessage = useCallback(() => {
    if (debounceRef.current) return; // a refresh is already queued this window
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      tick();
    }, SOCKET_DEBOUNCE_MS);
  }, [tick]);

  useEffect(() => () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
  }, []);

  useWebSocket({
    path: '/ws/orders/',
    onMessage: onSocketMessage,
    onStatusChange: setConnected,
  });

  return connected;
}
