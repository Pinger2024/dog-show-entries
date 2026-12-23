/**
 * Top Awards (#98) — drive the recordable show-level awards off each show's
 * OWN configured Best Awards list (scheduleData.bestAwards, resolved via
 * buildBestAwards) rather than a hard-coded set. Different show types award
 * different things — a championship breed club like BAGSD gives Best Dog/Bitch
 * + reserves + Best Puppy in Show + Best Long Coat in Show, while another show
 * gives CCs — so the recording UI must follow the show's actual award list.
 *
 * This maps a configured award NAME to the canonical achievement TYPE (so it
 * stores in the achievements table and flows to the results page, public
 * results and dog profiles), plus the candidate-filtering metadata for that
 * award (which sex / puppy / veteran / long-coat winners are eligible).
 */
import { isVeteranOnShowDate } from '@/lib/date-utils';
import { type AchievementType } from './placements';
import { buildBestAwards } from './best-awards';
import type { ShowScope } from './show-scope';

// Configured award display name (lower-cased, trimmed) → achievement type.
// Covers the whole RKC award vocabulary across show types: Best Dog/Bitch
// (+ reserve), CCs (+ reserve), Best of Breed, puppy / veteran / long-coat,
// and the show-level "in Show" awards.
const NAME_TO_TYPE: Record<string, AchievementType> = {
  'best in show': 'best_in_show',
  'reserve best in show': 'reserve_best_in_show',
  'res best in show': 'reserve_best_in_show',
  'best of breed': 'best_of_breed',
  'reserve best of breed': 'reserve_best_of_breed',
  'res best of breed': 'reserve_best_of_breed',
  rbob: 'reserve_best_of_breed',
  // Best Opposite Sex (Mandy, 2 Dec 2026) and the short forms clubs write.
  'best opposite sex': 'best_opposite_sex',
  'best of opposite sex': 'best_opposite_sex',
  'best opposite sex in show': 'best_opposite_sex',
  bos: 'best_opposite_sex',
  'best dog': 'best_dog',
  'best bitch': 'best_bitch',
  'reserve best dog': 'reserve_best_dog',
  'res best dog': 'reserve_best_dog',
  'reserve best bitch': 'reserve_best_bitch',
  'res best bitch': 'reserve_best_bitch',
  'dog cc': 'dog_cc',
  'dog challenge certificate': 'dog_cc',
  'reserve dog cc': 'reserve_dog_cc',
  'res dog cc': 'reserve_dog_cc',
  'reserve dog challenge certificate': 'reserve_dog_cc',
  'bitch cc': 'bitch_cc',
  'bitch challenge certificate': 'bitch_cc',
  'reserve bitch cc': 'reserve_bitch_cc',
  'res bitch cc': 'reserve_bitch_cc',
  'reserve bitch challenge certificate': 'reserve_bitch_cc',
  'best puppy dog': 'best_puppy_dog',
  'best puppy bitch': 'best_puppy_bitch',
  'best puppy in breed': 'best_puppy_in_breed',
  'best puppy in show': 'best_puppy_in_show',
  'best veteran': 'best_veteran_in_show',
  'best veteran in breed': 'best_veteran_in_breed',
  'best veteran in show': 'best_veteran_in_show',
  'reserve best veteran in show': 'reserve_best_veteran_in_show',
  'best long coat dog': 'best_long_coat_dog',
  'best long coat bitch': 'best_long_coat_bitch',
  'best long coat in show': 'best_long_coat_in_show',
  cc: 'cc',
  'reserve cc': 'reserve_cc',
  // Found 2026-07-27 auditing South Western's 13-award list: these had no
  // recordable type at all (printed in the catalogue, unrecordable in
  // results), and the SV short-form aliases pointed nowhere despite the
  // canonical type already existing.
  'best long coat adult': 'best_long_coat_adult',
  'best long coat puppy': 'best_long_coat_puppy',
  'best baby puppy': 'best_baby_puppy',
  'most promising dog': 'most_promising_young_dog',
  'most promising bitch': 'most_promising_young_bitch',
  // SV's own labels for the regional Best Dog/Bitch, Most Promising
  // Dog/Bitch awards — "Best Male/Female", "Most Promising Male/Female".
  // Same awards, same achievement types; registered here directly (not just
  // canonicalised in the picker's free-text box, see
  // `canonicalAwardName` in best-awards.ts) so results recording accepts
  // either spelling regardless of how the name reached it (Mandy, 21 Sept
  // 2026 — regional Best Awards fix).
  'best male': 'best_dog',
  'best female': 'best_bitch',
  'most promising male': 'most_promising_young_dog',
  'most promising female': 'most_promising_young_bitch',
};

export function awardNameToType(name: string): AchievementType | null {
  // Clubs write "Longcoat"/"Long-Coat" as freely as "Long Coat" — normalise
  // before looking up so the spelling never decides whether an award records
  // (live-show audit 2026-08-11: Clyde Valley's "Best Longcoat in Show").
  const canon = name
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, ' ')
    .replace(/\blongcoat\b/g, 'long coat');
  const direct = NAME_TO_TYPE[canon];
  if (direct) return direct;

  // Sex-first word orders — "Bitch Reserve Challenge Certificate", "Dog Best
  // Long Coat" (North Eastern Championship 2026). Reorder to the canonical
  // form and retry; anything still unmatched stays null so the setup warning
  // can surface it rather than the code guessing.
  const sexFirst = canon.match(/^(dog|bitch) (.+)$/);
  if (sexFirst) {
    const [, sex, rest] = sexFirst;
    const suffixForm = NAME_TO_TYPE[`${rest} ${sex}`];
    if (suffixForm) return suffixForm;
    if (rest.startsWith('reserve ')) {
      const reserveForm = NAME_TO_TYPE[`reserve ${sex} ${rest.slice('reserve '.length)}`];
      if (reserveForm) return reserveForm;
    }
  }
  return null;
}

/** Candidate-filtering metadata for an award type. */
export type AwardFilter = {
  /** Restrict to one sex, or null for either. */
  sex: 'dog' | 'bitch' | null;
  /** Restrict to dogs under 12 months on show day. */
  puppy: boolean;
  /** Restrict to veteran-age dogs. */
  veteran: boolean;
  /** Restrict to the long-coat coat variety. */
  longCoat: boolean;
  /** Restrict to baby-puppy age band — deliberately DISJOINT from `puppy`
   *  (buildPlacementIndex excludes baby puppies from `inPuppyClass`), so
   *  Best Baby Puppy and Best Puppy in Show never share a candidate pool. */
  babyPuppy: boolean;
  /** Restrict to dogs that WON (1st) a Most Promising class — Minor Puppy,
   *  Puppy or Junior, either coat. See `isMostPromisingClass`. */
  youngClassWinner: boolean;
};

/**
 * The classes whose winners go forward for the regional Most Promising
 * Dog / Bitch — Mandy, 30 Sept 2026: "the winners from minor, puppy and junior
 * including the long coat classes". Baby Puppy is not in the pool. The ONE
 * list: the award engine (`buildPlacementIndex` → `wonYoungClass`) and the
 * steward screen both read it.
 */
export const MOST_PROMISING_CLASS_NAMES: readonly string[] = ['Minor Puppy', 'Puppy', 'Junior'];

/** Is this class one whose winner can be Most Promising? SV class names may
 *  carry an "SV " prefix; the coat (1a Long / 1b Short) is not in the name, so
 *  both coats of each age class qualify. */
export function isMostPromisingClass(className: string): boolean {
  const name = className.replace(/^SV\s+/i, '').trim().toLowerCase();
  return MOST_PROMISING_CLASS_NAMES.some((n) => n.toLowerCase() === name);
}

const DOG_AWARDS: ReadonlySet<AchievementType> = new Set([
  'best_dog', 'reserve_best_dog', 'dog_cc', 'reserve_dog_cc', 'best_puppy_dog', 'best_long_coat_dog',
  'most_promising_young_dog',
]);
const BITCH_AWARDS: ReadonlySet<AchievementType> = new Set([
  'best_bitch', 'reserve_best_bitch', 'bitch_cc', 'reserve_bitch_cc', 'best_puppy_bitch', 'best_long_coat_bitch',
  'most_promising_young_bitch',
]);
const PUPPY_AWARDS: ReadonlySet<AchievementType> = new Set([
  'best_puppy_in_breed', 'best_puppy_in_show', 'best_puppy_dog', 'best_puppy_bitch', 'best_long_coat_puppy',
  'reserve_best_puppy_in_show', 'best_avnsc_puppy', 'best_imported_register_puppy', 'puppy_group_placement',
]);
const VETERAN_AWARDS: ReadonlySet<AchievementType> = new Set([
  'best_veteran_in_breed', 'best_veteran_in_show', 'best_veteran_in_group', 'reserve_best_veteran_in_show', 'veteran_group_placement',
]);
const LONG_COAT_AWARDS: ReadonlySet<AchievementType> = new Set([
  'best_long_coat_dog', 'best_long_coat_bitch', 'best_long_coat_in_show', 'best_long_coat_adult', 'best_long_coat_puppy',
]);
const BABY_PUPPY_AWARDS: ReadonlySet<AchievementType> = new Set([
  'best_baby_puppy',
]);
const MOST_PROMISING_AWARDS: ReadonlySet<AchievementType> = new Set([
  'most_promising_young_dog', 'most_promising_young_bitch',
]);

export function awardFilter(type: AchievementType): AwardFilter {
  return {
    sex: DOG_AWARDS.has(type) ? 'dog' : BITCH_AWARDS.has(type) ? 'bitch' : null,
    puppy: PUPPY_AWARDS.has(type),
    veteran: VETERAN_AWARDS.has(type),
    longCoat: LONG_COAT_AWARDS.has(type),
    babyPuppy: BABY_PUPPY_AWARDS.has(type),
    youngClassWinner: MOST_PROMISING_AWARDS.has(type),
  };
}

/**
 * How many dogs may hold an award at one show — the rule that decides which
 * previous holder a new recording replaces. ONE owner: `recordTopAward`
 * (server/services/achievements.ts) is the only writer, and every screen that
 * records an award goes through it.
 *
 *   'show'  — one holder for the whole show (Best in Show, Best Puppy in Show,
 *             Best Veteran in Show …).
 *   'group' — one holder per breed group (Best Veteran in Group).
 *   'breed' — one holder per breed (Best of Breed, the CCs, Best Dog/Bitch,
 *             Most Promising, Best Puppy Dog, Best Long Coat …). On a
 *             single-breed show that is one holder for the show.
 *   'dog'   — not a one-holder award at all (class and group placements,
 *             Junior Warrant points, Stud Book): many dogs hold it at one
 *             show; re-recording a dog replaces only that dog's own row.
 *
 * A total Record keyed by every AchievementType, NOT a list of "unique"
 * types: the list this replaced (a hard-coded "unique show awards" array in
 * secretary.recordAchievement, Mar 2026) predated configurable Best Awards, so every
 * type added since — Best Dog/Bitch, the regional Most Promising, Best
 * Veteran in Show, Best Baby Puppy — fell through it and a correction left
 * two dogs holding the award (bug hunt 22 Sept 2026). Adding a type to
 * ACHIEVEMENT_TYPES now fails the type-check until it is given a scope here.
 */
export type AwardHolderScope = 'show' | 'group' | 'breed' | 'dog';

const AWARD_HOLDER_SCOPE: Record<AchievementType, AwardHolderScope> = {
  // Whole-show awards.
  best_in_show: 'show',
  reserve_best_in_show: 'show',
  best_puppy_in_show: 'show',
  best_veteran_in_show: 'show',
  reserve_best_veteran_in_show: 'show',
  best_long_coat_in_show: 'show',
  reserve_best_puppy_in_show: 'show',
  best_special_beginner_in_show: 'show',
  reserve_best_special_beginner_in_show: 'show',
  // Per breed group.
  best_veteran_in_group: 'group',
  best_avnsc: 'group',
  best_avnsc_puppy: 'group',
  best_imported_register: 'group',
  best_imported_register_puppy: 'group',
  // Per breed — the breed judge's awards.
  best_of_breed: 'breed',
  reserve_best_of_breed: 'breed',
  best_special_beginner_in_breed: 'breed',
  // The other-sex partner of Best of Breed, so held the same way.
  best_opposite_sex: 'breed',
  best_puppy_in_breed: 'breed',
  best_veteran_in_breed: 'breed',
  cc: 'breed',
  reserve_cc: 'breed',
  dog_cc: 'breed',
  reserve_dog_cc: 'breed',
  bitch_cc: 'breed',
  reserve_bitch_cc: 'breed',
  best_puppy_dog: 'breed',
  best_puppy_bitch: 'breed',
  best_long_coat_dog: 'breed',
  best_long_coat_bitch: 'breed',
  best_dog: 'breed',
  best_bitch: 'breed',
  reserve_best_dog: 'breed',
  reserve_best_bitch: 'breed',
  most_promising_young_dog: 'breed',
  most_promising_young_bitch: 'breed',
  best_long_coat_adult: 'breed',
  best_long_coat_puppy: 'breed',
  // No "in Show" in the name, and configured as a breed-club award (South
  // Western). Per breed is the safe reading: it can never remove another
  // breed's winner, and on a single-breed show it is one holder anyway.
  best_baby_puppy: 'breed',
  // Many holders per show.
  class_placement: 'dog',
  group_placement: 'dog',
  puppy_group_placement: 'dog',
  veteran_group_placement: 'dog',
  special_beginner_group_placement: 'dog',
  junior_warrant: 'dog',
  stud_book: 'dog',
};

/**
 * The scope an award's holder is unique within, AT THIS SHOW. On a
 * single-breed show every one-holder award (breed or group scope) is one
 * holder for the whole show — every dog is the same breed, and the secretary
 * and steward pickers treat it that way (one row per award). On a group show
 * the breed-group scope is the whole show.
 */
export function awardHolderScope(
  type: AchievementType,
  showScope: ShowScope,
): AwardHolderScope {
  const scope = AWARD_HOLDER_SCOPE[type];
  if (scope === 'dog') return 'dog';
  if (showScope === 'single_breed') return 'show';
  if (showScope === 'group' && scope === 'group') return 'show';
  return scope;
}

/** Which Judge's Book page a Best Award prints on — split from one combined
 *  sign-off page into three, each placed where that decision is actually
 *  made (Mandy 2026-08-10, re-requested 2026-08-18 for two shows about to
 *  print): the dog-side awards land on the page after the last dog class,
 *  the bitch-side awards after the last bitch class, and everything else —
 *  the overall/show-level awards (Best of Breed, Best in Show, Best Puppy
 *  in Show, …) — stays on the back page. */
export type BestAwardSection = 'dog' | 'bitch' | 'overall';

/**
 * Classify a configured Best Award NAME into its Judge's Book section, built
 * on the same `awardNameToType` → `awardFilter` lookup that already decides
 * whether an award is sex-restricted for results recording — one
 * classification, not a second copy of the award vocabulary.
 *
 * A name `awardNameToType` doesn't recognise (a club's bespoke trophy — see
 * `resolveTopAwards`'s "still print in the judges' book, they're just not
 * recorded here") is NEVER dropped: it resolves to 'overall' so it lands on
 * the back page with the show-level awards rather than vanishing from the
 * book entirely.
 */
export function bestAwardSection(name: string): BestAwardSection {
  const type = awardNameToType(name);
  if (!type) return 'overall';
  const sex = awardFilter(type).sex;
  return sex === 'dog' ? 'dog' : sex === 'bitch' ? 'bitch' : 'overall';
}

/**
 * Where a newly added award goes in a show's Best Awards list. That list is
 * the ONE order every surface follows (recording screens, public results, the
 * catalogue and judges book), and most awards simply go on the end. Best
 * Opposite Sex is awarded AFTER Best in Show, so it goes straight after the
 * top award — Best in Show / Reserve Best in Show, or Best of Breed where
 * that is the top award (Mandy, 2 Dec 2026). With none of those in the list
 * yet, it goes on the end like any other award.
 */
const AWARD_FOLLOWS: Partial<Record<AchievementType, readonly AchievementType[]>> = {
  best_opposite_sex: ['best_in_show', 'reserve_best_in_show', 'best_of_breed'],
};

export function placeNewAward(list: string[], name: string): string[] {
  const type = awardNameToType(name);
  const after = type ? AWARD_FOLLOWS[type] : undefined;
  if (after) {
    let at = -1;
    list.forEach((n, i) => {
      const t = awardNameToType(n);
      if (t && after.includes(t)) at = i;
    });
    if (at >= 0) return [...list.slice(0, at + 1), name, ...list.slice(at + 1)];
  }
  return [...list, name];
}

/**
 * The same rule for a list of recorded awards (a results summary): each award
 * that follows another (AWARD_FOLLOWS) is moved to straight after the last of
 * those present; with none present it stays where it was. Everything else
 * keeps its order.
 */
export function placeFollowingAwards<T>(items: T[], typeOf: (item: T) => string): T[] {
  let out = [...items];
  for (const item of items) {
    const after = AWARD_FOLLOWS[typeOf(item) as AchievementType];
    if (!after) continue;
    const rest = out.filter((x) => x !== item);
    let at = -1;
    rest.forEach((x, i) => {
      if (after.includes(typeOf(x) as AchievementType)) at = i;
    });
    if (at >= 0) out = [...rest.slice(0, at + 1), item, ...rest.slice(at + 1)];
  }
  return out;
}

/**
 * Does an award belong in a summary group (e.g. a page's "Show Awards" set)?
 * Yes if the group lists it, or — for an award that follows another — if one
 * it follows is in the group AND recorded, so Best Opposite Sex sits with
 * Best in Show on a Best in Show show and with Best of Breed on a Best of
 * Breed show.
 */
export function inAwardGroup(
  type: string,
  groupTypes: ReadonlySet<string>,
  recordedTypes: ReadonlySet<string>,
): boolean {
  if (groupTypes.has(type)) return true;
  const after = AWARD_FOLLOWS[type as AchievementType];
  return !!after && after.some((t) => groupTypes.has(t) && recordedTypes.has(t));
}

export type TopAward = {
  /** The display name exactly as configured for the show. */
  name: string;
  type: AchievementType;
  filter: AwardFilter;
};

/**
 * Resolve the ordered list of recordable Top Awards for a show, from its own
 * configured Best Awards (show-type defaults + the secretary's custom list).
 * Awards whose name we don't have a recordable type for yet (bespoke trophies)
 * are dropped — they still print in the judges' book, they're just not
 * recorded here.
 */
export function resolveTopAwards(
  showType: string | null | undefined,
  customAwards: string[] = [],
  showRuleset?: string | null,
): TopAward[] {
  // Mirror the sponsors page (the source of truth the secretary sees): use the
  // show's STORED award list verbatim when set — a club like BAGSD configures
  // "Best Dog/Bitch + reserves", and we must NOT run that through
  // buildBestAwards, whose CC_SUPERSEDES rule would swap them for CCs. Only when
  // nothing is configured do we fall back to the show-type defaults — a WUSV/SV
  // regional's defaults are its own fixed four (buildBestAwards handles this).
  const names = customAwards.length > 0 ? customAwards : buildBestAwards(showType, [], showRuleset);
  const out: TopAward[] = [];
  const seen = new Set<AchievementType>();
  for (const name of names) {
    const type = awardNameToType(name);
    if (!type || seen.has(type)) continue;
    seen.add(type);
    out.push({ name, type, filter: awardFilter(type) });
  }
  return out;
}

// ── Eligibility engine (#98 — the RKC "beaten" rule) ────────────────────────
// Shared by the steward ringside page AND the secretary results page so the two
// surfaces provably agree (per the project rule: edit the helper, never inline
// per-path). A dog is eligible for a "Best [category]" award unless it was
// beaten by another dog *in the same category* (sex / age band) in a class they
// both ran in — winning a class is NOT required (a puppy that came 4th in Junior
// behind ADULTS is still eligible; adults aren't puppies). Reserve awards keep
// the runners-up — a reserve IS, by definition, a beaten dog.

/** Add whole calendar months to a date — used by `isPuppyOnShowDate` to find
 *  the exact-day age boundaries rather than a days/30 approximation. Local
 *  time throughout (matches how the rest of the show's age arithmetic in
 *  this codebase already works). */
function addCalendarMonths(date: Date, months: number): Date {
  const d = new Date(date);
  d.setMonth(d.getMonth() + months);
  return d;
}

/**
 * True if the dog is within the RKC puppy age band on the show's start date
 * — "six and not exceeding twelve calendar months" — so a dog exactly 12
 * months old on show day still counts as a puppy (Scotland 30 Aug 2026:
 * FAIRYCROSS ATLANTA VON NISYROS, DOB 2025-08-30, won Junior Bitch on
 * 2026-08-30 — exactly 12 calendar months — and was wrongly hidden from
 * every Best Puppy dropdown). Boundaries are found by adding whole calendar
 * months to the DOB and comparing dates — not a days/30 approximation, so a
 * short month (e.g. February) doesn't shift the cutoff early.
 *
 * THE SINGLE SOURCE for this check — originally lived only on the steward
 * page's multi-breed Best-of-Breed path (and, there, only checked the upper
 * bound), so `buildPlacementIndex`'s class-name-only puppy inference missed
 * a genuine puppy-age winner running in a non-"puppy"-named class (Junior).
 * Every caller that knows a candidate's DOB must reuse THIS function, never
 * re-derive its own age test.
 *
 * Unknown DOB (or unparseable date) returns false — callers fall back to
 * their own class-name inference rather than silently widening who counts
 * as a puppy.
 *
 * Its sibling for the other end of the age range is `isVeteranOnShowDate`
 * in `lib/date-utils.ts` — same contract, same fallback.
 */
export function isPuppyOnShowDate(dob: string | null | undefined, showDate: string): boolean {
  if (!dob) return false;
  const dobDate = new Date(dob);
  const show = new Date(showDate);
  if (Number.isNaN(dobDate.getTime()) || Number.isNaN(show.getTime())) return false;
  const sixMonthsOld = addCalendarMonths(dobDate, 6);
  const twelveMonthsOld = addCalendarMonths(dobDate, 12);
  return show.getTime() >= sixMonthsOld.getTime() && show.getTime() <= twelveMonthsOld.getTime();
}

/** A dog's class placements: {classKey, placement} with 1 = best. */
export type DogPlacements = { key: string; placement: number }[];

export type PlacementIndex = {
  /** dogId → its placements across all classes. */
  placements: Map<string, DogPlacements>;
  /** dogIds that ran in any puppy (not baby-puppy) class. */
  inPuppyClass: Set<string>;
  /** dogIds that ran in any veteran class. */
  inVeteranClass: Set<string>;
  /** dogIds that ran in any BABY puppy class — deliberately disjoint from
   *  `inPuppyClass` (see the className check below), so Best Baby Puppy and
   *  Best Puppy in Show never share a candidate pool. */
  inBabyPuppyClass: Set<string>;
  /** dogIds that WON (1st) a Most Promising class — `isMostPromisingClass`. */
  wonYoungClass: Set<string>;
};

/**
 * Minimal class shape the index needs: a unique `key`, the human `className`
 * (used to infer the puppy / veteran age band), and the placed results.
 * `dogDateOfBirth` is optional per result — when the caller has it, puppy-band
 * membership is decided by AGE (see `buildPlacementIndex`), not class name.
 */
export type IndexClass = {
  key: string;
  className: string;
  results: { dogId: string | null; placement: number | null; dogDateOfBirth?: string | null }[];
};

/**
 * Build the placement index the beaten-rule engine runs on.
 *
 * Puppy-band membership: when a result's `dogDateOfBirth` is known AND
 * `showDate` is given, age on the show's start date is AUTHORITATIVE (RKC
 * "six and not exceeding twelve calendar months" — see `isPuppyOnShowDate`)
 * — regardless of which class the dog actually ran in. This is deliberate: a
 * show's schedule may enter a genuine puppy-age dog under a differently-named
 * class (Scotland 30 Aug 2026 — a 12-month-old ran, and won, "Junior Bitch",
 * not anything named "Puppy"), and the RKC age band decides puppy status, not
 * the class label. DOB missing (or no showDate given) falls back to the
 * previous class-name inference — "puppy" (but not "baby" puppy) → puppy band
 * — never silently widening who counts as a puppy.
 *
 * Veteran-band membership works the SAME way, as of 2026-10-27: age on the
 * show's first day decides it (`isVeteranOnShowDate` — 7 years or more,
 * RKC F(1)27), falling back to the class name when DOB is missing. This is
 * what the 2027 regulation spells out — "a Best Veteran is declared from any
 * Veterans entered in any breed classes" — and what Mandy confirmed happens
 * in the ring on 26 Oct 2026: a 7-year-old running in Open is a veteran, and
 * only another VETERAN beating it puts it out of the running. That second
 * half needs no code: `eligibleCandidates` filters to the band first, so the
 * beaten comparison that follows is veteran-vs-veteran by construction.
 *
 * Baby-puppy stays class-name based and deliberately disjoint from the puppy
 * band.
 */
export function buildPlacementIndex(classes: IndexClass[], showDate?: string): PlacementIndex {
  const placements = new Map<string, DogPlacements>();
  const inPuppyClass = new Set<string>();
  const inVeteranClass = new Set<string>();
  const inBabyPuppyClass = new Set<string>();
  const wonYoungClass = new Set<string>();
  for (const cls of classes) {
    const isYoungClass = isMostPromisingClass(cls.className);
    const n = cls.className.toLowerCase();
    const isBabyPuppy = n.includes('puppy') && n.includes('baby');
    const isPuppyClassName = n.includes('puppy') && !isBabyPuppy;
    const isVeteranClassName = n.includes('veteran');
    for (const r of cls.results) {
      if (!r.dogId) continue;
      const dob = r.dogDateOfBirth ?? null;
      const isPuppy = dob != null && showDate != null
        ? isPuppyOnShowDate(dob, showDate)
        : isPuppyClassName;
      const veteran = dob != null && showDate != null
        ? isVeteranOnShowDate(dob, showDate)
        : isVeteranClassName;
      if (isPuppy) inPuppyClass.add(r.dogId);
      if (veteran) inVeteranClass.add(r.dogId);
      if (isBabyPuppy) inBabyPuppyClass.add(r.dogId);
      if (isYoungClass && r.placement === 1) wonYoungClass.add(r.dogId);
      if (r.placement != null) {
        let arr = placements.get(r.dogId);
        if (!arr) {
          arr = [];
          placements.set(r.dogId, arr);
        }
        arr.push({ key: cls.key, placement: r.placement });
      }
    }
  }
  return { placements, inPuppyClass, inVeteranClass, inBabyPuppyClass, wonYoungClass };
}

/** Reserve awards keep the beaten dogs (the reserve is itself a runner-up), so
 *  they skip the beaten-rule filter. */
export const RESERVE_TYPES: ReadonlySet<AchievementType> = new Set<AchievementType>([
  'reserve_best_dog', 'reserve_best_bitch', 'reserve_dog_cc', 'reserve_bitch_cc',
  'reserve_best_in_show', 'reserve_cc', 'reserve_best_veteran_in_show', 'reserve_best_puppy_in_show',
  'reserve_best_of_breed', 'reserve_best_special_beginner_in_show',
]);

export function isReserveAward(type: AchievementType): boolean {
  return RESERVE_TYPES.has(type);
}

/** True if some OTHER dog in `poolIds` placed above `xId` in a class they both
 *  ran — i.e. `xId` was beaten by an in-category rival. */
export function beatenByRival(
  xId: string,
  poolIds: string[],
  placements: Map<string, DogPlacements>,
): boolean {
  const xp = placements.get(xId) ?? [];
  return poolIds.some((yId) => {
    if (yId === xId) return false;
    const yp = placements.get(yId) ?? [];
    return xp.some((xc) => {
      const yc = yp.find((c) => c.key === xc.key);
      return yc != null && yc.placement < xc.placement;
    });
  });
}

/** An award already recorded at the show — enough to know who holds it. */
export type RecordedAward = { type: string; dogId: string | null };

/**
 * The awards whose winner decides who can be Best Opposite Sex, in order:
 * Best in Show, or — on a show whose top award is Best of Breed — Best of
 * Breed. The first one recorded is the one that counts.
 */
export const OPPOSITE_SEX_ANCHORS: readonly AchievementType[] = ['best_in_show', 'best_of_breed'];

/**
 * The sex Best Opposite Sex must go to, given the awards recorded so far
 * (each with its holder's sex): the other sex to the first recorded
 * OPPOSITE_SEX_ANCHORS winner, or null while none is recorded (either sex
 * may then be offered). The ONE owner of this rule: the pickers
 * (`eligibleCandidates`) and the server (`recordTopAward`) both call it.
 */
export function bestOppositeSexRequiredSex(
  recorded: readonly { type: string; sex: string | null | undefined }[],
): 'dog' | 'bitch' | null {
  for (const anchor of OPPOSITE_SEX_ANCHORS) {
    const sex = recorded.find((r) => r.type === anchor && (r.sex === 'dog' || r.sex === 'bitch'))?.sex;
    if (sex === 'dog') return 'bitch';
    if (sex === 'bitch') return 'dog';
  }
  return null;
}

/**
 * Best Opposite Sex goes to the best exhibit of the OTHER sex to the Best in
 * Show (or Best of Breed) winner (Mandy, 2 Dec 2026). So, once that winner is
 * recorded, the candidates are exactly the Best Dog candidates (winner is a
 * bitch) or the Best Bitch candidates (winner is a dog) — the same sex filter
 * and beaten rule, not a second copy. Before it is recorded, both lists are
 * offered. Beaten is judged within each sex: a bitch beaten only by a dog in
 * a mixed class is still the best of the bitches.
 */
function oppositeSexCandidates<T extends { dogId: string; sex: string | null }>(
  dogs: T[],
  index: PlacementIndex,
  recorded: readonly RecordedAward[],
): T[] {
  const required = bestOppositeSexRequiredSex(
    recorded.map((r) => ({ type: r.type, sex: dogs.find((d) => d.dogId === r.dogId)?.sex })),
  );
  const sexAwards: AchievementType[] =
    required === 'bitch' ? ['best_bitch'] : required === 'dog' ? ['best_dog'] : ['best_dog', 'best_bitch'];
  const eligible = new Set(
    sexAwards.flatMap((type) =>
      eligibleCandidates({ name: type, type, filter: awardFilter(type) }, dogs, index).map((d) => d.dogId),
    ),
  );
  return dogs.filter((d) => eligible.has(d.dogId));
}

/**
 * The dogs eligible to be recorded for `award`, under the RKC beaten rule.
 * `dogs` is the candidate set (each carrying an id + sex); only dogs that
 * actually placed are considered. Filters to the award's sex / puppy / veteran
 * band, then — for non-reserve awards — drops any dog beaten by an in-category
 * rival. (Long-coat awards aren't coat-filtered yet: we don't carry coat on the
 * candidate. Fine for the single-breed shows this serves today.)
 *
 * `recorded` — the awards already recorded at the show. Only Best Opposite
 * Sex reads it (see `oppositeSexCandidates`); every other award ignores it.
 */
export function eligibleCandidates<T extends { dogId: string; sex: string | null }>(
  award: TopAward,
  dogs: T[],
  index: PlacementIndex,
  recorded: readonly RecordedAward[] = [],
): T[] {
  if (award.type === 'best_opposite_sex') return oppositeSexCandidates(dogs, index, recorded);
  let pool = dogs.filter((d) => index.placements.has(d.dogId));
  if (award.filter.sex) pool = pool.filter((d) => d.sex === award.filter.sex);
  if (award.filter.puppy) pool = pool.filter((d) => index.inPuppyClass.has(d.dogId));
  if (award.filter.veteran) pool = pool.filter((d) => index.inVeteranClass.has(d.dogId));
  // Best Baby Puppy is all a baby puppy can win: "There must be no progression
  // to further competition" (RKC F(1) 26.f(c)).
  pool = pool.filter((d) => index.inBabyPuppyClass.has(d.dogId) === award.filter.babyPuppy);
  if (award.filter.youngClassWinner) pool = pool.filter((d) => index.wonYoungClass.has(d.dogId));
  if (isReserveAward(award.type)) return pool;
  const poolIds = pool.map((d) => d.dogId);
  return pool.filter((d) => !beatenByRival(d.dogId, poolIds, index.placements));
}
