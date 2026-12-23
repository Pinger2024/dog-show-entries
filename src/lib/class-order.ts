/**
 * THE order of a show's classes, and the numbers they carry — one owner
 * (CLAUDE.md "One owner per rule"). Every path that puts classes in order or
 * numbers them calls this: shows.create (single-breed and all-breed),
 * bulkCreateClasses, addShowClass, autoAssignClassNumbers, resortShowClasses,
 * reorderClasses, and the secretary's class manager. Pure (no db imports), so
 * the class manager can call it too; the database half lives in
 * server/services/class-order.ts.
 *
 * Why it exists: five routines each had their own order and disagreed. The
 * renumber put a mixed Veteran FIRST and the resort put it LAST (South Western
 * Open, Nov 2026); bulk-add, resort and a drag on BAGSD's live classes each
 * moved its Veteran from class 1 to class 19. Multi-breed shows were spotted
 * by a "three or more breeds" guess instead of the show's own scope, and the
 * RKC group order was typed out by hand three times.
 *
 * THE RULE
 *
 *   A show's classes fall into BLOCKS, and the blocks run in this order:
 *     1. each breed, group by group in RKC group order (breed_groups.sortOrder),
 *        breeds by name within a group (or, on a show set up from an earlier
 *        schedule, groups and breeds both in that schedule's order:
 *        show_breeds.display_order, Mandy 8683), and after a group's breeds that
 *        group's own breed-less classes (AVNSC, AV Imported Register, an
 *        "Any Variety <group>" class) — a breed-less class belongs to a group
 *        only through `show_classes.class_group`, the group's NAME;
 *     2. breed-less classes with no group — stakes, variety classes, and any
 *        class whose class_group names no group;
 *     3. Special Award Classes;
 *     4. Junior Handling.
 *   Inside a block, classes run by section (Mixed → Dog → Bitch → Special
 *   Awards → Junior Handling, `classSectionKey` / CLASS_RUNNING_ORDER in
 *   class-labels.ts — Mandy 2026-07-28), then by the class's stored
 *   `sortOrder`: THE SECRETARY'S ORDER. That is what keeps a show's own way of
 *   running a sex — National 2026 runs Special Beginners first and Veteran
 *   last, UK Toydog runs Veteran first — through every resort and renumber.
 *   A new class's starting place in its block comes from
 *   class_definitions.sortOrder (`placeNewClasses`).
 *
 *   A SINGLE-BREED show is ONE block — the fold. Most of a breed club show's
 *   classes carry no breed_id; only some (Veteran, Special Award Classes) carry
 *   the show's breed. Grouping by breed split live GSD shows into a "German
 *   Shepherd Dog" block and an "Any Breed" block; a single-breed show IS its
 *   breed, whatever each row carries (`showBreedFold`).
 *
 *   A REGIONAL (WUSV) show keeps the SV order — age band, bitch before dog,
 *   Long Coat before Short — from `canonicalSvClassOrder`, the owner of that
 *   order; everything else on it follows the rule above.
 *
 *   Numbers run 1..N continuously down that order; Special Award Classes and
 *   Junior Handling carry none (`isUnnumberedClassDef`).
 */
import {
  CLASS_RUNNING_ORDER,
  canonicalSvClassOrder,
  classSectionKey,
  isJuniorHandler,
  isSpecialAwardClass,
  isUnnumberedClassDef,
  type ClassSectionKey,
} from './class-labels';

// ── Show scope ──────────────────────────────────────────────────────────────

/**
 * Is this a multi-breed (group or general) show — THE test. Read from the
 * show's own scope, never guessed from how many breeds its classes carry: a
 * general show with two breeds scheduled is still a general show, and a breed
 * club show whose classes happen to name a breed is still one breed.
 * A show with no scope counts as single-breed (every live show is one); any
 * scope other than single_breed (group, general) is multi-breed.
 */
export function isMultiBreedShow(show: { showScope?: string | null } | null | undefined): boolean {
  const scope = show?.showScope;
  return scope != null && scope !== 'single_breed';
}

// ── RKC group order ─────────────────────────────────────────────────────────

/** A breed group as the class order reads it: breed_groups.name + sortOrder. */
export interface BreedGroupOrderRow {
  name: string;
  sortOrder: number;
}

/** breed_groups.name → sortOrder. Built from the breed_groups table, never typed out. */
export type BreedGroupOrder = ReadonlyMap<string, number>;

export function breedGroupOrder(groups: Iterable<BreedGroupOrderRow>): BreedGroupOrder {
  const map = new Map<string, number>();
  for (const g of groups) map.set(g.name, g.sortOrder);
  return map;
}

/**
 * RKC group order between two groups — breed_groups.sortOrder, then name. A
 * missing group sorts after every real one. The ONE comparator for listing
 * breed groups (the all-breed setup wizard, the class manager).
 */
export function compareBreedGroups(
  a: { name: string; sortOrder?: number | null } | null | undefined,
  b: { name: string; sortOrder?: number | null } | null | undefined,
): number {
  const ar = a?.sortOrder ?? Number.POSITIVE_INFINITY;
  const br = b?.sortOrder ?? Number.POSITIVE_INFINITY;
  if (ar !== br) return ar < br ? -1 : 1;
  return (a?.name ?? '').localeCompare(b?.name ?? '');
}

/** The RKC group rank of a group by NAME (a breed-less class's class_group). Null when no group has that name. */
export function breedGroupRank(groupName: string | null | undefined, order: BreedGroupOrder): number | null {
  if (!groupName) return null;
  return order.get(groupName) ?? null;
}

// ── The single-breed fold ───────────────────────────────────────────────────

export interface BreedFoldInput {
  breedId?: string | null;
  breedName?: string | null;
}

export interface FoldedBreed {
  /** Stable grouping key — one key for the whole of a single-breed show. */
  key: string;
  breedId: string | null;
  breedName: string | null;
}

const SINGLE_BREED_KEY = '__single_breed__';

/**
 * Which breed each class is judged under — the fold, ONE owner. On a
 * single-breed show every class belongs to the show's one breed, whatever its
 * row carries: breed_id is nullable and live breed club shows leave it empty
 * on most classes (only Veteran and Special Award Classes carry it). The
 * breed's identity comes from `showBreed` when the caller knows it, else from
 * the first class that carries one. On a multi-breed show a class belongs to
 * its own breed (by id, else by name), and a class with neither belongs to
 * none (a variety, stakes or handling class) — the resolver returns null.
 *
 * Callers group with the returned `key`, so a single-breed show can never be
 * split into a "breed" block and an "Any Breed" block.
 */
export function showBreedFold<T>(
  show: { showScope?: string | null },
  classes: readonly T[],
  toInput: (cls: T) => BreedFoldInput,
  showBreed?: BreedFoldInput | null,
): (cls: T) => FoldedBreed | null {
  if (!isMultiBreedShow(show)) {
    const inputs = classes.map(toInput);
    const known =
      (showBreed && (showBreed.breedId || showBreed.breedName) ? showBreed : null) ??
      inputs.find((c) => c.breedId && c.breedName) ??
      inputs.find((c) => c.breedId || c.breedName) ??
      null;
    const folded: FoldedBreed = {
      key: SINGLE_BREED_KEY,
      breedId: known?.breedId ?? null,
      breedName: known?.breedName?.trim() || null,
    };
    return () => folded;
  }
  return (cls) => {
    const { breedId, breedName } = toInput(cls);
    if (breedId) return { key: breedId, breedId, breedName: breedName?.trim() || null };
    if (breedName?.trim()) return { key: breedName.trim(), breedId: null, breedName: breedName.trim() };
    return null;
  };
}

// ── Class order ─────────────────────────────────────────────────────────────

/** What the order reads from a class. Loose on purpose: db rows, tRPC rows and the class manager's rows all fit. */
export interface OrderableClass {
  id: string;
  sortOrder?: number | null;
  classNumber?: number | null;
  sex?: string | null;
  svCoatType?: 'stock' | 'long_stock' | null;
  breedId?: string | null;
  classGroup?: string | null;
  breed?: { name: string; group?: { name: string; sortOrder?: number | null } | null } | null;
  classDefinition?: { type?: string | null; name?: string | null; sortOrder?: number | null } | null;
}

/** A breed's place among its group's breeds: show_breeds.display_order. 0 = none set, so the breed goes by name. */
export interface ShowBreedOrderRow {
  breedId: string;
  displayOrder: number;
}

export interface ClassOrderContext {
  multiBreed: boolean;
  wusv: boolean;
  groupOrder: BreedGroupOrder;
  /** breed id → its place, for the breeds that have one (a show set up from an earlier schedule). */
  breedOrder: ReadonlyMap<string, number>;
}

/** Everything the order needs to know about the show. `groups` is the breed_groups table (name + sortOrder), `showBreeds` the show's show_breeds rows. */
export function classOrderContext(
  show: { showScope?: string | null; showRuleset?: string | null },
  groups: Iterable<BreedGroupOrderRow> | BreedGroupOrder = [],
  showBreeds: readonly ShowBreedOrderRow[] = [],
): ClassOrderContext {
  return {
    multiBreed: isMultiBreedShow(show),
    wusv: show.showRuleset === 'wusv',
    groupOrder: groups instanceof Map ? groups : breedGroupOrder(groups as Iterable<BreedGroupOrderRow>),
    breedOrder: new Map(showBreeds.filter((b) => b.displayOrder > 0).map((b) => [b.breedId, b.displayOrder])),
  };
}

/**
 * Where a breed added later goes among its group's breeds, given their names in
 * the order they run: after the last one that comes before it by name, so an
 * A to Z list stays A to Z and an old schedule's own order is left alone.
 */
export function placeForBreed(namesInOrder: readonly string[], name: string): number {
  return namesInOrder.findLastIndex((other) => other.localeCompare(name) <= 0) + 1;
}

/** Do these classes, already in show order, list each group's breeds A to Z? What the printed schedule may say about itself. */
export function breedsRunAtoZ(classes: readonly { breedName?: string | null; breedGroupName?: string | null }[]): boolean {
  const last = new Map<string, string>();
  for (const { breedName, breedGroupName } of classes) {
    if (!breedName) continue;
    const before = last.get(breedGroupName ?? '');
    if (before && before.localeCompare(breedName) > 0) return false;
    last.set(breedGroupName ?? '', breedName);
  }
  return true;
}

export type ClassBlockKind = 'show' | 'breed' | 'group_variety' | 'variety' | 'special' | 'jh';

export interface ClassBlock {
  kind: ClassBlockKind;
  /** Stable key — every class with the same key is in the same block. */
  key: string;
  breedName: string | null;
  groupName: string | null;
  /** breed_groups.sortOrder; Infinity when unknown. */
  groupRank: number;
  /** The breed's own place in its group; Infinity when it goes by name. */
  breedRank: number;
}

const BLOCK_TIER: Record<ClassBlockKind, number> = {
  show: 0,
  breed: 0,
  group_variety: 0,
  variety: 1,
  special: 2,
  jh: 3,
};

/** Which block a class runs in (see THE RULE above). */
export function classBlock(cls: OrderableClass, ctx: ClassOrderContext): ClassBlock {
  if (!ctx.multiBreed) {
    // The fold: one block, whichever rows carry the breed.
    return { kind: 'show', key: 'show', breedName: null, groupName: null, groupRank: 0, breedRank: Infinity };
  }
  if (isSpecialAwardClass(cls)) {
    return { kind: 'special', key: 'special', breedName: null, groupName: null, groupRank: Infinity, breedRank: Infinity };
  }
  if (isJuniorHandler(cls)) {
    return { kind: 'jh', key: 'jh', breedName: null, groupName: null, groupRank: Infinity, breedRank: Infinity };
  }
  if (cls.breedId || cls.breed) {
    const group = cls.breed?.group ?? null;
    const rank = group?.sortOrder ?? breedGroupRank(group?.name, ctx.groupOrder) ?? Infinity;
    return {
      kind: 'breed',
      key: `breed:${cls.breedId ?? cls.breed?.name}`,
      breedName: cls.breed?.name ?? null,
      groupName: group?.name ?? null,
      groupRank: rank,
      breedRank: ctx.breedOrder.get(cls.breedId ?? '') ?? Infinity,
    };
  }
  const groupRank = breedGroupRank(cls.classGroup, ctx.groupOrder);
  if (groupRank != null) {
    return {
      kind: 'group_variety',
      key: `group:${cls.classGroup}`,
      breedName: null,
      groupName: cls.classGroup!,
      groupRank,
      breedRank: Infinity,
    };
  }
  return { kind: 'variety', key: 'variety', breedName: null, groupName: null, groupRank: Infinity, breedRank: Infinity };
}

/**
 * group name → its place, on a show set up from an earlier schedule: where that
 * schedule's first breed of the group comes. Empty for any other show.
 */
function givenGroupOrder(blocks: readonly ClassBlock[]): ReadonlyMap<string, number> {
  const first = new Map<string, number>();
  for (const { groupName, breedRank } of blocks) {
    if (groupName && breedRank < (first.get(groupName) ?? Infinity)) first.set(groupName, breedRank);
  }
  return first;
}

function compareBlocks(a: ClassBlock, b: ClassBlock, givenGroups: ReadonlyMap<string, number>): number {
  const t = BLOCK_TIER[a.kind] - BLOCK_TIER[b.kind];
  if (t !== 0) return t;
  const ag = givenGroups.get(a.groupName ?? '') ?? Infinity;
  const bg = givenGroups.get(b.groupName ?? '') ?? Infinity;
  if (ag !== bg) return ag < bg ? -1 : 1;
  if (a.groupRank !== b.groupRank) return a.groupRank < b.groupRank ? -1 : 1;
  // A group's breeds before that group's own variety classes.
  const sub = (a.kind === 'group_variety' ? 1 : 0) - (b.kind === 'group_variety' ? 1 : 0);
  if (sub !== 0) return sub;
  if (a.breedRank !== b.breedRank) return a.breedRank < b.breedRank ? -1 : 1;
  const byName = (a.breedName ?? '').localeCompare(b.breedName ?? '');
  if (byName !== 0) return byName;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

const SECTION_RANK: Record<ClassSectionKey, number> = Object.fromEntries(
  CLASS_RUNNING_ORDER.map((key, i) => [key, i]),
) as Record<ClassSectionKey, number>;

function orderBy<T extends OrderableClass>(
  classes: readonly T[],
  ctx: ClassOrderContext,
  sortKey: (cls: T) => number,
): T[] {
  const keyed = classes.map((cls) => ({
    cls,
    block: classBlock(cls, ctx),
    section: SECTION_RANK[classSectionKey(cls)],
    sort: sortKey(cls),
  }));
  const givenGroups = givenGroupOrder(keyed.map((k) => k.block));
  keyed.sort((a, b) => {
    const blocks = compareBlocks(a.block, b.block, givenGroups);
    if (blocks !== 0) return blocks;
    if (a.section !== b.section) return a.section - b.section;
    if (a.sort !== b.sort) return a.sort - b.sort;
    const an = a.cls.classNumber ?? Number.MAX_SAFE_INTEGER;
    const bn = b.cls.classNumber ?? Number.MAX_SAFE_INTEGER;
    if (an !== bn) return an - bn;
    return a.cls.id < b.cls.id ? -1 : a.cls.id > b.cls.id ? 1 : 0;
  });
  const ordered = keyed.map((k) => k.cls);
  return ctx.wusv ? canonicalSvClassOrder(ordered) : ordered;
}

/** THE order of a show's classes. Returns a new array; never mutates. */
export function orderShowClasses<T extends OrderableClass>(classes: readonly T[], ctx: ClassOrderContext): T[] {
  return orderBy(classes, ctx, (cls) => cls.sortOrder ?? Number.MAX_SAFE_INTEGER);
}

/**
 * The show's classes in order, cut into their blocks — for a screen that heads
 * each breed (the class manager). Same order as `orderShowClasses`.
 */
export function showClassBlocks<T extends OrderableClass>(
  classes: readonly T[],
  ctx: ClassOrderContext,
): { block: ClassBlock; classes: T[] }[] {
  const out: { block: ClassBlock; classes: T[] }[] = [];
  for (const cls of orderShowClasses(classes, ctx)) {
    const block = classBlock(cls, ctx);
    const last = out[out.length - 1];
    if (last && last.block.key === block.key) last.classes.push(cls);
    else out.push({ block, classes: [cls] });
  }
  return out;
}

/**
 * The class numbers for classes ALREADY in show order: 1..N continuously,
 * Special Award Classes and Junior Handling unnumbered (null).
 */
export function numberShowClasses<T extends { id: string; classDefinition?: { type?: string | null; name?: string | null } | null }>(
  ordered: readonly T[],
): Map<string, number | null> {
  const numbers = new Map<string, number | null>();
  let n = 0;
  for (const cls of ordered) numbers.set(cls.id, isUnnumberedClassDef(cls.classDefinition) ? null : ++n);
  return numbers;
}

/** The starting order of class definitions picked for a new show or a bulk add: class_definitions.sortOrder, then name. */
export function compareClassDefinitionDefault(
  a: { sortOrder?: number | null; name?: string | null } | null | undefined,
  b: { sortOrder?: number | null; name?: string | null } | null | undefined,
): number {
  const as = a?.sortOrder ?? 0;
  const bs = b?.sortOrder ?? 0;
  if (as !== bs) return as - bs;
  return (a?.name ?? '').localeCompare(b?.name ?? '');
}

/**
 * Where new classes go among a show's existing ones. Existing classes keep the
 * order they have (the secretary's); each new class goes into its own block and
 * section, just after the last existing class there whose definition does not
 * come later by class_definitions.sortOrder (so a Junior added later runs after
 * Puppy, a Veteran after Open), or at the start of that section when every
 * class there comes later (a Minor Puppy). A class the secretary moved stays
 * where she put it. New classes with nothing to sit among follow the
 * definition order, or the order given with `keepOrder` (a new show set up from
 * an earlier schedule keeps that schedule's own order within each breed).
 * Returns every class, existing and new, in show order.
 */
export function placeNewClasses<T extends OrderableClass>(
  existing: readonly T[],
  added: readonly T[],
  ctx: ClassOrderContext,
  opts: { keepOrder?: boolean } = {},
): T[] {
  const ordered = orderShowClasses(existing, ctx);
  const rank = new Map<T, number>(ordered.map((cls, i) => [cls, i]));
  const runKey = (cls: T) => `${classBlock(cls, ctx).key}|${classSectionKey(cls)}`;
  const defSort = (cls: T) => cls.classDefinition?.sortOrder ?? 0;

  const runs = new Map<string, T[]>();
  for (const cls of ordered) {
    const key = runKey(cls);
    const run = runs.get(key) ?? [];
    run.push(cls);
    runs.set(key, run);
  }

  const addedInOrder = opts.keepOrder
    ? [...added]
    : [...added].sort((a, b) => compareClassDefinitionDefault(a.classDefinition, b.classDefinition));
  const step = 1 / (2 * (addedInOrder.length + 1));
  addedInOrder.forEach((cls, j) => {
    const run = runs.get(runKey(cls));
    if (!run || run.length === 0) {
      rank.set(cls, ordered.length + j);
      return;
    }
    const after = run.filter((other) => defSort(other) <= defSort(cls)).at(-1);
    rank.set(cls, after ? rank.get(after)! + 0.5 + j * step : rank.get(run[0]!)! - 0.5 + j * step);
  });

  return orderBy([...ordered, ...addedInOrder], ctx, (cls) => rank.get(cls)!);
}

/**
 * The show's classes after a secretary's drag: `secretaryOrder` (class ids,
 * top to bottom) becomes each class's place, classes it leaves out keep theirs
 * after it, then the rule above applies — so a move WITHIN a section is kept
 * exactly, and a move across a section or a breed lands back where the rule
 * puts it.
 */
export function orderAfterDrag<T extends OrderableClass>(
  classes: readonly T[],
  secretaryOrder: readonly string[],
  ctx: ClassOrderContext,
): T[] {
  const position = new Map(secretaryOrder.map((id, i) => [id, i]));
  const rest = orderShowClasses(classes.filter((c) => !position.has(c.id)), ctx);
  const restPosition = new Map(rest.map((c, i) => [c.id, secretaryOrder.length + i]));
  return orderBy(classes, ctx, (cls) => position.get(cls.id) ?? restPosition.get(cls.id)!);
}
