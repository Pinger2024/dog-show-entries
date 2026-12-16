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
import { and, asc, eq, inArray } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import type { Database } from '@/server/db';
import { catalogueEntriesWhere, catalogueNumberAsc, dogOwners, entries, showProgenyGroups, shows } from '@/server/db/schema';
import {
  exhibitorProgenyConsentBlock,
  findProgenyGroupCandidates,
  progenyGroupConsentAsked,
  PROGENY_CONSENT_CHANGE_MESSAGES,
  type ConfirmedProgenyGroupInput,
  type ProgenyCandidate,
  type ProgenyEntryInput,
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

// ── The groups ──────────────────────────────────────────────────────────

/** The shape of a catalogue entry this needs - what buildCatalogueSnapshot
 *  already loads, so the catalogue and the secretary's card read one list. */
export type ProgenySourceEntry = {
  id: string;
  entryType: string;
  progenyGroupConsent: boolean;
  catalogueNumber: string | null;
  dog: {
    id: string;
    registeredName: string;
    kcRegNumber: string | null;
    sex: string | null;
    sireName: string | null;
    sireRegistrationNumber: string | null;
    damName: string | null;
    damRegistrationNumber: string | null;
    owners?: ReadonlyArray<{ ownerName: string; ownerEmail: string; sortOrder?: number | null }> | null;
  } | null;
  exhibitor?: { name: string | null; email: string } | null;
};

/**
 * A show's catalogue entries as findProgenyGroupCandidates reads them: dogs
 * only (junior handlers have none). The contact is the dog's first owner on
 * its record (who the catalogue prints), else the account that entered it.
 * Not-for-competition dogs are included - they are entered and catalogued.
 */
export function toProgenyEntryInputs(rows: readonly ProgenySourceEntry[]): ProgenyEntryInput[] {
  return rows.flatMap((e) => {
    if (!e.dog || e.entryType !== 'standard') return [];
    const owner = [...(e.dog.owners ?? [])].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))[0];
    return [
      {
        entryId: e.id,
        dogId: e.dog.id,
        registeredName: e.dog.registeredName,
        registrationNumber: e.dog.kcRegNumber,
        sex: e.dog.sex,
        catalogueNumber: e.catalogueNumber,
        sireName: e.dog.sireName,
        sireRegistrationNumber: e.dog.sireRegistrationNumber,
        damName: e.dog.damName,
        damRegistrationNumber: e.dog.damRegistrationNumber,
        consent: e.progenyGroupConsent,
        ownerName: owner?.ownerName?.trim() || e.exhibitor?.name || null,
        ownerEmail: owner?.ownerEmail?.trim() || e.exhibitor?.email || null,
      },
    ];
  });
}

/** The groups the secretary has confirmed for a show, oldest first. */
export async function listConfirmedProgenyGroups(db: Database, showId: string): Promise<ConfirmedProgenyGroupInput[]> {
  return db
    .select({
      id: showProgenyGroups.id,
      parentRole: showProgenyGroups.parentRole,
      parentName: showProgenyGroups.parentName,
      parentRegistrationNumber: showProgenyGroups.parentRegistrationNumber,
    })
    .from(showProgenyGroups)
    .where(eq(showProgenyGroups.showId, showId))
    .orderBy(asc(showProgenyGroups.createdAt), asc(showProgenyGroups.id));
}

/**
 * Every possible and confirmed Progeny Group at a show, offspring worked out
 * live from today's catalogue entries. SECRETARY ONLY (owners' names and
 * emails). Empty for a show that isn't regional.
 */
export async function listProgenyGroupCandidates(db: Database, showId: string): Promise<ProgenyCandidate[]> {
  const show = await db.query.shows.findFirst({ where: eq(shows.id, showId), columns: { showRuleset: true } });
  if (!show || show.showRuleset !== 'wusv') return [];
  const [rows, confirmed] = await Promise.all([
    db.query.entries.findMany({
      where: catalogueEntriesWhere(showId),
      columns: { id: true, entryType: true, progenyGroupConsent: true, catalogueNumber: true },
      with: {
        dog: {
          columns: {
            id: true,
            registeredName: true,
            kcRegNumber: true,
            sex: true,
            sireName: true,
            sireRegistrationNumber: true,
            damName: true,
            damRegistrationNumber: true,
          },
          with: {
            owners: {
              columns: { ownerName: true, ownerEmail: true, sortOrder: true },
              orderBy: [asc(dogOwners.sortOrder)],
            },
          },
        },
        exhibitor: { columns: { name: true, email: true } },
      },
      orderBy: [catalogueNumberAsc()],
    }),
    listConfirmedProgenyGroups(db, showId),
  ]);
  return findProgenyGroupCandidates(toProgenyEntryInputs(rows), confirmed);
}

export const PROGENY_GROUP_MESSAGES = {
  notRegional: 'Progeny Groups are only at regional shows.',
  gone: "That group isn't there any more - the entries have changed. Please look at the list again.",
  notReady:
    "This group hasn't enough owners who've ticked the box yet, so it can't be confirmed. Contact the owners, or tick the box on their entries for them if they say yes.",
  notConfirmed: "That group isn't confirmed, so there's nothing to remove.",
} as const;

/**
 * Confirm a Progeny Group. The group is worked out again here from the
 * entries - never taken from the screen - and must be READY (enough ticked
 * offspring). Confirming one that is already confirmed changes nothing.
 * The router has already checked she runs this show.
 */
export async function confirmProgenyGroup(
  db: Database,
  params: { showId: string; candidateKey: string; userId: string },
): Promise<{ groupId: string; alreadyConfirmed: boolean }> {
  const show = await db.query.shows.findFirst({ where: eq(shows.id, params.showId), columns: { showRuleset: true } });
  if (!show || show.showRuleset !== 'wusv') throw new TRPCError({ code: 'BAD_REQUEST', message: PROGENY_GROUP_MESSAGES.notRegional });
  const candidate = (await listProgenyGroupCandidates(db, params.showId)).find((c) => c.key === params.candidateKey);
  if (!candidate) throw new TRPCError({ code: 'NOT_FOUND', message: PROGENY_GROUP_MESSAGES.gone });
  if (candidate.confirmedIds.length > 0) return { groupId: candidate.confirmedIds[0]!, alreadyConfirmed: true };
  if (candidate.status !== 'ready') throw new TRPCError({ code: 'BAD_REQUEST', message: PROGENY_GROUP_MESSAGES.notReady });

  const parentKey = candidate.key.slice(candidate.role.length + 1);
  const [row] = await db
    .insert(showProgenyGroups)
    .values({
      showId: params.showId,
      parentRole: candidate.role,
      parentName: candidate.parentName,
      parentRegistrationNumber: candidate.parentRegistrationNumber,
      parentKey,
      confirmedByUserId: params.userId,
    })
    .onConflictDoNothing({ target: [showProgenyGroups.showId, showProgenyGroups.parentRole, showProgenyGroups.parentKey] })
    .returning({ id: showProgenyGroups.id });
  if (row) return { groupId: row.id, alreadyConfirmed: false };
  // Two clicks at once: the other one stored it.
  const [existing] = await db
    .select({ id: showProgenyGroups.id })
    .from(showProgenyGroups)
    .where(
      and(
        eq(showProgenyGroups.showId, params.showId),
        eq(showProgenyGroups.parentRole, candidate.role),
        eq(showProgenyGroups.parentKey, parentKey),
      ),
    );
  return { groupId: existing!.id, alreadyConfirmed: true };
}

/**
 * Remove a confirmed group (and any other confirmation of the same parent -
 * one parent confirmed under two spellings that the entries now show are the
 * same dog). Offspring entries are not touched.
 */
export async function removeProgenyGroup(
  db: Database,
  params: { showId: string; groupId: string },
): Promise<{ removed: number }> {
  const candidate = (await listProgenyGroupCandidates(db, params.showId)).find((c) => c.confirmedIds.includes(params.groupId));
  const ids = candidate?.confirmedIds ?? [params.groupId];
  const removed = await db
    .delete(showProgenyGroups)
    .where(and(eq(showProgenyGroups.showId, params.showId), inArray(showProgenyGroups.id, ids)))
    .returning({ id: showProgenyGroups.id });
  if (removed.length === 0) throw new TRPCError({ code: 'NOT_FOUND', message: PROGENY_GROUP_MESSAGES.notConfirmed });
  return { removed: removed.length };
}
