import { describe, it, expect } from 'vitest';
import { eq, asc } from 'drizzle-orm';
import { showClasses } from '@/server/db/schema';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import { makeUser, makeOrg, makeMembership, makeClassDef, makeVenue, makeShow } from '../helpers/factories';
import { JUNIOR_HANDLING_USE_STANDARD_MESSAGE } from '@/lib/class-labels';

/**
 * National Longcoat, 14-15 Dec 2026 (Mandy 8562-8581): a new regional show had
 * no Junior Handling, the secretary could not find how to add it free, and made
 * her own "Junior Handling 6-11yrs" classes (type special, £1). Saving the SV
 * Classes page then added Remi's standard pair as well, so the show had two.
 */

async function regionalSetup() {
  const user = await makeUser({ role: 'secretary' });
  const org = await makeOrg({ showRuleset: 'wusv' });
  await makeMembership({ userId: user.id, organisationId: org.id });
  const [adult, working, jh611, jh1216] = await Promise.all([
    makeClassDef({ name: 'Adult', type: 'sv_age', sortOrder: 550 }),
    makeClassDef({ name: 'Working', type: 'sv_age', sortOrder: 560 }),
    makeClassDef({ name: 'Junior Handler (6-11)', type: 'junior_handler', sortOrder: 310 }),
    makeClassDef({ name: 'Junior Handler (12-16)', type: 'junior_handler', sortOrder: 320 }),
  ]);
  return { user, org, adult, working, jh611, jh1216, caller: createTestCaller(user) };
}

async function classesOf(showId: string) {
  return testDb.query.showClasses.findMany({
    where: eq(showClasses.showId, showId),
    orderBy: [asc(showClasses.sortOrder)],
    with: { classDefinition: { columns: { name: true, type: true } } },
  });
}

describe('regional shows and Junior Handling', () => {
  it('a new regional show gets the standard Junior Handling classes, after every age class, at the show fee', async () => {
    const { org, caller } = await regionalSetup();
    const created = await caller.shows.create({
      name: 'Longcoat Regional',
      showType: 'open',
      showScope: 'single_breed',
      showRuleset: 'wusv',
      organisationId: org.id,
      venueId: (await makeVenue({ organisationId: org.id })).id,
      startDate: '2030-04-24',
      endDate: '2030-04-24',
      firstEntryFee: 2000,
    });

    const cls = await classesOf(created.id);
    // 2 ages x (sex x coat) = 8 age classes, then the two Junior Handling classes.
    expect(cls).toHaveLength(10);
    expect(cls.slice(0, 8).every((c) => c.classDefinition?.type === 'sv_age' && c.entryFee === 2000)).toBe(true);
    expect(cls.slice(8).map((c) => c.classDefinition?.name)).toEqual(['Junior Handler (6-11)', 'Junior Handler (12-16)']);
    expect(cls.slice(8).every((c) => c.sex === null && c.svCoatType === null && c.entryFee === 0)).toBe(true);
    // The class order owner numbers the age classes; Junior Handling is unnumbered.
    expect(cls.map((c) => c.classNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, null, null]);
  });

  it("the Junior Handling rows take the show's own Junior Handling fee when one is set", async () => {
    const { org, caller } = await regionalSetup();
    const created = await caller.shows.create({
      name: 'Winter Regional',
      showType: 'open',
      showScope: 'single_breed',
      showRuleset: 'wusv',
      organisationId: org.id,
      venueId: (await makeVenue({ organisationId: org.id })).id,
      startDate: '2030-11-15',
      endDate: '2030-11-15',
      firstEntryFee: 2000,
      juniorHandlerFee: 100,
    });
    const jh = (await classesOf(created.id)).filter((c) => c.classDefinition?.type === 'junior_handler');
    expect(jh.map((c) => c.entryFee)).toEqual([100, 100]);
  });

  it("saving the SV Classes page keeps the show's £1 Junior Handling fee instead of resetting it to free", async () => {
    const { org, caller, adult, working } = await regionalSetup();
    const show = await makeShow({ organisationId: org.id, showRuleset: 'wusv', juniorHandlerFee: 100 });
    await caller.secretary.setupWusvClasses({
      showId: show.id,
      entryFee: 2000,
      selectedAgeDefIds: [adult.id, working.id],
      includeJh6_11: true,
      includeJh12_16: true,
    });
    const jh = (await classesOf(show.id)).filter((c) => c.classDefinition?.type === 'junior_handler');
    expect(jh).toHaveLength(2);
    expect(jh.every((c) => c.entryFee === 100)).toBe(true);
  });

  it('refuses to add a second set of Junior Handling to a show that has its own', async () => {
    const { org, caller, adult } = await regionalSetup();
    const show = await makeShow({ organisationId: org.id, showRuleset: 'wusv' });
    const own = await makeClassDef({ name: 'Junior Handling 6-11yrs', type: 'special' });
    await testDb.insert(showClasses).values({ showId: show.id, classDefinitionId: own.id, entryFee: 100, sortOrder: 0 });

    await expect(
      caller.secretary.setupWusvClasses({
        showId: show.id,
        entryFee: 2000,
        selectedAgeDefIds: [adult.id],
        includeJh6_11: true,
        includeJh12_16: true,
      }),
    ).rejects.toThrow(/already has its own Junior Handling \(Junior Handling 6-11yrs\)/);

    // Unticked, the save goes through and leaves her own class alone.
    await caller.secretary.setupWusvClasses({
      showId: show.id,
      entryFee: 2000,
      selectedAgeDefIds: [adult.id],
      includeJh6_11: false,
      includeJh12_16: false,
    });
    const cls = await classesOf(show.id);
    expect(cls.filter((c) => c.classDefinition?.type === 'junior_handler')).toHaveLength(0);
    expect(cls.filter((c) => c.classDefinition?.name === 'Junior Handling 6-11yrs')).toHaveLength(1);
    expect(cls.filter((c) => c.classDefinition?.type === 'sv_age')).toHaveLength(4);
  });

  it('will not let a secretary make her own Junior Handling class', async () => {
    const { caller } = await regionalSetup();
    for (const name of ['Junior Handling 6-11yrs', 'junior handler 12-16', 'JH 6-11']) {
      await expect(caller.secretary.createClassDefinition({ name })).rejects.toThrow(JUNIOR_HANDLING_USE_STANDARD_MESSAGE);
    }
    // An ordinary special class is still fine.
    const ok = await caller.secretary.createClassDefinition({ name: 'Best Head' });
    expect(ok.type).toBe('special');
  });
});
