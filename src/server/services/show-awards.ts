/**
 * The awards of a group or all-breed show: read together, and recorded one
 * at a time. The steward's and the secretary's pages both use this; who can win
 * what is lib/award-plan.ts. A breed club's show records its awards through
 * recordTopAward (./achievements.ts).
 */
import { TRPCError } from '@trpc/server';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '@/server/db';
import { achievements, breedGroups, judgeAssignments, showBreeds, showClasses, shows } from '@/server/db/schema';
import { awardAreas, awardChoice, awardFullName, awardShape, replacedBy, slotHolders, type AwardArea, type AwardSheet, type AwardSlot, type SheetDog } from '@/lib/award-plan';
import { isJuniorHandler, isSpecialAwardClass } from '@/lib/class-labels';
import { showClassBlocks } from '@/lib/class-order';
import { isLiveEntry } from '@/lib/entry-counts';
import type { JudgeAssignmentKind } from '@/lib/judging/kinds';
import { awardFilter } from '@/lib/top-awards';
import { loadClassOrderContext, loadOrderableClasses } from './class-order';

/** `details` of a stored award. rkc-titles reads both to count Show Certificate of Excellence points. */
interface AwardDetails {
  groupPlace?: number;
  groupSystem?: boolean;
}

type Tx = Pick<Database, 'query'>;

async function loadAwardSheet(db: Tx, showId: string) {
  const [show, rows, order, orderable, ccRows, awards] = await Promise.all([
    db.query.shows.findFirst({
      where: eq(shows.id, showId),
      columns: { showScope: true, showType: true, startDate: true, scheduleData: true, resultsPublishedAt: true },
    }),
    db.query.showClasses.findMany({
      where: eq(showClasses.showId, showId),
      columns: { id: true, sex: true, classGroup: true },
      with: {
        classDefinition: { columns: { name: true, type: true } },
        breed: { columns: { name: true }, with: { group: { columns: { name: true } } } },
        entryClasses: {
          columns: { absent: true },
          with: {
            result: { columns: { placement: true } },
            entry: {
              columns: { status: true, deletedAt: true, catalogueNumber: true },
              with: {
                dog: {
                  columns: { id: true, registeredName: true, sex: true, dateOfBirth: true },
                  with: { breed: { columns: { name: true }, with: { group: { columns: { name: true } } } } },
                },
              },
            },
          },
        },
      },
    }),
    loadClassOrderContext(db as Database, showId),
    loadOrderableClasses(db as Database, showId),
    db.query.showBreeds.findMany({ where: and(eq(showBreeds.showId, showId), eq(showBreeds.ccOffered, true)), with: { breed: { columns: { name: true } } } }),
    db.query.achievements.findMany({
      where: eq(achievements.showId, showId),
      columns: { id: true, type: true, dogId: true, details: true, publishedAt: true },
    }),
  ]);
  if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });

  const place = new Map(showClassBlocks(orderable, order).flatMap((b) => b.classes).map((c, i) => [c.id, i]));
  const dogs = new Map<string, SheetDog & { registeredName: string; catalogueNumber: string | null }>();
  const classes = rows
    .filter((c) => !isJuniorHandler(c) && !isSpecialAwardClass(c))
    .toSorted((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0))
    .map((c) => ({
      id: c.id,
      className: c.classDefinition?.name ?? '',
      sex: c.sex,
      breedName: c.breed?.name ?? null,
      groupName: c.breed ? (c.breed.group?.name ?? null) : c.classGroup,
      results: c.entryClasses.flatMap(({ entry, result, absent }) => {
        const dog = entry.dog;
        if (!dog || !isLiveEntry(entry)) return [];
        dogs.set(dog.id, {
          dogId: dog.id, sex: dog.sex, breedName: dog.breed?.name ?? null, groupName: dog.breed?.group?.name ?? null,
          registeredName: dog.registeredName, catalogueNumber: entry.catalogueNumber,
        });
        // An absent dog is never placed, whatever was recorded before it was marked absent.
        return result && !absent ? [{ dogId: dog.id, placement: result.placement, dogDateOfBirth: dog.dateOfBirth }] : [];
      }),
    }));

  const sheet: AwardSheet = {
    show: { showScope: show.showScope, showType: show.showType, startDate: show.startDate, judgedOnGroupSystem: show.scheduleData?.judgedOnGroupSystem },
    classes,
    dogs,
    awards: awards.map((a) => ({ id: a.id, type: a.type, dogId: a.dogId, place: (a.details as AwardDetails | null)?.groupPlace ?? null })),
    ccBreeds: new Set(ccRows.map((r) => r.breed.name)),
  };
  return { sheet, dogs, published: new Map(awards.map((a) => [a.id, a.publishedAt])), resultsPublishedAt: show.resultsPublishedAt };
}

/** Every award of the show, who holds it, and who could. Empty for a breed club's show. */
export async function getShowAwards(db: Database, showId: string) {
  const { sheet, dogs, published } = await loadAwardSheet(db, showId);
  const named = (dogId: string) => {
    const dog = dogs.get(dogId);
    return { dogId, name: dog?.registeredName ?? 'Unknown dog', catalogueNumber: dog?.catalogueNumber ?? null, breedName: dog?.breedName ?? null };
  };
  const judged = new Set(sheet.classes.filter((c) => c.breedName && c.results.some((r) => r.placement != null)).map((c) => c.breedName));
  return awardAreas(sheet).map((area) => ({
    key: area.key,
    kind: area.kind,
    name: area.name,
    groupName: area.groupName,
    /** Has anything been placed yet? Only asked of a breed. */
    judged: area.kind !== 'breed' || judged.has(area.name),
    slots: area.slots.flatMap((slot) => {
      const { dogIds, waitingFor } = awardChoice(sheet, area, slot);
      const [held] = slotHolders(sheet, area, slot);
      if (slot.optional && !held && dogIds.length === 0) return [];
      return [{
        key: slot.key,
        type: slot.type,
        label: slot.label,
        fullName: awardFullName(area, slot),
        waitingFor,
        choices: dogIds.map(named),
        holder: held
          ? {
              ...named(held.dogId),
              isPublished: published.get(held.id) != null,
              /** An earlier award was changed after this one was recorded. */
              outOfDate: !dogIds.includes(held.dogId),
            }
          : null,
      }];
    }),
  }));
}

export type ShowAwards = Awaited<ReturnType<typeof getShowAwards>>;

/** Which judge made the award, when the show's judge list leaves no doubt. */
async function judgeOf(db: Tx, showId: string, area: AwardArea, slot: AwardSlot): Promise<string | null> {
  const rows = await db.query.judgeAssignments.findMany({
    where: eq(judgeAssignments.showId, showId),
    columns: { judgeId: true, kind: true, sex: true, breedGroupId: true },
    with: { breed: { columns: { name: true } } },
  });
  const only = (of: typeof rows) => {
    const ids = new Set(of.map((r) => r.judgeId));
    return ids.size === 1 ? [...ids][0]! : null;
  };
  if (area.kind === 'breed') {
    const sex = awardFilter(slot.type).sex;
    return only(rows.filter((r) => r.kind === 'breed' && r.breed?.name === area.name && (!sex || !r.sex || r.sex === sex)));
  }
  if (area.kind === 'group') {
    const kind = { group_placement: 'group', puppy_group_placement: 'puppy_group' }[slot.type as string];
    if (!kind) return null;
    const group = await db.query.breedGroups.findFirst({ where: eq(breedGroups.name, area.name), columns: { id: true } });
    return only(rows.filter((r) => r.kind === kind && r.breedGroupId === group?.id));
  }
  // At a one-group show the group's places are the Best in Show judge's.
  const kind = ({ group_placement: 'best_in_show', puppy_group_placement: 'best_puppy_in_show' }[slot.type as string] ?? slot.type.replace(/^reserve_/, '')) as JudgeAssignmentKind;
  return only(rows.filter((r) => r.kind === kind));
}

/**
 * Give an award to a dog, or to nobody (`dogId` null). Replaces whoever held
 * it, and refuses a dog the RKC's rules don't allow.
 */
export async function setShowAward(db: Database, input: { showId: string; slotKey: string; dogId: string | null }): Promise<void> {
  await db.transaction(async (tx) => {
    // The steward ringside and the secretary at the desk can record at once.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`show-awards:${input.showId}`}))`);
    const { sheet, resultsPublishedAt } = await loadAwardSheet(tx, input.showId);
    const found = awardAreas(sheet).flatMap((area) => area.slots.map((slot) => ({ area, slot }))).find(({ slot }) => slot.key === input.slotKey);
    if (!found) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This show does not give that award.' });
    const { area, slot } = found;

    const { dogId } = input;
    if (dogId) {
      const { dogIds, waitingFor } = awardChoice(sheet, area, slot);
      if (!dogIds.includes(dogId)) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: waitingFor ?? `That dog can't be given ${awardFullName(area, slot)}. Please choose one from the list.` });
      }
    }
    const gone = dogId ? replacedBy(sheet, area, slot, dogId) : slotHolders(sheet, area, slot);
    if (gone.length) await tx.delete(achievements).where(inArray(achievements.id, gone.map((a) => a.id)));
    if (!dogId) return;

    const details: AwardDetails = {
      ...(slot.place ? { groupPlace: slot.place } : {}),
      ...(area.kind === 'show' ? { groupSystem: awardShape(sheet) !== 'direct' } : {}),
    };
    await tx.insert(achievements).values({
      showId: input.showId,
      dogId,
      type: slot.type,
      date: sheet.show.startDate,
      judgeId: await judgeOf(tx, input.showId, area, slot),
      details: Object.keys(details).length ? details : null,
      // After Publish Results nothing else would publish it (see recordTopAward).
      publishedAt: resultsPublishedAt ? new Date() : null,
    });
  });
}

/** Show a breed's, a group's or the show's own awards to the public together, or take them back. */
export async function setShowAwardsPublished(db: Database, input: { showId: string; areaKey: string; published: boolean }): Promise<void> {
  const { sheet } = await loadAwardSheet(db, input.showId);
  const area = awardAreas(sheet).find((a) => a.key === input.areaKey);
  const held = area ? area.slots.flatMap((slot) => slotHolders(sheet, area, slot)) : [];
  if (held.length === 0) return;
  await db.update(achievements).set({ publishedAt: input.published ? new Date() : null }).where(inArray(achievements.id, held.map((a) => a.id)));
}
