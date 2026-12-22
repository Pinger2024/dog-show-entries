/**
 * A dog's results history names the judge of each CLASS it was placed in —
 * judgeForClass, the one matcher (slice 2, 27 Nov 2026). It used to take a
 * row naming the dog's breed per show: on a single-breed show the breed
 * judges' rows name no breed, so every placing read "judge unknown"; and a
 * dog judge and a bitch judge could not both be named.
 */
import { describe, it, expect } from 'vitest';
import { createTestCaller } from '../helpers/context';
import {
  makeOrg,
  makeBreed,
  makeShow,
  makeShowClass,
  makeClassDef,
  makeJudge,
  makeJudgeAssignment,
  makeUser,
  makeDog,
  makeEntry,
  makeEntryClass,
  makeResult,
} from '../helpers/factories';

describe("a dog's results name each class's judge", () => {
  it('single-breed show: the dog-class placing names the dog judge, at the next show the bitch-and-dog judge', async () => {
    const [org, breed] = await Promise.all([makeOrg(), makeBreed()]);
    const owner = await makeUser({ role: 'exhibitor' });
    const steward = await makeUser({ role: 'steward' });
    const dog = await makeDog({ ownerId: owner.id, breedId: breed.id });

    const placeAt = async (judges: { name: string; sex: 'dog' | 'bitch' | null }[]) => {
      const show = await makeShow({ organisationId: org.id, breedId: breed.id, showScope: 'single_breed', status: 'completed' });
      const sc = await makeShowClass({ showId: show.id, sex: 'dog', classDefinitionId: (await makeClassDef({ type: 'age' })).id });
      for (const j of judges) {
        const judge = await makeJudge({ name: j.name });
        await makeJudgeAssignment({ showId: show.id, judgeId: judge.id, kind: 'breed', sex: j.sex });
      }
      const entry = await makeEntry({ showId: show.id, dogId: dog.id, exhibitorId: owner.id, status: 'confirmed' });
      const ec = await makeEntryClass({ entryId: entry.id, showClassId: sc.id });
      await makeResult({ entryClassId: ec.id, placement: 1, recordedBy: steward.id });
      return show.id;
    };
    const first = await placeAt([{ name: 'Dee Dogjudge', sex: 'dog' }, { name: 'Bea Bitchjudge', sex: 'bitch' }]);
    const second = await placeAt([{ name: 'Sol Both', sex: null }]);

    const results = await createTestCaller(owner).dogs.getShowResults({ dogId: dog.id });
    const judgeAt = (showId: string) => results.find((r) => r.showId === showId)?.judgeName;
    expect(judgeAt(first)).toBe('Dee Dogjudge');
    expect(judgeAt(second)).toBe('Sol Both');
  });
});
