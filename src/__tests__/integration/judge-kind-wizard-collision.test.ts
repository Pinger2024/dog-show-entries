/**
 * The add-judge wizard offered "Junior Handling" and a both-sexes breed line
 * ("All breeds, Dogs & Bitches") as two combos, and sent BOTH as
 * {breedId: null, sex: null}. addAndAssignJudge skips duplicates, so the
 * second one was silently dropped: a judge given both jobs got one row.
 *
 * The wizard now sends each combo's kind (add-judge-wizard.tsx), and the kind
 * is part of the one-row-per-role key, so they are two rows.
 */
import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { judgeAssignments } from '@/server/db/schema';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import { makeSecretaryWithOrgAndBreed, makeShow } from '../helpers/factories';

async function kindsOf(showId: string) {
  const rows = await testDb.query.judgeAssignments.findMany({ where: eq(judgeAssignments.showId, showId) });
  return rows.map((r) => `${r.kind}:${r.breedId ?? '-'}:${r.sex ?? '-'}`).sort();
}

describe('add judge: Junior Handling and a both-sexes breed judge are two rows', () => {
  it('both combos ticked for one judge save both rows', async () => {
    const { user, org } = await makeSecretaryWithOrgAndBreed();
    const show = await makeShow({ organisationId: org.id });
    const caller = createTestCaller(user);

    await caller.secretary.addAndAssignJudge({
      showId: show.id,
      name: 'Mrs J Both',
      contactEmail: 'both@example.invalid',
      assignments: [
        { kind: 'junior_handling', breedId: null, sex: null },
        { kind: 'breed', breedId: null, sex: null },
      ],
    });

    expect(await kindsOf(show.id)).toEqual(['breed:-:-', 'junior_handling:-:-']);
  });

  it('the same combo twice is still one row', async () => {
    const { user, org, breed } = await makeSecretaryWithOrgAndBreed();
    const show = await makeShow({ organisationId: org.id, breedId: breed.id });
    const caller = createTestCaller(user);

    await caller.secretary.addAndAssignJudge({
      showId: show.id,
      name: 'Mr D Twice',
      contactEmail: 'twice@example.invalid',
      assignments: [
        { kind: 'breed', breedId: breed.id, sex: 'dog' },
        { kind: 'breed', breedId: breed.id, sex: 'dog' },
      ],
    });

    expect(await kindsOf(show.id)).toEqual([`breed:${breed.id}:dog`]);
  });

  it('a Junior Handling row with a breed or a sex is refused, not saved half-right', async () => {
    const { user, org, breed } = await makeSecretaryWithOrgAndBreed();
    const show = await makeShow({ organisationId: org.id, breedId: breed.id });
    const caller = createTestCaller(user);

    await expect(caller.secretary.addAndAssignJudge({
      showId: show.id,
      name: 'Ms W Wrong',
      contactEmail: 'wrong@example.invalid',
      assignments: [{ kind: 'junior_handling', breedId: null, sex: 'dog' }],
    })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(await kindsOf(show.id)).toEqual([]);
  });
});
