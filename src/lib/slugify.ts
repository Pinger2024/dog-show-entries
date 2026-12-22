/**
 * Generate a URL-friendly slug from a show name and start date.
 * e.g. "Clyde Valley GSD Open Show" + "2026-03-15" → "clyde-valley-gsd-open-show-2026"
 */
export function generateShowSlug(name: string, startDate: string): string {
  const year = startDate.slice(0, 4);
  const base = name
    .toLowerCase()
    .replace(/['']/g, '')           // remove apostrophes
    .replace(/&/g, 'and')           // & → and
    .replace(/[^a-z0-9]+/g, '-')    // non-alphanumeric → hyphen
    .replace(/^-+|-+$/g, '');       // trim leading/trailing hyphens

  return `${base}-${year}`;
}

/** Sanitise a string for use as a filename (preserves case). */
export function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9]/g, '-');
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Test whether a string looks like a UUID v4 */
export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

const NOBODYS_ID = '00000000-0000-0000-0000-000000000000';

/**
 * An id from a web address, safe to look up. The database refuses a half-copied
 * one with an error, so the person got a blank failure and not the route's own
 * "this link is not valid". Nothing has the all-zero id, so that is what it
 * looks up instead.
 */
export const idFromLink = (value: string): string => (isUuid(value) ? value : NOBODYS_ID);
