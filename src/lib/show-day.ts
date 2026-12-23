/**
 * "Your dogs today" — what an exhibitor needs on their phone at the show: each
 * of their own dogs, its number, its classes, who is judging, how many classes
 * that judge has before theirs, and the result once it is published. ONE owner
 * for the counting and the words; the dashboard and the show's results page
 * both draw it (components/shows/your-dogs-today.tsx).
 *
 * Only ever the signed-in exhibitor's own dogs. Of everyone else's it says no
 * more than the public results page does: which classes have been judged.
 *
 * Pure: no db imports.
 */
import { compareShowClassRunningOrder, isJuniorHandler, isSpecialAwardClass, type ClassKindInput } from './class-labels';
import { classResultsPublishState } from './class-results-publish-state';
import { isLiveEntry } from './entry-counts';

type AnyEntry = { status: string; deletedAt: Date | string | null };

export type ShowDayClass = ClassKindInput & {
  id: string;
  sortOrder?: number | null;
  classNumber?: number | null;
  entryClasses: ReadonlyArray<{
    absent?: boolean | null;
    result: { publishedAt: Date | string | null } | null;
    entry: AnyEntry | null;
  }>;
};

/** A class counts as judged once a result is down for a dog still in it. */
export function isClassJudged(cls: {
  entryClasses: ReadonlyArray<{ result: unknown; entry: AnyEntry | null }>;
}): boolean {
  return cls.entryClasses.some((ec) => ec.result != null && isLiveEntry(ec.entry));
}

/** Nobody to judge: no entries, or every dog in it is away. */
function nobodyInIt(cls: Pick<ShowDayClass, 'entryClasses'>): boolean {
  return !cls.entryClasses.some((ec) => isLiveEntry(ec.entry) && !ec.absent);
}

export type ClassTurn =
  /** The class is published. This dog has no result in it, or it would be shown instead. */
  | { state: 'out' }
  /** Something is down for this class, so it is in the ring or just out of it. */
  | { state: 'judging' }
  /** `before` classes to go with this judge; `last` is the latest one judged. */
  | { state: 'waiting'; before: number; last: string | null }
  /** The judge has gone past it, or there is nothing safe to count. */
  | { state: 'unknown' };

/**
 * Where a class comes in its judge's day. Counted from the LATEST class judged,
 * so one the steward never keyed in doesn't hold the count up. Junior Handling
 * and Special Award Classes are fitted in when the club chooses, so they are
 * neither counted nor given a count.
 */
export function turnOf<C extends ShowDayClass>(
  cls: C,
  classes: readonly C[],
  judgeIdOf: (cls: C) => string | null,
  labelOf: (cls: C) => string,
): ClassTurn {
  const down = cls.entryClasses.filter((ec) => ec.result && isLiveEntry(ec.entry));
  if (classResultsPublishState({ total: down.length, published: down.filter((ec) => ec.result!.publishedAt).length }).isPublished) {
    return { state: 'out' };
  }
  if (down.length > 0) return { state: 'judging' };
  const judge = judgeIdOf(cls);
  const fittedIn = (c: C) => isJuniorHandler(c) || isSpecialAwardClass(c);
  if (!judge || fittedIn(cls)) return { state: 'unknown' };

  const theirs = classes.filter((c) => !fittedIn(c) && judgeIdOf(c) === judge).sort(compareShowClassRunningOrder);
  const mine = theirs.findIndex((c) => c.id === cls.id);
  const lastJudged = theirs.findLastIndex(isClassJudged);
  if (mine < 0 || lastJudged > mine) return { state: 'unknown' };
  const before = theirs.slice(lastJudged + 1, mine).filter((c) => !nobodyInIt(c)).length;
  return { state: 'waiting', before, last: lastJudged >= 0 ? labelOf(theirs[lastJudged]!) : null };
}

/** The turn in words. Null when there is nothing worth saying. */
export function turnWords(turn: ClassTurn): string | null {
  if (turn.state === 'out') return 'The results for this class are out.';
  if (turn.state === 'judging') return 'Being judged, or just finished. The result will show here.';
  if (turn.state === 'unknown') return null;
  const { before, last } = turn;
  if (last === null) {
    return before === 0 ? 'First class for this judge' : `${before} ${before === 1 ? 'class' : 'classes'} before yours with this judge`;
  }
  return before === 0
    ? `Class ${last} has been judged. Yours is next.`
    : `Class ${last} has been judged. ${before} more before yours.`;
}
