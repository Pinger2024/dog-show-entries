/// <reference no-default-lib="true" />
/// <reference lib="esnext" />
/// <reference lib="webworker" />
import { CacheFirst, NetworkFirst, NetworkOnly, Serwist } from 'serwist';
import { FILE_STORE, PAGE_STORE } from '../lib/steward-page-stores';

declare const self: ServiceWorkerGlobalScope;

/**
 * Lets the STEWARD's pages open with no signal, and nothing else. It is only
 * registered for /steward (components/pwa/steward-worker.tsx).
 *
 * It never answers for /api: a saved answer handed back on a weak signal would
 * show a dog the steward has just placed as not placed. What the phone knows
 * about a class is lib/steward-kept.ts's business.
 *
 * It keeps no list of files to fetch in advance either. The old one made every
 * visitor's phone download 2 MB, again after each release, and controlled no
 * page at all. The pages say what to keep (keepPages).
 */
const NO_SIGNAL_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>No signal</title></head>
<body style="margin:0;background:#f7f4ec;color:#1f2a24;font:18px/1.5 system-ui,sans-serif"><main style="max-width:24rem;margin:0 auto;padding:4rem 1.25rem;text-align:center">
<h1 style="font-size:1.5rem;margin:0 0 .75rem">No signal</h1>
<p style="margin:0 0 1.5rem">This page isn't on your phone yet, so it needs the signal to come back. Any results you've already put in are safe.</p>
<button onclick="location.reload()" style="font:inherit;font-weight:600;width:100%;min-height:3rem;border:0;border-radius:.75rem;background:#1f6b3f;color:#fff">Try again</button>
<p style="margin:1.25rem 0 0"><a href="/steward" style="color:#1f6b3f;font-weight:600;display:inline-block;padding:.75rem">My Shows</a></p>
</main></body></html>`;

const serwist = new Serwist({
  // skipWaiting stays OFF: UpdateNotification asks first, then sends SKIP_WAITING.
  skipWaiting: false,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    {
      matcher: ({ request, sameOrigin, url }) =>
        sameOrigin && request.mode === 'navigate' && url.pathname.startsWith('/steward'),
      handler: new NetworkFirst({
        cacheName: PAGE_STORE,
        networkTimeoutSeconds: 8,
        matchOptions: { ignoreVary: true, ignoreSearch: true },
        plugins: [
          {
            // keepPages does the keeping: it checks the page is the one asked for.
            cacheWillUpdate: async () => null,
            handlerDidError: async () =>
              new Response(NO_SIGNAL_PAGE, { headers: { 'content-type': 'text/html; charset=utf-8' } }),
          },
        ],
      }),
    },
    {
      // Files with the build's hash in the name: never change, so the copy is as good.
      matcher: ({ sameOrigin, url }) => sameOrigin && url.pathname.startsWith('/_next/static/'),
      handler: new CacheFirst({ cacheName: FILE_STORE, matchOptions: { ignoreVary: true } }),
    },
    {
      // Moving between pages. If this gives up, Next asks for the whole page
      // instead, and the rule above has it.
      matcher: ({ request, sameOrigin }) => sameOrigin && request.headers.get('RSC') === '1',
      handler: new NetworkOnly({ networkTimeoutSeconds: 8 }),
    },
  ],
});

serwist.addEventListeners();

// Allow the page to trigger skipWaiting on-demand (via UpdateNotification)
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
