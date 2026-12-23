/**
 * SV grading scale — six grades for over-12-month dogs (V/SG/G/A/M/U) plus
 * three for under-12s (VP/P/WV). Surfaces in the schedule grading page and
 * the catalogue / results pages will pull from here too.
 *
 * Source: GSDL-BRG / WUSV reference + Sieger Editorial design brief.
 */

import { comparePlacing, getPlacementLabel } from './placements';

export interface SvGrade {
  code: string;
  german: string;
  english: string;
  note?: string;
}

export const SV_GRADING_OVER_TWELVE: SvGrade[] = [
  {
    code: 'V',
    german: 'Vorzüglich',
    english: 'Excellent',
    note:
      'Awardable only to 24 mths + at a Regional. Highest grade at a Regional.',
  },
  {
    code: 'SG',
    german: 'Sehr Gut',
    english: 'Very Good',
    note: 'Highest grade for 12–24 mth dogs.',
  },
  {
    code: 'G',
    german: 'Gut',
    english: 'Good',
    note: 'Minimum grade required for the Koerung (breed survey).',
  },
  { code: 'A', german: 'Ausreichend', english: 'Sufficient' },
  { code: 'M', german: 'Mangelhaft', english: 'Faulty' },
  { code: 'U', german: 'Ungenügend', english: 'Insufficient' },
];

export const SV_GRADING_UNDER_TWELVE: SvGrade[] = [
  {
    code: 'VP',
    german: 'Vielversprechend',
    english: 'Very Promising',
    note: 'Highest awardable to under-12-month dogs.',
  },
  { code: 'P', german: 'Versprechend', english: 'Promising' },
  { code: 'WV', german: 'Weniger versprechend', english: 'Less Promising' },
];

/** All SV grade codes that exist as `results.svGrade` enum values, lower-cased. */
/** The grades a placed dog can carry: every one but Disqualified. */
export type SvRankedGradeCode = Exclude<SvGradeCode, 'disqualified'>;
export type SvGradeCode = 'vp' | 'p' | 'wv' | 'v' | 'sg' | 'g' | 'a' | 'm' | 'u' | 'disqualified';

/**
 * Which grades a steward may award in a given SV class (Amanda 2026-05-28):
 *  - under 12 months (Baby Puppy, Minor Puppy, Puppy): VP / P / WV
 *  - 12 months and over but NOT Working (Junior, Yearling, Adult): SG / G / A / M / U
 *  - Working: V / SG / G / A / M / U   (V — Excellent — only here)
 * Disqualified is always available.
 *
 * Keyed on the class-definition name (with or without the "SV " prefix).
 */
/** SV age classes by band — the one list the grade rule and the
 *  height/depth rule both read. */
const SV_UNDER_TWELVE_CLASSES = ['Baby Puppy', 'Minor Puppy', 'Puppy'];
const SV_TWELVE_PLUS_CLASSES = ['Junior', 'Yearling', 'Adult', 'Working'];

const svAgeClassName = (className: string | null | undefined) => (className ?? '').replace(/^SV\s+/, '').trim();

/**
 * Is this an SV class whose dogs are measured for height and chest depth?
 * Mandy, 30 Sept 2026: "every dog from junior upwards gets measured" — the
 * 12-months-and-over band (Junior, Yearling, Adult, Working), both coats.
 * The League's "Results for SV" sheet carries the measurements from the
 * 12-18 months (Junior) class onwards.
 */
export function isSvMeasuredClass(className: string | null | undefined): boolean {
  return SV_TWELVE_PLUS_CLASSES.includes(svAgeClassName(className));
}

export function allowedSvGradesForClass(
  className: string | null | undefined,
): { value: SvGradeCode; label: string }[] {
  const name = svAgeClassName(className);
  const underTwelve = SV_UNDER_TWELVE_CLASSES.includes(name);
  const isWorking = name === 'Working';

  let codes: SvGradeCode[];
  if (underTwelve) {
    codes = ['vp', 'p', 'wv'];
  } else if (isWorking) {
    codes = ['v', 'sg', 'g', 'a', 'm', 'u'];
  } else {
    codes = ['sg', 'g', 'a', 'm', 'u'];
  }

  const labels: Record<SvGradeCode, string> = {
    vp: 'VP — Very Promising',
    p: 'P — Promising',
    wv: 'WV — Less Promising',
    v: 'V — Excellent',
    sg: 'SG — Very Good',
    g: 'G — Good',
    a: 'A — Adequate',
    m: 'M — Faulty',
    u: 'U — Insufficient',
    disqualified: 'Disqualified',
  };

  return [...codes, 'disqualified' as const].map((value) => ({ value, label: labels[value] }));
}

/**
 * The grades the steward's "Grade all as…" bar offers in a class: the class's
 * own grades without Disqualified, which is never a bulk grade (it takes a
 * dog's placing away — `steward.setClassGrades` refuses it too).
 */
export function bulkSvGradesForClass(
  className: string | null | undefined,
): { value: Exclude<SvGradeCode, 'disqualified'>; label: string }[] {
  return allowedSvGradesForClass(className).filter(
    (g): g is { value: Exclude<SvGradeCode, 'disqualified'>; label: string } => !isSvDisqualified({ svGrade: g.value }),
  );
}

/**
 * The public-facing SV rating for a single result: grade + rank, e.g. "V1",
 * "SG2", "VP1". Falls back to the grade alone (no placement) or the placement
 * alone (no grade). Empty string when neither is set.
 *
 * NOTE: the `rank` passed here is the WITHIN-GRADE rank, not the overall class
 * placement. Use {@link computeSvClassRatings} to derive within-grade ranks
 * for a whole class — SV restarts the numbering for each grade (SG1, SG2,
 * G1, G2…), so a single result's overall placement is the wrong number.
 */
export function formatSvRating(
  svGrade: string | null | undefined,
  rank: number | null | undefined,
): string {
  if (svGrade === 'disqualified') return 'Disqualified';
  const gradeUpper = svGrade ? svGrade.toUpperCase() : '';
  if (gradeUpper && rank != null) return `${gradeUpper}${rank}`;
  if (gradeUpper) return gradeUpper;
  if (rank != null) return String(rank);
  return '';
}

/**
 * The BARE SV grade for a single result — grade code only, never a
 * within-grade rank (e.g. "SG", not "SG1"). Mandy 2026-09-07, reviewing the
 * judge-copy results grid: "for the results one we don't need VP1, just VP
 * because we have the catalogue number in the 1st place" — the grid's
 * placing line already carries the catalogue number, so the rank digit on
 * the grade line beneath it is redundant. Distinct from and does not affect
 * {@link formatSvRating}/{@link computeSvClassRatings}, which stay ranked for
 * every other consumer (results pages, the SV graded-results document,
 * grading cards).
 */
export function formatSvGradeBare(svGrade: string | null | undefined): string {
  if (svGrade === 'disqualified') return 'Disqualified';
  return svGrade ? svGrade.toUpperCase() : '';
}

/**
 * Compute the SV rating (grade + within-grade rank) for every result in ONE
 * class. SV ranks within each grade and restarts the count per grade, so a
 * class graded SG,SG,G,G,A placed 1..5 reads SG1, SG2, G1, G2, A1.
 *
 * The steward records each dog's grade plus its overall placing (best first,
 * as on any show); this groups by grade and numbers 1..n within each grade in
 * placing order. Returns a Map keyed by entryClassId. Disqualified shows in
 * full; an ungraded-but-placed dog falls back to its placing in words ("1st",
 * "Reserve") — a regional's Junior Handling class has no grades, and its
 * winner used to read a bare "1" here while the judge's approval page said
 * "1st" (16 Nov 2026, when that page and the secretary's began reading this).
 *
 * A dog with no placing (withheld, unplaced) gets NO entry, even if it carries
 * a grade: it has no rank, and a bare "V" for it would only ever be the
 * steward's "Grade all as V" landing on an unplaced dog (Mandy, 16 Nov 2026 —
 * a disqualified dog marked Unplaced, then bulk-graded, would have read "V3").
 */
export function computeSvClassRatings(
  results: ReadonlyArray<{
    entryClassId: string;
    svGrade: string | null | undefined;
    placement: number | null | undefined;
  }>,
): Map<string, string> {
  const map = new Map<string, string>();

  for (const { item, grade, rank } of rankWithinGrades(results)) {
    map.set(item.entryClassId, formatSvRating(grade, rank));
  }

  // Disqualified + ungraded-but-placed fallbacks.
  for (const r of results) {
    if (map.has(r.entryClassId)) continue;
    if (isSvDisqualified(r)) {
      map.set(r.entryClassId, 'Disqualified');
    } else if (isPlacedWithoutSvGrade(r)) {
      map.set(r.entryClassId, getPlacementLabel(r.placement!));
    }
  }

  return map;
}

/** Highest → lowest SV grade: the adult scale, then the under-12 scale. */
export const SV_GRADE_ORDER: readonly SvGradeCode[] = ['v', 'sg', 'g', 'a', 'm', 'u', 'vp', 'p', 'wv'];

/** What {@link rankWithinGrades} and {@link isPlacedWithoutSvGrade} read. */
export interface SvGradedPlacing {
  svGrade: string | null | undefined;
  placement: number | null | undefined;
}

/**
 * THE SV within-grade ranking — the one place Remi works out "SG2" or "G1".
 * SV ranks each grade separately and restarts the count per grade, so a class
 * graded SG, SG, G placed 1..3 reads SG1, SG2, G1.
 *
 * Returns the graded, PLACED dogs only ({@link takesRankedSvGrade}) — ungraded,
 * Disqualified and unplaced dogs are left for the caller — best grade first in
 * {@link SV_GRADE_ORDER}, each grade in the steward's placing order, each with
 * its 1-based rank. A graded dog with no placing used to be ranked last in its
 * grade ("V3" for a dog the judge never placed — Mandy, 16 Nov 2026). The public results
 * page ({@link computeSvClassRatings}) and the SV graded results PDF and
 * spreadsheet (`computeClassMembers` in sv-results.ts) both rank with this —
 * they used to carry two copies of the same loop (register §4, 2026-09-11).
 */
export function rankWithinGrades<T extends SvGradedPlacing>(
  items: ReadonlyArray<T>,
): { item: T; grade: string; rank: number }[] {
  const byGrade = new Map<string, T[]>();
  for (const item of items) {
    if (!item.svGrade || !takesRankedSvGrade(item)) continue;
    const list = byGrade.get(item.svGrade) ?? [];
    list.push(item);
    byGrade.set(item.svGrade, list);
  }

  // Known grades best-first; anything unexpected after them rather than lost.
  const gradeRank = (g: string) => {
    const i = (SV_GRADE_ORDER as readonly string[]).indexOf(g);
    return i === -1 ? SV_GRADE_ORDER.length : i;
  };
  const grades = [...byGrade.keys()].sort((a, b) => gradeRank(a) - gradeRank(b));

  const out: { item: T; grade: string; rank: number }[] = [];
  for (const grade of grades) {
    const list = byGrade.get(grade)!;
    list.sort((a, b) => comparePlacing(a.placement, b.placement));
    list.forEach((item, i) => out.push({ item, grade, rank: i + 1 }));
  }
  return out;
}

/**
 * THE rule for "this dog still needs a grade": it has been placed but carries
 * no SV grade (Disqualified counts as a grade). At a regional every dog the
 * judge places is graded, so a placing with no grade is a slip on the day —
 * the NE Regional's no. 11 went to the League with a blank grade (5 Sept
 * 2026). The steward's class page, the secretary's documents page warning and
 * the results code all ask this, so they can never disagree.
 */
export function isPlacedWithoutSvGrade(r: SvGradedPlacing): boolean {
  return r.placement != null && !r.svGrade;
}

/**
 * THE test for "this dog was disqualified". A Disqualified dog is stored as
 * `svGrade: 'disqualified'` with no placing and `placementStatus: 'unplaced'`
 * ({@link stewardStatusWrite}); every reader asks this rather than comparing
 * the string itself.
 */
export function isSvDisqualified(r: { svGrade?: string | null } | null | undefined): boolean {
  return r?.svGrade === 'disqualified';
}

/**
 * THE rule for which dogs carry a ranked SV grade (V1, SG2…): a dog with a
 * numeric placing that is not Disqualified. {@link rankWithinGrades} ranks only
 * these, the steward's grade box sits only beside them, and "Grade all as…"
 * (`steward.setClassGrades`) grades only these — never a withheld, unplaced or
 * Disqualified dog (Mandy, 16 Nov 2026: the bulk V landed on a DQ'd dog).
 */
export function takesRankedSvGrade(r: SvGradedPlacing): boolean {
  return r.placement != null && !isSvDisqualified(r);
}

/** THE rule for which dogs "Grade all as…" grades: present, and carrying a ranked
 *  grade. The save (`steward.setClassGrades`) and the phone's own copy of the
 *  class while it waits for signal (lib/steward-outbox.ts) both ask this. */
export function gradedByGradeAll(ec: { absent: boolean; result: SvGradedPlacing | null | undefined }): boolean {
  return !ec.absent && ec.result != null && takesRankedSvGrade(ec.result);
}

/** The non-placing outcomes the steward picks from a dog's Status menu. */
export type StewardStatusOutcome = 'withheld' | 'unplaced' | 'disqualified';

export interface StewardStatusResultWrite {
  placement: null;
  placementStatus: 'withheld' | 'unplaced';
  svGrade: 'disqualified' | null;
}

/**
 * What `steward.recordResult` is sent for each Status-menu outcome — the one
 * place the Disqualified shape is written down (Mandy, 16 Nov 2026: "shows as
 * disqualified and no placing ie not 3rd disqualified"):
 *  - Disqualified: no placing, `unplaced`, grade `disqualified` — the grade is
 *    what the results owner ({@link computeSvClassRatings}) already prints;
 *  - Unplaced / Withheld: no placing and NO grade, so choosing either on a
 *    Disqualified dog clears the DQ (and an unplaced dog never keeps a grade
 *    it could be ranked by).
 * Offered at regionals only; on an RKC show the grade is always null anyway.
 */
export function stewardStatusWrite(outcome: StewardStatusOutcome): StewardStatusResultWrite {
  if (outcome === 'disqualified') {
    return { placement: null, placementStatus: 'unplaced', svGrade: 'disqualified' };
  }
  return { placement: null, placementStatus: outcome, svGrade: null };
}

/**
 * A grade (or "no grade") picked on the ladder for a dog Remi no longer has
 * placed: somebody has since disqualified, withheld or cleared it. Storing the
 * grade would undo a disqualification, so it is refused and the steward told.
 */
export function gradeHasNoPlacing(
  input: { placement?: number | null; placementStatus?: string | null; svGrade?: SvGradeCode | null },
  existing: { placement: number | null } | null | undefined,
): boolean {
  return (
    input.svGrade !== undefined &&
    input.svGrade !== 'disqualified' &&
    input.placement === undefined &&
    input.placementStatus === undefined &&
    existing?.placement == null
  );
}

/**
 * How `steward.recordResult` settles placing, status and grade on a write,
 * given what is already stored — so a placed dog is never Disqualified, from
 * any screen or a direct API call. Fields absent from the result mean "leave
 * as stored" (the steward screen saves partial results).
 *  - A grade of Disqualified always wins: no placing, `unplaced`. The ladder's
 *    grade box offers Disqualified beside a placed dog, and "3rd, Disqualified"
 *    is exactly what must never be recorded.
 *  - A numeric placing always clears withheld/unplaced (the two are mutually
 *    exclusive), and clears a stored Disqualified.
 *  - Withheld clears a stored Disqualified.
 *  - A save that keeps the dog unplaced and sends no grade leaves a stored
 *    Disqualified alone.
 *  - A save with neither placing nor status (only the award, or only the grade)
 *    leaves both as stored: the phone's copy of them may be old. A grade sent
 *    like that is only for a placed dog ({@link gradeHasNoPlacing}).
 */
export function settleResultWrite(
  input: {
    placement?: number | null;
    placementStatus?: 'withheld' | 'unplaced' | null;
    svGrade?: SvGradeCode | null;
  },
  existing: { placement: number | null; placementStatus: string | null; svGrade: string | null } | null | undefined,
): {
  placement?: number | null;
  placementStatus?: 'withheld' | 'unplaced' | null;
  svGrade?: SvGradeCode | null;
} {
  if (input.svGrade === 'disqualified') return stewardStatusWrite('disqualified');
  if (input.placement === undefined && input.placementStatus === undefined) {
    return input.svGrade !== undefined && !gradeHasNoPlacing(input, existing) ? { svGrade: input.svGrade } : {};
  }

  const placementStatus = input.placement != null ? null : input.placementStatus;
  const out: ReturnType<typeof settleResultWrite> = { placement: input.placement ?? null };
  if (placementStatus !== undefined) out.placementStatus = placementStatus;
  if (input.svGrade !== undefined) out.svGrade = input.svGrade;

  const finalStatus = placementStatus !== undefined ? placementStatus : (existing?.placementStatus ?? null);
  const staysDisqualified = input.placement == null && finalStatus === 'unplaced';
  if (input.svGrade === undefined && isSvDisqualified(existing) && !staysDisqualified) out.svGrade = null;
  return out;
}
