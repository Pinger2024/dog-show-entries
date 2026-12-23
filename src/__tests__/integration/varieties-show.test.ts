/**
 * A breed club whose show has several varieties: Dachshunds, Poodles,
 * Chihuahuas. The RKC registers each as its own breed, so a one-breed show had
 * room for one of them and turned the rest away (audit, 2 Dec 2026). It is the
 * RKC's "breed club show confined to a sub-group", F(1) 27.d(2). The kinds of
 * show: src/lib/show-scope.ts.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { dogs, entries, showBreeds, showClasses, shows, venues } from '@/server/db/schema';
import { generateCataloguePdf } from '@/server/services/pdf-generation';
import { migrateBabyPuppyOrder } from '@/server/db/startup-migrations';
import { getRelevantTemplates } from '@/lib/class-templates';
import { firstEntryBandBoxes, lateEntrySurchargeOffered } from '@/lib/fee-calc';
import { validateRkcSchedule } from '@/lib/rkc-schedule-compliance';
import { getRkcScheduleProfile } from '@/lib/rkc-schedule-profile';
import { shcexPoints } from '@/lib/rkc-titles';
import { breedsShowTakes, breedVarieties } from '@/lib/show-scope';
import { createTestCaller } from '../helpers/context';
import { testDb } from '../helpers/db';
import { dateStr, makeBreed, makeBreedGroup, makeClassDef, makeDog, makeEntry, makeEntryClass, makeResult, makeSecretaryWithOrg, makeUser } from '../helpers/factories';

const SMOOTH = 'Dachshund (Smooth Haired)';
const MINI = 'Dachshund (Miniature Long Haired)';
const WIRE = 'Dachshund (Wire Haired)';

async function dachshundShow(showType: 'open' | 'championship' = 'open') {
  const { user, org } = await makeSecretaryWithOrg();
  const hound = await makeBreedGroup({ name: 'Hound' });
  const breeds: Record<string, string> = {};
  for (const name of [SMOOTH, MINI, WIRE]) breeds[name] = (await makeBreed({ name, groupId: hound!.id }))!.id;
  const defs = [];
  // Baby Puppy as live stored it: a regional class, placed after Open.
  for (const [name, sortOrder] of [['Baby Puppy', 500], ['Puppy', 20], ['Limit', 110], ['Open', 120]] as const) {
    defs.push(await makeClassDef({ name, sortOrder, type: name === 'Baby Puppy' ? 'sv_age' : 'age' }));
  }
  await migrateBabyPuppyOrder(testDb);
  const [venue] = await testDb.insert(venues).values({ name: 'Village Hall' }).returning();
  const caller = createTestCaller(user);
  const show = await caller.shows.create({
    name: 'Dachshund Club Show', showType, showScope: 'sub_group', organisationId: org.id, venueId: venue!.id,
    startDate: dateStr(60), endDate: dateStr(60), secretaryEmail: 'jo@club.example.com', entryFee: 1200, firstEntryFee: 1200,
    allBreedClassData: { breedIds: Object.values(breeds), classDefinitionIds: defs.map((d) => d!.id), splitBySex: true, ccBreedIds: [] },
  });
  const classes = await testDb.query.showClasses.findMany({ where: eq(showClasses.showId, show.id), with: { breed: true, classDefinition: true } });
  const cls = (breed: string, name: string, sex: 'dog' | 'bitch') =>
    classes.find((c) => c.breed?.name === breed && c.classDefinition.name === name && c.sex === sex)!;
  return { user, caller, show, breeds, classes, cls };
}

describe('setting one up', () => {
  it('gives each variety its own classes, Baby Puppy included', async () => {
    const { classes } = await dachshundShow();
    expect(classes).toHaveLength(24);
    for (const breed of [SMOOTH, MINI, WIRE]) {
      expect(classes.filter((c) => c.breed?.name === breed && c.classDefinition.name === 'Baby Puppy').map((c) => c.sex).toSorted()).toEqual(['bitch', 'dog']);
    }
  });

  it('starts each variety with Baby Puppy, not after Open', async () => {
    const { classes } = await dachshundShow();
    const smooth = classes.filter((c) => c.breed?.name === SMOOTH && c.sex === 'dog').toSorted((a, b) => a.sortOrder - b.sortOrder);
    expect(smooth.map((c) => c.classDefinition.name)).toEqual(['Baby Puppy', 'Puppy', 'Limit', 'Open']);
  });

  it('offers the classes a one-breed club gets, without the German Shepherd ones', () => {
    const ids = (scope: string) => getRelevantTemplates('open', scope, 'rkc', 'Beagle').map((t) => t.id);
    expect(ids('sub_group')).toEqual(ids('single_breed'));
    expect(getRelevantTemplates('open', 'sub_group', 'rkc').flatMap((t) => [t.id, ...t.classNames]).filter((n) => /gsd|long coat/i.test(n))).toEqual([]);
  });

  it('finds the other varieties of a breed, and none for a breed that only shares a word', () => {
    const all = [SMOOTH, MINI, WIRE, 'Poodle (Toy)', 'Poodle (Standard)', 'Spaniel (Clumber)', 'Spaniel (Sussex)', 'Bull Terrier', 'Bull Terrier (Miniature)'].map((name) => ({ name }));
    const of = (name: string) => breedVarieties(name, all).map((b) => b.name);
    expect(of(MINI)).toEqual([SMOOTH, MINI, WIRE]);
    expect(of('Poodle (Toy)')).toEqual(['Poodle (Toy)', 'Poodle (Standard)']);
    expect(of('Spaniel (Clumber)')).toEqual([]);
    expect(of('Bull Terrier')).toEqual([]);
  });
});

describe('entering', () => {
  it('takes each variety in its own classes and nothing else', async () => {
    const { show, breeds, cls } = await dachshundShow();
    await testDb.update(shows).set({ status: 'entries_open' }).where(eq(shows.id, show.id));
    const owner = await makeUser({ role: 'exhibitor' });
    const dog = (breedId: string, name: string) =>
      makeDog({ ownerId: owner!.id, breedId, sex: 'dog', registeredName: name, dateOfBirth: '2024-01-01', sireName: 'Sire', damName: 'Dam', breederName: 'Breeder', colour: 'Red' });
    const [mini, poodle] = [await dog(breeds[MINI]!, 'Mini'), await dog((await makeBreed({ name: 'Poodle (Toy)' }))!.id, 'Poodle')];
    const book = (dogId: string, classId: string) =>
      createTestCaller(owner).orders.checkout({ showId: show.id, entries: [{ entryType: 'standard', dogId, classIds: [classId], isNfc: false }] });
    await expect(book(mini!.id, cls(SMOOTH, 'Open', 'dog').id)).rejects.toThrow();
    await expect(book(poodle!.id, cls(MINI, 'Open', 'dog').id)).rejects.toThrow();
    expect(await testDb.query.entries.findMany({ where: eq(entries.showId, show.id) })).toEqual([]);
    expect((await book(mini!.id, cls(MINI, 'Open', 'dog').id)).totalAmount).toBe(1200);
  });

  it('refuses a breed the show is not for, even Not For Competition with no classes', async () => {
    const { show, breeds } = await dachshundShow();
    await testDb.update(shows).set({ status: 'entries_open' }).where(eq(shows.id, show.id));
    const owner = await makeUser({ role: 'exhibitor' });
    const gsd = await makeDog({
      ownerId: owner!.id, breedId: (await makeBreed({ name: 'German Shepherd Dog' }))!.id, registeredName: 'Shep', sex: 'dog',
      dateOfBirth: '2024-01-01', sireName: 'Sire', damName: 'Dam', breederName: 'Breeder', colour: 'Black',
    });
    const caller = createTestCaller(owner);
    const nfc = { entryType: 'standard' as const, dogId: gsd!.id, classIds: [], isNfc: true };
    await expect(caller.orders.checkout({ showId: show.id, entries: [nfc] })).rejects.toThrow(/Shep \(German Shepherd Dog\) cannot be entered in this show\. It is only for .*Dachshund \(Smooth Haired\)/);
    expect(await testDb.query.entries.findMany({ where: eq(entries.showId, show.id) })).toEqual([]);
    expect(breedsShowTakes({ showScope: 'sub_group' }, Object.values(breeds))).toEqual(new Set(Object.values(breeds)));
  });
});

describe('the awards', () => {
  let fx: Awaited<ReturnType<typeof dachshundShow>>;
  let owner: string;
  const run = async (name: string, breed: string, sex: 'dog' | 'bitch', placement = 1) => {
    const dog = await makeDog({ ownerId: owner, breedId: fx.breeds[breed]!, sex, registeredName: name, dateOfBirth: '2024-01-01' });
    const entry = await makeEntry({ showId: fx.show.id, dogId: dog!.id, exhibitorId: owner });
    const ec = await makeEntryClass({ entryId: entry!.id, showClassId: fx.cls(breed, 'Open', sex).id });
    await makeResult({ entryClassId: ec!.id, placement });
    return dog!.id;
  };
  const areas = () => fx.caller.secretary.getShowAwards({ showId: fx.show.id });
  const names = async (key: string) => (await areas()).flatMap((a) => a.slots).find((s) => s.key === key)!.choices.map((c) => c.name).toSorted();
  const give = (slotKey: string, dogId: string) => fx.caller.secretary.setShowAward({ showId: fx.show.id, slotKey, dogId });

  beforeEach(async () => {
    owner = (await makeUser())!.id;
    fx = await dachshundShow();
  });

  it('go from each Best of Breed to Best in Show, with no group placings', async () => {
    await give(`breed:${SMOOTH}|best_of_breed`, await run('Smooth', SMOOTH, 'dog'));
    await give(`breed:${MINI}|best_of_breed`, await run('Mini', MINI, 'dog'));
    const all = (await areas()).flatMap((a) => a.slots.map((s) => s.key));
    expect(all.filter((k) => k.includes('group'))).toEqual([]);
    expect(all).toContain(`breed:${SMOOTH}|best_of_breed`);
    expect(all).toContain('show|best_in_show');
  });

  it("Reserve goes to another Best of Breed, or the Best in Show dog's own Reserve Best of Breed", async () => {
    const [smooth, smoothBitch, mini, miniBitch] = [
      await run('Smooth', SMOOTH, 'dog'), await run('Smooth Bitch', SMOOTH, 'bitch'), await run('Mini', MINI, 'dog'), await run('Mini Bitch', MINI, 'bitch'),
    ];
    for (const [breed, dog, bitch] of [[SMOOTH, smooth, smoothBitch], [MINI, mini, miniBitch]] as const) {
      await give(`breed:${breed}|best_dog`, dog);
      await give(`breed:${breed}|best_bitch`, bitch);
      await give(`breed:${breed}|best_of_breed`, dog);
    }
    expect(await names('show|best_in_show')).toEqual(['Mini', 'Smooth']);
    await give('show|best_in_show', smooth);
    expect(await names('show|reserve_best_in_show')).toEqual(['Mini', 'Smooth Bitch']);
    // Once the breed judge has named the Reserve Best of Breed, only that one goes forward.
    const second = await run('Smooth Two', SMOOTH, 'dog', 2);
    await give(`breed:${SMOOTH}|reserve_best_of_breed`, second);
    expect(await names('show|reserve_best_in_show')).toEqual(['Mini', 'Smooth Two']);
    // The judge's slip was read wrong: the Reserve was Best of Breed, and Best in Show.
    await give(`breed:${SMOOTH}|reserve_best_of_breed`, smoothBitch);
    await give(`breed:${SMOOTH}|best_of_breed`, smoothBitch);
    await give('show|best_in_show', smoothBitch);
    expect(await names('show|reserve_best_in_show')).toEqual(['Mini', 'Smooth']);
  });

  it('says what the Reserve is waiting for when only one variety has dogs', async () => {
    const smooth = await run('Smooth', SMOOTH, 'dog');
    await run('Smooth Two', SMOOTH, 'dog', 2);
    const reserve = async () => (await areas()).flatMap((a) => a.slots).find((s) => s.key === 'show|reserve_best_in_show')?.waitingFor;
    expect(await reserve()).toBe('Record Best in Show first.');
    await give(`breed:${SMOOTH}|best_of_breed`, smooth);
    await give('show|best_in_show', smooth);
    expect(await reserve()).toBe(`Record another Best of Breed, or the Reserve Best of Breed in ${SMOOTH}, first.`);
  });

  it('Best Veteran in Show comes from the Best Veterans in Breed', async () => {
    const vet = async (name: string, breed: string, placement = 1) => {
      const id = await run(name, breed, 'dog', placement);
      await testDb.update(dogs).set({ dateOfBirth: '2016-01-01' }).where(eq(dogs.id, id));
      return id;
    };
    const [smooth, mini] = [await vet('Old Smooth', SMOOTH), await vet('Old Mini', MINI)];
    const waiting = async (key: string) => (await areas()).flatMap((a) => a.slots).find((s) => s.key === key)?.waitingFor;
    expect(await waiting('show|best_veteran_in_show')).toBe('Record each Best Veteran in Breed first.');
    await give(`breed:${SMOOTH}|best_veteran_in_breed`, smooth);
    expect(await names('show|best_veteran_in_show')).toEqual(['Old Smooth']);
    await give(`breed:${MINI}|best_veteran_in_breed`, mini);
    await give('show|best_veteran_in_show', mini);
    expect(await names('show|reserve_best_veteran_in_show')).toEqual(['Old Smooth']);
  });
});

describe("the stewards' catalogue", () => {
  it('has lines for the Challenge Certificates under each variety that has them, and no other', async () => {
    const { show, breeds, cls } = await dachshundShow('championship');
    await testDb.update(showBreeds).set({ ccOffered: true }).where(and(eq(showBreeds.showId, show.id), eq(showBreeds.breedId, breeds[SMOOTH]!)));
    const beginners = await makeClassDef({ name: 'Special Beginners', type: 'special' });
    await testDb.insert(showClasses).values({ showId: show.id, classDefinitionId: beginners!.id, breedId: breeds[MINI]!, sex: 'dog', isBreedSpecific: true, entryFee: 1200, sortOrder: 900 });
    const owner = await makeUser();
    for (const breed of [SMOOTH, MINI]) {
      const dog = await makeDog({ ownerId: owner!.id, breedId: breeds[breed]!, sex: 'dog', registeredName: `A ${breed}`, dateOfBirth: '2024-01-01' });
      const entry = await makeEntry({ showId: show.id, dogId: dog!.id, exhibitorId: owner!.id, status: 'confirmed' });
      await makeEntryClass({ entryId: entry!.id, showClassId: cls(breed, 'Open', 'dog').id });
    }
    const made = await generateCataloguePdf(show.id, 'judging');
    const file = join(mkdtempSync(join(tmpdir(), 'dachs-')), 'c.pdf');
    writeFileSync(file, Buffer.isBuffer(made) ? made : (made as { buffer: Buffer }).buffer);
    const text = execFileSync('pdftotext', ['-layout', file, '-']).toString('utf8');
    expect(text.match(/(?<!Res )Best of Breed +Res Best of Breed +Best Puppy/g)).toHaveLength(2);
    // Only the variety with a Special Beginners class has a line for its best one.
    expect(text.match(/Best Veteran\s*$/gm)).toHaveLength(1);
    expect(text.match(/Best Veteran +Best Special Beginner/g)).toHaveLength(1);
    expect(text.match(/Dog CC +Res Dog CC +Bitch CC +Res Bitch CC/g)).toHaveLength(1);
    const at = (s: string) => text.lastIndexOf(s);
    expect(at('Res Bitch CC')).toBeGreaterThan(at(SMOOTH));
  });
});

describe('what the RKC asks of it', () => {
  it("is a breed club's show on paper, with more than one breed's minimum of classes", () => {
    const profile = (showType: string) => getRkcScheduleProfile({ showType, showScope: 'sub_group', judgedOnGroupSystem: true });
    expect(profile('championship').designation).toBe('UNBENCHED BREED CHAMPIONSHIP SHOW');
    expect(profile('open').designation).toBe('UNBENCHED OPEN BREED SHOW');
    expect(profile('limited').designation).toBe('UNBENCHED LIMITED BREED SHOW');
    expect(profile('open')).toMatchObject({ minimumClasses: 16, minimumPuppyAgeMonths: 4, allowsBabyPuppy: true, isGroupSystem: false });
  });

  it('needs an Open class for each variety', () => {
    const cls = (breedId: string, breedName: string, className: string) => ({ breedId, breedName, className, classType: 'age', sex: null }) as never;
    const issues = validateRkcSchedule({
      show: { showType: 'open', showScope: 'sub_group', showRuleset: 'rkc', startDate: dateStr(60) } as never,
      classes: [cls('a', SMOOTH, 'Open'), cls('a', SMOOTH, 'Baby Puppy'), cls('b', MINI, 'Puppy')],
    } as never);
    expect(issues.find((i) => i.code === 'breed_open_class')?.message).toBe(`Open class missing for: ${MINI}.`);
    expect(issues.map((i) => i.code)).not.toContain('baby_puppy_not_permitted');
  });

  it('charges as a breed club does, and earns no Show Certificate of Excellence points', () => {
    const show = { showType: 'championship', showScope: 'sub_group', showRuleset: 'rkc' };
    expect(firstEntryBandBoxes(show, [{ ccOffered: true }, { ccOffered: false }])).toEqual({ cc: false, variety: false });
    expect(lateEntrySurchargeOffered(show)).toBe(false);
    expect(shcexPoints({ kind: 'bob', showType: 'open', showScope: 'sub_group', date: '2027-05-01' }, '2024-01-01').points).toBe(0);
  });
});
