/**
 * ONE owner for "which breeds have CCs at this show" as the fee bands need it
 * (`FeeBandShow.ccBreedIds`, lib/fee-calc.ts). Read from show_breeds.cc_offered —
 * the per-breed CC allocation the class manager sets on a group / general
 * championship show.
 *
 * Every RKC pricing path loads it from here: orders.checkout, the
 * secretary's manual entry, entry class changes, and shows.getById (which
 * hands the same list to the enter page, so the preview prices a CC breed
 * exactly as checkout does). Only breed ids — nothing private.
 */
import { and, eq } from 'drizzle-orm';
import type { db as Database } from '@/server/db';
import { showBreeds } from '@/server/db/schema';
import type { FeeBandShow } from '@/lib/fee-calc';

export async function ccBreedIdsAtShow(database: Pick<typeof Database, 'select'>, showId: string): Promise<string[]> {
  const rows = await database
    .select({ breedId: showBreeds.breedId })
    .from(showBreeds)
    .where(and(eq(showBreeds.showId, showId), eq(showBreeds.ccOffered, true)));
  return rows.map((r) => r.breedId);
}

/** The show as `classFeeBand` / `classPricingInputs` need it. */
export async function feeBandShow(
  database: typeof Database,
  show: { id: string; showScope: string | null; showType: string | null; showRuleset?: string | null },
): Promise<FeeBandShow> {
  return {
    showScope: show.showScope,
    showType: show.showType,
    showRuleset: show.showRuleset ?? null,
    ccBreedIds: await ccBreedIdsAtShow(database, show.id),
  };
}
