/**
 * ONE owner for "is every judging requirement on this show covered by an
 * assigned judge?"
 *
 * Before this, `getJudgeCoverage` (drives the Judge Coverage dashboard) and
 * `getChecklistAutoDetect` (drives the `judges_assigned` checklist tick) each
 * answered this question with their own re-derivation, and they disagreed:
 * `getJudgeCoverage` puts Special-Award-Classes judges in their own lane
 * (kind 'special_awards_classes') and prefers exact breed+sex assignments
 * over breed=null/sex=null catch-alls; `getChecklistAutoDetect`'s comment
 * even said "Use the same coverage logic as getJudgeCoverage" while
 * re-implementing it with no SAC lane and with ANY breedId===null assignment
 * matching ANY breed. So a show whose only assignment was a
 * Special-Award-Classes-only judge (breed null, sex null) ticked "Judges
 * assigned" on the checklist while the coverage dashboard still showed the
 * breed classes uncovered.
 *
 * Slice 2 of the judge-assignment redesign (27 Nov 2026): the requirement
 * list is `judgingSlots` and "who covers it" is the shared class matcher
 * (src/lib/judging/), so coverage, the add-judge wizard and the printed
 * documents read one rule. The old catch-all matching let a Junior Handling
 * row (no breed, no sex) "cover" a mixed Veteran class.
 *
 * Every caller that needs to know "is this show's judging fully covered" (the dashboard, the checklist, anything future) must go
 * through this. Do not hand-roll a second copy — see CLAUDE.md "One owner
 * per rule".
 */
import { eq } from 'drizzle-orm';
import type { db as Database } from '@/server/db';
import { shows, showClasses, judgeAssignments } from '@/server/db/schema';
import { judgingSlots, slotCoverage } from '@/lib/judging/slots';
import type { ClassNeed } from '@/lib/judging/class-judge';

export type JudgeCoverageItem = {
  breedId: string | null;
  breedName: string | null;
  label: string;
  sex: string | null;
  classCount: number;
  isSpecialAwards: boolean;
  /** The kind of judge this line needs (src/lib/judging/class-judge.ts) —
   *  the wizard's "Add" pre-ticks the matching box by it. */
  need: ClassNeed;
  /** need 'class': the one class (a stakes or variety class). */
  showClassId: string | null;
  covered: boolean;
  judges: { judgeId: string; judgeName: string; assignmentId: string }[];
  judgeName: string | null;
  judgeId: string | null;
};

export type JudgeCoverageResult = {
  coverage: JudgeCoverageItem[];
  coveredCount: number;
  totalCount: number;
  /**
   * True when every judging requirement on the show is covered — i.e. the
   * same condition the Judge Coverage dashboard uses to show its "all
   * covered" state (`judge-coverage-dashboard.tsx`: `coveredCount ===
   * totalCount`). We additionally require `totalCount > 0`: a show with no
   * classes yet has nothing to be "covered", and the old checklist
   * derivation already treated that as not-yet-covered
   * (`requiredCombos.size > 0` as its starting value) — so this preserves
   * that precondition rather than silently flipping a classless show's
   * checklist tick to true.
   */
  allCovered: boolean;
};

export async function computeJudgeCoverage(
  db: typeof Database,
  showId: string,
): Promise<JudgeCoverageResult> {
  const [show, classes, assignments] = await Promise.all([
    db.query.shows.findFirst({
      where: eq(shows.id, showId),
      columns: { showScope: true, breedId: true },
    }),
    db.query.showClasses.findMany({
      where: eq(showClasses.showId, showId),
      with: { breed: true, classDefinition: true },
    }),
    db.query.judgeAssignments.findMany({
      where: eq(judgeAssignments.showId, showId),
      with: { judge: true, breed: true },
    }),
  ]);
  const judgingShow = { showScope: show?.showScope ?? null, breedId: show?.breedId ?? null };

  // What needs a judge, and who covers it: the slot list and the matcher
  // the printed documents use (src/lib/judging/slots.ts) — so "covered"
  // here means a name prints in the judges' book.
  const slots = judgingSlots(judgingShow, classes);
  const covers = slotCoverage(judgingShow, assignments, slots, (a) => a.judgeId);

  const coverage: JudgeCoverageItem[] = slots.map((slot, i) => {
    // Deduplicate by judge
    const seen = new Set<string>();
    const judges: { judgeId: string; judgeName: string; assignmentId: string }[] = [];
    for (const a of covers[i]!.rows) {
      if (!seen.has(a.judgeId)) {
        seen.add(a.judgeId);
        judges.push({ judgeId: a.judgeId, judgeName: a.judge.name, assignmentId: a.id });
      }
    }
    return {
      breedId: slot.breedId,
      breedName: slot.breedName,
      label: slot.label,
      sex: slot.sex,
      classCount: slot.classes.length,
      isSpecialAwards: slot.isSpecialAwards,
      need: slot.need,
      showClassId: slot.showClassId,
      covered: covers[i]!.covered,
      judges,
      // Keep flat fields for backwards compat
      judgeName: judges[0]?.judgeName ?? null,
      judgeId: judges[0]?.judgeId ?? null,
    };
  });

  const coveredCount = coverage.filter((c) => c.covered).length;
  const totalCount = coverage.length;

  return {
    coverage,
    coveredCount,
    totalCount,
    allCovered: totalCount > 0 && coveredCount === totalCount,
  };
}
