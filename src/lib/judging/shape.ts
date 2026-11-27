/**
 * The shape each kind of judge-assignment row must have: which attachment
 * columns it needs, may have, or must leave empty. ONE owner for both halves
 * of the rule — the database CHECK (`kindShapeCheckSql`, used by the Drizzle
 * schema and the startup migration) and the write-time validation in
 * `assignmentValues` — so the two can never disagree.
 */
import { JUDGE_ASSIGNMENT_KINDS, type JudgeAssignmentKind } from './kinds';

/** 'null' = must be empty; 'required' = must be set; 'optional' = either.
 *  'legacy' = must be empty on every new write, but the CHECK lets an old row
 *  keep a value it already has (see junior_handling.breedId below). */
export type ColumnRule = 'null' | 'required' | 'optional' | 'legacy';

export const ATTACHMENT_COLUMNS = {
  breedId: 'breed_id',
  sex: 'sex',
  breedGroupId: 'breed_group_id',
  showClassId: 'show_class_id',
  judgeRoleId: 'judge_role_id',
  showDayId: 'show_day_id',
} as const;
export type AttachmentColumn = keyof typeof ATTACHMENT_COLUMNS;

type Shape = Record<AttachmentColumn, ColumnRule>;

const BREED_LEVEL: Pick<Shape, 'breedGroupId' | 'showClassId' | 'judgeRoleId' | 'showDayId'> = {
  breedGroupId: 'null',
  showClassId: 'null',
  judgeRoleId: 'null',
  // A breed's day lives on show_breeds (Stage 2), never on the row.
  showDayId: 'null',
};

const groupShape: Shape = {
  breedId: 'null', sex: 'null', breedGroupId: 'required', showClassId: 'null',
  // Slice 1: the BIS & Group panel still writes the stock judge_roles row it
  // picked; slice 2 moves the panel onto KIND_META.
  judgeRoleId: 'optional',
  showDayId: 'optional',
};
const showShape: Shape = {
  breedId: 'null', sex: 'null', breedGroupId: 'null', showClassId: 'null',
  judgeRoleId: 'optional', showDayId: 'optional',
};

export const KIND_SHAPE: Record<JudgeAssignmentKind, Shape> = {
  // breed NULL on a single-breed show = the show's breed; sex NULL = both sexes.
  breed: { breedId: 'optional', sex: 'optional', ...BREED_LEVEL },
  referee: { breedId: 'optional', sex: 'null', ...BREED_LEVEL },
  // A Junior Handling row names no breed. The one exception is legacy: the
  // Winter Spectacular shape (breed set, sex NULL, over JH classes that carry
  // the breed) backfills to junior_handling WITHOUT a breed rewrite, so the
  // CHECK keeps tolerating a breed there; new writes never set one.
  junior_handling: { breedId: 'legacy', sex: 'null', ...BREED_LEVEL },
  special_awards_classes: { breedId: 'optional', sex: 'null', ...BREED_LEVEL },
  class: { breedId: 'null', sex: 'null', breedGroupId: 'null', showClassId: 'required', judgeRoleId: 'null', showDayId: 'null' },
  group: groupShape,
  puppy_group: groupShape,
  veteran_group: groupShape,
  special_beginners_group: groupShape,
  breeders_group: groupShape,
  junior_group: groupShape,
  best_in_show: showShape,
  best_puppy_in_show: showShape,
  best_veteran_in_show: showShape,
  best_special_beginner_in_show: showShape,
  breeders_competition: showShape,
  custom: {
    breedId: 'optional', sex: 'optional', breedGroupId: 'optional', showClassId: 'optional',
    judgeRoleId: 'required', showDayId: 'optional',
  },
};

export const KIND_SHAPE_CHECK_NAME = 'judge_assignments_kind_shape_check';
export const KIND_UNIQUE_KEY_NAME = 'judge_assignments_kind_key';
export const LEGACY_UNIQUE_KEY_NAME = 'judge_assignments_show_judge_breed_sex_key';

/** The CHECK's SQL body. A NULL kind passes (CASE yields NULL), which is what
 *  lets the constraint go on NOT VALID before the backfill. */
export function kindShapeCheckSql(): string {
  const whens = JUDGE_ASSIGNMENT_KINDS.map((kind) => {
    const parts: string[] = [];
    for (const [col, rule] of Object.entries(KIND_SHAPE[kind]) as [AttachmentColumn, ColumnRule][]) {
      const c = ATTACHMENT_COLUMNS[col];
      if (rule === 'null') parts.push(`${c} IS NULL`);
      if (rule === 'required') parts.push(`${c} IS NOT NULL`);
    }
    return `WHEN '${kind}' THEN ${parts.length ? parts.join(' AND ') : 'TRUE'}`;
  });
  return [
    `(CASE kind ${whens.join(' ')} END)`,
    `(sex IS NULL OR sex IN ('dog', 'bitch'))`,
    // The legacy flag is written from the kind for one release (rollback).
    `(kind IS NULL OR is_special_awards_classes_judge = (kind = 'special_awards_classes'))`,
  ].join(' AND ');
}
