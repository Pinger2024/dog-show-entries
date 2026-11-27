/**
 * The "Entry Numbers" email lists the classes the judge judges — the ones
 * judgeForClass gives them (slice 2, 27 Nov 2026). It used to list "classes
 * carrying a breed the judge's rows name": on a single-breed show the breed
 * judge's rows and the Dog/Bitch classes name no breed, so the email said "No
 * class data available yet" and "You will be judging All breeds".
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createTestCaller } from '../helpers/context';
import { resendMocks } from '../helpers/resend-mocks';
import {
  makeSecretaryWithOrgAndBreed,
  makeShow,
  makeShowClass,
  makeClassDef,
  makeJudge,
  makeJudgeAssignment,
  makeUser,
  makeDog,
  makeEntry,
  makeEntryClass,
} from '../helpers/factories';

beforeEach(() => resendMocks.send.mockClear());

describe('the Entry Numbers email: the classes this judge judges', () => {
  it('single-breed show: the dog judge gets the dog classes and their counts; the JH judge gets Junior Handling', async () => {
    const { user, org, breed } = await makeSecretaryWithOrgAndBreed();
    const show = await makeShow({ organisationId: org.id, breedId: breed.id, showScope: 'single_breed', status: 'entries_closed' });
    const dogClass = await makeShowClass({ showId: show.id, sex: 'dog', classDefinitionId: (await makeClassDef({ name: 'Openzz Dog', type: 'achievement' })).id });
    await makeShowClass({ showId: show.id, sex: 'bitch', classDefinitionId: (await makeClassDef({ name: 'Openzz Bitch', type: 'achievement' })).id });
    await makeShowClass({ showId: show.id, breedId: breed.id, classDefinitionId: (await makeClassDef({ name: 'Handlerzz', type: 'junior_handler' })).id });
    const dogJudge = await makeJudge({ name: 'Dee Dogs', contactEmail: 'dee@test.local' });
    const bitchJudge = await makeJudge({ name: 'Bea Bitches', contactEmail: 'bea@test.local' });
    const jhJudge = await makeJudge({ name: 'Hal Handler', contactEmail: 'hal@test.local' });
    await makeJudgeAssignment({ showId: show.id, judgeId: dogJudge.id, kind: 'breed', sex: 'dog' });
    await makeJudgeAssignment({ showId: show.id, judgeId: bitchJudge.id, kind: 'breed', sex: 'bitch' });
    await makeJudgeAssignment({ showId: show.id, judgeId: jhJudge.id, kind: 'junior_handling' });

    const exhibitor = await makeUser({ role: 'exhibitor' });
    for (let i = 0; i < 3; i++) {
      const dog = await makeDog({ ownerId: exhibitor.id, breedId: breed.id });
      const entry = await makeEntry({ showId: show.id, dogId: dog.id, exhibitorId: exhibitor.id, status: 'confirmed' });
      await makeEntryClass({ entryId: entry.id, showClassId: dogClass.id });
    }

    const caller = createTestCaller(user);
    const emailFor = async (judgeId: string) => {
      resendMocks.send.mockClear();
      await caller.secretary.sendJudgeEntryNumbers({ showId: show.id, judgeId });
      return (resendMocks.send.mock.calls[0]![0] as { html: string }).html;
    };

    const dee = await emailFor(dogJudge.id);
    expect(dee).toContain('Openzz Dog');
    expect(dee).not.toContain('Openzz Bitch');
    expect(dee).not.toContain('Handlerzz');
    expect(dee).toContain(`You will be judging <strong>${breed.name}</strong> with a total of <strong>3</strong> entries`);

    const hal = await emailFor(jhJudge.id);
    expect(hal).toContain('Handlerzz');
    expect(hal).not.toContain('Openzz');
    expect(hal).toContain('You will be judging <strong>Junior Handling</strong>');
  });
});
