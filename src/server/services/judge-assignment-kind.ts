/**
 * Write-time help for the judge-assignment kind (src/lib/judging/).
 *
 * New clients always state the kind. Two callers still may not:
 *   - a browser holding a bundle from before the kind column (skipWaiting is
 *     false, so an open tab keeps the old code until it is closed), which
 *     posts {breedId, sex, isSpecialAwardsClassesJudge};
 *   - the checklist's quick "add a judge" (judge-offers-action.tsx), which has
 *     always posted no breed and no sex.
 * For those, the kind is read from the show's classes by the SAME classifier
 * the startup backfill uses, so a row written today means what an identical
 * row already on prod was backfilled to.
 */
import { eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import type { Database } from '@/server/db';
import { showClasses, judgeRoles } from '@/server/db/schema';
import { kindForUnstatedRow, legacyKindFor, type LegacyAssignmentRow } from '@/lib/judging/legacy-kind';
import { kindForStockRoleName, type JudgeAssignmentKind } from '@/lib/judging/kinds';
import { assignmentValues, AssignmentShapeError, type AssignmentInput, type AssignmentInsertValues } from '@/lib/judging/assignment-values';

type Db = NonNullable<Database>;

/** The kind of a row whose caller did not say: the backfill's classifier on
 *  the show's classes, read the way the readers read that row before the kind
 *  existed (legacy-kind.ts kindForUnstatedRow). */
export async function kindOfUnstatedRow(
  db: Db,
  showId: string,
  row: Pick<LegacyAssignmentRow, 'breedId' | 'sex' | 'isSpecialAwardsClassesJudge'>,
): Promise<JudgeAssignmentKind> {
  const classes = await db.query.showClasses.findMany({
    where: eq(showClasses.showId, showId),
    columns: { breedId: true, sex: true },
    with: { classDefinition: { columns: { type: true, name: true } } },
  });
  const verdict = legacyKindFor({ ...row, breedGroupId: null, judgeRoleId: null }, classes, null);
  // No group and no role, so never AMBIGUOUS.
  return kindForUnstatedRow(verdict) ?? 'breed';
}

/** The kind a BIS & Group panel row stands for: the stock kind of the
 *  judge_roles row picked, else custom. */
export async function kindForJudgeRole(db: Db, judgeRoleId: string): Promise<JudgeAssignmentKind> {
  const role = await db.query.judgeRoles.findFirst({
    where: eq(judgeRoles.id, judgeRoleId),
    columns: { name: true },
  });
  if (!role) throw new TRPCError({ code: 'NOT_FOUND', message: 'Judge role not found' });
  return kindForStockRoleName(role.name) ?? 'custom';
}

/** assignmentValues, with a shape error turned into a message the secretary
 *  sees instead of a 500. */
export function assignmentValuesOrBadRequest(input: AssignmentInput): AssignmentInsertValues {
  try {
    return assignmentValues(input);
  } catch (err) {
    if (err instanceof AssignmentShapeError) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: err.message });
    }
    throw err;
  }
}
