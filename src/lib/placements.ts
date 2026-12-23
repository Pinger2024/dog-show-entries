import type { ClassOutcome } from '@/lib/public-dog-history';
import type { ShowScope } from '@/lib/show-scope';
// Placements cap at 5 (VHC) — research across 14 non-GSD single-breed
// championship schedules (Higham Press / Have A Dog Day, Apr 2026) showed
// zero shows carding past VHC. Some shows only card the podium (RKC
// minimum is 3). Nothing in the sample used HC or Commended, so the
// dropdown, prize cards, and catalogue display all cap at 5.
export const KC_PLACEMENTS = [
  { value: 1, label: '1st', shortLabel: '1st' },
  { value: 2, label: '2nd', shortLabel: '2nd' },
  { value: 3, label: '3rd', shortLabel: '3rd' },
  { value: 4, label: 'Reserve', shortLabel: 'Res' },
  { value: 5, label: 'VHC', shortLabel: 'VHC' },
] as const;

/**
 * Single source of truth for achievement type identifiers.
 * This array is the canonical ordering used by:
 *   - `achievementTypeEnum` in src/server/db/schema/enums.ts (pgEnum)
 *   - recordAchievement/removeAchievement z.enum in secretary.ts and steward.ts
 *   - local AchievementType unions in the secretary/steward results pages
 *
 * Add a new award type HERE and it flows to all consumers automatically.
 * Order must match the postgres enum order — to add a new value, append to
 * the end AND run an `ALTER TYPE achievement_type ADD VALUE` migration.
 */
export const ACHIEVEMENT_TYPES = [
  'cc',
  'reserve_cc',
  'best_of_breed',
  'best_in_show',
  'reserve_best_in_show',
  'best_puppy_in_breed',
  'best_puppy_in_show',
  'best_veteran_in_breed',
  // Best Veteran Group/Show progression — new for 2026 per RKC F(1).27
  'best_veteran_in_group',
  'best_veteran_in_show',
  'reserve_best_veteran_in_show',
  'group_placement',
  'class_placement',
  'junior_warrant',
  'stud_book',
  // Championship & breed-specific awards
  'dog_cc',
  'reserve_dog_cc',
  'bitch_cc',
  'reserve_bitch_cc',
  'best_puppy_dog',
  'best_puppy_bitch',
  'best_long_coat_dog',
  'best_long_coat_bitch',
  'best_long_coat_in_show',
  // SV/WUSV regional top awards (Amanda 2026-05-28). Regionals have NO
  // Best of Breed / CCs / BIS — only these four.
  'most_promising_young_dog',
  'most_promising_young_bitch',
  'best_dog',
  'best_bitch',
  // Reserve Best Dog/Bitch — non-CC shows (and some breed clubs like BAGSD)
  // award "Best Dog/Bitch" + a reserve instead of CCs. Appended 2026-06-26.
  'reserve_best_dog',
  'reserve_best_bitch',
  // Long-coat and baby-puppy top awards — configured by South Western GSD
  // club and others but previously had no recordable type, so they printed
  // in the catalogue/judges' book yet could never appear in results
  // (found 2026-07-27 fixing the public results page). Appended at the end
  // per the ordering rule above.
  'best_long_coat_adult',
  'best_long_coat_puppy',
  'best_baby_puppy',
  // Best Opposite Sex — the best exhibit of the other sex to the Best in Show
  // (or Best of Breed) winner. Some breed clubs give it alongside Best
  // Dog/Bitch (Mandy, 2 Dec 2026). Appended per the ordering rule above; the
  // enum value is added by startup-migrations.ts.
  'best_opposite_sex',
  // The group round of a group or all-breed show (lib/award-plan.ts). A
  // placing's 1 to 4 is in the row's details.groupPlace, as group_placement's.
  'best_avnsc',
  'best_avnsc_puppy',
  'best_imported_register',
  'best_imported_register_puppy',
  'puppy_group_placement',
  'reserve_best_puppy_in_show',
  'reserve_best_of_breed',
  'best_special_beginner_in_breed',
  'best_special_beginner_in_show',
  'reserve_best_special_beginner_in_show',
  'veteran_group_placement',
  'special_beginner_group_placement',
] as const;

export type AchievementType = typeof ACHIEVEMENT_TYPES[number];

/**
 * All achievement types that represent a Challenge Certificate.
 * At UK championship shows, CCs are awarded separately to the best dog
 * and best bitch, so the sex-specific variants (`dog_cc`, `bitch_cc`)
 * are what's actually recorded in practice. The generic `cc` exists for
 * data imported from sources that don't distinguish by sex.
 *
 * Any code counting "how many CCs does this dog have?" must filter
 * against this constant, not just `=== 'cc'`.
 */
export const CC_ACHIEVEMENT_TYPES = [
  'cc',
  'dog_cc',
  'bitch_cc',
] as const satisfies readonly AchievementType[];

/**
 * All achievement types that represent a Reserve Challenge Certificate.
 * Same rationale as `CC_ACHIEVEMENT_TYPES`.
 */
export const RCC_ACHIEVEMENT_TYPES = [
  'reserve_cc',
  'reserve_dog_cc',
  'reserve_bitch_cc',
] as const satisfies readonly AchievementType[];

export function isCcType(type: string): boolean {
  return (CC_ACHIEVEMENT_TYPES as readonly string[]).includes(type);
}

export function isRccType(type: string): boolean {
  return (RCC_ACHIEVEMENT_TYPES as readonly string[]).includes(type);
}

export const SPECIAL_AWARDS = [
  'Best of Breed',
  'Best Opposite Sex',
  'Best Puppy in Breed',
  'Best Veteran in Breed',
  'Best in Show',
  'Reserve Best in Show',
  'Best Puppy in Show',
  // Best Veteran Group/Show progression — new for 2026 per RKC F(1).27
  'Best Veteran in Group',
  'Best Veteran in Show',
  'Reserve Best Veteran in Show',
] as const;

/**
 * THE placing order: 1st, 2nd, 3rd… by number, with anything that has no
 * placing (withheld, unplaced, not yet judged, graded but unplaced) after
 * every placing. Two unplaced dogs compare equal, so a stable sort keeps
 * their existing order. Every list of results sorts with this — six places
 * each wrote their own `placement ?? 99 / 100 / 9999` until 25 Sept 2026.
 */
export function comparePlacing(a: number | null | undefined, b: number | null | undefined): number {
  const aPlaced = a != null;
  const bPlaced = b != null;
  if (aPlaced && bPlaced) return a - b;
  if (aPlaced) return -1;
  if (bPlaced) return 1;
  return 0;
}

export function getPlacementLabel(value: number): string {
  return KC_PLACEMENTS.find((p) => p.value === value)?.label ?? `${value}th`;
}

/**
 * How a dog's page names what happened in a class — the one place the words
 * "Absent", "Withheld", "Unplaced" and "Entered" are chosen for it. The
 * outcome itself is decided by `classOutcome` (lib/public-dog-history.ts).
 */
export function classOutcomeLabel(outcome: ClassOutcome, placement: number | null): string {
  switch (outcome) {
    case 'placed':
      return placement != null ? getPlacementLabel(placement) : 'Placed';
    case 'absent':
      return 'Absent';
    case 'withheld':
      return 'Withheld';
    case 'unplaced':
      return 'Unplaced';
    case 'pending':
      return 'Entered';
  }
}

export function getPlacementShortLabel(value: number): string {
  return (
    KC_PLACEMENTS.find((p) => p.value === value)?.shortLabel ?? `${value}th`
  );
}

/**
 * Returns available RKC placements. Kept as a function (vs. a direct
 * export of KC_PLACEMENTS) so call sites don't need to change if the
 * breed/group distinction ever comes back.
 */
export function getPlacementsForScope(
  _showScope: ShowScope
) {
  return KC_PLACEMENTS;
}

export const achievementLabels: Record<string, string> = {
  best_in_show: 'Best in Show',
  reserve_best_in_show: 'Reserve Best in Show',
  best_puppy_in_show: 'Best Puppy in Show',
  best_veteran_in_show: 'Best Veteran in Show',
  reserve_best_veteran_in_show: 'Reserve Best Veteran in Show',
  best_of_breed: 'Best of Breed',
  reserve_best_of_breed: 'Reserve Best of Breed',
  best_opposite_sex: 'Best Opposite Sex',
  best_avnsc: 'Best AVNSC',
  best_avnsc_puppy: 'Best AVNSC Puppy',
  best_imported_register: 'Best Imported Register',
  best_imported_register_puppy: 'Best Imported Register Puppy',
  group_placement: 'Group Placing',
  puppy_group_placement: 'Puppy Group Placing',
  veteran_group_placement: 'Veteran Group Placing',
  special_beginner_group_placement: 'Special Beginner Group Placing',
  best_special_beginner_in_breed: 'Best Special Beginner in Breed',
  best_special_beginner_in_show: 'Best Special Beginner in Show',
  reserve_best_special_beginner_in_show: 'Reserve Best Special Beginner in Show',
  reserve_best_puppy_in_show: 'Reserve Best Puppy in Show',
  best_puppy_in_breed: 'Best Puppy in Breed',
  best_veteran_in_breed: 'Best Veteran in Breed',
  best_veteran_in_group: 'Best Veteran in Group',
  dog_cc: 'Dog CC',
  reserve_dog_cc: 'Reserve Dog CC',
  bitch_cc: 'Bitch CC',
  reserve_bitch_cc: 'Reserve Bitch CC',
  best_puppy_dog: 'Best Puppy Dog',
  best_puppy_bitch: 'Best Puppy Bitch',
  best_long_coat_dog: 'Best Long Coat Dog',
  best_long_coat_bitch: 'Best Long Coat Bitch',
  best_long_coat_in_show: 'Best Long Coat in Show',
  cc: 'CC',
  reserve_cc: 'Reserve CC',
  // SV/WUSV regional top awards
  most_promising_young_dog: 'Most Promising Young Dog',
  most_promising_young_bitch: 'Most Promising Young Bitch',
  best_dog: 'Best Dog',
  best_bitch: 'Best Bitch',
  reserve_best_dog: 'Reserve Best Dog',
  reserve_best_bitch: 'Reserve Best Bitch',
  best_long_coat_adult: 'Best Long Coat Adult',
  best_long_coat_puppy: 'Best Long Coat Puppy',
  best_baby_puppy: 'Best Baby Puppy',
  // On a dog's own record, not given at a show
  class_placement: 'Class Placement',
  junior_warrant: 'Junior Warrant',
  stud_book: 'Stud Book',
};

const GROUP_PLACE = ['1st', '2nd', '3rd', '4th'] as const;

/**
 * An award in words, wherever one is shown: "Best of Breed", "Hound Group 1st".
 * `details` is the stored award's, which holds a group placing's place;
 * `groupName` is the dog's breed group, when the reader needs telling.
 */
export function awardLabel(award: { type: string; details?: unknown }, groupName?: string | null): string {
  const place = GROUP_PLACE[Number((award.details as { groupPlace?: number | null } | null | undefined)?.groupPlace) - 1];
  const name = {
    group_placement: 'Group', puppy_group_placement: 'Puppy Group',
    veteran_group_placement: 'Veteran Group', special_beginner_group_placement: 'Special Beginner Group',
  }[award.type];
  if (name && place) return [groupName, name, place].filter(Boolean).join(' ');
  return achievementLabels[award.type] ?? award.type;
}

/** How much an award means, highest first: orders a dog's honours and picks the one an email leads with. */
export const awardWeight: Record<string, number> = {
  best_in_show: 10,
  reserve_best_in_show: 9,
  best_of_breed: 8,
  cc: 7,
  dog_cc: 7,
  bitch_cc: 7,
  reserve_cc: 6,
  reserve_dog_cc: 6,
  reserve_bitch_cc: 6,
  best_dog: 6,
  best_bitch: 6,
  best_opposite_sex: 6,
  reserve_best_of_breed: 6,
  reserve_best_dog: 5,
  reserve_best_bitch: 5,
  best_puppy_in_show: 5,
  best_veteran_in_show: 5,
  best_avnsc: 5,
  best_imported_register: 5,
  best_puppy_in_breed: 4,
  best_puppy_dog: 4,
  best_puppy_bitch: 4,
  best_veteran_in_breed: 4,
  best_long_coat_in_show: 4,
  reserve_best_puppy_in_show: 4,
  reserve_best_veteran_in_show: 4,
  best_special_beginner_in_show: 4,
  best_veteran_in_group: 4,
  reserve_best_special_beginner_in_show: 3,
  best_special_beginner_in_breed: 3,
  best_avnsc_puppy: 3,
  best_imported_register_puppy: 3,
  best_long_coat_dog: 3,
  best_long_coat_bitch: 3,
  group_placement: 3,
  puppy_group_placement: 3,
  veteran_group_placement: 3,
  special_beginner_group_placement: 3,
  junior_warrant: 2,
  stud_book: 2,
  class_placement: 1,
};

export const placementColors: Record<number, string> = {
  1: 'bg-yellow-100 text-yellow-800 border-yellow-200',
  2: 'bg-gray-100 text-gray-700 border-gray-200',
  3: 'bg-amber-100 text-amber-800 border-amber-200',
  4: 'bg-blue-50 text-blue-700 border-blue-200',
  5: 'bg-purple-50 text-purple-700 border-purple-200',
};
