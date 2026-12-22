import { describe, it, expect } from 'vitest';
import {
  JUDGE_ASSIGNMENT_KINDS,
  KIND_META,
  isBreedRow,
  isJudgingConflict,
  isJuniorHandlingRow,
  isPanelRow,
  isSpecialAwardsClassesRow,
} from '../judging/kinds';
import { assignmentValues, AssignmentShapeError } from '../judging/assignment-values';
import { kindForUnstatedRow, legacyKindFor, type LegacyClassEvidence } from '../judging/legacy-kind';

const SHOW = '00000000-0000-4000-8000-000000000001';
const JUDGE = '00000000-0000-4000-8000-000000000002';
const BREED = '00000000-0000-4000-8000-000000000003';
const GROUP = '00000000-0000-4000-8000-000000000004';
const ROLE = '00000000-0000-4000-8000-000000000005';

describe('judge assignment kinds', () => {
  it('every kind has its meta', () => {
    for (const k of JUDGE_ASSIGNMENT_KINDS) expect(KIND_META[k], k).toBeDefined();
  });

  it('the predicates', () => {
    expect(isSpecialAwardsClassesRow({ kind: 'special_awards_classes' })).toBe(true);
    expect(isJuniorHandlingRow({ kind: 'junior_handling' })).toBe(true);
    expect(isBreedRow({ kind: 'breed' })).toBe(true);
    expect(isPanelRow({ kind: 'best_in_show' })).toBe(true);
    expect(isPanelRow({ kind: 'group' })).toBe(true);
    expect(isPanelRow({ kind: 'custom' })).toBe(true);
    expect(isPanelRow({ kind: 'breed' })).toBe(false);
    expect(isPanelRow({ kind: 'junior_handling' })).toBe(false);
    expect(isJudgingConflict({ kind: 'junior_handling' })).toBe(false);
    expect(isJudgingConflict({ kind: 'special_awards_classes' })).toBe(true);
  });

  // A row the backfill could not decide keeps kind NULL (the column stays
  // nullable until every row is settled). Readers then take it as a breed
  // judge: not Junior Handling, not SAC, not panel, and it conflicts. Before
  // the kind, a no-breed no-sex row read as Junior Handling everywhere.
  it('a row with no kind yet reads as a breed-level judge', () => {
    for (const kind of [null, undefined]) {
      expect(isJuniorHandlingRow({ kind })).toBe(false);
      expect(isSpecialAwardsClassesRow({ kind })).toBe(false);
      expect(isPanelRow({ kind })).toBe(false);
      expect(isBreedRow({ kind })).toBe(false);
      expect(isJudgingConflict({ kind })).toBe(true);
    }
  });
});

describe('assignmentValues — the one builder of insert values', () => {
  it('writes the legacy SAC flag from the kind', () => {
    expect(assignmentValues({ showId: SHOW, judgeId: JUDGE, kind: 'special_awards_classes' }).isSpecialAwardsClassesJudge).toBe(true);
    expect(assignmentValues({ showId: SHOW, judgeId: JUDGE, kind: 'breed', breedId: BREED, sex: 'dog' }).isSpecialAwardsClassesJudge).toBe(false);
  });

  it('refuses a row whose columns do not fit its kind', () => {
    expect(() => assignmentValues({ showId: SHOW, judgeId: JUDGE, kind: 'junior_handling', sex: 'dog' })).toThrow(AssignmentShapeError);
    expect(() => assignmentValues({ showId: SHOW, judgeId: JUDGE, kind: 'junior_handling', breedId: BREED })).toThrow(AssignmentShapeError);
    expect(() => assignmentValues({ showId: SHOW, judgeId: JUDGE, kind: 'special_awards_classes', sex: 'bitch' })).toThrow(AssignmentShapeError);
    expect(() => assignmentValues({ showId: SHOW, judgeId: JUDGE, kind: 'group' })).toThrow(AssignmentShapeError);
    expect(() => assignmentValues({ showId: SHOW, judgeId: JUDGE, kind: 'class' })).toThrow(AssignmentShapeError);
    expect(() => assignmentValues({ showId: SHOW, judgeId: JUDGE, kind: 'custom' })).toThrow(AssignmentShapeError);
    expect(() => assignmentValues({ showId: SHOW, judgeId: JUDGE, kind: 'breed', breedGroupId: GROUP })).toThrow(AssignmentShapeError);
  });

  it('accepts the shapes each kind needs', () => {
    expect(assignmentValues({ showId: SHOW, judgeId: JUDGE, kind: 'group', breedGroupId: GROUP, judgeRoleId: ROLE }).kind).toBe('group');
    expect(assignmentValues({ showId: SHOW, judgeId: JUDGE, kind: 'best_in_show' }).kind).toBe('best_in_show');
    expect(assignmentValues({ showId: SHOW, judgeId: JUDGE, kind: 'custom', judgeRoleId: ROLE }).kind).toBe('custom');
    expect(assignmentValues({ showId: SHOW, judgeId: JUDGE, kind: 'breed' }).breedId).toBeNull();
  });
});

describe('legacyKindFor — the backfill classifier', () => {
  const jh = (breedId: string | null): LegacyClassEvidence =>
    ({ breedId, sex: null, classDefinition: { type: 'junior_handler', name: 'Junior Handling' } });
  const mixed = (breedId: string | null): LegacyClassEvidence =>
    ({ breedId, sex: null, classDefinition: { type: 'age', name: 'Veteran' } });
  const dogClass: LegacyClassEvidence = { breedId: BREED, sex: 'dog', classDefinition: { type: 'age', name: 'Puppy' } };
  const row = (o: Partial<Parameters<typeof legacyKindFor>[0]> = {}) =>
    ({ breedId: null, sex: null, breedGroupId: null, judgeRoleId: null, isSpecialAwardsClassesJudge: false, ...o });

  it('reads the row against the show\'s classes', () => {
    expect(legacyKindFor(row({ isSpecialAwardsClassesJudge: true }), [], null)).toMatchObject({ verdict: 'kind', kind: 'special_awards_classes' });
    expect(legacyKindFor(row({ sex: 'dog' }), [dogClass], null)).toMatchObject({ verdict: 'kind', kind: 'breed' });
    expect(legacyKindFor(row(), [dogClass, jh(null)], null)).toMatchObject({ verdict: 'kind', kind: 'junior_handling' });
    // Winter Spectacular: the JH judge saved WITH the breed, JH classes carry it
    expect(legacyKindFor(row({ breedId: BREED }), [dogClass, jh(BREED)], null)).toMatchObject({ verdict: 'kind', kind: 'junior_handling' });
    expect(legacyKindFor(row(), [mixed(null)], null)).toMatchObject({ verdict: 'kind', kind: 'breed' });
    expect(legacyKindFor(row(), [mixed(null), jh(null)], null)).toMatchObject({ verdict: 'split', kind: 'breed', twinKind: 'junior_handling' });
    expect(legacyKindFor(row(), [dogClass], null)).toMatchObject({ verdict: 'orphan' });
    expect(legacyKindFor(row({ judgeRoleId: ROLE }), [], { name: 'Best in Show Judge' })).toMatchObject({ verdict: 'kind', kind: 'best_in_show' });
  });

  it('a row written today with no kind reads as the readers read it before', () => {
    expect(kindForUnstatedRow({ verdict: 'kind', kind: 'breed' })).toBe('breed');
    expect(kindForUnstatedRow({ verdict: 'split', kind: 'breed', twinKind: 'junior_handling' })).toBe('junior_handling');
    expect(kindForUnstatedRow({ verdict: 'orphan', reason: 'x' })).toBe('junior_handling');
    expect(kindForUnstatedRow({ verdict: 'ambiguous', reason: 'x' })).toBeNull();
  });
});
