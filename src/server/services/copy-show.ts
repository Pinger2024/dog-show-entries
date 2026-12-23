import { TRPCError } from '@trpc/server';
import { and, asc, desc, eq, lt, type SQL } from 'drizzle-orm';
import { sundryItems, showClasses, showDiscountGroups, shows } from '@/server/db/schema';
import {
  canCopyShow,
  copiedScheduleData,
  copiedShowColumns,
  nextShowName,
  showDateGaps,
  suggestedStartDate,
} from '@/lib/copy-show';
import { todayInLondon } from '@/lib/date-utils';
import { newShowClassBreed } from '@/lib/show-class-breed';
import { insertClassesInOrder, type ClassOrderDb } from './class-order';
import { assertClosingDates, newShowSlug } from './new-show';

/**
 * "Same as last time" for a breed club: a new draft with an earlier show's
 * classes, fees, extras, discounts, venue, secretary and schedule wording.
 * What is carried is decided in src/lib/copy-show.ts.
 */
const findSources = (db: ClassOrderDb, where: SQL | undefined) =>
  db.query.shows.findMany({
    where,
    with: {
      venue: { columns: { name: true } },
      showClasses: { with: { classDefinition: { columns: { type: true } } }, orderBy: [asc(showClasses.sortOrder)] },
      sundryItems: { orderBy: [asc(sundryItems.sortOrder)] },
      discountGroups: { orderBy: [asc(showDiscountGroups.displayOrder)] },
    },
    orderBy: [desc(shows.startDate)],
    limit: 10,
  });
type Source = Awaited<ReturnType<typeof findSources>>[number];

/** What the secretary sees before making the show. */
function describe(show: Source) {
  const startDate = suggestedStartDate(show.startDate, todayInLondon());
  return {
    id: show.id,
    name: show.name,
    startDate: show.startDate,
    isRegional: show.showRuleset === 'wusv',
    venueName: show.venue?.name ?? null,
    secretaryName: show.secretaryName,
    classes: show.showClasses.length,
    extras: show.sundryItems.length,
    discounts: show.discountGroups.length,
    gaps: showDateGaps(show),
    suggested: { startDate, name: nextShowName(show.name, show.startDate, startDate) },
  };
}

/** The club's shows it can start from, latest first. */
export async function showsToCopy(db: ClassOrderDb, organisationId: string) {
  const today = todayInLondon();
  const rows = await findSources(db, and(eq(shows.organisationId, organisationId), lt(shows.startDate, today)));
  return rows.filter((s) => s.showClasses.length > 0 && canCopyShow(s, today)).map(describe);
}

async function loadSource(db: ClassOrderDb, showId: string): Promise<Source> {
  const [show] = await findSources(db, eq(shows.id, showId));
  if (!show || !canCopyShow(show, todayInLondon())) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: "This show can't be used as a starting point." });
  }
  return show;
}

export const showToCopy = async (db: ClassOrderDb, showId: string) => describe(await loadSource(db, showId));

export interface CopyShowInput {
  showId: string;
  name: string;
  startDate: string;
  endDate: string;
  entriesOpenDate?: string;
  entryCloseDate?: string;
  postalCloseDate?: string;
}

/** Everything a row holds except what makes it that row. */
function asNewRow<T extends { id: string; createdAt: Date; updatedAt: Date }>(row: T): Omit<T, 'id' | 'createdAt' | 'updatedAt'> {
  const copy: Partial<T> = { ...row };
  delete copy.id;
  delete copy.createdAt;
  delete copy.updatedAt;
  return copy as T;
}

export async function copyShow(db: ClassOrderDb, input: CopyShowInput) {
  const source = await loadSource(db, input.showId);
  assertClosingDates(input);
  const instant = (date: string | undefined) => (date ? new Date(date) : null);

  return db.transaction(async (tx) => {
    const [show] = await tx
      .insert(shows)
      .values({
        ...(copiedShowColumns(source) as typeof shows.$inferInsert),
        scheduleData: copiedScheduleData(source.scheduleData),
        name: input.name,
        slug: await newShowSlug(tx, input.name, input.startDate),
        startDate: input.startDate,
        endDate: input.endDate,
        entriesOpenDate: instant(input.entriesOpenDate),
        entryCloseDate: instant(input.entryCloseDate),
        postalCloseDate: instant(input.postalCloseDate),
      })
      .returning();
    const showId = show!.id;

    // The same classes in the same order; the numbers are the order's own, and so
    // is the breed: a class saved with one last time would get its own judge line.
    await insertClassesInOrder(
      tx,
      showId,
      source.showClasses.map((c) => ({
        showId,
        classDefinitionId: c.classDefinitionId,
        sex: c.sex,
        svCoatType: c.svCoatType,
        entryFee: c.entryFee,
        classGroup: c.classGroup,
        ...newShowClassBreed(show!, { sex: c.sex, classDefinitionType: c.classDefinition?.type }),
      })),
      { numbers: true, keepOrder: true },
    );
    if (source.sundryItems.length > 0) {
      await tx.insert(sundryItems).values(source.sundryItems.map((item) => ({ ...asNewRow(item), showId })));
    }
    if (source.discountGroups.length > 0) {
      await tx.insert(showDiscountGroups).values(source.discountGroups.map((group) => ({ ...asNewRow(group), showId })));
    }
    return show!;
  });
}
