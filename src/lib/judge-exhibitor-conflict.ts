/**
 * Judge-vs-exhibitor conflict rule.
 *
 * RKC rule (confirmed by Amanda, 2026-06-01): a judge may not exhibit dogs in
 * the classes they judge. BUT a Junior Handling judge assesses the HANDLER, not
 * the dog — so a JH-only judge MAY exhibit dogs in breed classes at the same
 * show. The entry/checkout block must therefore fire only when the name-matched
 * judge has at least one assignment that is NOT pure Junior Handling
 * (i.e. a breed, group, or Special Awards Classes assignment).
 *
 * Which rows conflict is one rule, `isJudgingConflict` (src/lib/judging/kinds.ts):
 * every kind but junior_handling. It used to be read from the row's shape (no
 * breed, no sex, no group, no role, not SAC), which a both-sexes breed judge on
 * a single-breed show also has.
 */
import { isJudgingConflict, type JudgeAssignmentKind } from './judging/kinds';

export type JudgeConflictAssignment = {
  kind: JudgeAssignmentKind;
  judge: { name: string | null } | null;
};

/**
 * True if `exhibitorName` matches an assigned judge who judges something other
 * than Junior Handling — a genuine exhibit-while-judging conflict. Returns
 * false for Junior-Handling-only judges (they're allowed to enter) and when the
 * name is empty.
 */
export function hasJudgingConflict(
  assignments: JudgeConflictAssignment[],
  exhibitorName: string | null | undefined,
): boolean {
  const name = exhibitorName?.toLowerCase().trim();
  if (!name) return false;
  return assignments.some(
    (a) =>
      a.judge?.name?.toLowerCase().trim() === name &&
      isJudgingConflict(a),
  );
}
