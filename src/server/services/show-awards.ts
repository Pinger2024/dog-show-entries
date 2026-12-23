/**
 * The awards of a group or all-breed show: read together, and recorded one
 * at a time. The steward's and the secretary's pages both use this; who can win
 * what is lib/award-plan.ts. A breed club's show records its awards through
 * recordTopAward (./achievements.ts).
 */
import { TRPCError } from '@trpc/server';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '@/server/db';
import { achievements, judgeAssignments, showBreeds, showClasses, shows } from '@/server/db/schema';
import { awardAreas, awardChoice, awardFullName, awardShape, isAwardShown, replacedBy, slotHolders, type AwardArea, type AwardSheet, type AwardSlot, type SheetDog } from '@/lib/award-plan';
import { isJuniorHandler, isSpecialAwardClass } from '@/lib/class-labels';
import { showClassBlocks } from '@/lib/class-order';
import { isLiveEntry } from '@/lib/entry-counts';
import type { JudgeAssignmentKind } from '@/lib/judging/kinds';
import { awardFilter } from '@/lib/top-awards';
import { writeAward } from './achievements';
import { loadClassOrderContext, loadOrderableClasses } from './class-order';

/** `details` of a stored award. rkc-titles reads both to count Show Certificate of Excellence points. */
interface AwardDetails {
  groupPlace?: number;
  groupSystem?: boolean;
  /** An all-breed show with one group's classes counts as a group show towards titles. */
  oneGroup?: boolean;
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
    show: { showScope: show.showScope, showType: show.showType, startDate: show.startDate, judgedOnGroupSystem: show.scheduleData?.judgedOnGroupSystem, ownVeteranRule: !!show.scheduleData?.bestVeteranInShowEligibility?.trim() },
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
  const areas = awardAreas(sheet);
  return areas.map((area) => ({
    key: area.key,
    kind: area.kind,
    name: area.name,
    groupName: area.groupName,
    /** Has anything been placed yet? Only asked of a breed. */
    judged: area.kind !== 'breed' || judged.has(area.name),
    slots: area.slots.flatMap((slot) => {
      if (!isAwardShown(sheet, areas, area, slot)) return [];
      const { dogIds, waitingFor } = awardChoice(sheet, area, slot);
      const [held] = slotHolders(sheet, area, slot);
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

function loadAwardJudges(db: Tx, showId: string) {
  return db.query.judgeAssignments.findMany({
    where: eq(judgeAssignments.showId, showId),
    columns: { judgeId: true, kind: true, sex: true },
    with: { breed: { columns: { name: true } }, breedGroup: { columns: { name: true } } },
  });
}

/** The judge or judges the show's list has down for an award. */
function judgesFor(rows: Awaited<ReturnType<typeof loadAwardJudges>>, area: AwardArea, slot: AwardSlot): string[] {
  const ids = (of: typeof rows) => [...new Set(of.map((r) => r.judgeId))];
  if (area.kind === 'breed') {
    const sex = awardFilter(slot.type).sex;
    return ids(rows.filter((r) => r.kind === 'breed' && r.breed?.name === area.name && (!sex || !r.sex || r.sex === sex)));
  }
  if (area.kind === 'group') {
    const kind = { group_placement: 'group', puppy_group_placement: 'puppy_group', veteran_group_placement: 'veteran_group', special_beginner_group_placement: 'special_beginners_group' }[slot.type as string];
    return kind ? ids(rows.filter((r) => r.kind === kind && r.breedGroup?.name === area.name)) : [];
  }
  // At a one-group show the group's places are the Best in Show judge's.
  const kind = ({
    group_placement: 'best_in_show', puppy_group_placement: 'best_puppy_in_show',
    veteran_group_placement: 'best_veteran_in_show', special_beginner_group_placement: 'best_special_beginner_in_show',
  }[slot.type as string] ?? slot.type.replace(/^reserve_/, '')) as JudgeAssignmentKind;
  return ids(rows.filter((r) => r.kind === kind));
}

/** What a judge signs for: each breed's, each group's and the show's own awards, with who judges them. Empty for a breed club's show. */
export async function getAwardSlips(db: Database, showId: string) {
  const [{ sheet }, judges] = await Promise.all([loadAwardSheet(db, showId), loadAwardJudges(db, showId)]);
  return awardAreas(sheet).map((area) => ({
    kind: area.kind,
    name: area.name,
    title: area.kind === 'group' ? `${area.name} Group` : area.name,
    awards: area.slots.map((slot) => ({ label: slot.label, judgeIds: judgesFor(judges, area, slot) })),
  }));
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
    const from = gone.length ? inArray(achievements.id, gone.map((a) => a.id)) : undefined;
    if (!dogId) {
      await writeAward(tx, from, null, resultsPublishedAt);
      return;
    }

    const shape = awardShape(sheet);
    const details: AwardDetails = {
      ...(slot.place ? { groupPlace: slot.place } : {}),
      ...(area.kind === 'show' ? { groupSystem: shape === 'group_system', ...(shape === 'one_group' ? { oneGroup: true } : {}) } : {}),
    };
    const judges = judgesFor(await loadAwardJudges(tx, input.showId), area, slot);
    await writeAward(tx, from, {
      showId: input.showId,
      dogId,
      type: slot.type,
      date: sheet.show.startDate,
      judgeId: judges.length === 1 ? judges[0]! : null, // left blank unless there is no doubt
      details: Object.keys(details).length ? details : null,
    }, resultsPublishedAt);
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
