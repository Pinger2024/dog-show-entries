import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { KEEP_COMING_UP, KEEP_FOR_MS, classesToKeep, filesInPage, forgetKept, isShowOn, keepAnswers, keepPages, passPhoneTo, restoreKept } from '../steward-kept';

function phone() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; },
  };
}
const CLASS = [['steward', 'getClassEntries'], { input: { showClassId: 'c' }, type: 'query' }];

describe("what a steward's phone keeps", () => {
  it('opens a class from the phone, dates and all, once the page has been closed', () => {
    const store = phone();
    const first = new QueryClient();
    const stop = keepAnswers(first, store, 'u');
    first.setQueryData(CLASS, { entries: [1], made: new Date('2026-12-23T09:00:00Z') });
    first.setQueryData([['orders', 'mine'], {}], { secret: true });
    stop();
    expect(store.length).toBe(1);

    const later = new QueryClient();
    restoreKept(later, store, 'u');
    expect(later.getQueryData(CLASS)).toEqual({ entries: [1], made: new Date('2026-12-23T09:00:00Z') });
  });
  it('keeps what the page already had, but never a copy of its own copy', () => {
    const store = phone();
    const first = new QueryClient();
    first.setQueryData(CLASS, 'here before');
    keepAnswers(first, store, 'u');
    expect(store.length).toBe(1);
    const later = new QueryClient();
    restoreKept(later, store, 'u');
    keepAnswers(later, store, 'u');
    // Written again it would carry no date, and be thrown away as old.
    const last = new QueryClient();
    restoreKept(last, store, 'u');
    expect(last.getQueryData(CLASS)).toBe('here before');
  });
  it('still asks Remi: a copy from the phone never passes for a new answer', () => {
    const store = phone();
    const first = new QueryClient();
    keepAnswers(first, store, 'u');
    first.setQueryData(CLASS, 'a moment ago');
    const later = new QueryClient();
    restoreKept(later, store, 'u');
    expect(later.getQueryCache().find({ queryKey: CLASS })!.isStaleByTime(30_000)).toBe(true);
  });
  it('never puts an old copy over what the page already has', () => {
    const store = phone();
    const first = new QueryClient();
    keepAnswers(first, store, 'u');
    first.setQueryData(CLASS, 'old');
    const later = new QueryClient();
    later.setQueryData(CLASS, 'new');
    restoreKept(later, store, 'u');
    expect(later.getQueryData(CLASS)).toBe('new');
  });
  it('is thrown away when it is old, and when someone else signs in', () => {
    const store = phone();
    const first = new QueryClient();
    keepAnswers(first, store, 'u');
    first.setQueryData(CLASS, 'x');
    forgetKept(store, 'u');
    expect(store.length).toBe(1);
    const later = new QueryClient();
    restoreKept(later, store, 'u', Date.now() + KEEP_FOR_MS + 1000);
    expect(later.getQueryData(CLASS)).toBeUndefined();
    expect(store.length).toBe(0);
    first.setQueryData(CLASS, 'y');
    forgetKept(store, 'someone-else');
    expect(store.length).toBe(0);
  });
  it('goes when somebody else signs in on any page, and only then', async () => {
    const store = phone();
    const client = new QueryClient();
    await passPhoneTo(store, 'me');
    expect(store.length).toBe(0);
    store.setItem('remi-steward-kept-by', 'me');
    keepAnswers(client, store, 'me');
    client.setQueryData(CLASS, 'x');
    await passPhoneTo(store, 'me');
    expect(store.length).toBe(2);
    await passPhoneTo(store, 'my husband');
    const later = new QueryClient();
    restoreKept(later, store, 'me');
    expect(later.getQueryData(CLASS)).toBeUndefined();
    expect(store.getItem('remi-steward-kept-by')).toBe('my husband');
  });
  describe('a page', () => {
    afterEach(() => vi.unstubAllGlobals());
    it('made for somebody signed out never replaces the good one', async () => {
      const put = vi.fn();
      vi.stubGlobal('caches', { open: async () => ({ keys: async () => [], put }) });
      vi.stubGlobal('fetch', async () => new Response('<p>Please sign in</p>'));
      await keepPages(['/shows/a/catalogue'], 'https://x', undefined, 'user-1');
      expect(put).not.toHaveBeenCalled();
      vi.stubGlobal('fetch', async () => new Response('<script>{"userId":"user-1"}</script>'));
      await keepPages(['/shows/a/catalogue'], 'https://x', undefined, 'user-1');
      expect(put).toHaveBeenCalledTimes(1);
    });
  });
  it('keeps a whole breed show, and the classes coming up at a big one', () => {
    const cs = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i) }));
    expect(classesToKeep(cs(40), '39')).toHaveLength(40);
    expect(classesToKeep(cs(300), '100').map((c) => c.id)).toEqual(Array.from({ length: KEEP_COMING_UP + 1 }, (_, i) => String(100 + i)));
    expect(classesToKeep(cs(300))[0]!.id).toBe('0');
  });
  it('only while the show is on', () => {
    expect(isShowOn('2026-12-23', '2026-12-22')).toBe(false);
    expect(isShowOn('2026-12-23', '2026-12-23')).toBe(true);
    expect(isShowOn('2026-12-31', '2027-01-01')).toBe(true);
    expect(isShowOn('2026-12-23', '2026-12-27')).toBe(false);
  });
  it('finds the files a page needs', () => {
    const html = '<script src="/_next/static/chunks/a1.js" async></script><link href="/_next/static/chunks/b.css"><script>self.__next_f.push([1,"[\\"/_next/static/chunks/c-2.js\\",\\"static/chunks/d.js\\"]"])</script>';
    expect(filesInPage(html).sort()).toEqual(['/_next/static/chunks/a1.js', '/_next/static/chunks/b.css', '/_next/static/chunks/c-2.js', '/_next/static/chunks/d.js']);
  });
});
