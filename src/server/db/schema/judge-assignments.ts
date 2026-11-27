import { boolean, check, index, pgTable, text, timestamp, unique, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import { judgeAssignmentKindEnum } from './enums';
import { showClasses } from './show-classes';
import { KIND_SHAPE_CHECK_NAME, KIND_UNIQUE_KEY_NAME, kindShapeCheckSql } from '@/lib/judging/shape';
import { shows } from './shows';
import { judges } from './judges';
import { breeds } from './breeds';
import { breedGroups } from './breed-groups';
import { rings } from './rings';
import { judgeRoles } from './judge-roles';

/** The columns of the one-row-per-role key, in order — shared by the key and
 *  by every `onConflictDoNothing` that targets it. */
function keyColumns<T extends {
  showId: AnyPgColumn; judgeId: AnyPgColumn; kind: AnyPgColumn; breedId: AnyPgColumn; sex: AnyPgColumn;
  breedGroupId: AnyPgColumn; showClassId: AnyPgColumn; judgeRoleId: AnyPgColumn; showDayId: AnyPgColumn;
}>(t: T) {
  return [t.showId, t.judgeId, t.kind, t.breedId, t.sex, t.breedGroupId, t.showClassId, t.judgeRoleId, t.showDayId] as const;
}

export const judgeAssignments = pgTable(
  'judge_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    showId: uuid('show_id')
      .notNull()
      .references(() => shows.id, { onDelete: 'cascade' }),
    judgeId: uuid('judge_id')
      .notNull()
      .references(() => judges.id),
    /** WHAT this row is (src/lib/judging/kinds.ts). Said once, at write time,
     *  by assignmentValues — every reader asks the kind, never the shape. The
     *  allowed shape per kind is the CHECK below (src/lib/judging/shape.ts). */
    kind: judgeAssignmentKindEnum('kind').notNull(),
    /** kind='class' only: the one class this judge judges (stakes, handling,
     *  AV, AVIBR). */
    showClassId: uuid('show_class_id').references(() => showClasses.id, { onDelete: 'cascade' }),
    /** Stage 2 (show_days) adds the FK. NULL = the only/first day. Only group,
     *  show-level and custom rows may carry one; a breed's day lives on
     *  show_breeds. */
    showDayId: uuid('show_day_id'),
    breedId: uuid('breed_id').references(() => breeds.id),
    /** Multi-breed group-level assignments (Hound Group Judge, etc.) — null
     *  for breed-level (single-breed shows + per-breed assignments at multi-
     *  breed shows). Mutually exclusive with breedId in practice but not
     *  schema-enforced; the renderer treats whichever is set. */
    breedGroupId: uuid('breed_group_id').references(() => breedGroups.id),
    /** What role this judge fills at this assignment level — Group Judge,
     *  Puppy Group Judge, BIS Judge, etc. Null for breed-level assignments
     *  on multi-breed shows (the breed defines what the judge is doing). */
    judgeRoleId: uuid('judge_role_id').references(() => judgeRoles.id),
    ringId: uuid('ring_id').references(() => rings.id),
    sex: text('sex'), // null = both, 'dog' = dogs only, 'bitch' = bitches only
    /** LEGACY, kept for one release so a rollback still reads correctly:
     *  written FROM kind (= kind 'special_awards_classes') by assignmentValues,
     *  and the CHECK holds the two in step. Read the kind, never this — a
     *  guard test fails any read outside src/lib/judging. Then dropped.
     *
     *  Marks this assignment as the "Special Awards Classes" judge — the
     *  up-and-coming judge given the lunchtime SAC classes. When true,
     *  breedId/sex are ignored on the schedule, and the line renders as
     *  "Judge: <name> - special awards classes" per Amanda's spec (2026-05-14).
     *  This judge covers any showClasses whose class definition name starts
     *  with "Special Award Class". */
    isSpecialAwardsClassesJudge: boolean('is_special_awards_classes_judge').notNull().default(false),
    /** When true, the schedule appends "(subject to RKC approval)" after
     *  the judge's name. Used when a club has nominated a judge but the
     *  RKC hasn't confirmed yet — e.g. South Western GSD 55th 2026
     *  (Amanda 2026-05-24). Catalogue and other documents are unaffected
     *  per Amanda's scope. */
    subjectToRkcApproval: boolean('subject_to_rkc_approval').notNull().default(false),
    // Results approval fields
    approvalToken: uuid('approval_token'),
    approvalStatus: text('approval_status'), // null | 'pending' | 'approved' | 'declined'
    approvalSentAt: timestamp('approval_sent_at', { withTimezone: true }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvalNote: text('approval_note'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('judge_assignments_show_id_idx').on(table.showId),
    index('judge_assignments_judge_id_idx').on(table.judgeId),
    index('judge_assignments_approval_token_idx').on(table.approvalToken),
    // One row per role: one person holding several roles has several rows.
    // Replaced judge_assignments_show_judge_breed_sex_key (27 Nov 2026), under
    // which a Junior Handling row and a both-sexes breed row (both breed NULL,
    // sex NULL) were the same row.
    unique(KIND_UNIQUE_KEY_NAME).on(...keyColumns(table)).nullsNotDistinct(),
    check(KIND_SHAPE_CHECK_NAME, sql.raw(kindShapeCheckSql())),
  ]
);

export const JUDGE_ASSIGNMENT_KEY_COLUMNS = [...keyColumns(judgeAssignments)];

export const judgeAssignmentsRelations = relations(
  judgeAssignments,
  ({ one }) => ({
    show: one(shows, {
      fields: [judgeAssignments.showId],
      references: [shows.id],
    }),
    judge: one(judges, {
      fields: [judgeAssignments.judgeId],
      references: [judges.id],
    }),
    breed: one(breeds, {
      fields: [judgeAssignments.breedId],
      references: [breeds.id],
    }),
    breedGroup: one(breedGroups, {
      fields: [judgeAssignments.breedGroupId],
      references: [breedGroups.id],
    }),
    judgeRole: one(judgeRoles, {
      fields: [judgeAssignments.judgeRoleId],
      references: [judgeRoles.id],
    }),
    showClass: one(showClasses, {
      fields: [judgeAssignments.showClassId],
      references: [showClasses.id],
    }),
    ring: one(rings, {
      fields: [judgeAssignments.ringId],
      references: [rings.id],
    }),
  })
);
