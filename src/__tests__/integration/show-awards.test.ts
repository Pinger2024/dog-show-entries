/**
 * A group or all-breed show's awards, from the breeds to Best in Show, on two
 * real shows' shapes. Who can win what: src/lib/award-plan.ts.
 */
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { achievements, showBreeds, shows } from '@/server/db/schema';
import { shcexProgress } from '@/lib/rkc-titles';
import { getAwardSlips } from '@/server/services/show-awards';
import { loadTitleAwards } from '@/server/services/title-awards';
import { makeClevelandShapedShow, makeToydogShapedShow, type FixtureClass, type MultiBreedShowFixture } from '../fixtures/multibreed-show';
import { createTestCaller } from '../helpers/context';
import { testDb } from '../helpers/db';
import { dateStr, makeBreed, makeDog, makeEntry, makeEntryClass, makeJudge, makeJudgeAssignment, makeResult, makeStewardAssignment, makeUser } from '../helpers/factories';

const START = dateStr(30);
/** Born so many months before the show. */
const aged = (months: number) => {
  const d = new Date(START);
  d.setMonth(d.getMonth() - months);
  return d.toISOString().slice(0, 10);
};

let show: MultiBreedShowFixture;
let ownerId: string;

/** Enter a dog and place it: [class, place] pairs. */
async function run(name: string, breedId: string, sex: 'dog' | 'bitch', placed: [FixtureClass, number | null][], months = 30) {
  const dog = await makeDog({ ownerId, breedId, sex, registeredName: name, dateOfBirth: aged(months) });
  const entry = await makeEntry({ showId: show.show.id, dogId: dog!.id, exhibitorId: ownerId });
  for (const [cls, placement] of placed) {
    const ec = await makeEntryClass({ entryId: entry!.id, showClassId: cls.id });
    await makeResult({ entryClassId: ec!.id, placement });
  }
  return dog!.id;
}
const breedId = (name: string) => show.breeds[name]!.breed.id;
const variety = (group: string, name: string) => show.varietyClasses.find((c) => c.classGroup === group && c.className === name)!;

const secretary = () => createTestCaller({ ...show.secretary, role: 'secretary' } as never);
const board = () => secretary().secretary.getShowAwards({ showId: show.show.id });
async function slot(key: string) {
  const found = (await board()).flatMap((a) => a.slots).find((s) => s.key === key);
  if (!found) throw new Error(`no award ${key}`);
  return { ...found, names: found.choices.map((c) => c.name).toSorted() };
}
const give = (slotKey: string, dogId: string | null) => secretary().secretary.setShowAward({ showId: show.show.id, slotKey, dogId });

beforeEach(async () => {
  ownerId = (await makeUser())!.id;
});

describe('an all-breed show judged on the group system', () => {
  let lab: string, labPup: string, cocker: string, border: string, cavalier: string, rare: string;

  beforeEach(async () => {
    show = await makeClevelandShapedShow({ startDate: START, endDate: START, scheduleData: { judgedOnGroupSystem: true } });
    const c = show.breedClass;
    lab = await run('Lab', breedId('Labrador Retriever'), 'dog', [[c('Labrador Retriever', 'Open'), 1]]);
    labPup = await run('Lab Puppy', breedId('Labrador Retriever'), 'bitch', [[c('Labrador Retriever', 'Puppy'), 1], [c('Labrador Retriever', 'Open'), 2]], 8);
    await run('Lab Second', breedId('Labrador Retriever'), 'dog', [[c('Labrador Retriever', 'Post Graduate'), 2]]);
    cocker = await run('Cocker', breedId('Cocker Spaniel'), 'dog', [[c('Cocker Spaniel', 'Open'), 1]]);
    border = await run('Border', breedId('Border Terrier'), 'bitch', [[c('Border Terrier', 'Open'), 1]]);
    cavalier = await run('Cavalier', breedId('Cavalier King Charles Spaniel'), 'dog', [[c('Cavalier King Charles Spaniel', 'Open'), 1]]);
    const other = await makeBreed({ name: 'Lagotto Romagnolo', groupId: show.groups.Gundog!.id });
    rare = await run('Lagotto', other!.id, 'dog', [[variety('Gundog', 'Any Variety Not Separately Classified'), 1]]);
  });

  it('goes from Best of Breed to the groups to Best in Show', async () => {
    // Beaten in Open by the Lab, so the puppy can't be Best of Breed; nor can a dog with no first prize.
    expect((await slot('breed:Labrador Retriever|best_of_breed')).names).toEqual(['Lab']);
    expect((await slot('breed:Labrador Retriever|best_puppy_in_breed')).names).toEqual(['Lab Puppy']);
    expect((await slot('group:Gundog|group_placement|1')).waitingFor).toBe('Record each Best of Breed first.');

    await give('breed:Labrador Retriever|best_of_breed', lab);
    await give('breed:Labrador Retriever|best_puppy_in_breed', labPup);
    await give('breed:Cocker Spaniel|best_of_breed', cocker);
    await give('breed:Border Terrier|best_of_breed', border);
    await give('breed:Cavalier King Charles Spaniel|best_of_breed', cavalier);
    await give('group:Gundog|best_avnsc', rare);

    expect((await slot('group:Gundog|group_placement|1')).names).toEqual(['Cocker', 'Lab', 'Lagotto']);
    expect((await slot('group:Gundog|puppy_group_placement|1')).names).toEqual(['Lab Puppy']);
    await give('group:Gundog|group_placement|1', lab);
    await give('group:Gundog|group_placement|2', cocker);
    await give('group:Terrier|group_placement|1', border);
    await give('group:Gundog|puppy_group_placement|1', labPup);

    // Only the group winners go forward: not the second in the group, not the Toy group (not placed yet).
    expect((await slot('show|best_in_show')).names).toEqual(['Border', 'Lab']);
    await give('show|best_in_show', border);
    expect((await slot('show|reserve_best_in_show')).names).toEqual(['Lab']);
    expect((await slot('show|best_puppy_in_show')).names).toEqual(['Lab Puppy']);
  });

  it('refuses a dog the rules do not allow, and an award the show does not give', async () => {
    await expect(give('breed:Labrador Retriever|best_of_breed', cocker)).rejects.toThrow(/can't be given Labrador Retriever: Best of Breed/);
    await expect(give('show|best_in_show', lab)).rejects.toThrow('Record each Group winner first.');
    await expect(give('breed:Beagle|best_of_breed', lab)).rejects.toThrow('This show does not give that award.');
  });

  it('keeps one dog to a place and one place to a dog, group by group', async () => {
    for (const [breed, dog] of [['Labrador Retriever', lab], ['Cocker Spaniel', cocker], ['Border Terrier', border]] as const) await give(`breed:${breed}|best_of_breed`, dog);
    await give('group:Terrier|group_placement|1', border);
    await give('group:Gundog|group_placement|1', lab);
    await give('group:Gundog|group_placement|2', cocker);
    // The Cocker was really first: it leaves second empty and takes the Lab's place.
    await give('group:Gundog|group_placement|1', cocker);
    expect((await slot('group:Gundog|group_placement|1')).holder?.name).toBe('Cocker');
    expect((await slot('group:Gundog|group_placement|2')).holder).toBeNull();
    expect((await slot('group:Terrier|group_placement|1')).holder?.name).toBe('Border');
    await give('group:Gundog|group_placement|1', null);
    expect((await slot('group:Gundog|group_placement|1')).holder).toBeNull();
    expect((await slot('group:Terrier|group_placement|1')).holder?.name).toBe('Border');
  });

  it("puts each award in the book of the judge who gives it", async () => {
    const [breedJudge, groupJudge, bisJudge] = [await makeJudge(), await makeJudge(), await makeJudge()];
    await makeJudgeAssignment({ showId: show.show.id, judgeId: breedJudge!.id, kind: 'breed', breedId: breedId('Labrador Retriever') });
    await makeJudgeAssignment({ showId: show.show.id, judgeId: groupJudge!.id, kind: 'group', breedGroupId: show.groups.Gundog!.id });
    await makeJudgeAssignment({ showId: show.show.id, judgeId: bisJudge!.id, kind: 'best_in_show' });
    const slips = await getAwardSlips(testDb, show.show.id);
    const signedBy = (judgeId: string) => slips.flatMap((s) => s.awards.filter((a) => a.judgeIds.includes(judgeId)).map((a) => `${s.title}: ${a.label}`));
    expect(signedBy(breedJudge!.id)).toEqual(['Labrador Retriever: Best of Breed', 'Labrador Retriever: Best Puppy in Breed', 'Labrador Retriever: Best Veteran in Breed']);
    expect(signedBy(groupJudge!.id)).toEqual(['Gundog Group: Group 1st', 'Gundog Group: Group 2nd', 'Gundog Group: Group 3rd', 'Gundog Group: Group 4th']);
    expect(signedBy(bisJudge!.id)).toEqual(['Best in Show: Best in Show', 'Best in Show: Reserve Best in Show']);
  });

  it("never offers a group's award to another group's dog", async () => {
    const terrier = await makeBreed({ name: 'Cesky Terrier', groupId: show.groups.Terrier!.id });
    await run('Lost Terrier', terrier!.id, 'dog', [[variety('Gundog', 'Any Variety Imported Breed Register'), 1]]);
    expect((await slot('group:Gundog|best_imported_register')).names).toEqual([]);
    expect((await slot('group:Gundog|best_avnsc')).names).toEqual(['Lagotto']);
  });

  it('says when an earlier award was changed after a later one was recorded', async () => {
    await give('breed:Cocker Spaniel|best_of_breed', cocker);
    await give('group:Gundog|group_placement|1', cocker);
    expect((await slot('group:Gundog|group_placement|1')).holder?.outOfDate).toBe(false);
    await give('breed:Cocker Spaniel|best_of_breed', null);
    expect((await slot('group:Gundog|group_placement|1')).holder?.outOfDate).toBe(true);
  });

  it("credits the group's judge and the Best in Show judge, and the dog's title points", async () => {
    const [groupJudge, bisJudge] = [await makeJudge(), await makeJudge()];
    await makeJudgeAssignment({ showId: show.show.id, judgeId: groupJudge!.id, kind: 'group', breedGroupId: show.groups.Gundog!.id });
    await makeJudgeAssignment({ showId: show.show.id, judgeId: bisJudge!.id, kind: 'best_in_show' });
    await give('breed:Labrador Retriever|best_of_breed', lab);
    await give('group:Gundog|group_placement|1', lab);
    await give('show|best_in_show', lab);
    const saved = await testDb.query.achievements.findMany({ where: eq(achievements.dogId, lab) });
    const of = (type: string) => saved.find((a) => a.type === type)!;
    expect(of('group_placement')).toMatchObject({ judgeId: groupJudge!.id, details: { groupPlace: 1 }, date: START });
    expect(of('best_in_show')).toMatchObject({ judgeId: bisJudge!.id, details: { groupSystem: true } });
    // Best of Breed 1, Group 1st 4, Best in Show on the group system 5.
    const { shcexAwards } = await loadTitleAwards(testDb, lab, true);
    expect(shcexProgress(shcexAwards, aged(30))).toMatchObject({ points: 10, needInfo: 0 });
  });

  it('shows the public Best in Show, then the groups, then each breed, once published', async () => {
    for (const [breed, dog] of [['Labrador Retriever', lab], ['Cocker Spaniel', cocker], ['Border Terrier', border]] as const) await give(`breed:${breed}|best_of_breed`, dog);
    await give('group:Gundog|best_avnsc', rare);
    await give('group:Gundog|group_placement|2', lab);
    await give('group:Gundog|group_placement|1', cocker);
    await give('group:Terrier|group_placement|1', border);
    await give('show|best_in_show', border);
    const publicRows = () => createTestCaller(null).steward.getPublicShowAchievements({ showId: show.show.id });
    expect(await publicRows()).toEqual([]);
    await testDb.update(achievements).set({ publishedAt: new Date() }).where(eq(achievements.showId, show.show.id));
    expect((await publicRows()).map((a) => [a.heading?.title, a.awardName, a.dog?.registeredName])).toEqual([
      ['Best in Show', 'Best in Show', 'Border'],
      ['Gundog Group', 'Gundog Group 1st', 'Cocker'],
      ['Gundog Group', 'Gundog Group 2nd', 'Lab'],
      ['Gundog Group', 'Best AVNSC', 'Lagotto'],
      ['Terrier Group', 'Terrier Group 1st', 'Border'],
      ['Border Terrier', 'Best of Breed', 'Border'],
      ['Cocker Spaniel', 'Best of Breed', 'Cocker'],
      ['Labrador Retriever', 'Best of Breed', 'Lab'],
    ]);
  });

  it('lets the steward record and publish, until the results are locked', async () => {
    const steward = (await makeUser({ role: 'steward' }))!;
    const caller = createTestCaller({ ...steward, role: 'steward' } as never);
    const award = { showId: show.show.id, slotKey: 'breed:Labrador Retriever|best_of_breed' };
    await expect(caller.steward.setShowAward({ ...award, dogId: lab })).rejects.toThrow();
    await makeStewardAssignment({ showId: show.show.id, userId: steward.id });
    await caller.steward.setShowAward({ ...award, dogId: lab });
    expect((await slot(award.slotKey)).holder).toMatchObject({ name: 'Lab', isPublished: false });
    // One tap shows the whole breed's awards; other breeds' stay hidden.
    await give('breed:Labrador Retriever|best_puppy_in_breed', labPup);
    await give('breed:Border Terrier|best_of_breed', border);
    await caller.steward.setShowAwardsPublished({ showId: show.show.id, areaKey: 'breed:Labrador Retriever', published: true });
    expect((await slot(award.slotKey)).holder?.isPublished).toBe(true);
    expect((await slot('breed:Labrador Retriever|best_puppy_in_breed')).holder?.isPublished).toBe(true);
    expect((await slot('breed:Border Terrier|best_of_breed')).holder?.isPublished).toBe(false);

    await testDb.update(shows).set({ resultsPublishedAt: new Date(), resultsLockedAt: new Date() }).where(eq(shows.id, show.show.id));
    await expect(caller.steward.setShowAward({ ...award, dogId: null })).rejects.toThrow(/locked/);
    // The secretary can still correct it, and the public see it at once.
    await give('breed:Cocker Spaniel|best_of_breed', cocker);
    expect((await slot('breed:Cocker Spaniel|best_of_breed')).holder?.isPublished).toBe(true);
  });
});

it('an all-breed show not on the group system goes straight from the breeds to Best in Show', async () => {
  show = await makeClevelandShapedShow({ startDate: START, endDate: START });
  const lab = await run('Lab', breedId('Labrador Retriever'), 'dog', [[show.breedClass('Labrador Retriever', 'Open'), 1]]);
  const border = await run('Border', breedId('Border Terrier'), 'bitch', [[show.breedClass('Border Terrier', 'Open'), 1]]);
  await give('breed:Labrador Retriever|best_of_breed', lab);
  await give('breed:Border Terrier|best_of_breed', border);
  expect((await board()).flatMap((a) => a.slots).map((s) => s.type)).not.toContain('group_placement');
  expect((await slot('show|best_in_show')).names).toEqual(['Border', 'Lab']);
});

describe('a one-group championship show', () => {
  beforeEach(async () => {
    show = await makeToydogShapedShow({ startDate: START, endDate: START });
  });

  it('gives CCs where they are on offer, Best Dog and Best Bitch where they are not, and Best in Show from the breeds', async () => {
    const keys = async (breed: string) => (await board()).find((a) => a.name === breed)!.slots.map((s) => s.label);
    expect(await keys('Pug')).toEqual(['Dog CC', 'Reserve Dog CC', 'Bitch CC', 'Reserve Bitch CC', 'Best of Breed']);
    expect(await keys('Russian Toy')).toEqual(['Best Dog', 'Best Bitch', 'Best of Breed']);

    const c = show.breedClass;
    const dog = await run('Pug Dog', breedId('Pug'), 'dog', [[c('Pug', 'Open', 'dog'), 1]]);
    await run('Pug Dog Two', breedId('Pug'), 'dog', [[c('Pug', 'Open', 'dog'), 2]]);
    const limit = await run('Pug Dog Junior', breedId('Pug'), 'dog', [[c('Pug', 'Junior', 'dog'), 1]]);
    const bitch = await run('Pug Bitch', breedId('Pug'), 'bitch', [[c('Pug', 'Open', 'bitch'), 1]]);
    expect((await slot('breed:Pug|dog_cc')).names).toEqual(['Pug Dog', 'Pug Dog Junior']);
    await give('breed:Pug|dog_cc', dog);
    expect((await slot('breed:Pug|reserve_dog_cc')).names).toEqual(['Pug Dog Junior', 'Pug Dog Two']);
    // With no bitch CC (not judged yet, or withheld) every first prize winner is still offered.
    expect((await slot('breed:Pug|best_of_breed')).names).toEqual(['Pug Bitch', 'Pug Dog', 'Pug Dog Junior']);
    await give('breed:Pug|bitch_cc', bitch);
    expect((await slot('breed:Pug|best_of_breed')).names).toEqual(['Pug Bitch', 'Pug Dog']);
    expect(limit).toBeTruthy();

    const toy = await run('Russian', breedId('Russian Toy'), 'dog', [[c('Russian Toy', 'Open', 'dog'), 1]]);
    await give('breed:Pug|best_of_breed', bitch);
    await give('breed:Russian Toy|best_of_breed', toy);
    // A breed with no CCs on offer has a Best Dog, and that is not a CC.
    await give('breed:Russian Toy|best_dog', toy);
    expect((await loadTitleAwards(testDb, toy, true)).awards).toEqual([]);
    expect((await loadTitleAwards(testDb, dog, true)).awards.map((a) => a.kind)).toEqual(['cc']);
    expect((await slot('show|best_in_show')).names).toEqual(['Pug Bitch', 'Russian']);
    await give('show|best_in_show', bitch);
    expect((await slot('show|reserve_best_in_show')).names).toEqual(['Russian']);
    // First in the only group is Best in Show, so its places start at second, for the dogs that are left.
    const labels = async () => (await board()).filter((a) => a.kind !== 'breed').flatMap((a) => a.slots.map((s) => s.label));
    expect(await labels()).toEqual(['Best in Show', 'Reserve Best in Show', 'Group 2nd', 'Group 3rd', 'Group 4th']);
    expect((await slot('show|group_placement|2')).names).toEqual(['Russian']);
    await give('show|group_placement|2', toy);
    // The judge's decision was put in the wrong way round: Best in Show takes the dog out of second.
    await give('show|best_in_show', toy);
    expect((await slot('show|best_in_show')).holder?.name).toBe('Russian');
    expect((await slot('show|group_placement|2')).holder).toBeNull();
  });

  it('gives no CC to a breed that stops having them', async () => {
    await testDb.update(showBreeds).set({ ccOffered: false }).where(and(eq(showBreeds.showId, show.show.id), eq(showBreeds.breedId, breedId('Pug'))));
    expect((await board()).find((a) => a.name === 'Pug')!.slots.map((s) => s.type)).toEqual(['best_dog', 'best_bitch', 'best_of_breed']);
  });

  it('offers the unbeaten veteran for Best Veteran in Show, whichever class it ran in', async () => {
    const c = show.breedClass;
    await run('Old Pug', breedId('Pug'), 'dog', [[c('Pug', 'Open', 'dog'), 2]], 100);
    await run('Older Pug', breedId('Pug'), 'dog', [[c('Pug', 'Open', 'dog'), 3]], 120);
    expect((await slot('show|best_veteran_in_show')).names).toEqual(['Old Pug']);
    expect((await slot('breed:Pug|best_veteran_in_breed')).names).toEqual(['Old Pug']);
  });
});
