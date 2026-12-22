/**
 * A show's CLASSIFICATION as a plan: which breeds, which classes each one has,
 * each group's Any Variety classes, and the stakes and handling. ONE shape for
 * every way of setting an all-breed show up (Mandy 8462, 8 Dec 2026): an
 * uploaded schedule, the same classes as an earlier show, or breeds × a class
 * list. One writer saves it (server/services/classification.ts) and one editor
 * changes it (components/shows/classification-editor.tsx).
 *
 * Classes are named by class definition, never by id: an uploaded schedule has
 * names, and a group class's definition may not exist until a show uses it.
 * The order of `classes` is the order they run in.
 *
 * Pure (no db imports).
 */
import type { ReadSchedule } from './schedule-import/read-schedule';

export type ClassSex = 'dog' | 'bitch' | null;
export interface PlanClass {
  name: string;
  sex: ClassSex;
}

export interface ClassificationPlan {
  breeds: { breedId: string; classes: PlanClass[] }[];
  groups: { groupName: string; classes: PlanClass[] }[];
  /** Stakes and handling, open to the whole show. */
  show: PlanClass[];
}

/** Where a class sits: one breed, one group, or the whole show. */
export type PlanPlace = { breedId: string } | { groupName: string } | 'show';

export const EMPTY_PLAN: ClassificationPlan = { breeds: [], groups: [], show: [] };

export const sameClass = (a: PlanClass, b: PlanClass) => a.name === b.name && a.sex === b.sex;

export function classesAt(plan: ClassificationPlan, place: PlanPlace): PlanClass[] {
  if (place === 'show') return plan.show;
  if ('breedId' in place) return plan.breeds.find((b) => b.breedId === place.breedId)?.classes ?? [];
  return plan.groups.find((g) => g.groupName === place.groupName)?.classes ?? [];
}

/** The plan with one place's classes replaced. No classes left = the breed (or group) goes. */
export function withClassesAt(plan: ClassificationPlan, place: PlanPlace, classes: PlanClass[]): ClassificationPlan {
  if (place === 'show') return { ...plan, show: classes };
  if ('breedId' in place) {
    const entry = { breedId: place.breedId, classes };
    const known = plan.breeds.some((b) => b.breedId === place.breedId);
    const breeds = known ? plan.breeds.map((b) => (b.breedId === place.breedId ? entry : b)) : [...plan.breeds, entry];
    return { ...plan, breeds: breeds.filter((b) => b.classes.length > 0) };
  }
  const entry = { groupName: place.groupName, classes };
  const known = plan.groups.some((g) => g.groupName === place.groupName);
  const groups = known ? plan.groups.map((g) => (g.groupName === place.groupName ? entry : g)) : [...plan.groups, entry];
  return { ...plan, groups: groups.filter((g) => g.classes.length > 0) };
}

/** Add a breed with its classes, just before another breed, or last. */
export function addBreed(plan: ClassificationPlan, breedId: string, classes: PlanClass[], beforeBreedId?: string): ClassificationPlan {
  const at = plan.breeds.findIndex((b) => b.breedId === beforeBreedId);
  return { ...plan, breeds: plan.breeds.toSpliced(at < 0 ? plan.breeds.length : at, 0, { breedId, classes }) };
}

/** Add a class unless it is already there. */
export const addClass = (plan: ClassificationPlan, place: PlanPlace, cls: PlanClass) => {
  const now = classesAt(plan, place);
  return now.some((c) => sameClass(c, cls)) ? plan : withClassesAt(plan, place, [...now, cls]);
};

export const removeClass = (plan: ClassificationPlan, place: PlanPlace, cls: PlanClass) =>
  withClassesAt(plan, place, classesAt(plan, place).filter((c) => !sameClass(c, cls)));

export function planCounts(plan: ClassificationPlan) {
  const inBreeds = plan.breeds.reduce((n, b) => n + b.classes.length, 0);
  const inGroups = plan.groups.reduce((n, g) => n + g.classes.length, 0);
  return { breeds: plan.breeds.length, classes: inBreeds + inGroups + plan.show.length };
}

/** The class list most of these breeds have: where a breed added later starts. */
export function usualClasses(plan: ClassificationPlan, breedIds: ReadonlySet<string>): PlanClass[] {
  const count = new Map<string, { n: number; classes: PlanClass[] }>();
  const among = plan.breeds.filter((b) => breedIds.has(b.breedId));
  for (const { classes } of among.length > 0 ? among : plan.breeds) {
    const key = JSON.stringify(classes.map((c) => [c.name, c.sex]));
    const seen = count.get(key);
    if (seen) seen.n++;
    else count.set(key, { n: 1, classes });
  }
  return [...count.values()].sort((a, b) => b.n - a.n)[0]?.classes ?? [{ name: 'Open', sex: null }];
}

/** Every breed gets the same classes: all the Dog classes, then all the Bitch classes, or mixed. */
export function planFromTemplate(breedIds: readonly string[], classNames: readonly string[], splitBySex: boolean): ClassificationPlan {
  const sexes: ClassSex[] = splitBySex ? ['dog', 'bitch'] : [null];
  const classes = sexes.flatMap((sex) => classNames.map((name) => ({ name, sex })));
  return { ...EMPTY_PLAN, breeds: breedIds.map((breedId) => ({ breedId, classes })) };
}

/**
 * The plan an uploaded schedule gives. `settled` is the secretary's answer for
 * each heading Remi did not know: a breed id, or null to leave it out.
 * A class printed twice in one place (a second day's stakes or handling) is set
 * up once; the extra ones come back in `repeats`, so nothing goes quietly.
 */
export function planFromSchedule(
  read: ReadSchedule,
  settled: Readonly<Record<string, string | null>> = {},
): { plan: ClassificationPlan; ccBreedIds: string[]; repeats: { number: number; text: string }[] } {
  let plan = EMPTY_PLAN;
  const cc = new Set<string>();
  const repeats: { number: number; text: string }[] = [];
  for (const block of read.blocks) {
    const breedId = block.kind === 'breed' ? block.breedId : block.kind === 'unknown' ? settled[block.heading] : null;
    const place: PlanPlace | null =
      block.kind === 'show' ? 'show' : block.kind === 'group' ? { groupName: block.groupName } : breedId ? { breedId } : null;
    if (!place) continue;
    if (breedId && 'cc' in block && block.cc) cc.add(breedId);
    for (const { number, name, sex } of block.classes) {
      const next = addClass(plan, place, { name, sex });
      if (next === plan) repeats.push({ number, text: `${name} (a second one)` });
      plan = next;
    }
  }
  return { plan, ccBreedIds: [...cc], repeats };
}

export interface PlanChange {
  place: PlanPlace;
  cls: PlanClass;
}

/** What an edit added and took away. Sent instead of the whole plan, so a stale screen never undoes someone else's change. */
export function planChanges(before: ClassificationPlan, after: ClassificationPlan): { add: PlanChange[]; remove: PlanChange[] } {
  const list = (plan: ClassificationPlan): PlanChange[] => [
    ...plan.breeds.flatMap((b) => b.classes.map((cls) => ({ place: { breedId: b.breedId }, cls }))),
    ...plan.groups.flatMap((g) => g.classes.map((cls) => ({ place: { groupName: g.groupName }, cls }))),
    ...plan.show.map((cls) => ({ place: 'show' as const, cls })),
  ];
  const keyed = (changes: PlanChange[]) => new Map(changes.map((c) => [placeKey(c.place, c.cls), c]));
  const was = keyed(list(before));
  const is = keyed(list(after));
  return {
    add: [...is].filter(([key]) => !was.has(key)).map(([, c]) => c),
    remove: [...was].filter(([key]) => !is.has(key)).map(([, c]) => c),
  };
}

/** One class's identity within a show. */
export function placeKey(place: PlanPlace, cls: PlanClass): string {
  const at = place === 'show' ? 'show' : 'breedId' in place ? `breed:${place.breedId}` : `group:${place.groupName}`;
  return `${at}|${cls.name}|${cls.sex ?? ''}`;
}
