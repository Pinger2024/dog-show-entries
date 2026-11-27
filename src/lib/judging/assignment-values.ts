/**
 * `assignmentValues(input)` — the ONLY builder of values inserted into
 * judge_assignments. Every write path (the add-judge wizard, assignJudge,
 * bulkAssignJudge, the BIS & Group panel, the test-data generator, the test
 * factory and fixture loader, the startup backfill) goes through it; a guard
 * test fails the suite if an insert does not.
 *
 * It takes the kind as the caller states it, checks the row's shape against
 * KIND_SHAPE (the same rule the database CHECK enforces), and writes the legacy
 * `is_special_awards_classes_judge` flag FROM the kind — kept for one release
 * so a rollback still reads correctly, then dropped.
 */
import { z } from 'zod';
import { JUDGE_ASSIGNMENT_KINDS, type JudgeAssignmentKind } from './kinds';
import { ATTACHMENT_COLUMNS, KIND_SHAPE, type AttachmentColumn } from './shape';

export interface AssignmentInput {
  showId: string;
  judgeId: string;
  kind: JudgeAssignmentKind;
  breedId?: string | null;
  sex?: 'dog' | 'bitch' | null;
  breedGroupId?: string | null;
  showClassId?: string | null;
  judgeRoleId?: string | null;
  showDayId?: string | null;
  ringId?: string | null;
  subjectToRkcApproval?: boolean;
}

/** What assignmentValues returns: exactly the judge_assignments insert columns
 *  it owns (structurally a judgeAssignments.$inferInsert). */
export interface AssignmentInsertValues {
  showId: string;
  judgeId: string;
  kind: JudgeAssignmentKind;
  breedId: string | null;
  sex: 'dog' | 'bitch' | null;
  breedGroupId: string | null;
  showClassId: string | null;
  judgeRoleId: string | null;
  showDayId: string | null;
  ringId: string | null;
  isSpecialAwardsClassesJudge: boolean;
  subjectToRkcApproval?: boolean;
}

const uuid = z.string().uuid();
const baseSchema = z.object({
  showId: uuid,
  judgeId: uuid,
  kind: z.enum(JUDGE_ASSIGNMENT_KINDS),
  breedId: uuid.nullable().optional(),
  sex: z.enum(['dog', 'bitch']).nullable().optional(),
  breedGroupId: uuid.nullable().optional(),
  showClassId: uuid.nullable().optional(),
  judgeRoleId: uuid.nullable().optional(),
  showDayId: uuid.nullable().optional(),
  ringId: uuid.nullable().optional(),
  subjectToRkcApproval: z.boolean().optional(),
});

/** Thrown for a row whose shape does not fit its kind. The message names the
 *  kind and the column, so a tRPC caller sees what was wrong. */
export class AssignmentShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssignmentShapeError';
  }
}

export interface AssignmentValuesOptions {
  /** Only for rows that already exist in the old shape — the startup
   *  backfill's SPLIT twin and the golden fixture loader: lets a column whose
   *  rule is 'legacy' keep the value the row already had. */
  keepLegacyColumns?: boolean;
}

export function assignmentValues(input: AssignmentInput, options: AssignmentValuesOptions = {}): AssignmentInsertValues {
  const parsed = baseSchema.safeParse(input);
  if (!parsed.success) {
    throw new AssignmentShapeError(`Judge assignment is not valid: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
  }
  const v = parsed.data;
  const shape = KIND_SHAPE[v.kind];
  for (const col of Object.keys(ATTACHMENT_COLUMNS) as AttachmentColumn[]) {
    const rule = shape[col];
    const value = v[col] ?? null;
    const mustBeEmpty = rule === 'null' || (rule === 'legacy' && !options.keepLegacyColumns);
    if (mustBeEmpty && value !== null) {
      throw new AssignmentShapeError(`A ${v.kind} judge assignment cannot have ${col} set`);
    }
    if (rule === 'required' && value === null) {
      throw new AssignmentShapeError(`A ${v.kind} judge assignment needs ${col}`);
    }
  }
  return {
    showId: v.showId,
    judgeId: v.judgeId,
    kind: v.kind,
    breedId: v.breedId ?? null,
    sex: v.sex ?? null,
    breedGroupId: v.breedGroupId ?? null,
    showClassId: v.showClassId ?? null,
    judgeRoleId: v.judgeRoleId ?? null,
    showDayId: v.showDayId ?? null,
    ringId: v.ringId ?? null,
    isSpecialAwardsClassesJudge: v.kind === 'special_awards_classes',
    ...(v.subjectToRkcApproval !== undefined ? { subjectToRkcApproval: v.subjectToRkcApproval } : {}),
  };
}
