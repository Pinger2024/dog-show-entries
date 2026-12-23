import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { achievements, entries, entryClasses, results } from '@/server/db/schema';
import { todayInLondon } from '@/lib/date-utils';
import { createTestCaller } from '../helpers/context';
import { testDb } from '../helpers/db';
import {
  makeAchievement, makeBreed, makeDog, makeEntry, makeEntryClass, makeJudge, makeJudgeAssignment, makeOrg, makeResult, makeShow, makeShowClass, makeUser,
} from '../helpers/factories';

const day = todayInLondon();

/** Two classes under one judge. Mine is in the second; somebody else's dog is in both. */
async function showDay(show: Partial<Parameters<typeof makeShow>[0]> = {}) {
  const [me, them, org, breed, judge] = await Promise.all([
    makeUser({ role: 'exhibitor' }), makeUser({ role: 'exhibitor', name: 'Other Exhibitor' }), makeOrg(), makeBreed(), makeJudge({ name: 'Jane Judge' }),
  ]);
  const s = await makeShow({ organisationId: org.id, breedId: breed.id, status: 'in_progress', startDate: day, endDate: day, ...show });
  const first = await makeShowClass({ showId: s.id, breedId: breed.id, sex: 'dog', classNumber: 1, sortOrder: 1 });
  const second = await makeShowClass({ showId: s.id, breedId: breed.id, sex: 'dog', classNumber: 2, sortOrder: 2 });
  await makeJudgeAssignment({ showId: s.id, judgeId: judge.id, breedId: breed.id, sex: 'dog' });
  const mine = await makeDog({ ownerId: me.id, breedId: breed.id, registeredName: 'My Bramble' });
  const theirs = await makeDog({ ownerId: them.id, breedId: breed.id, registeredName: 'Their Secret Dog' });
  const myEntry = await makeEntry({ showId: s.id, dogId: mine.id, exhibitorId: me.id, status: 'confirmed' });
  const theirEntry = await makeEntry({ showId: s.id, dogId: theirs.id, exhibitorId: them.id, status: 'confirmed' });
  await testDb.update(entries).set({ catalogueNumber: '12' }).where(eq(entries.id, myEntry.id));
  const myClass = await makeEntryClass({ entryId: myEntry.id, showClassId: second.id });
  const theirFirst = await makeEntryClass({ entryId: theirEntry.id, showClassId: first.id });
  await makeEntryClass({ entryId: theirEntry.id, showClassId: second.id });
  return { me, them, show: s, mine, myEntry, myClass, theirFirst, ask: () => createTestCaller(me).dashboard.yourDogsToday() };
}
const myClassIn = (r: Awaited<ReturnType<Awaited<ReturnType<typeof showDay>>['ask']>>) => r[0]!.dogs[0]!.classes[0]!;

describe('your dogs today', () => {
  it('shows my dog, its number, class, judge and how many are before it, and nobody else\'s', async () => {
    const { ask, show } = await showDay();
    const got = await ask();
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ showId: show.id, dogs: [{ name: 'My Bramble', catalogueNumber: '12' }] });
    expect(myClassIn(got)).toMatchObject({ judge: { name: 'Jane Judge' }, result: null, turn: '1 class before yours with this judge' });
    expect(JSON.stringify(got)).not.toMatch(/Secret|Other Exhibitor/);
  });

  it('keeps my result back until it is published', async () => {
    const { ask, theirFirst, myClass } = await showDay();
    await makeResult({ entryClassId: theirFirst.id, placement: 1 });
    expect(myClassIn(await ask()).turn).toMatch(/has been judged. Yours is next.$/);
    await makeResult({ entryClassId: myClass.id, placement: 1, specialAward: 'Best Puppy' });
    const before = myClassIn(await ask());
    expect(before).toMatchObject({ result: null, placement: null, specialAward: null });
    expect(before.turn).toMatch(/^Being judged/);
    await testDb.update(results).set({ publishedAt: new Date() }).where(eq(results.entryClassId, myClass.id));
    expect(myClassIn(await ask())).toMatchObject({ result: '1st', placement: 1, specialAward: 'Best Puppy', turn: null });
  });

  it('says my dog is down as absent, so I can put it right', async () => {
    const { ask, myClass } = await showDay();
    await testDb.update(entryClasses).set({ absent: true }).where(eq(entryClasses.id, myClass.id));
    expect(myClassIn(await ask())).toMatchObject({ result: 'Absent', turn: null });
  });

  it('shows an award once it is published', async () => {
    const { ask, show, mine } = await showDay();
    await makeAchievement({ showId: show.id, dogId: mine.id, type: 'best_of_breed', date: day });
    expect((await ask())[0]!.dogs[0]!.awards).toEqual([]);
    await testDb.update(achievements).set({ publishedAt: new Date() }).where(eq(achievements.dogId, mine.id));
    expect((await ask())[0]!.dogs[0]!.awards).toEqual(['Best of Breed']);
  });

  it('is empty on any other day, and for anybody without an entry', async () => {
    const later = await showDay({ status: 'entries_closed', startDate: '2099-05-01', endDate: '2099-05-01' });
    expect(await later.ask()).toEqual([]);
    const over = await showDay({ status: 'completed' });
    expect(await over.ask()).toEqual([]);
    await showDay();
    expect(await createTestCaller(await makeUser({ role: 'exhibitor' })).dashboard.yourDogsToday()).toEqual([]);
  });

  it('gives a regional its grade and place, worked out over the published class', async () => {
    const { ask, myClass } = await showDay({ showRuleset: 'wusv' });
    await makeResult({ entryClassId: myClass.id, placement: 2, svGrade: 'sg' });
    await testDb.update(results).set({ publishedAt: new Date() }).where(eq(results.entryClassId, myClass.id));
    expect(myClassIn(await ask()).result).toBe('SG1');
  });
});
