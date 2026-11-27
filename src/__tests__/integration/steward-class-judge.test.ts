/**
 * The steward's class page names the judge of THAT class (for the "bred by
 * the judge" warning) — judgeForClass, the one matcher (slice 2, 27 Nov
 * 2026). It used to take the first assignment row naming the class's breed:
 * on a single-breed show the Dog and Bitch classes carry no breed, so no
 * judge was found and the breeder warning never fired; where the Junior
 * Handling judge's row names the breed (Winter Spectacular) it could be them.
 */
import { describe, it, expect } from 'vitest';
import { createTestCaller } from '../helpers/context';
import { testDb } from '../helpers/db';
import { judgeAssignments } from '@/server/db/schema';
import { assignmentValues } from '@/lib/judging/assignment-values';
import {
  makeUser,
  makeOrg,
  makeBreed,
  makeShow,
  makeShowClass,
  makeClassDef,
  makeJudge,
  makeJudgeAssignment,
  makeStewardAssignment,
} from '../helpers/factories';

describe("steward class page: the class's own judge", () => {
  it('single-breed show: the dog class names the dog judge, the Veteran the sole judge, never the JH judge', async () => {
    const [org, breed] = await Promise.all([makeOrg(), makeBreed()]);
    const show = await makeShow({ organisationId: org.id, breedId: breed.id, showScope: 'single_breed', status: 'in_progress', startDate: '2020-01-01', endDate: '2020-01-01' });
    const dogClass = await makeShowClass({ showId: show.id, sex: 'dog', classDefinitionId: (await makeClassDef({ type: 'age' })).id });
    const vetClass = await makeShowClass({ showId: show.id, breedId: breed.id, sex: null, classDefinitionId: (await makeClassDef({ type: 'age' })).id });
    const jhClass = await makeShowClass({ showId: show.id, breedId: breed.id, classDefinitionId: (await makeClassDef({ type: 'junior_handler' })).id });
    const [breedJudge, jhJudge] = await Promise.all([makeJudge({ name: 'Bree Judge' }), makeJudge({ name: 'Jay Handler' })]);
    // The JH row is written first and names the breed — the old "first row
    // naming the class's breed" picked it for the Veteran.
    // (a legacy row shape — today's writer refuses it, so it goes in raw).
    await testDb.insert(judgeAssignments).values(
      assignmentValues({ showId: show.id, judgeId: jhJudge.id, kind: 'junior_handling', breedId: breed.id }, { keepLegacyColumns: true }),
    );
    await makeJudgeAssignment({ showId: show.id, judgeId: breedJudge.id, kind: 'breed', sex: 'dog' });
    await makeJudgeAssignment({ showId: show.id, judgeId: breedJudge.id, kind: 'breed', sex: 'bitch' });

    const steward = await makeUser({ role: 'steward' });
    await makeStewardAssignment({ userId: steward.id, showId: show.id });
    const caller = createTestCaller(steward);
    const judgeOf = async (showClassId: string) => (await caller.steward.getClassEntries({ showClassId })).judgeName;

    expect(await judgeOf(dogClass.id)).toBe('Bree Judge');
    expect(await judgeOf(vetClass.id)).toBe('Bree Judge');
    expect(await judgeOf(jhClass.id)).toBe('Jay Handler');
  });
});
