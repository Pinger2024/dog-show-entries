/** The browser's page stores the steward's kept pages live in: filled by
 *  lib/steward-kept.ts, read by the service worker (src/app/sw.ts). On their own
 *  here so the worker doesn't carry the rest. */
export const PAGE_STORE = 'remi-steward-pages';
export const FILE_STORE = 'remi-steward-files';
