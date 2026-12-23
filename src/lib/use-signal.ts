import { useSyncExternalStore } from 'react';

function subscribe(cb: () => void) {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

/** False when the phone itself says it has no connection. */
export function usePhoneOnline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}
