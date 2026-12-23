import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { dogOwners, entries, entryClasses, results, showClasses, shows } from '@/server/db/schema';
import { todayInLondon } from '@/lib/date-utils';
import { forgetHeldCatalogues } from '@/server/services/phone-catalogue';
import { createTestCaller } from '../helpers/context';
import { testDb } from '../helpers/db';
import {
  makeBreed, makeBreedGroup, makeClassDef, makeDog, makeEntry, makeEntryClass, makeJudge, makeJudgeAssignment, makeMembership, makeOrder, makeOrderSundryItem, makeOrg, makeResult, makeShow, makeShowClass, makeSundryItem, makeUser,
} from '../helpers/factories';

const day = todayInLondon();
beforeEach(() => forgetHeldCatalogues());

async function buys(showId: string, exhibitorId: string, kind: 'printed_catalogue' | 'online_catalogue' | 'other') {
  const item = await makeSundryItem({ showId, name: 'Extra', kind });
  const order = await makeOrder({ showId, exhibitorId, status: 'paid' });
  await makeOrderSundryItem({ orderId: order.id, sundryItemId: item.id, unitPrice: 400 });
}

/** A breed club's show, two dogs entered. Mine is in both classes. */
async function breedShow(show: Partial<Parameters<typeof makeShow>[0]> = {}) {
  const [me, them, org, breed, judge, puppy, open] = await Promise.all([
    makeUser({ role: 'exhibitor' }), makeUser({ role: 'exhibitor' }), makeOrg(), makeBreed(), makeJudge({ name: 'Jane Judge' }),
    makeClassDef({ name: 'Puppy' }), makeClassDef({ name: 'Open' }),
  ]);
  const s = await makeShow({ organisationId: org.id, breedId: breed.id, showScope: 'single_breed', status: 'in_progress', startDate: day, endDate: day, ...show });
  // Made last first: the show's own order decides, not the order they were typed in.
  const openBitch = await makeShowClass({ showId: s.id, breedId: breed.id, classDefinitionId: open.id, sex: 'bitch', classNumber: 3, sortOrder: 3 });
  await makeShowClass({ showId: s.id, breedId: breed.id, classDefinitionId: open.id, sex: 'dog', classNumber: 2, sortOrder: 2 });
  const puppyDog = await makeShowClass({ showId: s.id, breedId: breed.id, classDefinitionId: puppy.id, sex: 'dog', classNumber: 1, sortOrder: 1 });
  await makeJudgeAssignment({ showId: s.id, judgeId: judge.id, breedId: breed.id, sex: 'dog' });
  await makeJudgeAssignment({ showId: s.id, judgeId: (await makeJudge({ name: 'Bill Bitches' })).id, breedId: breed.id, sex: 'bitch' });
  const enter = async (user: { id: string }, dog: Parameters<typeof makeDog>[0], classId: string, number: string, owner: { ownerName: string; ownerAddress: string }) => {
    const d = await makeDog({ breedId: breed.id, ...dog });
    await testDb.delete(dogOwners).where(eq(dogOwners.dogId, d.id));
    await testDb.insert(dogOwners).values({ dogId: d.id, userId: user.id, ownerEmail: 'owner@example.com', ...owner });
    const e = await makeEntry({ showId: s.id, dogId: d.id, exhibitorId: user.id, status: 'confirmed' });
    await testDb.update(entries).set({ catalogueNumber: number }).where(eq(entries.id, e.id));
    return { dog: d, entry: e, entryClass: await makeEntryClass({ entryId: e.id, showClassId: classId }) };
  };
  const mine = await enter(me, { ownerId: me.id, registeredName: 'My Bramble', sex: 'dog', sireName: 'Big Sire', damName: 'Good Dam', breederName: 'BETTY BREEDER' }, puppyDog.id, '12', { ownerName: 'Mary Mine', ownerAddress: '1 Secret Lane, Leeds LS1 1AA' });
  const theirs = await enter(them, { ownerId: them.id, registeredName: 'Their Willow', sex: 'bitch' }, openBitch.id, '7', { ownerName: 'Tom Theirs', ownerAddress: '2 Hidden Road, York YO1 1AA' });
  const ask = (u: { id: string }) => {
    const shows_ = createTestCaller(u as never).shows;
    return { all: () => shows_.getPhoneCatalogue({ showId: s.id }), results: () => shows_.getPhoneCatalogueResults({ showId: s.id }), access: () => shows_.getCatalogueAccess({ showId: s.id }) };
  };
  return { me, them, org, show: s, puppyDog, openBitch, mine, theirs, ask };
}

describe('who can read the catalogue on their phone', () => {
  it.each(['printed_catalogue', 'online_catalogue'] as const)('someone who paid for a %s', async (kind) => {
    const { me, show, ask } = await breedShow();
    await buys(show.id, me.id, kind);
    expect((await ask(me).all()).dogs).toHaveLength(2);
    expect(await ask(me).results()).toEqual({});
  });

  it('nobody else, whether they entered or bought something else', async () => {
    const { me, them, show, ask } = await breedShow();
    await buys(show.id, them.id, 'other');
    for (const u of [me, them, await makeUser({ role: 'exhibitor' })]) {
      await expect(ask(u).all()).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(ask(u).results()).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect(await ask(u).access()).toMatchObject({ hasPurchased: false, asClub: false });
    }
  });

  it('not before the morning of the show, except the club itself', async () => {
    const { me, org, show, ask } = await breedShow({ status: 'entries_closed', startDate: '2099-05-01', endDate: '2099-05-01' });
    await buys(show.id, me.id, 'printed_catalogue');
    await expect(ask(me).all()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(ask(me).results()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const secretary = await makeUser({ role: 'secretary' });
    await makeMembership({ userId: secretary.id, organisationId: org.id });
    expect((await ask(secretary).all()).dogs).toHaveLength(2);
    expect(await ask(secretary).access()).toMatchObject({ asClub: true, isAvailable: false });
  });

  it('the page offers a way to enter only while entries are open', async () => {
    const { me, show, ask } = await breedShow();
    expect((await ask(me).access()).canEnter).toBe(false);
    await testDb.update(shows).set({ status: 'entries_open', startDate: '2099-05-01', entryCloseDate: new Date('2099-04-01') }).where(eq(shows.id, show.id));
    expect((await ask(me).access()).canEnter).toBe(true);
  });
});

describe('what is in it', () => {
  it('every dog in the show\'s own order, with its judge, and never a home address', async () => {
    const { me, show, ask, mine, theirs } = await breedShow();
    await buys(show.id, me.id, 'printed_catalogue');
    const got = await ask(me).all();
    expect(got.byBreed).toBe(false);
    expect(got.sections).toMatchObject([
      { title: 'Dog Classes', judge: 'Jane Judge', classes: [{ title: 'Class 1  ·  Puppy Dog', dogs: [mine.dog.id] }, { title: 'Class 2  ·  Open Dog', dogs: [] }] },
      { title: 'Bitch Classes', judge: 'Bill Bitches', classes: [{ title: 'Class 3  ·  Open Bitch', dogs: [theirs.dog.id] }] },
    ]);
    expect(got.dogs.map((d) => d.number)).toEqual(['7', '12']);
    expect(got.dogs[1]).toMatchObject({ kind: 'dog', name: 'MY BRAMBLE', sex: 'dog', sire: 'Big Sire', dam: 'Good Dam', breeder: 'Betty Breeder', owner: expect.stringMatching(/mine/i) });
    expect(got.mine).toEqual([mine.dog.id]);
    expect(JSON.stringify(got)).not.toMatch(/Secret|Leeds|LS1|Hidden|York|example\.com/);
    // Nor when the owner asked for it to be left out of print.
    await testDb.update(entries).set({ withholdFromPublication: true }).where(eq(entries.id, mine.entry.id));
    forgetHeldCatalogues();
    expect(JSON.stringify(await ask(me).all())).not.toMatch(/Secret|Leeds|address/i);
  });

  it('a class added late, with no number yet, last in its section as in print', async () => {
    const { me, show, ask } = await breedShow();
    await buys(show.id, me.id, 'printed_catalogue');
    const late = await makeClassDef({ name: 'Late' });
    await makeShowClass({ showId: show.id, breedId: show.breedId!, classDefinitionId: late.id, sex: 'dog', classNumber: null, sortOrder: 0 });
    expect((await ask(me).all()).sections[0]!.classes.map((c) => c.title.split(' ').at(-2))).toEqual(['Puppy', 'Open', 'Late']);
  });

  it('a regional straight through by class number, as it is printed', async () => {
    const { me, show, ask, openBitch, puppyDog } = await breedShow({ showRuleset: 'wusv' });
    await buys(show.id, me.id, 'printed_catalogue');
    await testDb.update(showClasses).set({ classNumber: 1, sortOrder: 1 }).where(eq(showClasses.id, openBitch.id));
    await testDb.update(showClasses).set({ classNumber: 3, sortOrder: 3 }).where(eq(showClasses.id, puppyDog.id));
    const got = await ask(me).all();
    expect(got.sections.map((s) => [s.title, s.classes.map((c) => c.title.replace(/  /g, ' '))])).toEqual([
      ['Classes', [expect.stringMatching(/^Class 1.*Open Bitch/), expect.stringMatching(/^Class 2.*Open Dog/), expect.stringMatching(/^Class 3.*Puppy Dog/)]],
    ]);
  });

  it('two people asking at once each see which entries are theirs', async () => {
    const { me, them, show, ask, mine, theirs } = await breedShow();
    await buys(show.id, me.id, 'printed_catalogue');
    await buys(show.id, them.id, 'online_catalogue');
    const [a, b] = await Promise.all([ask(me).all(), ask(them).all()]);
    expect([a.mine, b.mine]).toEqual([[mine.dog.id], [theirs.dog.id]]);
  });

  it('a dog in two classes once in the list, and one not for competition in its own', async () => {
    const { me, show, ask, mine, openBitch, theirs } = await breedShow();
    await buys(show.id, me.id, 'printed_catalogue');
    await makeEntryClass({ entryId: mine.entry.id, showClassId: openBitch.id });
    await testDb.delete(entryClasses).where(eq(entryClasses.id, theirs.entryClass.id));
    await testDb.update(entries).set({ isNfc: true }).where(eq(entries.id, theirs.entry.id));
    const got = await ask(me).all();
    expect(got.dogs).toHaveLength(2);
    expect(got.sections.map((s) => [s.title, s.classes.flatMap((c) => c.dogs)])).toEqual([
      ['Dog Classes', [mine.dog.id]],
      ['Bitch Classes', [mine.dog.id]],
    ]);
    expect(got.notForCompetition).toEqual([theirs.dog.id]);
  });

  it('a show of many breeds, breed by breed under its group', async () => {
    const [me, org, judge, hound, terrier, open] = await Promise.all([
      makeUser({ role: 'exhibitor' }), makeOrg(), makeJudge({ name: 'Harry Hound' }), makeBreedGroup({ name: 'Hound', sortOrder: 1 }), makeBreedGroup({ name: 'Terrier', sortOrder: 2 }), makeClassDef({ name: 'Open' }),
    ]);
    const [beagle, border] = await Promise.all([makeBreed({ name: 'Beagle', groupId: hound.id }), makeBreed({ name: 'Border Terrier', groupId: terrier.id })]);
    const s = await makeShow({ organisationId: org.id, showScope: 'general', status: 'in_progress', startDate: day, endDate: day });
    await makeJudgeAssignment({ showId: s.id, judgeId: judge.id, breedId: beagle.id });
    const dogOf = new Map<string, string>();
    for (const [breed, number] of [[border, 1], [beagle, 2]] as const) {
      const cls = await makeShowClass({ showId: s.id, breedId: breed.id, classDefinitionId: open.id, classNumber: number, sortOrder: number });
      const dog = await makeDog({ ownerId: me.id, breedId: breed.id, registeredName: `A ${breed.name}` });
      dogOf.set(breed.id, dog.id);
      const e = await makeEntry({ showId: s.id, dogId: dog.id, exhibitorId: me.id, status: 'confirmed' });
      await testDb.update(entries).set({ catalogueNumber: String(number) }).where(eq(entries.id, e.id));
      await makeEntryClass({ entryId: e.id, showClassId: cls.id });
    }
    await buys(s.id, me.id, 'online_catalogue');
    const got = await createTestCaller(me).shows.getPhoneCatalogue({ showId: s.id });
    expect(got.byBreed).toBe(true);
    expect(got.sections.map((x) => x.title.toLowerCase())).toEqual(expect.arrayContaining([expect.stringContaining('beagle'), expect.stringContaining('border terrier')]));
    expect(got.sections.find((x) => /beagle/i.test(x.title))).toMatchObject({ band: expect.stringMatching(/hound/i), judge: 'Harry Hound', classes: [{ dogs: [dogOf.get(beagle.id)] }] });
  });
});

describe('its results', () => {
  it('come out as they are published, and nothing is said of a class before then', async () => {
    const { me, show, ask, mine, theirs, puppyDog, openBitch } = await breedShow();
    await buys(show.id, me.id, 'printed_catalogue');
    await makeResult({ entryClassId: mine.entryClass.id, placement: 1, specialAward: 'Best Puppy' });
    await testDb.update(entryClasses).set({ absent: true }).where(eq(entryClasses.id, theirs.entryClass.id));
    expect(await ask(me).results()).toEqual({});

    await testDb.update(results).set({ publishedAt: new Date() }).where(eq(results.entryClassId, mine.entryClass.id));
    const second = await makeEntryClass({ entryId: theirs.entry.id, showClassId: puppyDog.id });
    await testDb.update(entryClasses).set({ absent: true }).where(and(eq(entryClasses.id, second.id)));
    forgetHeldCatalogues();
    const out = await ask(me).results();
    expect(out).toEqual({ [puppyDog.id]: { [mine.dog.id]: { result: '1st', placement: 1, specialAward: 'Best Puppy' }, [theirs.dog.id]: { result: 'Absent', placement: null, specialAward: null } } });
    expect(out[openBitch.id]).toBeUndefined();
  });

  it('are the grade and place at a regional', async () => {
    const { me, show, ask, mine, puppyDog } = await breedShow({ showRuleset: 'wusv' });
    await buys(show.id, me.id, 'printed_catalogue');
    await makeResult({ entryClassId: mine.entryClass.id, placement: 1, svGrade: 'v' });
    await testDb.update(results).set({ publishedAt: new Date() }).where(eq(results.entryClassId, mine.entryClass.id));
    expect((await ask(me).results())[puppyDog.id]).toMatchObject({ [mine.dog.id]: { result: 'V1' } });
  });

  it('stay with the dog when a late entry renumbers the show', async () => {
    const { me, show, ask, mine, theirs, puppyDog } = await breedShow();
    await buys(show.id, me.id, 'printed_catalogue');
    const open = await ask(me).all();
    await makeResult({ entryClassId: mine.entryClass.id, placement: 1 });
    await testDb.update(results).set({ publishedAt: new Date() }).where(eq(results.entryClassId, mine.entryClass.id));
    await testDb.update(entries).set({ catalogueNumber: '13' }).where(eq(entries.id, mine.entry.id));
    await testDb.update(entries).set({ catalogueNumber: '12' }).where(eq(entries.id, theirs.entry.id));
    const out = await ask(me).results();
    const [winner] = Object.keys(out[puppyDog.id]!);
    expect(open.dogs.find((d) => d.key === winner)?.name).toBe('MY BRAMBLE');
  });

  it('say a class nobody came to was empty, once the show\'s results are out', async () => {
    const { me, show, ask, theirs, openBitch } = await breedShow();
    await buys(show.id, me.id, 'printed_catalogue');
    await testDb.update(entryClasses).set({ absent: true }).where(eq(entryClasses.id, theirs.entryClass.id));
    expect(await ask(me).results()).toEqual({});
    await testDb.update(shows).set({ resultsPublishedAt: new Date() }).where(eq(shows.id, show.id));
    forgetHeldCatalogues();
    expect(await ask(me).results()).toEqual({ [openBitch.id]: { [theirs.dog.id]: { result: 'Absent', placement: null, specialAward: null } } });
  });
});

describe('on show day', () => {
  it('"Your entries today" opens it for those who paid for one, and only them', async () => {
    const { me, them, show } = await breedShow();
    await buys(show.id, me.id, 'printed_catalogue');
    const today = async (u: typeof me) => (await createTestCaller(u).dashboard.yourDogsToday())[0]!.catalogueHref;
    expect(await today(me)).toBe(`/shows/${show.slug ?? show.id}/catalogue`);
    expect(await today(them)).toBeNull();
  });
});
