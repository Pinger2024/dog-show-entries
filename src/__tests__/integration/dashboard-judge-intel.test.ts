import { describe, it, expect } from 'vitest';
import {
  makeUser,
  makeOrg,
  makeBreed,
  makeDog,
  makeShow,
  makeJudge,
  makeJudgeAssignment,
  makeShowClass,
  makeClassDef,
} from '../helpers/factories';
import { createTestCaller } from '../helpers/context';
import { testDb } from '../helpers/db';
import { judgeAssignments } from '@/server/db/schema';
import { assignmentValues } from '@/lib/judging/assignment-values';

/** A YYYY-MM-DD date string `days` from today (judgeIntel window is +90 days). */
function dateStr(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

describe('dashboard.getSummary — judgeIntel', () => {
  // Amanda 2026-06-01: Hugh De Zutter appeared twice in "Judge Insights" for
  // the same South Western show because he had separate dog + bitch
  // assignments (plus stale breed-null rows). The panel must show each judge
  // once per show+breed.
  it('lists a judge once per show despite separate dog + bitch assignments', async () => {
    const user = await makeUser({ role: 'exhibitor' });
    const org = await makeOrg();
    const breed = await makeBreed();
    // The user owns a dog of this breed → breed lands in userBreedIds.
    await makeDog({ ownerId: user.id, breedId: breed.id });
    const show = await makeShow({
      organisationId: org.id,
      breedId: breed.id,
      status: 'entries_open',
      startDate: dateStr(30),
      endDate: dateStr(30),
    });
    // The show's classes (slice 2: who judges the breed is asked of its
    // classes, so a show needs them to have a judge for the breed).
    for (const sex of ['dog', 'bitch'] as const) {
      await makeShowClass({ showId: show.id, breedId: breed.id, sex, classDefinitionId: (await makeClassDef({ type: 'age' })).id });
    }
    const judge = await makeJudge({ name: 'Hugh De Zutter' });
    // Same judge, two assignments for the user's breed (dogs and bitches).
    await makeJudgeAssignment({ showId: show.id, judgeId: judge.id, breedId: breed.id, sex: 'dog' });
    await makeJudgeAssignment({ showId: show.id, judgeId: judge.id, breedId: breed.id, sex: 'bitch' });

    const summary = await createTestCaller(user).dashboard.getSummary();
    const hughRows = summary.judgeIntel.filter(
      (j) => j.judgeName === 'Hugh De Zutter' && j.showId === show.id,
    );
    expect(hughRows).toHaveLength(1);
  });

  // Slice 2 (27 Nov 2026): who judges the user's breed is asked of the one
  // matcher. A single-breed show's breed judges' rows name no breed (they
  // were never listed); a Junior Handling judge whose row names the breed
  // judges handlers, not the dogs (they were listed).
  it("names a single-breed show's breed judge whose rows name no breed, and never the Junior Handling judge", async () => {
    const user = await makeUser({ role: 'exhibitor' });
    const org = await makeOrg();
    const breed = await makeBreed();
    await makeDog({ ownerId: user.id, breedId: breed.id });
    const show = await makeShow({
      organisationId: org.id, breedId: breed.id, showScope: 'single_breed', status: 'entries_open',
      startDate: dateStr(20), endDate: dateStr(20),
    });
    await makeShowClass({ showId: show.id, sex: 'dog', classDefinitionId: (await makeClassDef({ type: 'age' })).id });
    await makeShowClass({ showId: show.id, breedId: breed.id, classDefinitionId: (await makeClassDef({ type: 'junior_handler' })).id });
    const [dogJudge, jhJudge] = await Promise.all([makeJudge({ name: 'Dee Dogs' }), makeJudge({ name: 'Hal Handler' })]);
    await makeJudgeAssignment({ showId: show.id, judgeId: dogJudge.id, kind: 'breed', sex: 'dog' });
    await testDb.insert(judgeAssignments).values(
      assignmentValues({ showId: show.id, judgeId: jhJudge.id, kind: 'junior_handling', breedId: breed.id }, { keepLegacyColumns: true }),
    );

    const summary = await createTestCaller(user).dashboard.getSummary();
    const atShow = summary.judgeIntel.filter((j) => j.showId === show.id);
    expect(atShow.map((j) => [j.judgeName, j.breedName])).toEqual([['Dee Dogs', breed.name]]);
  });
});
