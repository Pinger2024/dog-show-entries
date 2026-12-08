/**
 * What the Add Judge wizard offers to tick — ONE builder (slice 2,
 * 27 Nov 2026), pulled out of add-judge-wizard.tsx so it can be tested and
 * so a multi-breed show gets the roles it needs:
 *
 *   - single-breed shows: exactly the boxes they always had — one per breed
 *     and sex the classes carry, one Junior Handling box, one Special Awards
 *     Classes box (pinned against the old builder in
 *     __tests__/judging-wizard-choices.test.ts);
 *   - multi-breed shows, in plain words and behind "More roles" so the first
 *     screen stays short: a referee for each breed judged by a dog judge and a
 *     bitch judge, and a box per class that no breed judge covers (stakes,
 *     variety, AV classes) — the classes judgeForClass gives to a `class`
 *     judge (classJudgingNeed).
 *
 * Pure: the wizard (a client component) and tests both call it.
 */
import { classNameWithGroup } from '../variety-class';
import { classJudgingNeed, type ClassNeed, type JudgingShow } from './class-judge';
import { isMultiBreedShow } from '../class-order';
import { isBreedRow, isClassRow, isJuniorHandlingRow, isRefereeRow, isSpecialAwardsClassesRow, type JudgeAssignmentKind } from './kinds';

export type WizardKind = Extract<JudgeAssignmentKind, 'breed' | 'junior_handling' | 'special_awards_classes' | 'referee' | 'class'>;

export interface WizardClass {
  id: string;
  breedId?: string | null;
  sex?: string | null;
  classGroup?: string | null;
  breed?: { id: string; name: string } | null;
  classDefinition?: { type?: string | null; name?: string | null } | null;
}

export interface WizardChoice {
  key: string;
  /** What a judge ticked here becomes (src/lib/judging/kinds.ts). */
  kind: WizardKind;
  breedId: string | null;
  /** The breed, or "Junior Handling" / "Special Awards Classes". Null = the
   *  show's own breed classes (single-breed) or a class box. */
  breedName: string | null;
  /** What the box says when it is not just the breed: "Pug — Referee",
   *  "Puppy Stakes". Null = say breedName. */
  label: string | null;
  sex: string | null;
  /** A `class` box's one class. */
  showClassId: string | null;
  isJuniorHandling: boolean;
  isSpecialAwardsClasses: boolean;
  /** Shown under "More roles" (multi-breed shows only). */
  more: boolean;
}

/** One key per role a box stands for. */
export function choiceKey(kind: WizardKind, breedId: string | null, sex: string | null, showClassId: string | null = null): string {
  if (kind === 'class') return `class:${showClassId}`;
  return `${kind}:${breedId ?? 'all'}:${sex ?? 'both'}`;
}

export function wizardChoices(show: JudgingShow, classes: readonly WizardClass[]): WizardChoice[] {
  const multiBreed = isMultiBreedShow(show);
  const choices = new Map<string, WizardChoice>();
  const more: WizardChoice[] = [];
  let hasSpecialAwardsClasses = false;
  for (const sc of classes) {
    const isJH = sc.classDefinition?.type === 'junior_handler';
    if (sc.classDefinition?.name?.startsWith('Special Award Class')) hasSpecialAwardsClasses = true;
    const need: ClassNeed = classJudgingNeed(show, sc);
    if (multiBreed && need === 'class') {
      // A stakes / variety / AV class: judged by its own class judge.
      more.push({
        key: choiceKey('class', null, null, sc.id),
        kind: 'class',
        breedId: null,
        breedName: null,
        label: classNameWithGroup(sc) ?? 'Class',
        sex: null,
        showClassId: sc.id,
        isJuniorHandling: false,
        isSpecialAwardsClasses: false,
        more: true,
      });
      continue;
    }
    // Junior Handling gets its own box, separate from breed classes. A
    // Junior Handling judge names no breed, whatever breed the JH class
    // carries (Winter Spectacular's did); the box is one per show.
    const kind: WizardKind = isJH ? 'junior_handling' : 'breed';
    const breedId = isJH ? null : (sc.breed?.id ?? null);
    const key = choiceKey(kind, breedId, sc.sex ?? null);
    if (!choices.has(key)) {
      choices.set(key, {
        key,
        kind,
        breedId,
        breedName: isJH ? 'Junior Handling' : (sc.breed?.name ?? null),
        label: null,
        sex: sc.sex ?? null,
        showClassId: null,
        isJuniorHandling: isJH,
        isSpecialAwardsClasses: false,
        more: false,
      });
    }
  }
  const arr = [...choices.values()];
  // The lunchtime Special Awards Classes judge — only when the show has at
  // least one Special Award Class (Amanda 2026-05-14: one judge covers all
  // three, separate from the breed judge).
  if (hasSpecialAwardsClasses) {
    arr.push({
      key: choiceKey('special_awards_classes', null, null),
      kind: 'special_awards_classes',
      breedId: null,
      breedName: 'Special Awards Classes',
      label: null,
      sex: null,
      showClassId: null,
      isJuniorHandling: false,
      isSpecialAwardsClasses: true,
      more: false,
    });
  }
  if (multiBreed) {
    // A referee for each breed judged by sex (a dog box and a bitch box).
    const sexesOf = new Map<string, { name: string; sexes: Set<string> }>();
    for (const c of arr) {
      if (c.kind !== 'breed' || !c.breedId || !c.sex) continue;
      const entry = sexesOf.get(c.breedId) ?? { name: c.breedName ?? '', sexes: new Set<string>() };
      entry.sexes.add(c.sex);
      sexesOf.set(c.breedId, entry);
    }
    const referees: WizardChoice[] = [];
    for (const [breedId, { name, sexes }] of sexesOf) {
      if (!sexes.has('dog') || !sexes.has('bitch')) continue;
      referees.push({
        key: choiceKey('referee', breedId, null),
        kind: 'referee',
        breedId,
        breedName: name,
        label: `${name} — Referee`,
        sex: null,
        showClassId: null,
        isJuniorHandling: false,
        isSpecialAwardsClasses: false,
        more: true,
      });
    }
    arr.push(...referees, ...more);
  }
  return arr;
}

/** Which boxes someone already holds: box key → their name. A both-sexes
 *  breed row covers each sex. */
export function wizardTakenBy(
  rows: readonly {
    kind: JudgeAssignmentKind | string;
    breedId?: string | null;
    sex?: string | null;
    showClassId?: string | null;
    judge: { name: string };
  }[],
): Map<string, string> {
  const taken = new Map<string, string>();
  for (const a of rows) {
    if (isSpecialAwardsClassesRow(a)) {
      taken.set(choiceKey('special_awards_classes', null, null), a.judge.name);
    } else if (isJuniorHandlingRow(a)) {
      taken.set(choiceKey('junior_handling', null, null), a.judge.name);
    } else if (isRefereeRow(a)) {
      taken.set(choiceKey('referee', a.breedId ?? null, null), a.judge.name);
    } else if (isClassRow(a)) {
      taken.set(choiceKey('class', null, null, a.showClassId ?? null), a.judge.name);
    } else if (isBreedRow(a)) {
      const sexes = a.sex == null ? [null, 'dog', 'bitch'] : [a.sex];
      for (const sex of sexes) taken.set(choiceKey('breed', a.breedId ?? null, sex), a.judge.name);
    }
  }
  return taken;
}

/** What the coverage dashboard's "Add" says about the line it came from. */
export interface WizardPrefill {
  breedId?: string | null;
  sex?: string | null;
  /** Legacy flag: the line was the Special Awards Classes line. */
  specialAwards?: boolean;
  /** The kind of judge the line needs (coverage's `need`). */
  need?: ClassNeed;
  showClassId?: string | null;
}

/** Is this box pre-ticked for the coverage line the wizard was opened from?
 *  A taken box never is. */
export function isPrefilledChoice(choice: WizardChoice, taken: Map<string, string>, prefill: WizardPrefill): boolean {
  if (taken.has(choice.key)) return false;
  // Rules from Amanda's 2026-05-15 bugs: the Special Awards line pre-ticks
  // ONLY the Special Awards box; a breed line pre-ticks the matching breed
  // box but never Junior Handling or Special Awards (their breed/sex shape
  // overlaps a breed-null prefill).
  if (prefill.specialAwards || prefill.need === 'special_awards_classes') return choice.isSpecialAwardsClasses;
  if (prefill.need === 'junior_handling') return choice.isJuniorHandling;
  if (prefill.need === 'class') return choice.kind === 'class' && choice.showClassId === (prefill.showClassId ?? null);
  if (choice.kind !== 'breed') return false;
  return prefill.breedId !== undefined
    && choice.breedId === prefill.breedId
    && (prefill.sex === undefined || choice.sex === prefill.sex);
}
