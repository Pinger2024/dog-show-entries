/**
 * The BIS & Group panel writes KINDS (slice 2, 27 Nov 2026): it sends
 * `kind` + the group, never a judge_roles row, and "Change" hands the role to
 * someone else instead of adding a second holder.
 */
import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { judgeAssignments } from '@/server/db/schema';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import { makeJudge } from '../helpers/factories';
import { makeToydogShapedShow } from '../fixtures/multibreed-show';

describe('the BIS & Group panel writes kinds', () => {
  it('assigns the Toy group judge by kind, and Change replaces them', async () => {
    const fx = await makeToydogShapedShow();
    const caller = createTestCaller(fx.secretary);
    const toy = fx.groups.Toy!.id;
    const [first, second] = await Promise.all([makeJudge({ name: 'First Group' }), makeJudge({ name: 'Second Group' })]);

    const row = await caller.secretary.assignGroupJudge({ showId: fx.show.id, judgeId: first.id, kind: 'group', breedGroupId: toy });
    expect(row.kind).toBe('group');
    expect(row.judgeRoleId).toBeNull();

    await caller.secretary.assignGroupJudge({
      showId: fx.show.id, judgeId: second.id, kind: 'group', breedGroupId: toy, replaceAssignmentId: row.id,
    });
    const rows = await testDb.query.judgeAssignments.findMany({ where: eq(judgeAssignments.showId, fx.show.id), with: { judge: true } });
    expect(rows.map((r) => [r.kind, r.breedGroupId, r.judge.name])).toEqual([['group', toy, 'Second Group']]);

    // "Change" for a different role than the row it names is refused.
    const bis = await caller.secretary.assignGroupJudge({ showId: fx.show.id, judgeId: first.id, kind: 'best_in_show' });
    await expect(caller.secretary.assignGroupJudge({
      showId: fx.show.id, judgeId: second.id, kind: 'group', breedGroupId: toy, replaceAssignmentId: bis.id,
    })).rejects.toThrow(/not the role being changed/);
  });
});
