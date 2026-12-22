import { describe, it, expect } from 'vitest';
import { eq, asc } from 'drizzle-orm';
import { shows, showClasses, showBreeds, organisations, venues, rings } from '@/server/db/schema';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import {
  makeUser,
  makeOrg,
  makeBreed,
  makeClassDef,
  makeSecretaryWithOrg,
  makeSecretaryWithOrgAndBreed,
  makeShow,
  makeVenue,
} from '../helpers/factories';

describe('shows.create', () => {
  it('creates a draft show with a slug derived from name + start date', async () => {
    const { user, org, breed } = await makeSecretaryWithOrgAndBreed();
    const caller = createTestCaller(user);

    const created = await caller.shows.create({
      name: 'Test Open Show',
      showType: 'open',
      showScope: 'single_breed',
      organisationId: org.id,
      venueId: (await makeVenue({ organisationId: org.id })).id,
      breedId: breed.id,
      startDate: '2030-06-01',
      endDate: '2030-06-01',
    });

    expect(created.id).toBeTruthy();
    expect(created.slug).toMatch(/test-open-show/);
    expect(created.status).toBe('draft');

    const dbShow = await testDb.query.shows.findFirst({ where: eq(shows.id, created.id) });
    expect(dbShow?.organisationId).toBe(org.id);
    expect(dbShow?.breedId).toBe(breed.id);
  });

  it('seeds show classes from classDefinitionIds in canonical order (combined sex)', async () => {
    const { user, org, breed } = await makeSecretaryWithOrgAndBreed();
    // Insert class defs out of canonical order to prove the procedure sorts them.
    const [veteran, puppy, open] = await Promise.all([
      makeClassDef({ name: 'Veteran', type: 'age', sortOrder: 99 }),
      makeClassDef({ name: 'Puppy', type: 'age', sortOrder: 1 }),
      makeClassDef({ name: 'Open', type: 'achievement', sortOrder: 50 }),
    ]);
    const caller = createTestCaller(user);

    const created = await caller.shows.create({
      name: 'Classes Show',
      showType: 'open',
      showScope: 'single_breed',
      organisationId: org.id,
      venueId: (await makeVenue({ organisationId: org.id })).id,
      breedId: breed.id,
      startDate: '2030-06-01',
      endDate: '2030-06-01',
      classDefinitionIds: [open.id, veteran.id, puppy.id],
      entryFee: 800,
    });

    const cls = await testDb.query.showClasses.findMany({
      where: eq(showClasses.showId, created.id),
      orderBy: [asc(showClasses.sortOrder)],
    });
    expect(cls).toHaveLength(3);
    expect(cls.map((c) => c.classDefinitionId)).toEqual([puppy.id, open.id, veteran.id]);
    expect(cls.every((c) => c.entryFee === 800)).toBe(true);
    expect(cls.every((c) => c.sex === null)).toBe(true);
  });

  it('separate_sex: breed classes split + numbered continuously; junior_handler stays single, unnumbered, at the JH fee', async () => {
    const { user, org, breed } = await makeSecretaryWithOrgAndBreed();
    const [puppy, jh] = await Promise.all([
      makeClassDef({ name: 'Puppy', type: 'age', sortOrder: 1 }),
      makeClassDef({ name: 'JH 12-17', type: 'junior_handler', sortOrder: 99 }),
    ]);
    const caller = createTestCaller(user);

    const created = await caller.shows.create({
      name: 'Sex Split Show',
      showType: 'open',
      showScope: 'single_breed',
      organisationId: org.id,
      venueId: (await makeVenue({ organisationId: org.id })).id,
      breedId: breed.id,
      startDate: '2030-06-01',
      endDate: '2030-06-01',
      classSexArrangement: 'separate_sex',
      classDefinitionIds: [puppy.id, jh.id],
      entryFee: 500,
      juniorHandlerFee: 0,
    });

    const cls = await testDb.query.showClasses.findMany({
      where: eq(showClasses.showId, created.id),
    });
    // Expect 3 rows: Puppy(dog), Puppy(bitch), JH (no sex)
    expect(cls).toHaveLength(3);
    expect(cls.map((c) => c.sex).sort()).toEqual(['bitch', 'dog', null].sort());

    const jhRows = cls.filter((c) => c.classDefinitionId === jh.id);
    expect(jhRows).toHaveLength(1);
    expect(jhRows[0]?.sex).toBeNull();
    // Mandy 2026-06-01: JH sits outside the numbered breed sequence (no gaps,
    // no manual "auto number" needed) and takes the show's JH fee, not the
    // general entry fee.
    expect(jhRows[0]?.classNumber).toBeNull();
    expect(jhRows[0]?.entryFee).toBe(0);

    // Breed classes: numbered 1,2 with no gaps, at the general entry fee.
    const breedRows = cls.filter((c) => c.classDefinitionId === puppy.id);
    expect(breedRows.every((c) => c.entryFee === 500)).toBe(true);
    expect(
      breedRows.map((c) => c.classNumber).sort((a, b) => (a ?? 0) - (b ?? 0)),
    ).toEqual([1, 2]);
  });

  it('records per-breed Challenge Certificate allocations for an all-breed championship show', async () => {
    const { user, org } = await makeSecretaryWithOrg();
    const [ccBreed, nonCcBreed, open] = await Promise.all([
      makeBreed({ name: 'CC Breed' }),
      makeBreed({ name: 'Non-CC Breed' }),
      makeClassDef({ name: 'Open', type: 'achievement', sortOrder: 50 }),
    ]);

    const created = await createTestCaller(user).shows.create({
      name: 'General Championship Show',
      showType: 'championship',
      showScope: 'general',
      organisationId: org.id,
      venueId: (await makeVenue({ organisationId: org.id })).id,
      startDate: '2030-06-01',
      endDate: '2030-06-01',
      allBreedClassData: {
        breedIds: [ccBreed.id, nonCcBreed.id],
        classDefinitionIds: [open.id],
        splitBySex: true,
        ccBreedIds: [ccBreed.id],
      },
    });

    const rows = await testDb.query.showBreeds.findMany({
      where: eq(showBreeds.showId, created.id),
      orderBy: [asc(showBreeds.displayOrder)],
    });
    expect(rows.map((row) => ({ breedId: row.breedId, ccOffered: row.ccOffered }))).toEqual([
      { breedId: ccBreed.id, ccOffered: true },
      { breedId: nonCcBreed.id, ccOffered: false },
    ]);
  });

  it('refuses Baby Puppy at a multi-breed show, on both class paths, and writes no show (Mandy 8446)', async () => {
    const { user, org } = await makeSecretaryWithOrg();
    const breed = await makeBreed({ name: 'Any Breed At All' });
    const babyPuppy = await makeClassDef({ name: 'Baby Puppy', type: 'age', sortOrder: 5 });
    const base = {
      name: 'Spring Fling',
      showType: 'premier_open' as const,
      organisationId: org.id,
      venueId: (await makeVenue({ organisationId: org.id })).id,
      startDate: '2030-06-01',
      endDate: '2030-06-01',
    };
    const caller = createTestCaller(user);
    await expect(caller.shows.create({
      ...base,
      showScope: 'general',
      allBreedClassData: { breedIds: [breed.id], classDefinitionIds: [babyPuppy.id], splitBySex: true, ccBreedIds: [] },
    })).rejects.toThrow(/Baby Puppy/);
    await expect(caller.shows.create({
      ...base,
      showScope: 'group',
      classDefinitionIds: [babyPuppy.id],
    })).rejects.toThrow(/Baby Puppy/);
    expect(await testDb.query.shows.findMany()).toHaveLength(0);
  });

  it('appends -2 to the slug when the same name is used twice', async () => {
    const { user, org, breed } = await makeSecretaryWithOrgAndBreed();
    const caller = createTestCaller(user);
    const input = {
      name: 'Annual Bonanza',
      showType: 'open' as const,
      showScope: 'single_breed' as const,
      organisationId: org.id,
      venueId: (await makeVenue({ organisationId: org.id })).id,
      breedId: breed.id,
      startDate: '2030-06-01',
      endDate: '2030-06-01',
    };

    const first = await caller.shows.create(input);
    const second = await caller.shows.create(input);

    expect(first.slug).not.toBe(second.slug);
    expect(second.slug).toMatch(/-2$/);
  });

  it('creates unlimited shows with no subscription — pricing is per-show (Mandy binned the gate, 2026-07-24)', async () => {
    const { user, org, breed } = await makeSecretaryWithOrgAndBreed();
    const caller = createTestCaller(user);
    // Org defaults to subscriptionStatus='none' — that must never matter:
    // the old "first show free, then subscribe" fossil would have blocked
    // every real club's second show of the season.
    for (const [name, month] of [['First Show', '06'], ['Second Show', '07'], ['Third Show', '08']] as const) {
      await expect(
        caller.shows.create({
          name,
          showType: 'open',
          showScope: 'single_breed',
          organisationId: org.id,
          venueId: (await makeVenue({ organisationId: org.id })).id,
          breedId: breed.id,
          startDate: `2030-${month}-01`,
          endDate: `2030-${month}-01`,
        }),
      ).resolves.toBeTruthy();
    }
  });

  it('rejects a secretary who is not a member of the target organisation', async () => {
    const intruder = await makeUser({ role: 'secretary' });
    const otherOrg = await makeOrg();
    const breed = await makeBreed();
    const caller = createTestCaller(intruder);

    await expect(
      caller.shows.create({
        name: 'Hostile Takeover',
        showType: 'open',
        showScope: 'single_breed',
        organisationId: otherOrg.id,
        venueId: (await makeVenue({ organisationId: otherOrg.id })).id,
        breedId: breed.id,
        startDate: '2030-06-01',
        endDate: '2030-06-01',
      }),
    ).rejects.toThrow(/access to this organisation/);
  });
});

describe('secretary.createVenue', () => {
  it('creates a venue scoped to the organisation', async () => {
    const { user, org } = await makeSecretaryWithOrg();
    const caller = createTestCaller(user);

    const venue = await caller.secretary.createVenue({
      name: 'Test Showground',
      organisationId: org.id,
    });

    expect(venue.id).toBeTruthy();
    expect(venue.organisationId).toBe(org.id);
    const dbVenue = await testDb.query.venues.findFirst({ where: eq(venues.id, venue.id) });
    expect(dbVenue?.name).toBe('Test Showground');
  });

  it('rejects creation under an organisation the caller is not a member of', async () => {
    const intruder = await makeUser({ role: 'secretary' });
    const otherOrg = await makeOrg();
    const caller = createTestCaller(intruder);

    await expect(
      caller.secretary.createVenue({ name: 'Sneaky Venue', organisationId: otherOrg.id }),
    ).rejects.toThrow(/access/i);
  });
});

describe('secretary.addRing', () => {
  it("adds a ring to a show in the secretary's org", async () => {
    const { user, org } = await makeSecretaryWithOrg();
    const show = await makeShow({ organisationId: org.id });
    const caller = createTestCaller(user);

    const ring = await caller.secretary.addRing({ showId: show.id, number: 1 });

    expect(ring.showId).toBe(show.id);
    expect(ring.number).toBe(1);
    const dbRings = await testDb.query.rings.findMany({ where: eq(rings.showId, show.id) });
    expect(dbRings).toHaveLength(1);
  });

  it('rejects addRing on a show the caller does not own', async () => {
    const { user: outsider } = await makeSecretaryWithOrg();
    const otherOrg = await makeOrg();
    const show = await makeShow({ organisationId: otherOrg.id });
    const caller = createTestCaller(outsider);

    await expect(
      caller.secretary.addRing({ showId: show.id, number: 1 }),
    ).rejects.toThrow(/access/i);
  });
});
