/**
 * WHAT a judge-assignment row is: one explicit `kind` per row (judge-assignment
 * redesign, slice 1, 27 Nov 2026).
 *
 * Before this, a row with no breed and no sex meant four different things — a
 * Junior Handling judge, a both-sexes breed judge on a single-breed show, a
 * group/BIS panel judge, or (told apart only by a flag) the Special Awards
 * Classes judge — and every reader guessed from the shape. The kind is now
 * said once, when the row is written (`assignmentValues`, the only builder of
 * insert values), and every reader asks the kind through the predicates here.
 *
 * Pure: no db or node imports, so client components may import it.
 */

/** Drives the `judge_assignment_kind` pgEnum (src/server/db/schema/enums.ts),
 *  the same way ACHIEVEMENT_TYPES drives achievement_type. APPEND only: a
 *  Postgres enum cannot drop or reorder values. */
export const JUDGE_ASSIGNMENT_KINDS = [
  'breed',
  'referee',
  'special_awards_classes',
  'junior_handling',
  'class',
  'group',
  'puppy_group',
  'veteran_group',
  'special_beginners_group',
  'breeders_group',
  'junior_group',
  'best_in_show',
  'best_puppy_in_show',
  'best_veteran_in_show',
  'best_special_beginner_in_show',
  'breeders_competition',
  'custom',
] as const;

export type JudgeAssignmentKind = (typeof JUDGE_ASSIGNMENT_KINDS)[number];

/** Where a kind sits in the show: judged within a breed (or a class), at a
 *  group, at show level, or a club's own role (judge_roles, is_custom). */
export type KindLevel = 'breed' | 'group' | 'show' | 'custom';

export interface KindMeta {
  /** How the role is named to a secretary. */
  label: string;
  /** The short form printed in tight places (the schedule's BIS & Group
   *  panel: "BIS", "Puppy Group") — the stock judge_roles.shortLabel. */
  shortLabel: string;
  level: KindLevel;
  sortOrder: number;
  /** The RKC-stock judge_roles.name this kind replaces (scripts/seed-judge-roles.ts),
   *  if there is one — the legacy backfill and the panel's assign path map a
   *  role row to its kind through this. */
  stockRoleName: string | null;
}

/** Total over the kinds: a new kind with no entry fails the type-check (the
 *  AWARD_HOLDER_SCOPE pattern in lib/top-awards.ts). */
export const KIND_META: Record<JudgeAssignmentKind, KindMeta> = {
  breed: { label: 'Breed classes', shortLabel: 'Breed', level: 'breed', sortOrder: 10, stockRoleName: null },
  referee: { label: 'Referee', shortLabel: 'Referee', level: 'breed', sortOrder: 20, stockRoleName: null },
  special_awards_classes: {
    label: 'Special Awards Classes', shortLabel: 'Special Awards', level: 'breed', sortOrder: 30, stockRoleName: null,
  },
  junior_handling: {
    label: 'Junior Handling', shortLabel: 'Junior Handling', level: 'breed', sortOrder: 40, stockRoleName: null,
  },
  class: { label: 'Class judge', shortLabel: 'Class', level: 'breed', sortOrder: 50, stockRoleName: null },
  group: { label: 'Group', shortLabel: 'Group', level: 'group', sortOrder: 110, stockRoleName: 'Group Judge' },
  puppy_group: {
    label: 'Puppy Group', shortLabel: 'Puppy Group', level: 'group', sortOrder: 120, stockRoleName: 'Puppy Group Judge',
  },
  veteran_group: {
    label: 'Veteran Group', shortLabel: 'Veteran Group', level: 'group', sortOrder: 130, stockRoleName: 'Veteran Group Judge',
  },
  special_beginners_group: {
    label: 'Special Beginners Group', shortLabel: 'SB Group', level: 'group', sortOrder: 140,
    stockRoleName: 'Special Beginners Group Judge',
  },
  breeders_group: {
    label: 'Breeders Group', shortLabel: 'Breeders Group', level: 'group', sortOrder: 150, stockRoleName: 'Breeders Group Judge',
  },
  junior_group: {
    label: 'Junior Group', shortLabel: 'Junior Group', level: 'group', sortOrder: 160, stockRoleName: 'Junior Group Judge',
  },
  best_in_show: { label: 'Best in Show', shortLabel: 'BIS', level: 'show', sortOrder: 210, stockRoleName: 'Best in Show Judge' },
  best_puppy_in_show: {
    label: 'Best Puppy in Show', shortLabel: 'BPIS', level: 'show', sortOrder: 220, stockRoleName: 'Best Puppy in Show Judge',
  },
  best_veteran_in_show: {
    label: 'Best Veteran in Show', shortLabel: 'BVIS', level: 'show', sortOrder: 230, stockRoleName: 'Best Veteran in Show Judge',
  },
  best_special_beginner_in_show: {
    label: 'Best Special Beginner in Show', shortLabel: 'BSBIS', level: 'show', sortOrder: 240, stockRoleName: null,
  },
  breeders_competition: {
    label: 'Breeders Competition', shortLabel: 'Breeders', level: 'show', sortOrder: 250, stockRoleName: null,
  },
  custom: { label: 'Other role', shortLabel: 'Other', level: 'custom', sortOrder: 900, stockRoleName: null },
};

/** The group-level kinds: a row of one of these names its breed group. */
export const GROUP_KINDS = JUDGE_ASSIGNMENT_KINDS.filter((k) => KIND_META[k].level === 'group');
/** The show-level kinds (BIS and the other finals, Breeders Competition). */
export const SHOW_KINDS = JUDGE_ASSIGNMENT_KINDS.filter((k) => KIND_META[k].level === 'show');

export function isJudgeAssignmentKind(value: unknown): value is JudgeAssignmentKind {
  return typeof value === 'string' && (JUDGE_ASSIGNMENT_KINDS as readonly string[]).includes(value);
}

/** The stock kind a judge_roles row stands for, by its name; null for a
 *  custom or unknown role. */
export function kindForStockRoleName(name: string | null | undefined): JudgeAssignmentKind | null {
  if (!name) return null;
  const n = name.trim().toLowerCase();
  return JUDGE_ASSIGNMENT_KINDS.find((k) => KIND_META[k].stockRoleName?.toLowerCase() === n) ?? null;
}

// ── Predicates: the ONLY way a reader asks what a row is ───────────────────

/** Anything carrying a kind — a row from the DB, or a public payload of one. */
export type HasKind = { kind?: JudgeAssignmentKind | string | null };

/** The lunchtime Special Awards Classes judge. */
export function isSpecialAwardsClassesRow(row: HasKind): boolean {
  return row.kind === 'special_awards_classes';
}

/** The Junior Handling judge — assesses the handler, not the dog. */
export function isJuniorHandlingRow(row: HasKind): boolean {
  return row.kind === 'junior_handling';
}

/** A group, show-level or custom role: the BIS & Group panel, not a breed's
 *  judging. (Was "has a judge_role_id".) */
export function isPanelRow(row: HasKind): boolean {
  if (!isJudgeAssignmentKind(row.kind)) return false;
  return KIND_META[row.kind].level !== 'breed';
}

/** Judging the breed's own classes, by sex or both. */
export function isBreedRow(row: HasKind): boolean {
  return row.kind === 'breed';
}

/** The referee of a breed judged by sex: decides between the dog and bitch
 *  judges, and judges no class of their own. */
export function isRefereeRow(row: HasKind): boolean {
  return row.kind === 'referee';
}

/** The judge of one named class (stakes, handling, Any Variety). */
export function isClassRow(row: HasKind): boolean {
  return row.kind === 'class';
}

/** RKC: a judge may not exhibit in what they judge — except Junior Handling,
 *  which judges the handler (Mandy, 1 Jun 2026). Also decides who gets the
 *  critique link (everyone but a Junior Handling judge, Mandy 7 Oct 2026). */
export function isJudgingConflict(row: HasKind): boolean {
  return !isJuniorHandlingRow(row);
}
