/**
 * The database half of the late online entry surcharge (27 Nov 2026) — "once
 * per DOG per show". The rule itself (who pays, how much, from when) lives in
 * lib/fee-calc.ts (`showLateEntrySurcharge`, `computeOrderFees`); this file
 * only answers "which of these dogs is already at the show", for orders.checkout
 * and the enter-page preview (entries.lateEntryStanding), so the two can never
 * disagree.
 */
import { inArray } from 'drizzle-orm';
import type { db as Database } from '@/server/db';
import { entries } from '@/server/db/schema';
import { onlineCheckoutLateEntry, showLateEntrySurcharge, type LateEntryChannel, type LateEntrySurchargeColumns } from '@/lib/fee-calc';
import { placeHeldAtShowConditions } from './regional-pricing';
import { heldPayingEntries } from './package-pricing';

/**
 * Which of `dogIds` already hold a place at this show as a PAYING dog —
 * whoever entered them (a co-owner's basket counts: the rule is per dog, not
 * per exhibitor). Held place = `placeHeldAtShowConditions` (settled order or
 * a secretary's manual entry; not cancelled / withdrawn / deleted); paying =
 * at least one normal class (`heldPayingEntries`, the package's rule).
 *
 * So, written down (27 Nov 2026): an earlier NFC-only or Special-Award-only
 * entry does NOT count — that dog never paid the surcharge, so it pays it the
 * first time it enters a normal class after the date. An earlier WITHDRAWN or
 * cancelled entry does not count either — the dog left the show, and coming
 * back after the date is a new late entry. A dog entered by post (manual
 * entry) before or after the date DOES count — it is at the show.
 */
export async function dogsAlreadyEnteredAtShow(
  database: typeof Database,
  params: { showId: string; dogIds: readonly string[] },
): Promise<string[]> {
  const dogIds = [...new Set(params.dogIds)];
  if (dogIds.length === 0) return [];
  const held = await heldPayingEntries(database, [
    ...placeHeldAtShowConditions(params.showId),
    inArray(entries.dogId, dogIds),
  ]);
  const found = new Set<string>();
  for (const e of held.values()) if (e.dogId) found.add(e.dogId);
  return dogIds.filter((id) => found.has(id));
}

/**
 * The late-entry channel for an online basket checked out NOW (server time)
 * — what orders.checkout hands `buildFeeContext`. Skips the query when the
 * show has no surcharge.
 */
export async function onlineCheckoutLateEntryNow(
  database: typeof Database,
  params: { show: LateEntrySurchargeColumns & { id: string }; dogIds: readonly string[]; at?: Date },
): Promise<LateEntryChannel> {
  const at = params.at ?? new Date();
  const alreadyEntered = showLateEntrySurcharge(params.show)
    ? await dogsAlreadyEnteredAtShow(database, { showId: params.show.id, dogIds: params.dogIds })
    : [];
  return onlineCheckoutLateEntry(params.show, at, alreadyEntered);
}
