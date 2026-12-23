/**
 * A group or all-breed show's awards, from the breeds to Best in Show, on two
 * real shows' shapes. Who can win what: src/lib/award-plan.ts.
 */
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { achievements, classDefinitions, showBreeds, showClasses, shows } from '@/server/db/schema';
import { shcexProgress } from '@/lib/rkc-titles';
import { getAwardSlips } from '@/server/services/show-awards';
import { loadTitleAwards } from '@/server/services/title-awards';
import { makeClevelandShapedShow, makeToydogShapedShow, type FixtureClass, type MultiBreedShowFixture } from '../fixtures/multibreed-show';
import { createTestCaller } from '../helpers/context';
import { testDb } from '../helpers/db';
import { dateStr, makeBreed, makeClassDef, makeDog, makeEntry, makeEntryClass, makeJudge, makeJudgeAssignment, makeResult, makeStewardAssignment, makeUser } from '../helpers/factories';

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
/** A class the show's shape doesn't have: a breed's, a group's or the whole show's. */
async function addClass(name: string, of: { breed?: string; group?: string; sex?: 'dog' | 'bitch' } = {}) {
  const def = (await testDb.query.classDefinitions.findFirst({ where: eq(classDefinitions.name, name) })) ?? (await makeClassDef({ name, type: 'special' }));
  const [row] = await testDb.insert(showClasses).values({
    showId: show.show.id, classDefinitionId: def!.id, breedId: of.breed ? breedId(of.breed) : null, sex: of.sex ?? null,
    classGroup: of.group ?? null, isBreedSpecific: !!of.breed, entryFee: 600, sortOrder: 900,
  }).returning();
  return row as unknown as FixtureClass;
}
const labels = async (kind: string, name?: string) =>
  (await board()).filter((a) => a.kind === kind && (!name || a.name === name)).flatMap((a) => a.slots.map((s) => s.label));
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
    // The two were the wrong way round: the dog can't be both.
    await give('show|reserve_best_in_show', lab);
    await give('show|best_in_show', lab);
    expect((await slot('show|reserve_best_in_show')).holder).toBeNull();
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
    expect(signedBy(breedJudge!.id)).toEqual(['Labrador Retriever: Best of Breed', 'Labrador Retriever: Reserve Best of Breed', 'Labrador Retriever: Best Puppy in Breed', 'Labrador Retriever: Best Veteran in Breed']);
    expect(signedBy(groupJudge!.id)).toEqual(['Gundog Group: Group 1st', 'Gundog Group: Group 2nd', 'Gundog Group: Group 3rd', 'Gundog Group: Group 4th']);
    expect(signedBy(bisJudge!.id)).toEqual(['Best in Show: Best in Show', 'Best in Show: Reserve Best in Show']);
  });

  it('Reserve Best of Breed: a class winner or second to the Best of Breed, and it can be left blank', async () => {
    const open = show.breedClass('Labrador Retriever', 'Open');
    const third = await run('Lab Third', breedId('Labrador Retriever'), 'dog', [[open, 3]]);
    expect(await labels('breed', 'Labrador Retriever')).not.toContain('Reserve Best of Breed');
    await give('breed:Labrador Retriever|best_of_breed', lab);
    // Second in Post Graduate to nobody we know of, and third in Open: neither can be.
    expect((await slot('breed:Labrador Retriever|reserve_best_of_breed')).names).toEqual(['Lab Puppy']);
    await expect(give('breed:Labrador Retriever|reserve_best_of_breed', third)).rejects.toThrow(/can't be given/);
    await give('breed:Labrador Retriever|reserve_best_of_breed', labPup);
    // It goes no further: only the Best of Breed is in the group.
    expect((await slot('group:Gundog|group_placement|1')).names).toEqual(['Lab']);
    // Put in wrong: the Reserve was really second to a dog in another class, and is Best of Breed.
    const postGrad = await run('Lab Winner', breedId('Labrador Retriever'), 'dog', [[show.breedClass('Labrador Retriever', 'Post Graduate'), 1]]);
    await give('breed:Labrador Retriever|reserve_best_of_breed', postGrad);
    await give('breed:Labrador Retriever|best_of_breed', postGrad);
    expect((await slot('breed:Labrador Retriever|reserve_best_of_breed')).holder).toBeNull();
    // One dog in the breed: nobody to be reserve, so it isn't asked for.
    await give('breed:Border Terrier|best_of_breed', border);
    expect(await labels('breed', 'Border Terrier')).toEqual(['Best of Breed']);
  });

  it('Best Veteran in Show comes from the Any Variety Veteran classes, where the show has them', async () => {
    const c = show.breedClass;
    const old = await run('Old Cocker', breedId('Cocker Spaniel'), 'dog', [[c('Cocker Spaniel', 'Post Graduate'), 1]], 100);
    expect((await slot('show|best_veteran_in_show')).names).toEqual(['Old Cocker']);
    const [gundog, stakes] = [await addClass('AV Veteran', { group: 'Gundog' }), await addClass('AV Veteran Stakes')];
    await run('Old Lab', breedId('Labrador Retriever'), 'dog', [[gundog, 1]], 110);
    await run('Older Lab', breedId('Labrador Retriever'), 'bitch', [[gundog, 2], [stakes, 1]], 130);
    await run('Old Border', breedId('Border Terrier'), 'dog', [[stakes, 2]], 120);
    // The older Lab was beaten in one class and the Border in the other.
    expect((await slot('show|best_veteran_in_show')).names).toEqual(['Old Lab']);
    await expect(give('show|best_veteran_in_show', old)).rejects.toThrow(/can't be given/);
    // A club that wrote its own rule in the schedule keeps to that one.
    await testDb.update(shows).set({ scheduleData: { judgedOnGroupSystem: true, bestVeteranInShowEligibility: 'Any veteran entered.' } }).where(eq(shows.id, show.show.id));
    expect((await slot('show|best_veteran_in_show')).names).toEqual(['Old Cocker', 'Old Lab']);
  });

  it('before 2027, Best Veteran in Show comes from the Best Veterans in Breed', async () => {
    await testDb.update(shows).set({ startDate: '2026-12-30', endDate: '2026-12-30' }).where(eq(shows.id, show.show.id));
    const old = await run('Old Cocker', breedId('Cocker Spaniel'), 'dog', [[show.breedClass('Cocker Spaniel', 'Post Graduate'), 1]], 110);
    await run('Old Lab', breedId('Labrador Retriever'), 'dog', [[await addClass('AV Veteran Stakes'), 1]], 110);
    expect((await slot('show|best_veteran_in_show')).waitingFor).toBe('Record each Best Veteran in Breed first.');
    await give('breed:Cocker Spaniel|best_veteran_in_breed', old);
    expect((await slot('show|best_veteran_in_show')).names).toEqual(['Old Cocker']);
  });

  it('puts the breeds’ Special Beginners through their own groups', async () => {
    expect((await labels('show')).join()).not.toMatch(/Special Beginner/);
    const [labs, borders] = [await addClass('Special Beginners', { breed: 'Labrador Retriever' }), await addClass('Special Beginners', { breed: 'Border Terrier' })];
    const [labSb, borderSb] = [await run('Lab SB', breedId('Labrador Retriever'), 'dog', [[labs, 1]]), await run('Border SB', breedId('Border Terrier'), 'bitch', [[borders, 1]])];
    await run('Lab SB Two', breedId('Labrador Retriever'), 'dog', [[labs, 2]]);
    expect((await slot('breed:Labrador Retriever|best_special_beginner_in_breed')).names).toEqual(['Lab SB']);
    expect(await labels('breed', 'Cocker Spaniel')).not.toContain('Best Special Beginner in Breed');
    await give('breed:Labrador Retriever|best_special_beginner_in_breed', labSb);
    await give('breed:Border Terrier|best_special_beginner_in_breed', borderSb);
    expect((await slot('group:Gundog|special_beginner_group_placement|1')).names).toEqual(['Lab SB']);
    expect((await slot('show|best_special_beginner_in_show')).waitingFor).toBe('Record each Special Beginner Group winner first.');
    await give('group:Gundog|special_beginner_group_placement|1', labSb);
    await give('group:Terrier|special_beginner_group_placement|1', borderSb);
    expect((await slot('show|best_special_beginner_in_show')).names).toEqual(['Border SB', 'Lab SB']);
    await give('show|best_special_beginner_in_show', borderSb);
    expect((await slot('show|reserve_best_special_beginner_in_show')).names).toEqual(['Lab SB']);
  });

  it('a championship show has Veteran Groups, and their winners go for Best Veteran in Show', async () => {
    await testDb.update(shows).set({ showType: 'championship' }).where(eq(shows.id, show.show.id));
    const c = show.breedClass;
    const [oldLab, oldBorder] = [
      await run('Old Lab', breedId('Labrador Retriever'), 'dog', [[c('Labrador Retriever', 'Post Graduate'), 1]], 100),
      await run('Old Border', breedId('Border Terrier'), 'dog', [[c('Border Terrier', 'Post Graduate'), 1]], 100),
    ];
    const judge = await makeJudge();
    await makeJudgeAssignment({ showId: show.show.id, judgeId: judge!.id, kind: 'veteran_group', breedGroupId: show.groups.Gundog!.id });
    // A veteran has been placed, so every award after it says what it is waiting for.
    expect((await slot('group:Gundog|veteran_group_placement|1')).waitingFor).toBe('Record each Best Veteran in Breed first.');
    expect((await slot('show|best_veteran_in_show')).waitingFor).toBe('Record each Veteran Group winner first.');
    expect((await labels('group', 'Toy')).join()).not.toMatch(/Veteran/);
    await give('breed:Labrador Retriever|best_veteran_in_breed', oldLab);
    await give('breed:Border Terrier|best_veteran_in_breed', oldBorder);
    await give('group:Gundog|veteran_group_placement|1', oldLab);
    expect((await slot('show|best_veteran_in_show')).names).toEqual(['Old Lab']);
    await give('show|best_veteran_in_show', oldLab);
    const [placing] = await testDb.query.achievements.findMany({ where: and(eq(achievements.showId, show.show.id), eq(achievements.type, 'veteran_group_placement')) });
    expect(placing).toMatchObject({ judgeId: judge!.id, details: { groupPlace: 1 } });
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
    const toyTwo = await run('Russian Two', breedId('Russian Toy'), 'dog', [[c('Russian Toy', 'Open', 'dog'), 2]]);
    await give('breed:Russian Toy|reserve_best_dog', toyTwo);
    for (const id of [toy, toyTwo]) expect((await loadTitleAwards(testDb, id, true)).awards).toEqual([]);
    expect((await loadTitleAwards(testDb, dog, true)).awards.map((a) => a.kind)).toEqual(['cc']);
    expect((await slot('show|best_in_show')).names).toEqual(['Pug Bitch', 'Russian']);
    await give('show|best_in_show', bitch);
    expect((await slot('show|reserve_best_in_show')).names).toEqual(['Russian']);
    // First in the only group is Best in Show and second is the Reserve, so only third and fourth are left.
    expect(await labels('show')).toEqual(['Best in Show', 'Reserve Best in Show', 'Group 3rd', 'Group 4th']);
    await give('show|group_placement|3', toy);
    // The judge's decision was put in wrong: the Reserve takes the dog out of third, and Best in Show takes it out of Reserve.
    await give('show|reserve_best_in_show', toy);
    expect(await labels('show')).toEqual(['Best in Show', 'Reserve Best in Show']);
    await give('show|best_in_show', toy);
    expect((await slot('show|best_in_show')).holder?.name).toBe('Russian');
    expect((await slot('show|reserve_best_in_show')).holder).toBeNull();
  });

  it('gives no CC to a breed that stops having them', async () => {
    await testDb.update(showBreeds).set({ ccOffered: false }).where(and(eq(showBreeds.showId, show.show.id), eq(showBreeds.breedId, breedId('Pug'))));
    expect((await board()).find((a) => a.name === 'Pug')!.slots.map((s) => s.type)).toEqual(['best_dog', 'best_bitch', 'best_of_breed']);
  });

  it('Best Veteran in Show comes from the Best Veterans in Breed: unbeaten by another, whichever class they ran in', async () => {
    const c = show.breedClass;
    const old = await run('Old Pug', breedId('Pug'), 'dog', [[c('Pug', 'Open', 'dog'), 2]], 100);
    await run('Older Pug', breedId('Pug'), 'dog', [[c('Pug', 'Open', 'dog'), 3]], 120);
    expect((await slot('breed:Pug|best_veteran_in_breed')).names).toEqual(['Old Pug']);
    // One breed has a veteran, so there is a Best Veteran to wait for and nobody to be the reserve.
    expect((await slot('show|best_veteran_in_show')).waitingFor).toBe('Record each Best Veteran in Breed first.');
    expect(await labels('show')).not.toContain('Reserve Best Veteran in Show');
    await give('breed:Pug|best_veteran_in_breed', old);
    expect((await slot('show|best_veteran_in_show')).names).toEqual(['Old Pug']);
  });

  it('counts as a group show towards a title, whatever the show was set up as', async () => {
    await testDb.update(shows).set({ showScope: 'general', showType: 'open' }).where(eq(shows.id, show.show.id));
    const c = show.breedClass;
    const [pug, russian] = [
      await run('Pug', breedId('Pug'), 'dog', [[c('Pug', 'Open', 'dog'), 1]]),
      await run('Russian', breedId('Russian Toy'), 'dog', [[c('Russian Toy', 'Open', 'dog'), 1]]),
    ];
    await give('breed:Pug|best_of_breed', pug);
    await give('breed:Russian Toy|best_of_breed', russian);
    await give('show|best_in_show', pug);
    await give('show|reserve_best_in_show', russian);
    const points = async (id: string) => shcexProgress((await loadTitleAwards(testDb, id, true)).shcexAwards, aged(30));
    // Best of Breed 1, then 5 for Best in Show and 4 for the Reserve, none of them from a group competition.
    expect(await points(pug)).toMatchObject({ points: 6, groupPoints: 0, needInfo: 0 });
    expect(await points(russian)).toMatchObject({ points: 5, groupPoints: 0, needInfo: 0 });
  });
});
