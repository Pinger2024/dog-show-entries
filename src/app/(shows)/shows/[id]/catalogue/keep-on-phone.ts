import { useEffect } from 'react';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { claimPhone, keepAnswers, keepPages, restoreKept } from '@/lib/steward-kept';

/** Keeps the catalogue on this person's phone for the day, page and all, so it
 *  opens again with no signal. `now` once there is a catalogue to keep. */
export function useKeptCatalogue(userId: string | null, now: boolean) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!userId) return;
    try {
      restoreKept(queryClient, window.localStorage, userId);
    } catch {
      return; // Private browsing: nothing is kept.
    }
    // React Query takes it that a page opens with signal. One opened from the
    // phone's own copy would then never ask Remi for a newer one.
    onlineManager.setOnline(navigator.onLine);
  }, [userId, queryClient]);

  useEffect(() => {
    if (!userId || !now) return;
    let stopKeeping = () => {};
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const store = window.localStorage;
      stopKeeping = keepAnswers(queryClient, store, userId);
      const claimed = claimPhone(store, userId);
      // Let the page finish first.
      timer = setTimeout(() => {
        const { origin, pathname } = window.location;
        claimed.then(() => keepPages([pathname], origin, stop.signal, userId)).catch(() => {
          // Lost the signal part way: kept next time the page opens with some.
        });
      }, 1500);
    } catch {
      // Private browsing: it still works while it stays open.
    }
    return () => {
      stopKeeping();
      stop.abort();
      clearTimeout(timer);
    };
  }, [userId, now, queryClient]);
}
