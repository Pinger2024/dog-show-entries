/**
 * Setting an all-breed show up from a plan, then changing it breed by breed
 * (Mandy 8462, 8 Dec 2026).
 */
import { describe, expect, it } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import { classDefinitions, showBreeds, showClasses, shows } from '@/server/db/schema';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import { makeBreed, makeBreedGroup, makeClassDef, makeDog, makeEntry, makeEntryClass, makeSecretaryWithOrg, makeUser, makeVenue } from '../helpers/factories';

const mixed = (name: string) => ({ name, sex: null });

async function setUp() {
  const { user, org } = await makeSecretaryWithOrg();
  const hound = await makeBreedGroup({ name: 'Hound', sortOrder: 20 });
  const toy = await makeBreedGroup({ name: 'Toy', sortOrder: 50 });
  const beagle = await makeBreed({ name: 'Beagle', groupId: hound.id });
  const whippet = await makeBreed({ name: 'Whippet', groupId: hound.id });
  const pug = await makeBreed({ name: 'Pug', groupId: toy.id });
  await makeClassDef({ name: 'Puppy', type: 'age', sortOrder: 20, minAgeMonths: 6, maxAgeMonths: 12 });
  await makeClassDef({ name: 'Open', type: 'achievement', sortOrder: 120 });
  await makeClassDef({ name: 'Special Beginners', type: 'special', sortOrder: 140 });
  await makeClassDef({ name: 'Veteran', type: 'age', sortOrder: 900 });
  await makeClassDef({ name: 'JHA Handling (6-11)', type: 'junior_handler', sortOrder: 360 });
  const caller = createTestCaller(user);
  const base = {
    name: 'All Breed Show',
    showType: 'championship' as const,
    showScope: 'general' as const,
    organisationId: org.id,
    venueId: (await makeVenue({ organisationId: org.id })).id,
    startDate: '2030-06-01',
    endDate: '2030-06-01',
    entryFee: 600,
    firstEntryFee: 600,
    juniorHandlerFee: 200,
  };
  const plan = {
    breeds: [
      // Special Beginners first: the old schedule's own order, not the usual one.
      { breedId: whippet.id, classes: [mixed('Special Beginners'), mixed('Puppy'), mixed('Open')] },
      { breedId: beagle.id, classes: [mixed('Open')] },
    ],
    groups: [{ groupName: 'Hound', classes: [mixed('AVNSC Puppy'), mixed('AV Open')] }],
    show: [mixed('AV Puppy Stakes'), mixed('JHA Handling (6-11)')],
  };
  return { user, org, caller, base, plan, beagle, whippet, pug };
}

async function list(showId: string) {
  const rows = await testDb.query.showClasses.findMany({
    where: eq(showClasses.showId, showId),
    with: { classDefinition: true, breed: true },
    orderBy: [asc(showClasses.sortOrder)],
  });
  return rows.map((r) => `${r.classNumber ?? '-'} ${r.breed?.name ?? r.classGroup ?? 'show'}: ${r.classDefinition.name}`);
}

describe('all-breed classification', () => {
  it('creates the plan in its own order, numbered, with ages, fees and CCs, and reads back the same', async () => {
    const { caller, base, plan, whippet } = await setUp();
    const show = await caller.shows.create({ ...base, classification: { plan, ccBreedIds: [whippet.id] } });
    expect(await list(show.id)).toEqual([
      // Whippet before Beagle: the old schedule's own breed order (Mandy 8683).
      '1 Whippet: Special Beginners',
      '2 Whippet: Puppy',
      '3 Whippet: Open',
      '4 Beagle: Open',
      '5 Hound: AVNSC Puppy',
      '6 Hound: AV Open',
      '7 show: AV Puppy Stakes',
      '- show: JHA Handling (6-11)',
    ]);
    const rows = await testDb.query.showClasses.findMany({ where: eq(showClasses.showId, show.id), with: { classDefinition: true } });
    const nsc = rows.find((r) => r.classDefinition.name === 'AVNSC Puppy')!;
    expect(nsc).toMatchObject({ entryFee: 600, breedId: null, classDefinition: { type: 'special', minAgeMonths: 6, maxAgeMonths: 12 } });
    expect(rows.find((r) => r.classDefinition.type === 'junior_handler')!.entryFee).toBe(200);
    const cc = await testDb.query.showBreeds.findMany({ where: eq(showBreeds.showId, show.id) });
    expect(cc.filter((b) => b.ccOffered).map((b) => b.breedId)).toEqual([whippet.id]);

    const back = await caller.secretary.getClassification({ showId: show.id });
    expect(back.plan).toEqual(plan);
    expect(back.ccBreedIds).toEqual([whippet.id]);
    // Group classes are picked by group, so the breed class pickers never list them.
    expect((await caller.secretary.listClassDefinitions()).map((d) => d.name)).not.toContain('AVNSC Puppy');
  });

  it('refuses a class Remi does not have, and leaves no half-made show', async () => {
    const { caller, base, plan } = await setUp();
    await expect(
      caller.shows.create({ ...base, classification: { plan: { ...plan, show: [mixed('Waggiest Tail')] } } }),
    ).rejects.toThrow(/Waggiest Tail/);
    expect(await testDb.query.shows.findMany()).toHaveLength(0);
  });

  it('saves an edit and renumbers; a breed with no classes left is no longer in the show', async () => {
    const { caller, base, plan, beagle, whippet, pug } = await setUp();
    const show = await caller.shows.create({ ...base, classification: { plan, ccBreedIds: [beagle.id] } });
    await caller.secretary.saveClassification({
      showId: show.id,
      remove: [{ place: { breedId: beagle.id }, cls: mixed('Open') }],
      add: [],
    });
    expect((await list(show.id))[0]).toBe('1 Whippet: Special Beginners');
    expect((await testDb.query.showBreeds.findMany({ where: eq(showBreeds.showId, show.id) })).map((b) => b.breedId)).toEqual([whippet.id]);

    await caller.secretary.saveClassification({
      showId: show.id,
      remove: [],
      add: [{ place: { breedId: pug.id }, cls: mixed('Open') }, { place: { breedId: whippet.id }, cls: mixed('Veteran') }],
    });
    expect(await list(show.id)).toEqual([
      '1 Whippet: Special Beginners',
      '2 Whippet: Puppy',
      '3 Whippet: Open',
      '4 Whippet: Veteran',
      '5 Hound: AVNSC Puppy',
      '6 Hound: AV Open',
      '7 Pug: Open',
      '8 show: AV Puppy Stakes',
      '- show: JHA Handling (6-11)',
    ]);
  });

  it('a breed added later finds its place without moving the old schedule’s own order; ticked breeds still run A to Z', async () => {
    const { caller, base, plan, whippet, beagle } = await setUp();
    const greyhound = await makeBreed({ name: 'Greyhound', groupId: whippet.groupId });
    const basset = await makeBreed({ name: 'Basset Hound', groupId: whippet.groupId });
    const terrier = await makeBreed({ name: 'Border Terrier', groupId: (await makeBreedGroup({ name: 'Terrier', sortOrder: 10 })).id });
    const breedsOf = async (showId: string) =>
      [...new Set((await list(showId)).map((l) => l.replace(/^\S+ |:.*$/g, '')))].filter((n) => !['Hound', 'show'].includes(n));

    const show = await caller.shows.create({ ...base, classification: { plan } });
    await caller.secretary.saveClassification({
      showId: show.id, remove: [], add: [greyhound, basset].map((b) => ({ place: { breedId: b.id }, cls: mixed('Open') })),
    });
    expect(await breedsOf(show.id)).toEqual(['Basset Hound', 'Whippet', 'Beagle', 'Greyhound']);
    // A group the old schedule did not have goes after the ones it did.
    await caller.secretary.saveClassification({ showId: show.id, remove: [], add: [{ place: { breedId: terrier.id }, cls: mixed('Open') }] });
    await caller.secretary.autoAssignClassNumbers({ showId: show.id });
    expect(await breedsOf(show.id)).toEqual(['Basset Hound', 'Whippet', 'Beagle', 'Greyhound', 'Border Terrier']);

    const open = await testDb.query.classDefinitions.findFirst({ where: eq(classDefinitions.name, 'Open') });
    const ticked = await caller.shows.create({
      ...base, allBreedClassData: { breedIds: [whippet.id, beagle.id], classDefinitionIds: [open!.id], splitBySex: false, ccBreedIds: [] },
    });
    expect(await breedsOf(ticked.id)).toEqual(['Beagle', 'Whippet']);
    await caller.secretary.addShowClass({ showId: ticked.id, classDefinitionId: open!.id, breedId: greyhound.id, entryFee: 600 });
    expect(await breedsOf(ticked.id)).toEqual(['Beagle', 'Greyhound', 'Whippet']);
    expect(await testDb.query.showBreeds.findMany({ where: eq(showBreeds.showId, ticked.id) })).toHaveLength(3);
  });

  it('once the schedule is out, printed numbers stay; a class with entries cannot be taken out', async () => {
    const { caller, base, plan, beagle, whippet } = await setUp();
    const show = await caller.shows.create({ ...base, classification: { plan } });
    await testDb.update(shows).set({ status: 'entries_open' }).where(eq(shows.id, show.id));
    await caller.secretary.saveClassification({ showId: show.id, remove: [], add: [{ place: { breedId: beagle.id }, cls: mixed('Puppy') }] });
    const after = await list(show.id);
    expect(after).toContain('- Beagle: Puppy');
    expect(after).toContain('1 Whippet: Special Beginners');

    const exhibitor = await makeUser();
    const dog = await makeDog({ ownerId: exhibitor.id, breedId: whippet.id });
    const entry = await makeEntry({ showId: show.id, dogId: dog.id, exhibitorId: exhibitor.id });
    const open = await testDb.query.showClasses.findFirst({ where: eq(showClasses.breedId, whippet.id) });
    await makeEntryClass({ entryId: entry.id, showClassId: open!.id });
    await expect(caller.secretary.deleteShowClass({ showClassId: open!.id })).rejects.toThrow(/already has entries/);
    await expect(
      caller.secretary.saveClassification({ showId: show.id, remove: [{ place: { breedId: whippet.id }, cls: mixed('Special Beginners') }], add: [] }),
    ).rejects.toThrow(/already has entries/);
  });

  it('a dog is offered its own classes and its group’s, never another group’s', async () => {
    const { caller, base, plan, whippet, pug } = await setUp();
    const basset = await makeBreed({ name: 'Basset Hound', groupId: whippet.groupId });
    const show = await caller.shows.create({ ...base, classification: { plan } });
    const offered = async (breedId: string) =>
      (await caller.shows.getClasses({ showId: show.id, breedId })).map((c) => c.classDefinition.name).filter((n) => /^AV/.test(n));
    expect(await offered(whippet.id)).toEqual(['AV Open', 'AV Puppy Stakes']);
    expect(await offered(basset.id)).toEqual(['AVNSC Puppy', 'AV Open', 'AV Puppy Stakes']);
    expect(await offered(pug.id)).toEqual(['AV Puppy Stakes']);
  });

  it('lists the club’s earlier all-breed shows, and nobody else’s', async () => {
    const { caller, org, base, plan } = await setUp();
    await caller.shows.create({ ...base, classification: { plan } });
    expect(await caller.secretary.previousClassifications({ organisationId: org.id })).toMatchObject([{ name: 'All Breed Show', breeds: 2, classes: 8 }]);
    const other = await makeSecretaryWithOrg();
    await expect(createTestCaller(other.user).secretary.previousClassifications({ organisationId: org.id })).rejects.toThrow();
  });
});
