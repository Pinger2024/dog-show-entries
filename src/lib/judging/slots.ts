/**
 * `judgingSlots(show, classes)` — THE list of what needs a judge on a show
 * (judge-assignment redesign, slice 2). The coverage dashboard and the
 * checklist's "Judges assigned" tick (server/services/judge-coverage.ts), the
 * add-judge wizard's tick-boxes and the offers all read it, and a slot is
 * covered by asking the same matcher the printed documents ask
 * (`matchClassJudges`, class-judge.ts) — so "covered" on the dashboard means
 * "a name prints in the judges' book".
 *
 * A slot is a group of classes that one judge assignment covers:
 *   - a breed's classes of one sex (or its mixed classes), keyed as the
 *     coverage dashboard always has by the class's own breed and sex — on a
 *     single-breed show that keeps "Breed Classes — Dogs" and a Veteran that
 *     carries the breed as separate lines, as they print today;
 *   - the show's Special Award Classes (per breed, if they name one);
 *   - Junior Handling;
 *   - on a multi-breed show, each breed-less class on its own (a stakes,
 *     variety or Any Variety class has its own judge).
 * Group and Best in Show slots come from the award plan (slice 3); until then
 * the list is the classes only, so a panel role or a referee never counts
 * against "all covered".
 *
 * Pure: no db imports, so the wizard (a client component) reads it too.
 */
import { classNameWithGroup } from '../variety-class';
import { isMultiBreedShow } from '../class-order';
import {
  classJudgingNeed,
  matchClassJudges,
  type ClassNeed,
  type JudgedClass,
  type JudgingRow,
  type JudgingShow,
} from './class-judge';

export interface SlotClass extends JudgedClass {
  classGroup?: string | null;
  breed?: { id?: string | null; name?: string | null } | null;
}

export interface JudgingSlot<C extends SlotClass = SlotClass> {
  key: string;
  /** The kind of judge this slot needs — what the wizard writes for it. */
  need: ClassNeed;
  /** The breed and sex as the slot's classes carry them (raw, not folded). */
  breedId: string | null;
  breedName: string | null;
  sex: string | null;
  /** need 'class': the one class. */
  showClassId: string | null;
  label: string;
  isSpecialAwards: boolean;
  classes: C[];
}

function slotKey(need: ClassNeed, cls: SlotClass): string {
  const breed = cls.breedId ?? 'all';
  const sex = cls.sex ?? 'both';
  switch (need) {
    case 'special_awards_classes':
      return `sac:${breed}`;
    case 'junior_handling':
      return `jh:${breed}:${sex}`;
    case 'class':
      return `class:${cls.id}`;
    case 'breed':
      return `${breed}:${sex}`;
  }
}

function slotLabel(show: JudgingShow, need: ClassNeed, cls: SlotClass): string {
  const breedName = cls.breed?.name ?? null;
  if (need === 'special_awards_classes') {
    return breedName ? `${breedName} — Special Awards Classes` : 'Special Awards Classes';
  }
  if (need === 'class') return classNameWithGroup(cls) ?? 'Class';
  // A class that names its breed is labelled by it — even a Junior Handling
  // class that carries one, as the dashboard always has.
  if (breedName) return breedName;
  if (need === 'junior_handling') return 'Junior Handling';
  return isMultiBreedShow(show) ? 'All Breeds' : 'Breed Classes';
}

/** The slots, in the order their first class comes. */
export function judgingSlots<C extends SlotClass>(show: JudgingShow, classes: readonly C[]): JudgingSlot<C>[] {
  const slots = new Map<string, JudgingSlot<C>>();
  for (const cls of classes) {
    const need = classJudgingNeed(show, cls);
    const key = slotKey(need, cls);
    const existing = slots.get(key);
    if (existing) {
      existing.classes.push(cls);
      continue;
    }
    const sac = need === 'special_awards_classes';
    slots.set(key, {
      key,
      need,
      breedId: cls.breedId ?? null,
      breedName: cls.breed?.name ?? null,
      sex: sac ? null : (cls.sex ?? null),
      showClassId: need === 'class' ? cls.id : null,
      label: slotLabel(show, need, cls),
      isSpecialAwards: sac,
      classes: [cls],
    });
  }
  return [...slots.values()];
}

export interface SlotCover<R> {
  /** Every class in the slot has a judge by an assignment of its own. */
  covered: boolean;
  /** The rows that judge the slot's classes, in the order given. */
  rows: R[];
}

/**
 * Which rows cover each slot. A class counts as covered when the matcher
 * finds its judge by an assignment — not by the single-breed "sole judge"
 * fallback, except on a mixed class (the one person judging the breed judges
 * its Veteran): a show with only a bitch judge has its dog classes uncovered,
 * though that judge would print on them.
 */
export function slotCoverage<R extends JudgingRow, C extends SlotClass>(
  show: JudgingShow,
  rows: readonly R[],
  slots: readonly JudgingSlot<C>[],
  judgeIdOf: (row: R) => string | null | undefined,
): Array<SlotCover<R>> {
  const match = matchClassJudges(show, rows, judgeIdOf);
  return slots.map((slot) => {
    const found = new Set<R>();
    let covered = slot.classes.length > 0;
    for (const cls of slot.classes) {
      const m = match(cls);
      const counts = m && (m.tier !== 'sole_judge' || (cls.sex ?? null) === null);
      if (!m || !counts) {
        covered = false;
        continue;
      }
      for (const r of m.rows) found.add(r);
    }
    return { covered: covered && found.size > 0, rows: rows.filter((r) => found.has(r)) };
  });
}
