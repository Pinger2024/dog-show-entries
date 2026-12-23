/**
 * What a phone keeps so a steward's class pages, and the catalogue an exhibitor
 * paid for (components/shows/phone-catalogue.tsx), still open with no signal:
 * the answers behind them (in localStorage) and the pages themselves (in the
 * browser's page store, which src/app/sw.ts reads when the network fails).
 *
 * Only from show day: until then neither can see who is entered. All of it
 * goes at sign-out, when someone else signs in, or after {@link KEEP_FOR_MS}.
 */
import superjson from 'superjson';
import { todayInLondon } from '@/lib/date-utils';
import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';
import type { OutboxStore } from '@/lib/steward-outbox';
import { FILE_STORE, PAGE_STORE } from '@/lib/steward-page-stores';

export const KEEP_FOR_MS = 36 * 60 * 60 * 1000;

/** Show day, and the few after it for a show that runs on. An old show's
 *  classes are never kept. */
export function isShowOn(startDate: string, today = todayInLondon()): boolean {
  if (today < startDate) return false;
  const days = (Date.parse(today) - Date.parse(startDate)) / 86_400_000;
  return days < 4;
}

/** The answers the class list, class page and catalogue are drawn from. */
const KEPT_ANSWERS = new Set([
  'steward.getMyShows',
  'steward.getShowClasses',
  'steward.getResultsSummary',
  'steward.getResultsLockStatus',
  'steward.getClassEntries',
  'shows.getById',
  'shows.getCatalogueAccess',
  'shows.getPhoneCatalogue',
  'shows.getPhoneCatalogueResults',
]);

const PREFIX = 'remi-steward-kept:';
type KeptStore = OutboxStore & Pick<Storage, 'removeItem' | 'key' | 'length'>;

function answerName(key: QueryKey): string {
  return Array.isArray(key[0]) ? key[0].join('.') : '';
}

function keptKeys(store: KeptStore): string[] {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k?.startsWith(PREFIX)) keys.push(k);
  }
  return keys;
}

/** Drop everything kept except this person's (all of it when none is given). */
export function forgetKept(store: KeptStore, exceptUserId?: string) {
  for (const k of keptKeys(store)) {
    if (!exceptUserId || !k.startsWith(`${PREFIX}${exceptUserId}:`)) store.removeItem(k);
  }
}

/** Put what the phone kept into the page. Never over an answer it already has. */
export function restoreKept(client: QueryClient, store: KeptStore, userId: string, now = Date.now()) {
  for (const k of keptKeys(store)) {
    if (!k.startsWith(`${PREFIX}${userId}:`)) continue;
    try {
      const { key, data, at } = superjson.parse<{ key: QueryKey; data: unknown; at: number }>(store.getItem(k) ?? '');
      if (now - at > KEEP_FOR_MS) store.removeItem(k);
      // Marked as old however new it is, so the page asks Remi for a better one.
      else if (client.getQueryData(key) === undefined) client.setQueryData(key, data, { updatedAt: 0 });
    } catch {
      store.removeItem(k);
    }
  }
}

/** Keep each answer the page has, and each as it arrives or changes. Returns the way to stop. */
export function keepAnswers(client: QueryClient, store: KeptStore, userId: string): () => void {
  for (const name of KEPT_ANSWERS) {
    // Held for the day in the open page too, not dropped after five minutes.
    client.setQueryDefaults([name.split('.')], { gcTime: KEEP_FOR_MS });
  }
  const keep = ({ queryKey, queryHash, state }: Query) => {
    // One put back from the phone has no date of its own: it is there already.
    if (!isKeptAnswer(queryKey) || state.data === undefined || !state.dataUpdatedAt) return;
    const text = superjson.stringify({ key: queryKey, data: state.data, at: state.dataUpdatedAt });
    try {
      store.setItem(`${PREFIX}${userId}:${queryHash}`, text);
    } catch {
      // The phone is full. The steward's own saves matter more than these
      // copies, so make room and carry on without them.
      forgetKept(store);
    }
  };
  client.getQueryCache().getAll().forEach(keep);
  return client.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'success') keep(event.query);
  });
}

/** How many classes to get ready. A breed show's all fit; at a show of many
 *  breeds a steward works one ring, so it is the classes coming up next. */
export const KEEP_WHOLE_SHOW = 60;
export const KEEP_COMING_UP = 12;

export function classesToKeep<C extends { id: string }>(inOrder: readonly C[], currentId?: string): C[] {
  if (inOrder.length <= KEEP_WHOLE_SHOW) return [...inOrder];
  const at = Math.max(0, inOrder.findIndex((c) => c.id === currentId));
  return inOrder.slice(at, at + 1 + KEEP_COMING_UP);
}


/** The files a page needs to run, read out of the page itself. */
export function filesInPage(html: string): string[] {
  const found = html.match(/\/?_next\/static\/[\w./~%()[\]@-]+?\.(?:js|css|woff2)/g) ?? [];
  const inData = html.match(/(?<=["\\])static\/chunks\/[\w./~%()[\]@-]+?\.(?:js|css)/g) ?? [];
  return [...new Set([...found.map((f) => (f.startsWith('/') ? f : `/${f}`)), ...inData.map((f) => `/_next/${f}`)])];
}

/** Keep these pages, and the files they need, for when there is no signal.
 *  Throws if the signal goes part way: a page is only ever kept whole, and the
 *  copy already on the phone stays until there is a better one. `madeFor` is
 *  whose page it has to be, where someone signed out gets a page too. */
export async function keepPages(paths: readonly string[], origin: string, signal?: AbortSignal, madeFor?: string): Promise<void> {
  if (!('caches' in globalThis)) return;
  const [pages, files] = await Promise.all([caches.open(PAGE_STORE), caches.open(FILE_STORE)]);
  const have = new Set((await files.keys()).map((r) => new URL(r.url).pathname));
  for (const path of paths) {
    const res = await fetch(path, { headers: { accept: 'text/html' }, credentials: 'same-origin', signal });
    // Signed out, or the class has gone: the page that came back isn't this one.
    if (!res.ok || res.redirected) continue;
    const html = await res.clone().text();
    if (madeFor && !html.includes(madeFor)) continue;
    const missing = filesInPage(html).filter((f) => !have.has(f));
    const got = await Promise.all(missing.map(async (f) => [f, await fetch(f, { signal })] as const));
    if (got.some(([, r]) => !r.ok)) throw new Error('A file this page needs could not be kept');
    signal?.throwIfAborted();
    await Promise.all(got.map(([f, r]) => files.put(`${origin}${f}`, r)));
    for (const f of missing) have.add(f);
    signal?.throwIfAborted();
    await pages.put(`${origin}${path}`, res);
  }
}

/** Throw away the kept pages (sign-out, or someone else's phone now). */
export async function forgetPages(): Promise<void> {
  if (!('caches' in globalThis)) return;
  await Promise.all([caches.delete(PAGE_STORE), caches.delete(FILE_STORE)]);
}

const OWNER = 'remi-steward-kept-by';

/** The pages carry the name of whoever they were kept for, so a new person
 *  signing in on the phone starts with none. */
export async function claimPhone(store: KeptStore, userId: string): Promise<void> {
  forgetKept(store, userId);
  if (store.getItem(OWNER) === userId) return;
  await forgetPages();
  store.setItem(OWNER, userId);
}

/** Someone has signed in, on any page: what this phone kept for anybody else goes. */
export async function passPhoneTo(store: KeptStore, userId: string): Promise<void> {
  const owner = store.getItem(OWNER);
  if (owner && owner !== userId) await claimPhone(store, userId);
}

/** Is this one of the answers the phone keeps? */
export const isKeptAnswer = (key: QueryKey) => KEPT_ANSWERS.has(answerName(key));

/** Nothing of the show stays on the phone after sign-out, except saves Remi
 *  hasn't got: they go when this person next signs in here. */
export async function forgetStewardPhone(): Promise<void> {
  try {
    forgetKept(window.localStorage);
    window.localStorage.removeItem(OWNER);
  } catch {
    // Private browsing: nothing was kept.
  }
  await forgetPages().catch(() => {});
}
