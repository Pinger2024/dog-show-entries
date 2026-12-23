/// <reference no-default-lib="true" />
/// <reference lib="esnext" />
/// <reference lib="webworker" />
import { NetworkFirst, NetworkOnly, Serwist } from 'serwist';
import { FILE_STORE, PAGE_STORE, isCataloguePage, isKeptPage } from '../lib/steward-page-stores';

declare const self: ServiceWorkerGlobalScope;

/**
 * Lets the STEWARD's pages and a show's catalogue open with no signal, and
 * nothing else. Only a phone that has opened one of them on show day gets it
 * (components/pwa/steward-worker.tsx). It covers the whole site because the
 * installed app opens on the dashboard: with no signal, every other page says so
 * and offers what is on the phone.
 *
 * It never answers for Remi (/api): a saved answer handed back on a weak signal would
 * show a dog the steward has just placed as not placed. What the phone knows
 * about a class is lib/steward-kept.ts's business.
 *
 * It keeps no list of files to fetch in advance either. The old one made every
 * visitor's phone download 2 MB, again after each release, and controlled no
 * page at all. The pages say what to keep (keepPages).
 */
async function noSignalPage(): Promise<string> {
  const kept = await caches.open(PAGE_STORE).then((c) => c.keys()).catch(() => []);
  const paths = kept.map((r) => new URL(r.url).pathname);
  const steward = paths.includes('/steward');
  const links = [
    ...(steward ? [['/steward', 'My Shows']] : []),
    ...paths.filter(isCataloguePage).map((path) => [path, 'Open the catalogue']),
  ];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>No signal</title></head>
<body style="margin:0;background:#f7f4ec;color:#1f2a24;font:18px/1.5 system-ui,sans-serif"><main style="max-width:24rem;margin:0 auto;padding:4rem 1.25rem;text-align:center">
<h1 style="font-size:1.5rem;margin:0 0 .75rem">No signal</h1>
<p style="margin:0 0 1.5rem">This page isn't on your phone yet, so it needs the signal to come back.${steward ? " Any results you've already put in are safe." : ''}</p>
<button onclick="location.reload()" style="font:inherit;font-weight:600;width:100%;min-height:3rem;border:0;border-radius:.75rem;background:#1f6b3f;color:#fff">Try again</button>
${links.map(([href, name]) => `<p style="margin:1.25rem 0 0"><a href="${href}" style="color:#1f6b3f;font-weight:600;display:inline-block;padding:.75rem">${name}</a></p>`).join('')}
</main></body></html>`;
}

const saySo = {
  handlerDidError: async () => new Response(await noSignalPage(), { headers: { 'content-type': 'text/html; charset=utf-8' } }),
};

const serwist = new Serwist({
  // skipWaiting stays OFF: UpdateNotification asks first, then sends SKIP_WAITING.
  skipWaiting: false,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    {
      matcher: ({ request, sameOrigin, url }) =>
        sameOrigin && request.mode === 'navigate' && isKeptPage(url.pathname),
      handler: new NetworkFirst({
        cacheName: PAGE_STORE,
        networkTimeoutSeconds: 8,
        matchOptions: { ignoreVary: true, ignoreSearch: true },
        // keepPages does the keeping: it checks the page is the one asked for.
        plugins: [{ cacheWillUpdate: async () => null }, saySo],
      }),
    },
    {
      // Any other page. Not /api: those are documents being downloaded.
      matcher: ({ request, sameOrigin, url }) =>
        sameOrigin && request.mode === 'navigate' && !url.pathname.startsWith('/api/'),
      handler: new NetworkOnly({ plugins: [saySo] }),
    },
    {
      // Files with the build's hash in the name: never change, so the copy is as good.
      matcher: ({ sameOrigin, url }) => sameOrigin && url.pathname.startsWith('/_next/static/'),
      handler: async ({ request }) =>
        (await caches.match(request, { cacheName: FILE_STORE, ignoreVary: true })) ?? fetch(request),
    },
    {
      // Moving between pages. If this gives up, Next asks for the whole page
      // instead, and the rule above has it.
      matcher: ({ request, sameOrigin, url }) =>
        sameOrigin && isKeptPage(url.pathname) && request.headers.get('RSC') === '1',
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
