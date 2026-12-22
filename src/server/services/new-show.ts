import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { shows } from '@/server/db/schema';
import { entryCloseFloorMessage, isCloseDateWithinFloor, type CloseDateField } from '@/lib/entry-close-rules';
import { generateShowSlug } from '@/lib/slugify';
import type { ClassOrderDb } from './class-order';

/** What every way of making a show does first: Create New Show, and "same as
 *  last time" (copy-show.ts). */

/**
 * Mandy's hard rule (2026-08-04, "two weeks give or take a day"): entries — and
 * postal entries — must close at least 13 calendar days before the show starts,
 * every show type. This also covers "the close date must be before the show".
 */
export function assertClosingDates(show: { startDate: string; entryCloseDate?: string; postalCloseDate?: string }): void {
  const check = (date: string | undefined, field: CloseDateField) => {
    if (date && !isCloseDateWithinFloor(date, show.startDate)) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: entryCloseFloorMessage(show.startDate, field) });
    }
  };
  check(show.entryCloseDate, 'entry close date');
  check(show.postalCloseDate, 'postal close date');
}

/** The show's web address: its name and date, with a number if that is taken. */
export async function newShowSlug(db: ClassOrderDb, name: string, startDate: string): Promise<string> {
  const base = generateShowSlug(name, startDate);
  let slug = base;
  let suffix = 2;
  while (await db.query.shows.findFirst({ where: eq(shows.slug, slug), columns: { id: true } })) {
    slug = `${base}-${suffix++}`;
  }
  return slug;
}
