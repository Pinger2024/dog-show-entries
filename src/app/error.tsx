'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';

// ─── Inlined chunk recovery ──────────────────────────────────────
// Error boundaries are the LAST LINE OF DEFENSE.  They must NEVER
// import from shared chunks that could themselves be stale/missing
// after a deploy.  Every helper is inlined here on purpose.
// ─────────────────────────────────────────────────────────────────

const RELOAD_GUARD_KEY = 'remi-error-reload';

// Hard lifetime cap on AUTOMATIC recovery reloads — kept in sync (by value, not
// import) with src/lib/chunk-recovery.ts. Error boundaries must never import
// shared chunks that could themselves be stale after a deploy, so the cap is
// inlined. Once exceeded we stop auto-reloading and leave the user the manual
// "Clear Cache & Reload" button, so recovery can never become an iOS-Safari
// "A problem repeatedly occurred" storm.
const AUTO_RELOAD_COUNT_KEY = 'remi-auto-reloads-total';
const AUTO_RELOAD_CAP = 2;

function canAutoReload(): boolean {
  try {
    return (Number(localStorage.getItem(AUTO_RELOAD_COUNT_KEY) || '0') || 0) < AUTO_RELOAD_CAP;
  } catch {
    return true;
  }
}

function isChunkError(msg: string): boolean {
  return (
    msg.includes('ChunkLoadError') ||
    msg.includes('Loading chunk') ||
    msg.includes('Failed to load chunk') ||
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('error loading dynamically imported module')
  );
}

/** `automatic`: nobody asked for this, so leave a steward's kept pages
 *  (lib/steward-kept.ts) alone. A file that wouldn't load is most likely the
 *  signal, and reloading asks Remi for the page first anyway. */
async function clearCachesAndReload(automatic = false) {
  const keep = !navigator.onLine || (automatic && 'caches' in window && (await caches.has('remi-steward-pages').catch(() => false)));
  try {
    if (!keep) {
      if ('caches' in window) {
        const names = await caches.keys();
        await Promise.all(names.map((n) => caches.delete(n)));
      }
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((reg) => reg.unregister()));
      }
    }
  } catch {
    // Best-effort — proceed to reload even if cleanup fails
  }
  try {
    const n = Number(localStorage.getItem(AUTO_RELOAD_COUNT_KEY) || '0') || 0;
    localStorage.setItem(AUTO_RELOAD_COUNT_KEY, String(n + 1));
  } catch {
    // private mode — the one-shot guard still bounds us
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('_r', Date.now().toString());
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}

// ─── Component ───────────────────────────────────────────────────

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [autoRecovering, setAutoRecovering] = useState(false);

  useEffect(() => {
    console.error('Unhandled error:', error);

    // Report to server so we can see client errors in Render logs
    try {
      fetch('/api/client-error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          boundary: 'error.tsx',
          message: error.message,
          stack: error.stack?.slice(0, 2000),
          digest: error.digest,
          url: window.location.href,
        }),
      }).catch(() => {});
    } catch {
      // Best-effort reporting
    }

    if (isChunkError(error.message || '') && canAutoReload()) {
      if (!sessionStorage.getItem(RELOAD_GUARD_KEY)) {
        sessionStorage.setItem(RELOAD_GUARD_KEY, '1');
        setAutoRecovering(true);
        clearCachesAndReload(true);
      }
    }

    // React bug #310 "Rendered more hooks than during the previous render"
    // is a known transient error in React's router. Auto-retry once silently.
    // https://github.com/facebook/react/issues/33580
    if (
      (error.message?.includes('#310') || error.message?.includes('Rendered more hooks than')) &&
      !sessionStorage.getItem('remi-react-310-retry') &&
      canAutoReload()
    ) {
      sessionStorage.setItem('remi-react-310-retry', '1');
      reset();
    }
  }, [error, reset]);

  if (autoRecovering) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
        <h1 className="font-serif text-3xl font-bold text-primary">Remi</h1>
        <p className="mt-4 text-lg">Updating — one moment...</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="font-serif text-6xl font-bold text-primary">500</h1>
      <p className="mt-4 text-xl font-medium">Something went wrong</p>
      <p className="mt-2 max-w-md text-muted-foreground">
        An unexpected error occurred. Please try again or contact support if the
        problem persists.
      </p>
      <div className="mt-8 flex gap-3">
        <Button onClick={reset}>Try Again</Button>
        <Button variant="outline" onClick={() => clearCachesAndReload()}>
          Clear Cache &amp; Reload
        </Button>
      </div>
      {error.message && (
        <p className="mt-6 max-w-lg break-all rounded bg-muted px-3 py-2 font-mono text-[0.6875rem] text-muted-foreground">
          {error.message}
        </p>
      )}
    </div>
  );
}
