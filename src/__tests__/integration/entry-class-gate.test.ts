/**
 * Which class a dog may be entered in has ONE owner — lib/class-eligibility.ts,
 * enforced on the server by server/services/entry-class-gate.ts for every path
 * an exhibitor can reach: checkout, entries.create and Edit Classes.
 *
 * Mandy 8046, 16 Oct 2026: Edit Classes was EMPTY on a regional, so Kytana
 * Cuthbert (IGP1, entered in Adult by mistake) could not be moved to Working.
 * Behind the empty page, the class change itself ran none of checkout's checks:
 * a bitch could be moved into a dog class, a Long Coat into a Short Coat one.
 */
import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { dogSvProfile, entries, entryClasses } from '@/server/db/schema';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import {
  makeUser, makeBreed, makeShow, makeShowClass, makeClassDef, makeDog, makeEntry, makeEntryClass,
  makeSecretaryWithOrg, svReadyDogFields,
} from '../helpers/factories';

async function regional() {
  const { org } = await makeSecretaryWithOrg();
  const breed = await makeBreed({ name: 'German Shepherd Dog' });
  const show = await makeShow({
    organisationId: org.id, breedId: breed.id, showScope: 'single_breed', showRuleset: 'wusv',
    status: 'entries_open', juniorHandlerFee: 0,
    regionalFeeConfig: {
      tiers: [{ standardPence: 2000, memberPence: 1700 }], memberships: [], firstTimeEnabled: false,
      firstTimeFeePence: 0, donationsEnabled: false,
    },
  });
  const adult = await makeClassDef({ name: 'Adult', type: 'sv_age', minAgeMonths: 24, maxAgeMonths: null });
  const working = await makeClassDef({ name: 'Working', type: 'sv_age', minAgeMonths: 24, maxAgeMonths: null });
  const yearling = await makeClassDef({ name: 'Yearling', type: 'sv_age', minAgeMonths: 18, maxAgeMonths: 24 });
  const handling = await makeClassDef({ name: 'Junior Handling', type: 'junior_handler' });
  const cls = async (def: { id: string }, sex: 'dog' | 'bitch' | null, coat: 'stock' | 'long_stock' | null) =>
    (await makeShowClass({ showId: show.id, classDefinitionId: def.id, sex, svCoatType: coat, breedId: breed.id, entryFee: 2000 }))!;
  const exhibitor = await makeUser({ role: 'exhibitor' });
  const classes = {
    adultDog: await cls(adult, 'dog', 'stock'),
    adultBitch: await cls(adult, 'bitch', 'stock'),
    adultDogLong: await cls(adult, 'dog', 'long_stock'),
    workingDog: await cls(working, 'dog', 'stock'),
    yearlingDog: await cls(yearling, 'dog', 'stock'),
    handling: await cls(handling, null, null),
  };
  let n = 0;
  const dog = async (title: string | null, over: Partial<Parameters<typeof makeDog>[0]> = {}) => {
    n += 1;
    const row = (await makeDog({
      ...svReadyDogFields, ownerId: exhibitor.id, breedId: breed.id, sex: 'dog',
      kcRegNumber: `AW00000${n}`, microchipNumber: `98120000000000${n}`, ...over,
    }))!;
    await testDb.insert(dogSvProfile).values({ dogId: row.id, hipGrade: 'bva', elbowGrade: 'bva', dna: 'recorded', workingTitle: title });
    return row;
  };
  const enter = async (dogId: string, classId: string) => {
    const entry = (await makeEntry({ showId: show.id, dogId, exhibitorId: exhibitor.id, totalFee: 2000 }))!;
    await makeEntryClass({ entryId: entry.id, showClassId: classId, fee: 2000 });
    return entry;
  };
  const inClasses = async (entryId: string) =>
    (await testDb.query.entryClasses.findMany({ where: eq(entryClasses.entryId, entryId) })).map((c) => c.showClassId);
  return { show, breed, exhibitor, classes, dog, enter, inClasses, caller: createTestCaller(exhibitor) };
}

describe('changing the class of a regional entry', () => {
  it('a dog with a working title entered in Adult by mistake moves to Working, at no charge', async () => {
    const fx = await regional();
    const entry = await fx.enter((await fx.dog('IGP1')).id, fx.classes.adultDog.id);
    const res = await fx.caller.entries.update({ id: entry.id, classIds: [fx.classes.workingDog.id] });
    expect(res.feeDiff).toBe(0);
    expect(await fx.inClasses(entry.id)).toEqual([fx.classes.workingDog.id]);
  });

  it.each([
    ['a bitch class', 'adultBitch', /for bitches/i],
    ['the other coat', 'adultDogLong', /Long Coat/],
    ['Working without a title', 'workingDog', /Working title/i],
    ['a class it is too old for', 'yearlingDog', /too old/i],
    ['Junior Handling', 'handling', /Junior Handling/i],
  ] as const)('refuses %s, and leaves the entry as it was', async (_what, target, why) => {
    const fx = await regional();
    const entry = await fx.enter((await fx.dog(null)).id, fx.classes.adultDog.id);
    const change = { id: entry.id, classIds: [fx.classes[target].id] };
    await expect(fx.caller.entries.previewUpdate(change)).rejects.toThrow(why);
    await expect(fx.caller.entries.update(change)).rejects.toThrow(why);
    expect(await fx.inClasses(entry.id)).toEqual([fx.classes.adultDog.id]);
  });

  it('refuses two classes for one dog', async () => {
    const fx = await regional();
    const entry = await fx.enter((await fx.dog('IGP1')).id, fx.classes.adultDog.id);
    await expect(
      fx.caller.entries.update({ id: entry.id, classIds: [fx.classes.adultDog.id, fx.classes.workingDog.id] }),
    ).rejects.toThrow(/one class/i);
  });
});

describe('entering a regional through checkout', () => {
  it.each([
    ['a bitch class', 'adultBitch', /for bitches/i],
    ['the other coat', 'adultDogLong', /Long Coat/],
  ] as const)('refuses %s, whatever the screen allowed', async (_what, target, why) => {
    const fx = await regional();
    const dog = await fx.dog(null);
    await expect(
      fx.caller.orders.checkout({
        showId: fx.show.id,
        entries: [{ entryType: 'standard', dogId: dog.id, classIds: [fx.classes[target].id], isNfc: false }],
      }),
    ).rejects.toThrow(why);
    expect(await testDb.query.entries.findMany({ where: eq(entries.showId, fx.show.id) })).toHaveLength(0);
  });

  it('refuses Adult for a dog with a working title, and says where it goes', async () => {
    const fx = await regional();
    const dog = await fx.dog('IGP1');
    const book = (classId: string) =>
      fx.caller.orders.checkout({
        showId: fx.show.id,
        entries: [{ entryType: 'standard', dogId: dog.id, classIds: [classId], isNfc: false }],
      });
    await expect(book(fx.classes.adultDog.id)).rejects.toThrow(/Working class/);
    expect((await book(fx.classes.workingDog.id)).totalAmount).toBe(2000);
  });
});

describe('changing classes on an RKC entry', () => {
  it('checks only what is added: a class already held is never a reason to refuse', async () => {
    const { org } = await makeSecretaryWithOrg();
    const breed = await makeBreed({ name: 'Whippet' });
    const other = await makeBreed({ name: 'Beagle' });
    const show = await makeShow({ organisationId: org.id, status: 'entries_open', showScope: 'general', firstEntryFee: 1000, subsequentEntryFee: 500 });
    const open = await makeClassDef({ name: 'Open', type: 'achievement' });
    const limit = await makeClassDef({ name: 'Limit', type: 'achievement' });
    const cls = async (def: { id: string }, sex: 'dog' | 'bitch', breedId: string) =>
      (await makeShowClass({ showId: show.id, classDefinitionId: def.id, sex, breedId, entryFee: 1000 }))!;
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const dog = (await makeDog({ ownerId: exhibitor.id, breedId: breed.id, sex: 'dog' }))!;
    // The secretary put this dog in the bitch class; that is theirs to sort out.
    const held = await cls(open, 'bitch', breed.id);
    const wanted = await cls(limit, 'dog', breed.id);
    const beagles = await cls(limit, 'dog', other.id);
    const entry = (await makeEntry({ showId: show.id, dogId: dog.id, exhibitorId: exhibitor.id, totalFee: 1000 }))!;
    await makeEntryClass({ entryId: entry.id, showClassId: held.id, fee: 1000 });
    const caller = createTestCaller(exhibitor);
    expect((await caller.entries.previewUpdate({ id: entry.id, classIds: [held.id, wanted.id] })).feeDiff).toBe(500);
    await expect(caller.entries.previewUpdate({ id: entry.id, classIds: [held.id, beagles.id] })).rejects.toThrow(/different breed/);
  });
});
