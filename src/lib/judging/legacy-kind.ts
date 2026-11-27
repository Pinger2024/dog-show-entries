/**
 * Which kind an OLD judge-assignment row (written before the kind column) is.
 * ONE classifier, shared by the startup backfill (startup-migrations.ts), the
 * golden fixture loader (old fixtures carry no kind) and the test factory, so
 * what the goldens prove is the rule prod runs.
 *
 * The evidence is the show's classes, never the roll-up rules (design
 * 27 Nov 2026, "Backfill, row by row"):
 *
 *   is_special_awards_classes_judge        → special_awards_classes
 *   judge_role_id set                      → the stock kind of that role's name;
 *                                            a custom/unknown role → custom.
 *                                            A group-level kind with no group, or
 *                                            a show-level kind with a group: AMBIGUOUS
 *   breed_group_id set, no role            → AMBIGUOUS
 *   sex set                                → breed
 *   sex NULL, breed b (b may be NULL)      → look at the show's sex-NULL classes
 *                                            whose breed is b (NULL matches NULL):
 *        Junior Handling only              → junior_handling
 *        breed classes only                → breed (both sexes)
 *        both                              → SPLIT (this row one kind, a twin the other)
 *        none                              → breed if b is set, else ORPHAN
 *
 * One reading of the design made explicit here: Special Award classes are NOT
 * evidence for a non-SAC row. They have their own kind and their own judge
 * (the flagged row), and resolveJudgeForClass has never given them to anyone
 * else — counting them would turn a Junior Handling row on a show whose SAC
 * classes carry no breed into a SPLIT.
 *
 * AMBIGUOUS and ORPHAN rows are settled by hand per show and written into
 * LEGACY_KIND_DECISIONS (startup-migrations.ts); until then the backfill
 * leaves them NULL and does not set NOT NULL.
 */
import { isSpecialAwardClass } from '@/lib/class-labels';
import { KIND_META, kindForStockRoleName, type JudgeAssignmentKind } from './kinds';

export interface LegacyAssignmentRow {
  breedId: string | null;
  sex: string | null;
  breedGroupId: string | null;
  judgeRoleId: string | null;
  isSpecialAwardsClassesJudge: boolean;
}

export interface LegacyClassEvidence {
  breedId: string | null;
  sex: string | null;
  classDefinition?: { type?: string | null; name?: string | null } | null;
}

export type LegacyKindVerdict =
  | { verdict: 'kind'; kind: JudgeAssignmentKind }
  /** The existing row keeps `kind`; a twin row is inserted with `twinKind`. */
  | { verdict: 'split'; kind: JudgeAssignmentKind; twinKind: JudgeAssignmentKind }
  | { verdict: 'ambiguous'; reason: string }
  | { verdict: 'orphan'; reason: string };

export function legacyKindFor(
  row: LegacyAssignmentRow,
  showClasses: readonly LegacyClassEvidence[],
  role: { name: string } | null,
): LegacyKindVerdict {
  if (row.isSpecialAwardsClassesJudge) return { verdict: 'kind', kind: 'special_awards_classes' };

  if (row.judgeRoleId) {
    const stock = kindForStockRoleName(role?.name);
    if (!stock) return { verdict: 'kind', kind: 'custom' };
    const level = KIND_META[stock].level;
    if (level === 'group' && !row.breedGroupId) {
      return { verdict: 'ambiguous', reason: `group role "${role?.name}" with no breed group` };
    }
    if (level === 'show' && row.breedGroupId) {
      return { verdict: 'ambiguous', reason: `show-level role "${role?.name}" with a breed group` };
    }
    return { verdict: 'kind', kind: stock };
  }

  if (row.breedGroupId) return { verdict: 'ambiguous', reason: 'breed group with no role' };

  if (row.sex) return { verdict: 'kind', kind: 'breed' };

  let hasJh = false;
  let hasBreed = false;
  for (const sc of showClasses) {
    if (sc.sex !== null) continue;
    if ((sc.breedId ?? null) !== (row.breedId ?? null)) continue;
    if (isSpecialAwardClass(sc)) continue;
    if (sc.classDefinition?.type === 'junior_handler') hasJh = true;
    else hasBreed = true;
  }
  if (hasJh && hasBreed) return { verdict: 'split', kind: 'breed', twinKind: 'junior_handling' };
  if (hasJh) return { verdict: 'kind', kind: 'junior_handling' };
  if (hasBreed || row.breedId) return { verdict: 'kind', kind: 'breed' };
  return { verdict: 'orphan', reason: 'no breed, no sex, and no mixed-sex classes to judge' };
}

/**
 * The kind a row with NO stated kind is read as when it is WRITTEN now — by a
 * browser still on the pre-kind bundle, the checklist's quick add (which has
 * always sent no breed and no sex), or a test that does not say. It is what
 * the readers made of that row before the kind existed: every one of them
 * (judge-resolution, the offer's classification line, the may-not-exhibit
 * rule, the SV and results-sheet names) took "no breed, no sex" for the
 * Junior Handling judge. So a SPLIT or ORPHAN reads as junior_handling here.
 *
 * NOT for the backfill: there an ORPHAN or AMBIGUOUS row waits for a decision
 * by hand (LEGACY_KIND_DECISIONS). Returns null for AMBIGUOUS — say the kind.
 */
export function kindForUnstatedRow(verdict: LegacyKindVerdict): JudgeAssignmentKind | null {
  if (verdict.verdict === 'kind') return verdict.kind;
  if (verdict.verdict === 'split' || verdict.verdict === 'orphan') return 'junior_handling';
  return null;
}
