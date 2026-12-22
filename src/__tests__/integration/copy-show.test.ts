/**
 * "Same as last time": a breed club's next show from an earlier one
 * (shows.toCopy / copySource / copy). The clubs that set up their 2027 shows by
 * hand left every extra behind (22 Dec 2026).
 */
import { describe, it, expect } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import { judgeAssignments, showClasses, showDiscountGroups, shows, sundryItems } from '@/server/db/schema';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import {
  makeBreed, makeClassDef, makeJudge, makeJudgeAssignment, makeSecretaryWithOrg, makeShow, makeShowClass,
} from '../helpers/factories';

const classesOf = async (showId: string) =>
  (await testDb.query.showClasses.findMany({
    where: eq(showClasses.showId, showId), with: { classDefinition: true }, orderBy: [asc(showClasses.sortOrder)],
  })).map((c) => [c.classNumber, c.classDefinition.name, c.sex, c.entryFee]);

async function lastYear(extra: Partial<typeof shows.$inferInsert> = {}) {
  const { user, org } = await makeSecretaryWithOrg();
  const breed = await makeBreed();
  const show = await makeShow({
    organisationId: org.id, breedId: breed.id, name: 'Spring Open Show 2025', status: 'completed',
    startDate: '2025-05-11', endDate: '2025-05-11', entryCloseDate: new Date('2025-04-27T22:59:00Z'),
    secretaryName: 'Jo', secretaryEmail: 'jo@club.example.com', onCallVet: 'Vets4Pets', firstEntryFee: 1800, subsequentEntryFee: 300,
    kcLicenceNo: 'RKC/2025/1', resultsPublishedAt: new Date(), catalogueNumbersLockedAt: new Date(), catalogueNumberStart: 141,
    scheduleData: { showManager: 'Helen', welcomeNote: 'Welcome to 2025', rkcSubmittedAt: '2025-05-20' },
    ...extra,
  });
  // Open before Puppy: the order the secretary dragged them into, not the usual one.
  const [open, puppy, veteran] = [
    await makeClassDef({ name: 'Open', sortOrder: 90 }),
    await makeClassDef({ name: 'Puppy', sortOrder: 20 }),
    await makeClassDef({ name: 'Veteran', sortOrder: 95 }),
  ];
  let sortOrder = 0;
  let classNumber = 0;
  // A class for both sexes runs first, as every show's numbering has it.
  await makeShowClass({ showId: show.id, classDefinitionId: veteran.id, breedId: breed.id, entryFee: 900, sortOrder: sortOrder++, classNumber: ++classNumber });
  for (const sex of ['dog', 'bitch'] as const) {
    for (const def of [open, puppy]) {
      // One saved with the breed by an older screen, as South Western's Baby Puppy was.
      const breedId = def === puppy ? breed.id : undefined;
      await makeShowClass({ showId: show.id, classDefinitionId: def.id, sex, breedId, entryFee: 1800, sortOrder: sortOrder++, classNumber: ++classNumber });
    }
  }
  await testDb.insert(sundryItems).values([
    { showId: show.id, name: 'Printed catalogue', kind: 'printed_catalogue', priceInPence: 500, sortOrder: 0 },
    { showId: show.id, name: 'Parking', kind: 'parking', priceInPence: 300, sortOrder: 1, maxPerOrder: 1, enabled: false },
  ]);
  await testDb.insert(showDiscountGroups).values({ showId: show.id, label: 'Members', firstEntryFeePence: 1500, firstEntryFeeCcPence: 1700, multiDogPackagePence: 4000, displayOrder: 2 });
  const judge = await makeJudge({});
  await makeJudgeAssignment({ showId: show.id, judgeId: judge.id, kind: 'breed', sex: 'dog' });
  return { caller: createTestCaller(user), show, org };
}

const NEXT = { name: 'Spring Open Show 2030', startDate: '2030-05-12', endDate: '2030-05-12' };

describe('same as last time', () => {
  it('makes a draft with the classes, numbers, fees, extras, discounts and wording, and none of last time', async () => {
    const { caller, show } = await lastYear();
    const made = await caller.shows.copy({ showId: show.id, ...NEXT, entryCloseDate: '2030-04-28T22:59:00.000Z' });

    expect(made).toMatchObject({
      name: NEXT.name, startDate: NEXT.startDate, status: 'draft', organisationId: show.organisationId, breedId: show.breedId,
      secretaryEmail: 'jo@club.example.com', onCallVet: 'Vets4Pets', firstEntryFee: 1800, subsequentEntryFee: 300,
      kcLicenceNo: null, resultsPublishedAt: null, catalogueNumbersLockedAt: null, catalogueNumberStart: 1,
      scheduleData: { showManager: 'Helen' },
    });
    expect(made.scheduleData).toEqual({ showManager: 'Helen' });
    expect(made.slug).not.toBe(show.slug);

    const before = await classesOf(show.id);
    expect(before).toHaveLength(5);
    expect(await classesOf(made.id)).toEqual(before);
    const rows = await testDb.query.showClasses.findMany({ where: eq(showClasses.showId, made.id) });
    expect(rows.map((r) => [r.sex, r.breedId]).filter(([, b]) => b)).toEqual([[null, show.breedId]]);

    const extras = await testDb.query.sundryItems.findMany({ where: eq(sundryItems.showId, made.id), orderBy: [asc(sundryItems.sortOrder)] });
    expect(extras.map((e) => [e.name, e.kind, e.priceInPence, e.maxPerOrder, e.enabled])).toEqual([
      ['Printed catalogue', 'printed_catalogue', 500, null, true],
      ['Parking', 'parking', 300, 1, false],
    ]);
    const groups = await testDb.query.showDiscountGroups.findMany({ where: eq(showDiscountGroups.showId, made.id) });
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ label: 'Members', firstEntryFeePence: 1500, firstEntryFeeCcPence: 1700, multiDogPackagePence: 4000, displayOrder: 2 });
    expect(await testDb.query.judgeAssignments.findMany({ where: eq(judgeAssignments.showId, made.id) })).toEqual([]);
  });

  it("a regional keeps its coats, its fee scale and its own classes, not the standard set", async () => {
    const tiers = [{ standardPence: 2500, memberPence: 2000 }];
    const { caller, show } = await lastYear({ showRuleset: 'wusv', regionalFeeConfig: { tiers } });
    const adult = await makeClassDef({ name: 'Adult', sortOrder: 50 });
    for (const svCoatType of ['long_stock', 'stock'] as const) {
      await makeShowClass({ showId: show.id, classDefinitionId: adult.id, sex: 'bitch', svCoatType, sortOrder: 20 });
    }
    const made = await caller.shows.copy({ showId: show.id, ...NEXT });
    expect(made.regionalFeeConfig).toEqual({ tiers });
    const rows = await testDb.query.showClasses.findMany({ where: eq(showClasses.showId, made.id) });
    expect(rows).toHaveLength(7);
    expect(rows.map((r) => r.svCoatType).filter(Boolean).sort()).toEqual(['long_stock', 'stock']);
  });

  it('keeps the 13-day rule for closing dates', async () => {
    const { caller, show } = await lastYear();
    await expect(caller.shows.copy({ showId: show.id, ...NEXT, entryCloseDate: '2030-05-05T22:59:00.000Z' })).rejects.toThrow(/at least two weeks/);
  });

  it("offers the club's own past breed shows, latest first, and nobody else's", async () => {
    const { caller, show, org } = await lastYear();
    await makeShow({ organisationId: org.id, name: 'Next one', startDate: '2031-01-01', endDate: '2031-01-01' });
    const offered = await caller.shows.toCopy({ organisationId: org.id });
    expect(offered.map((s) => s.id)).toEqual([show.id]);
    expect(offered[0]).toMatchObject({ classes: 5, extras: 2, discounts: 1, secretaryName: 'Jo', gaps: { days: 0, closesBefore: 14 } });

    const { user: other } = await makeSecretaryWithOrg();
    const stranger = createTestCaller(other);
    await expect(stranger.shows.toCopy({ organisationId: org.id })).rejects.toThrow();
    await expect(stranger.shows.copySource({ showId: show.id })).rejects.toThrow();
    await expect(stranger.shows.copy({ showId: show.id, ...NEXT })).rejects.toThrow();
    expect(await testDb.query.shows.findMany({ where: eq(shows.name, NEXT.name) })).toEqual([]);
  });

  it('an all-breed show or one still to come is refused', async () => {
    const { caller, org } = await lastYear();
    const allBreed = await makeShow({ organisationId: org.id, showScope: 'general', startDate: '2025-06-01', endDate: '2025-06-01' });
    const ahead = await makeShow({ organisationId: org.id, startDate: '2031-06-01', endDate: '2031-06-01' });
    for (const s of [allBreed, ahead]) {
      await expect(caller.shows.copy({ showId: s.id, ...NEXT })).rejects.toThrow("can't be used");
    }
  });
});
