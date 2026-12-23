'use client';

import { useEffect } from 'react';

/** Registers the service worker (src/app/sw.ts) on a phone that opens the steward's
 *  pages, or a catalogue on show day. */
export function StewardWorker() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/serwist/sw.js', { scope: '/' }).catch(() => {
      // Private browsing, or blocked: the page still works while it stays open.
    });
  }, []);
  return null;
}

/** The worker every visitor used to get. It controlled no page and held 2 MB. */
export async function removeOldWorker() {
  const registrations = await navigator.serviceWorker.getRegistrations();
  const old = registrations.filter((r) => new URL(r.scope).pathname === '/serwist/');
  if (old.length === 0) return;
  await Promise.all(old.map((r) => r.unregister()));
  const names = await caches.keys();
  await Promise.all(names.filter((n) => n.startsWith('serwist-') && n.endsWith('/serwist/')).map((n) => caches.delete(n)));
}
