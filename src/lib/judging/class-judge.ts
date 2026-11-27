/**
 * WHO judges a class — ONE matcher (judge-assignment redesign, slice 2,
 * 27 Nov 2026). The judges' book, prize cards, grading cards, results
 * approval, the steward's breeder check, the dog's results history and the
 * coverage dashboard (through judgingSlots) all ask it; none keeps its own
 * breed→judge map any more.
 *
 * The order, per class (design §2):
 *   1. a `class` judge named for exactly this class (stakes, handling, AV);
 *   2. a Junior Handling class → the `junior_handling` judge, and nobody else;
 *   3. a Special Award Class → the `special_awards_classes` judge, and nobody else;
 *   4. a `breed` judge for the class's breed and its sex;
 *   5. a `breed` judge for the class's breed doing both sexes;
 *   6. single-breed shows only: the breed's sole judge, when exactly one
 *      person judges the breed (a mixed Veteran class at a show with one judge
 *      doing dogs and bitches on two rows);
 *   7. otherwise nobody — the documents print "TBC".
 *
 * "The class's breed": a single-breed show is ONE breed whatever each row
 * carries (most classes and rows name none, a few name the show's breed), so
 * breeds are not compared there at all — the same fold as the class order
 * (`isMultiBreedShow`, lib/class-order.ts). On a multi-breed show a row
 * matches a class of its own breed (`effectiveBreedId`).
 *
 * Gone, on purpose: the old resolver's cross-breed "any judge of this sex"
 * tier and its "first breed judge of all" fallback, which on a multi-breed
 * show put a Pug judge on a Pekingese class.
 *
 * Pure: no db imports, so client components may use it.
 */
import { isSpecialAwardClass } from '../class-labels';
import { isMultiBreedShow } from '../class-order';
import { effectiveBreedId } from '../show-class-breed';
import type { JudgeAssignmentKind } from './kinds';

/** What the matcher reads from the show. */
export interface JudgingShow {
  showScope?: string | null;
  /** The show's own breed (single-breed shows). */
  breedId?: string | null;
}

/** What the matcher reads from a class. */
export interface JudgedClass {
  id: string;
  breedId?: string | null;
  sex?: string | null;
  classDefinition?: { type?: string | null; name?: string | null } | null;
}

/** What the matcher reads from a judge-assignment row. */
export interface JudgingRow {
  kind: JudgeAssignmentKind | string;
  breedId?: string | null;
  sex?: string | null;
  showClassId?: string | null;
}

/** Which rule found the judge. `sole_judge` is a fallback: it names who
 *  will judge a mixed class, but it is not an assignment of its own. */
export type ClassJudgingTier =
  | 'class'
  | 'junior_handling'
  | 'special_awards_classes'
  | 'breed_sex'
  | 'breed_both'
  | 'sole_judge';

export interface ClassMatch<R> {
  tier: ClassJudgingTier;
  /** Every row the winning rule matched, in the order given. */
  rows: R[];
}

/** What kind of judge a class needs — the slot it is in. A breed-less class
 *  on a multi-breed show (stakes, variety, AV) is judged by a `class` judge. */
export type ClassNeed = 'junior_handling' | 'special_awards_classes' | 'breed' | 'class';

export function classJudgingNeed(show: JudgingShow, cls: JudgedClass): ClassNeed {
  if (cls.classDefinition?.type === 'junior_handler') return 'junior_handling';
  if (isSpecialAwardClass(cls)) return 'special_awards_classes';
  if (isMultiBreedShow(show) && !cls.breedId) return 'class';
  return 'breed';
}

/** Does a breed-level row stand for this class's breed? Always, on a
 *  single-breed show (the fold); by breed otherwise. */
function sameBreed(show: JudgingShow, row: { breedId?: string | null }, cls: JudgedClass): boolean {
  if (!isMultiBreedShow(show)) return true;
  return effectiveBreedId(show, row) === effectiveBreedId(show, cls);
}

/**
 * The matcher: for each class, the rows that judge it and which rule found
 * them. Shared by judgeForClass and judgingSlots (coverage), so the dashboard
 * and the printed documents can never disagree about who judges a class.
 * `judgeIdOf` names the person behind a row (for the sole-judge rule).
 */
export function matchClassJudges<R extends JudgingRow>(
  show: JudgingShow,
  rows: readonly R[],
  judgeIdOf: (row: R) => string | null | undefined,
): (cls: JudgedClass) => ClassMatch<R> | null {
  const byKind = (kind: JudgeAssignmentKind) => rows.filter((r) => r.kind === kind);
  const classRows = byKind('class');
  const jhRows = byKind('junior_handling');
  const sacRows = byKind('special_awards_classes');
  const breedRows = byKind('breed');
  const multiBreed = isMultiBreedShow(show);
  const found = (tier: ClassJudgingTier, matched: R[]): ClassMatch<R> | null =>
    matched.length > 0 ? { tier, rows: matched } : null;

  return (cls) => {
    const own = classRows.filter((r) => r.showClassId === cls.id);
    if (own.length > 0) return { tier: 'class', rows: own };

    if (cls.classDefinition?.type === 'junior_handler') return found('junior_handling', jhRows);
    if (isSpecialAwardClass(cls)) {
      // A breed-named SAC judge judges that breed's SAC classes; one naming
      // none judges them all.
      return found('special_awards_classes', sacRows.filter((r) => !multiBreed || !r.breedId || sameBreed(show, r, cls)));
    }

    const ofBreed = breedRows.filter((r) => sameBreed(show, r, cls));
    const sex = cls.sex ?? null;
    if (sex) {
      const exact = found('breed_sex', ofBreed.filter((r) => (r.sex ?? null) === sex));
      if (exact) return exact;
    }
    const both = found('breed_both', ofBreed.filter((r) => (r.sex ?? null) === null));
    if (both) return both;

    if (!multiBreed && ofBreed.length > 0) {
      const people = new Set(ofBreed.map((r) => judgeIdOf(r) ?? null));
      if (people.size === 1 && !people.has(null)) return { tier: 'sole_judge', rows: ofBreed };
    }
    return null;
  };
}

/** A row as judgeForClass reads it: the matcher's fields plus the judge. */
export interface JudgeForClassRow extends JudgingRow {
  id?: string;
  judgeId?: string | null;
  judge?: { id?: string | null; name?: string | null } | null;
  ring?: { number?: number | null } | null;
}

export interface ClassJudgeRef {
  id: string;
  name: string;
  ring: number | null;
  /** The assignment row that put this judge on the class. */
  assignmentId: string | null;
  kind: JudgeAssignmentKind | string;
}

/**
 * `judgeForClass(show, rows)(class)` — THE judge of a class, or null ("TBC").
 * When one rule matches more than one row, the last row given wins, as it
 * always has in the judges' book. Rows with no named judge are ignored.
 */
export function judgeForClass<R extends JudgeForClassRow>(
  show: JudgingShow,
  rows: readonly R[],
): (cls: JudgedClass) => ClassJudgeRef | null {
  const named = rows.filter((r) => r.judge?.id && r.judge?.name);
  const match = matchClassJudges(show, named, (r) => r.judge?.id);
  return (cls) => {
    const m = match(cls);
    if (!m) return null;
    // The sole judge is one person on several rows; their first row (and its
    // ring) speaks for them, as the old fallback's did.
    const row = m.tier === 'sole_judge' ? m.rows[0] : m.rows[m.rows.length - 1];
    if (!row) return null;
    return {
      id: row.judge!.id!,
      name: row.judge!.name!,
      ring: row.ring?.number ?? null,
      assignmentId: row.id ?? null,
      kind: row.kind,
    };
  };
}
