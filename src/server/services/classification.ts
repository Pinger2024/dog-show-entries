/**
 * Saving a classification plan (lib/classification.ts) — the ONE writer.
 * shows.create (uploaded schedule, same as an earlier show, breeds × classes)
 * and the breed-by-breed editor all come through here, so the class rules, the
 * breed each class is saved with, its fee, the order and the numbers are
 * applied once.
 */
import { TRPCError } from '@trpc/server';
import { and, eq, inArray, notInArray } from 'drizzle-orm';
import { z } from 'zod';
import { classDefinitions, entryClasses, showBreeds, showClasses } from '@/server/db/schema';
import { BABY_PUPPY_NOT_ALLOWED_MESSAGE, classNameAllowedAtShow } from '@/lib/baby-puppy-rule';
import { BREED_GROUPS } from '@/lib/breed-groups';
import {
  EMPTY_PLAN,
  addClass,
  placeKey,
  planChanges,
  type ClassificationPlan,
  type PlanChange,
  type PlanPlace,
} from '@/lib/classification';
import { orderShowClasses } from '@/lib/class-order';
import { newShowClassBreed } from '@/lib/show-class-breed';
import { VARIETY_GROUP_NEEDED_MESSAGE, parseVarietyClassName, varietyNeedsGroup } from '@/lib/variety-class';
import { applyShowClassOrder, insertClassesInOrder, loadClassOrderContext, loadOrderableClasses, type ClassOrderDb } from './class-order';

const planClass = z.object({ name: z.string().min(1).max(120), sex: z.enum(['dog', 'bitch']).nullable() });
const groupName = z.string().refine((name) => (BREED_GROUPS as readonly string[]).includes(name), 'Not an RKC group');

/** A championship show is ~2,800 classes; the National 3,486. */
const MAX_CLASSES = 6000;

export const classificationInput = z.object({
  breeds: z.array(z.object({ breedId: z.string().uuid(), classes: z.array(planClass).max(60) })).max(400),
  groups: z.array(z.object({ groupName, classes: z.array(planClass).max(60) })).max(BREED_GROUPS.length),
  show: z.array(planClass).max(100),
});

export const planChangeInput = z.object({
  place: z.union([z.literal('show'), z.object({ breedId: z.string().uuid() }), z.object({ groupName })]),
  cls: planClass,
});

type ShowForClassification = {
  id: string;
  showScope: string | null;
  showRuleset?: string | null;
  breedId: string | null;
  firstEntryFee: number | null;
  juniorHandlerFee: number | null;
};

/**
 * Class definitions by name. A group or stakes class ("AVNSC Puppy") is made
 * the first time a show uses it, from lib/variety-class.ts's fixed list and its
 * level's own ages; any other name must already exist.
 */
async function definitionsByName(db: ClassOrderDb, names: readonly string[]) {
  const all = await db.query.classDefinitions.findMany();
  const byName = new Map(all.map((d) => [d.name, d]));
  const missing = [...new Set(names)].filter((name) => !byName.has(name));
  if (missing.length === 0) return byName;
  const values = missing.map((name) => {
    const variety = parseVarietyClassName(name);
    const level = variety && byName.get(variety.level);
    if (!level) throw new TRPCError({ code: 'BAD_REQUEST', message: `Remi has no class called "${name}".` });
    return {
      name,
      type: 'special' as const,
      // Kind by kind, then level by level: AVNSC, Imported Register, Any Variety, Rare, stakes.
      sortOrder: 1000 + ['nsc', 'imported', 'any', 'rare', 'stakes'].indexOf(variety.kind) * 1000 + level.sortOrder,
      minAgeMonths: level.minAgeMonths,
      maxAgeMonths: level.maxAgeMonths,
      maxWins: level.maxWins,
      description: level.description,
    };
  });
  await db.insert(classDefinitions).values(values).onConflictDoNothing();
  const made = await db.query.classDefinitions.findMany({ where: inArray(classDefinitions.name, missing) });
  for (const d of made) byName.set(d.name, d);
  return byName;
}

/** The class rules and the definitions, checked before anything is written. */
async function checkChanges(
  db: ClassOrderDb,
  show: Pick<ShowForClassification, 'showScope' | 'showRuleset'>,
  changes: readonly PlanChange[],
) {
  if (changes.length > MAX_CLASSES) throw new TRPCError({ code: 'BAD_REQUEST', message: 'That is more classes than a show can have.' });
  if (changes.some(({ cls }) => !classNameAllowedAtShow(cls.name, show))) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: BABY_PUPPY_NOT_ALLOWED_MESSAGE });
  }
  if (changes.some(({ place, cls }) => varietyNeedsGroup(cls.name) && (place === 'show' || !('groupName' in place)))) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: VARIETY_GROUP_NEEDED_MESSAGE });
  }
  return definitionsByName(db, changes.map((c) => c.cls.name));
}

/** Add classes to a show. `keepOrder`: run them in the order given (a whole plan), not in the usual class order. */
async function addClasses(
  db: ClassOrderDb,
  show: ShowForClassification,
  changes: readonly PlanChange[],
  opts: { numbers: boolean; keepOrder: boolean },
) {
  if (changes.length === 0) return;
  const defs = await checkChanges(db, show, changes);
  const values = changes.map(({ place, cls }) => {
    const def = defs.get(cls.name)!;
    const handling = def.type === 'junior_handler';
    const sex = handling ? null : cls.sex;
    return {
      showId: show.id,
      classDefinitionId: def.id,
      sex,
      classGroup: place !== 'show' && 'groupName' in place ? place.groupName : null,
      entryFee: (handling ? show.juniorHandlerFee : show.firstEntryFee) ?? 0,
      ...newShowClassBreed(show, {
        sex,
        classDefinitionType: def.type,
        breedId: place !== 'show' && 'breedId' in place ? place.breedId : null,
      }),
    };
  });
  await insertClassesInOrder(db, show.id, values, opts);

  const breedIds = [...new Set(values.flatMap((v) => v.breedId ?? []))];
  if (breedIds.length > 0) {
    await db
      .insert(showBreeds)
      .values(breedIds.map((breedId, displayOrder) => ({ showId: show.id, breedId, ccOffered: false, displayOrder })))
      .onConflictDoNothing();
  }
}

function wholePlan(plan: ClassificationPlan): PlanChange[] {
  return planChanges(EMPTY_PLAN, plan).add;
}

/** Refuse a plan the show can't have BEFORE the show is created, so a refusal never leaves a half-made show behind. */
export async function checkClassification(
  db: ClassOrderDb,
  show: Pick<ShowForClassification, 'showScope' | 'showRuleset'>,
  plan: ClassificationPlan,
) {
  await checkChanges(db, show, wholePlan(plan));
}

/** Set up a new show's classes from a plan, numbered 1..N. */
export async function createClassification(
  db: ClassOrderDb,
  show: ShowForClassification & { showType: string },
  plan: ClassificationPlan,
  ccBreedIds: readonly string[],
) {
  await addClasses(db, show, wholePlan(plan), { numbers: true, keepOrder: true });
  if (show.showType === 'championship' && ccBreedIds.length > 0) {
    await db
      .update(showBreeds)
      .set({ ccOffered: true })
      .where(and(eq(showBreeds.showId, show.id), inArray(showBreeds.breedId, [...ccBreedIds])));
  }
}

/**
 * Take classes out of a show — every delete path calls this. A class with
 * entries stays. A breed with no classes left stops being one of the show's
 * breeds, or its CC tick would go on asking for classes.
 */
export async function removeShowClasses(db: ClassOrderDb, showId: string, showClassIds: readonly string[]) {
  if (showClassIds.length === 0) return 0;
  const entered = await db.query.entryClasses.findFirst({
    where: inArray(entryClasses.showClassId, [...showClassIds]),
    columns: { id: true },
  });
  if (entered) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'Cannot delete — one or more of these classes already has entries. Remove the entries first.',
    });
  }
  const removed = await db
    .delete(showClasses)
    .where(and(inArray(showClasses.id, [...showClassIds]), eq(showClasses.showId, showId)))
    .returning({ breedId: showClasses.breedId });
  const breedIds = [...new Set(removed.flatMap((r) => r.breedId ?? []))];
  if (breedIds.length > 0) {
    const left = await db.query.showClasses.findMany({
      where: and(eq(showClasses.showId, showId), inArray(showClasses.breedId, breedIds)),
      columns: { breedId: true },
    });
    const still = [...new Set(left.map((l) => l.breedId!))];
    await db
      .delete(showBreeds)
      .where(and(
        eq(showBreeds.showId, showId),
        inArray(showBreeds.breedId, breedIds),
        still.length > 0 ? notInArray(showBreeds.breedId, still) : undefined,
      ));
  }
  return removed.length;
}

/** A show's classes as a plan, in running order, with the show_classes ids behind each one. */
export async function loadClassification(db: ClassOrderDb, showId: string) {
  const [ctx, rows, ccRows] = await Promise.all([
    loadClassOrderContext(db, showId),
    loadOrderableClasses(db, showId),
    db.query.showBreeds.findMany({ where: and(eq(showBreeds.showId, showId), eq(showBreeds.ccOffered, true)), columns: { breedId: true } }),
  ]);
  let plan = EMPTY_PLAN;
  const ids = new Map<string, string[]>();
  for (const row of orderShowClasses(rows, ctx)) {
    const isGroup = (BREED_GROUPS as readonly string[]).includes(row.classGroup ?? '');
    const place: PlanPlace = row.breedId ? { breedId: row.breedId } : isGroup ? { groupName: row.classGroup! } : 'show';
    const cls = { name: row.classDefinition.name, sex: row.sex };
    plan = addClass(plan, place, cls);
    const key = placeKey(place, cls);
    ids.set(key, [...(ids.get(key) ?? []), row.id]);
  }
  return { plan, ids, ccBreedIds: ccRows.map((r) => r.breedId) };
}

/**
 * Save an edit. Before the schedule is out the whole show is renumbered; after
 * that the printed numbers stay, and a new class has none until the secretary
 * numbers it (as addShowClass does).
 */
export async function changeClassification(
  db: ClassOrderDb,
  show: ShowForClassification & { status: string },
  changes: { add: PlanChange[]; remove: PlanChange[] },
) {
  return db.transaction(async (tx) => {
    const numbers = show.status === 'draft';
    const { ids } = await loadClassification(tx, show.id);
    const removed = await removeShowClasses(tx, show.id, changes.remove.flatMap((c) => ids.get(placeKey(c.place, c.cls)) ?? []));
    const add = changes.add.filter((c) => !ids.has(placeKey(c.place, c.cls)));
    await addClasses(tx, show, add, { numbers, keepOrder: false });
    // Adding renumbers as it goes; taking classes out alone does not.
    if (numbers && add.length === 0 && removed > 0) await applyShowClassOrder(tx, show.id, { numbers: true });
    return { added: add.length, removed, numbers };
  });
}
