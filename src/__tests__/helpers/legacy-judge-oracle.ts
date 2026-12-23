/**
 * TEST-ONLY ORACLE: the judge readers as they were before slice 2 of the
 * judge-assignment redesign (27 Nov 2026), copied verbatim from
 * feat-multibreed-stage1 (a0652f7e):
 *   - resolveJudgeForClass      (src/lib/judge-resolution.ts)
 *   - aggregateJudgeAssignments + buildScheduleJudges (src/lib/schedule-judges.ts)
 *   - computeJudgeCoverage's requirements and matching (server/services/judge-coverage.ts)
 *
 * The differential tests (src/__tests__/judging-differential.test.ts and the
 * fixture half in golden/) run these beside the new owners in src/lib/judging
 * and name every input where they disagree. Never import this from app code.
 */
import { isSpecialAwardClass } from '@/lib/class-labels';
import { isJuniorHandlingRow, isPanelRow, isSpecialAwardsClassesRow, type JudgeAssignmentKind } from '@/lib/judging/kinds';
import { judgeDisplayName } from '@/lib/judging/display-name';
import type { ScheduleJudge } from '@/components/schedule/shared/types';

// ── resolveJudgeForClass ────────────────────────────────────────────────────

export type LegacyJudgeAssignmentInput = {
  judge?: { id?: string | null; name?: string | null } | null;
  breedId?: string | null;
  sex?: string | null;
  ring?: { number?: number | null } | null;
  kind: JudgeAssignmentKind;
};

export type LegacyJudgeForClassInput = {
  id: string;
  classNumber?: number | null;
  breedId?: string | null;
  sex?: string | null;
  classDefinition?: { type?: string | null; name?: string | null } | null;
};

export type LegacyJudgeRef = { id: string; name: string; ring: number | null };

export function legacyResolveJudgeForClass(
  judgeAssignments: LegacyJudgeAssignmentInput[],
): (sc: LegacyJudgeForClassInput) => LegacyJudgeRef | null {
  let jhJudge: LegacyJudgeRef | null = null;
  let sacJudge: LegacyJudgeRef | null = null;
  const judgeBySex = new Map<string, LegacyJudgeRef>();
  const judgeByBreed = new Map<string, LegacyJudgeRef>();
  const judgeByBreedAndSex = new Map<string, LegacyJudgeRef>();
  let breedFallback: LegacyJudgeRef | null = null;
  for (const ja of judgeAssignments) {
    if (!ja.judge?.id || !ja.judge?.name) continue;
    const ref: LegacyJudgeRef = { id: ja.judge.id, name: ja.judge.name, ring: ja.ring?.number ?? null };
    if (isPanelRow(ja)) continue;
    if (isSpecialAwardsClassesRow(ja)) {
      sacJudge = ref;
      continue;
    }
    if (isJuniorHandlingRow(ja)) {
      jhJudge = ref;
      continue;
    }
    if (ja.breedId && ja.sex) judgeByBreedAndSex.set(`${ja.breedId}|${ja.sex}`, ref);
    if (ja.breedId) judgeByBreed.set(ja.breedId, ref);
    if (ja.sex) judgeBySex.set(ja.sex, ref);
    breedFallback ??= ref;
  }
  return (sc: LegacyJudgeForClassInput): LegacyJudgeRef | null => {
    if (sc.classDefinition?.type === 'junior_handler') return jhJudge;
    if (isSpecialAwardClass(sc)) return sacJudge;
    if (sc.breedId && sc.sex) {
      const exact = judgeByBreedAndSex.get(`${sc.breedId}|${sc.sex}`);
      if (exact) return exact;
    }
    if (sc.breedId && judgeByBreed.has(sc.breedId)) return judgeByBreed.get(sc.breedId)!;
    if (sc.sex && judgeBySex.has(sc.sex)) return judgeBySex.get(sc.sex)!;
    return (sc.breedId ? judgeByBreed.get(sc.breedId) ?? null : null) ?? breedFallback;
  };
}

// ── aggregateJudgeAssignments + buildScheduleJudges ─────────────────────────

export interface LegacyJudgeAggregate {
  name: string;
  affix: string | null;
  breeds: Set<string>;
  breedIds: Set<string>;
  sexes: Set<string>;
  hasNullSexAssignment: boolean;
  hasJhAssignment: boolean;
  subjectToRkcApproval: boolean;
}

export interface LegacyJudgeRoleContext {
  hasJuniorHandlerClasses: boolean;
  juniorClassBreedIds?: ReadonlySet<string>;
  breedClassBreedIds?: ReadonlySet<string>;
}

export interface LegacyJudgeAssignmentRow {
  judge?: { id?: string | null; name?: string | null; kennelClubAffix?: string | null } | null;
  breed?: { id?: string | null; name?: string | null } | null;
  sex?: string | null;
  kind: JudgeAssignmentKind;
  subjectToRkcApproval?: boolean | null;
}

export function legacyAggregateJudgeAssignments(rows: Iterable<LegacyJudgeAssignmentRow>): {
  entries: Map<string, LegacyJudgeAggregate>;
  specialAwardsJudges: Array<{ name: string; affix: string | null; subjectToRkcApproval: boolean }>;
} {
  const entries = new Map<string, LegacyJudgeAggregate>();
  const specialAwardsJudges: Array<{ name: string; affix: string | null; subjectToRkcApproval: boolean }> = [];
  for (const ja of rows) {
    if (!ja.judge?.id || !ja.judge?.name) continue;
    const subjectToRkcApproval = ja.subjectToRkcApproval === true;
    if (isSpecialAwardsClassesRow(ja)) {
      specialAwardsJudges.push({ name: ja.judge.name, affix: ja.judge.kennelClubAffix ?? null, subjectToRkcApproval });
      continue;
    }
    if (isPanelRow(ja)) continue;
    const key = ja.judge.id;
    const isJhAssignment = isJuniorHandlingRow(ja);
    const existing = entries.get(key);
    if (existing) {
      if (ja.breed?.name) existing.breeds.add(ja.breed.name);
      if (ja.breed?.id) existing.breedIds.add(ja.breed.id);
      if (ja.sex) existing.sexes.add(ja.sex);
      else existing.hasNullSexAssignment = true;
      if (isJhAssignment) existing.hasJhAssignment = true;
      if (subjectToRkcApproval) existing.subjectToRkcApproval = true;
    } else {
      entries.set(key, {
        name: ja.judge.name,
        affix: ja.judge.kennelClubAffix ?? null,
        breeds: new Set(ja.breed?.name ? [ja.breed.name] : []),
        breedIds: new Set(ja.breed?.id ? [ja.breed.id] : []),
        sexes: new Set(ja.sex ? [ja.sex] : []),
        hasNullSexAssignment: !ja.sex,
        hasJhAssignment: isJhAssignment,
        subjectToRkcApproval,
      });
    }
  }
  return { entries, specialAwardsJudges };
}

export function legacyBuildScheduleJudges(
  judgeEntries: Iterable<LegacyJudgeAggregate>,
  specialAwardsJudges: Array<{ name: string; affix?: string | null; subjectToRkcApproval: boolean }>,
  context: LegacyJudgeRoleContext,
): ScheduleJudge[] {
  const entries = [...judgeEntries];
  const { hasJuniorHandlerClasses } = context;
  const isJuniorOnly = (j: LegacyJudgeAggregate): boolean => {
    const onlyJhBreeds =
      j.breedIds.size > 0 &&
      [...j.breedIds].every(
        (id) => context.juniorClassBreedIds?.has(id) === true && context.breedClassBreedIds?.has(id) !== true,
      );
    const nullSexInJhShow = hasJuniorHandlerClasses && j.hasNullSexAssignment && j.sexes.size === 0;
    return onlyJhBreeds || nullSexInJhShow;
  };
  const breedJudges: ScheduleJudge[] = [];
  const jhJudges: ScheduleJudge[] = [];
  for (const j of entries) {
    const jhOnly = isJuniorOnly(j);
    const role = jhOnly
      ? 'Junior Handling'
      : j.sexes.has('dog') && j.sexes.has('bitch')
        ? 'Dogs & Bitches'
        : j.sexes.has('dog')
          ? 'Dogs'
          : j.sexes.has('bitch')
            ? 'Bitches'
            : null;
    const namePart = judgeDisplayName(j);
    const judge: ScheduleJudge = {
      name: j.name,
      affix: j.affix,
      breeds: Array.from(j.breeds),
      sex: j.sexes.size === 1 ? (Array.from(j.sexes)[0] as 'dog' | 'bitch') : null,
      role: role ?? undefined,
      displayLabel: role ? `${role} — ${namePart}` : namePart,
    };
    (jhOnly ? jhJudges : breedJudges).push(judge);
  }
  const byName = (a: ScheduleJudge, b: ScheduleJudge) => a.name.localeCompare(b.name);
  const judges: ScheduleJudge[] = breedJudges.sort(byName);
  for (const sac of specialAwardsJudges) {
    judges.push({
      name: sac.name,
      affix: sac.affix ?? null,
      breeds: [],
      sex: null,
      role: 'Special Awards Classes',
      displayLabel: `Special Awards Classes — ${judgeDisplayName(sac)}`,
    });
  }
  judges.push(...jhJudges.sort(byName));
  if (hasJuniorHandlerClasses) {
    const alreadyJh = new Set(judges.filter((j) => j.role === 'Junior Handling').map((j) => j.name));
    for (const j of entries) {
      if (!j.hasJhAssignment || alreadyJh.has(j.name)) continue;
      judges.push({
        name: j.name,
        affix: j.affix,
        breeds: [],
        sex: null,
        role: 'Junior Handling',
        displayLabel: `Junior Handling — ${judgeDisplayName(j)}`,
      });
    }
  }
  return judges;
}

/** The old catalogue/golden call: aggregate, then build with the show's
 *  class context exactly as catalogue-snapshot.ts did. */
export function legacyScheduleJudges(
  rows: LegacyJudgeAssignmentRow[],
  classes: Array<{ breedId?: string | null; classDefinition?: { type?: string | null } | null }>,
): ScheduleJudge[] {
  const { entries, specialAwardsJudges } = legacyAggregateJudgeAssignments(rows);
  return legacyBuildScheduleJudges(entries.values(), specialAwardsJudges, {
    hasJuniorHandlerClasses: classes.some((sc) => sc.classDefinition?.type === 'junior_handler'),
    juniorClassBreedIds: new Set(
      classes.filter((sc) => sc.breedId && sc.classDefinition?.type === 'junior_handler').map((sc) => sc.breedId!),
    ),
    breedClassBreedIds: new Set(
      classes.filter((sc) => sc.breedId && sc.classDefinition?.type !== 'junior_handler').map((sc) => sc.breedId!),
    ),
  });
}

// ── computeJudgeCoverage (requirements + matching, without the DB) ──────────

export interface LegacyCoverageClass {
  breedId: string | null;
  sex: string | null;
  breed?: { name: string } | null;
  classDefinition?: { type?: string | null; name?: string | null } | null;
}

export interface LegacyCoverageRow {
  id: string;
  judgeId: string;
  judge: { name: string };
  breedId: string | null;
  sex: string | null;
  kind: JudgeAssignmentKind;
}

export function legacyCoverage(showScope: string | null, classes: LegacyCoverageClass[], assignments: LegacyCoverageRow[]) {
  const requirementsMap = new Map<string, {
    breedId: string | null; breedName: string | null; label: string; sex: string | null; classCount: number; isSpecialAwards: boolean;
  }>();
  for (const sc of classes) {
    const sac = isSpecialAwardClass(sc);
    const key = sac ? `sac:${sc.breedId ?? 'all'}` : `${sc.breedId ?? 'all'}:${sc.sex ?? 'both'}`;
    const existing = requirementsMap.get(key);
    if (existing) {
      existing.classCount++;
    } else {
      const isJuniorHandling = sc.classDefinition?.type === 'junior_handler';
      const label = sac
        ? (sc.breed?.name ? `${sc.breed.name} — Special Awards Classes` : 'Special Awards Classes')
        : (sc.breed?.name
            ?? (isJuniorHandling ? 'Junior Handling'
              : showScope === 'single_breed' ? 'Breed Classes' : 'All Breeds'));
      requirementsMap.set(key, {
        breedId: sc.breedId, breedName: sc.breed?.name ?? null, label, sex: sac ? null : sc.sex, classCount: 1, isSpecialAwards: sac,
      });
    }
  }
  const coverage = Array.from(requirementsMap.values()).map((req) => {
    const lanedAssignments = req.isSpecialAwards
      ? assignments.filter((a) => isSpecialAwardsClassesRow(a))
      : assignments.filter((a) => !isSpecialAwardsClassesRow(a));
    const matching = lanedAssignments.filter((a) => {
      const breedMatch = req.breedId ? a.breedId === req.breedId || a.breedId === null : a.breedId === null;
      const sexMatch = req.sex === null ? a.sex === null : (a.sex === null || a.sex === req.sex);
      return breedMatch && sexMatch;
    });
    const exact = matching.filter(
      (a) => a.sex === req.sex && (req.breedId ? a.breedId === req.breedId : a.breedId === null),
    );
    const best = exact.length > 0 ? exact : matching;
    const seen = new Set<string>();
    const judges: { judgeId: string; judgeName: string; assignmentId: string }[] = [];
    for (const a of best) {
      if (!seen.has(a.judgeId)) {
        seen.add(a.judgeId);
        judges.push({ judgeId: a.judgeId, judgeName: a.judge.name, assignmentId: a.id });
      }
    }
    return { ...req, covered: judges.length > 0, judges };
  });
  return coverage;
}

// ── the Add Judge wizard's boxes (src/components/judges/add-judge-wizard.tsx) ─

type LegacyWizardKind = Extract<JudgeAssignmentKind, 'breed' | 'junior_handling' | 'special_awards_classes'>;
const legacyComboKey = (kind: LegacyWizardKind, breedId: string | null, sex: string | null) =>
  `${kind}:${breedId ?? 'all'}:${sex ?? 'both'}`;

export interface LegacyWizardClass {
  sex: string | null;
  breed?: { id: string; name: string } | null;
  classDefinition?: { type?: string | null; name?: string | null } | null;
}

/** showBreedSexCombos, verbatim. */
export function legacyWizardCombos(showClasses: LegacyWizardClass[]) {
  const combos = new Map<string, { kind: LegacyWizardKind; breedId: string | null; breedName: string | null; sex: string | null; isJuniorHandling: boolean; isSpecialAwardsClasses: boolean }>();
  let hasSpecialAwardsClasses = false;
  for (const sc of showClasses) {
    const isJH = sc.classDefinition?.type === 'junior_handler';
    if (sc.classDefinition?.name?.startsWith('Special Award Class')) {
      hasSpecialAwardsClasses = true;
    }
    const kind: LegacyWizardKind = isJH ? 'junior_handling' : 'breed';
    const breedId = isJH ? null : (sc.breed?.id ?? null);
    const key = legacyComboKey(kind, breedId, sc.sex);
    if (!combos.has(key)) {
      combos.set(key, {
        kind,
        breedId,
        breedName: isJH ? 'Junior Handling' : (sc.breed?.name ?? null),
        sex: sc.sex,
        isJuniorHandling: isJH,
        isSpecialAwardsClasses: false,
      });
    }
  }
  const arr = Array.from(combos.values());
  if (hasSpecialAwardsClasses) {
    arr.push({
      kind: 'special_awards_classes',
      breedId: null,
      breedName: 'Special Awards Classes',
      sex: null,
      isJuniorHandling: false,
      isSpecialAwardsClasses: true,
    });
  }
  return arr;
}

/** goToAssign's assignedMap + prefill, verbatim. */
export function legacyWizardBoxes(
  showClasses: LegacyWizardClass[],
  existingAssignments: { kind: JudgeAssignmentKind; breedId: string | null; sex: string | null; judge: { name: string } }[],
  prefill: { breedId?: string | null; sex?: string | null; specialAwards?: boolean },
) {
  const assignedMap = new Map<string, string>();
  for (const a of existingAssignments) {
    if (isSpecialAwardsClassesRow(a)) {
      assignedMap.set(legacyComboKey('special_awards_classes', null, null), a.judge.name);
    } else if (isJuniorHandlingRow(a)) {
      assignedMap.set(legacyComboKey('junior_handling', null, null), a.judge.name);
    } else if (a.kind === 'breed') {
      const sexes = a.sex === null ? [null, 'dog', 'bitch'] : [a.sex];
      for (const sex of sexes) assignedMap.set(legacyComboKey('breed', a.breedId, sex), a.judge.name);
    }
  }
  return legacyWizardCombos(showClasses).map((c) => {
    const assignedTo = assignedMap.get(legacyComboKey(c.kind, c.breedId, c.sex));
    let isPrefilled = false;
    if (prefill.specialAwards) {
      isPrefilled = !assignedTo && c.isSpecialAwardsClasses === true;
    } else if (!c.isJuniorHandling && !c.isSpecialAwardsClasses) {
      isPrefilled = !assignedTo
        && prefill.breedId !== undefined
        && c.breedId === prefill.breedId
        && (prefill.sex === undefined || c.sex === prefill.sex);
    }
    return { ...c, selected: isPrefilled, alreadyAssigned: assignedTo };
  });
}
