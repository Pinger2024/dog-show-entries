/**
 * Progeny Groups at a regional show (British Sieger; Shirley and Mandy,
 * 16 Dec 2026) - the ONE writer of:
 *  - an entry's Progeny Group tickbox after the entry exists
 *    (`entries.progeny_group_consent`; the value stored when an entry is
 *    CREATED comes from progenyGroupConsentToStore in lib/progeny-groups.ts,
 *    which every creation path calls);
 *  - the show's confirmed Progeny Groups (`show_progeny_groups`).
 * What a Progeny Group IS lives in src/lib/progeny-groups.ts.
 * Guarded by src/__tests__/guards/progeny-groups-one-writer.test.ts.
 *
 * Everything here that names an owner or another person's dog is for the
 * SECRETARY only - never return it from an exhibitor-facing procedure.
 */
import { and, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import type { Database } from '@/server/db';
import { entries, shows } from '@/server/db/schema';
import {
  exhibitorProgenyConsentBlock,
  progenyGroupConsentAsked,
  PROGENY_CONSENT_CHANGE_MESSAGES,
} from '@/lib/progeny-groups';

export type ConsentChanger =
  | { by: 'exhibitor'; userId: string }
  /** The router has already checked she runs this show (verifyShowAccess). */
  | { by: 'secretary'; showId: string };

/**
 * Tick or untick an entry's Progeny Group box.
 *  - The exhibitor: their own entry only (anyone else's is "not found"),
 *    until entries close (exhibitorProgenyConsentBlock).
 *  - The secretary: any entry at her show, at any time - owners ring her up.
 * Only a dog's entry at a regional show has the box.
 */
export async function setProgenyGroupConsent(
  db: Database,
  params: { entryId: string; consent: boolean; changer: ConsentChanger },
): Promise<{ entryId: string; showId: string; progenyGroupConsent: boolean }> {
  const [row] = await db
    .select({
      id: entries.id,
      showId: entries.showId,
      exhibitorId: entries.exhibitorId,
      status: entries.status,
      entryType: entries.entryType,
      dogId: entries.dogId,
      deletedAt: entries.deletedAt,
      showRuleset: shows.showRuleset,
      showStatus: shows.status,
      entryCloseDate: shows.entryCloseDate,
    })
    .from(entries)
    .innerJoin(shows, eq(entries.showId, shows.id))
    .where(eq(entries.id, params.entryId));

  const notFound = new TRPCError({ code: 'NOT_FOUND', message: 'Entry not found' });
  if (!row || row.deletedAt) throw notFound;

  const { changer } = params;
  if (changer.by === 'exhibitor') {
    if (row.exhibitorId !== changer.userId) throw notFound;
    const block = exhibitorProgenyConsentBlock(row, {
      showRuleset: row.showRuleset,
      status: row.showStatus,
      entryCloseDate: row.entryCloseDate,
    });
    if (block) {
      throw new TRPCError({
        code: block === 'entries_closed' ? 'FORBIDDEN' : 'BAD_REQUEST',
        message: PROGENY_CONSENT_CHANGE_MESSAGES[block],
      });
    }
  } else {
    if (row.showId !== changer.showId) throw notFound;
    if (!progenyGroupConsentAsked({ showRuleset: row.showRuleset, entryType: row.entryType, hasDog: !!row.dogId })) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: PROGENY_CONSENT_CHANGE_MESSAGES.not_asked });
    }
  }

  await db
    .update(entries)
    .set({ progenyGroupConsent: params.consent, updatedAt: new Date() })
    .where(and(eq(entries.id, row.id), eq(entries.showId, row.showId)));
  return { entryId: row.id, showId: row.showId, progenyGroupConsent: params.consent };
}
