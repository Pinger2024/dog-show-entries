/**
 * The database half of the class order owner (lib/class-order.ts): load what
 * the order needs, and write a whole show's order and numbers back in ONE
 * statement. Every write path that orders or numbers a show's classes comes
 * through here — never its own loop of UPDATEs (one UPDATE per class meant
 * ~3,500 sequential statements a press at National scale).
 */
import { asc, eq, sql } from 'drizzle-orm';
import type { Database } from '@/server/db';
import { breedGroups, showBreeds, showClasses, shows } from '@/server/db/schema';
import {
  classOrderContext,
  isMultiBreedShow,
  numberShowClasses,
  orderAfterDrag,
  orderShowClasses,
  placeForBreed,
  placeNewClasses,
  type BreedGroupOrder,
  type ClassOrderContext,
  type OrderableClass,
  breedGroupOrder,
} from '@/lib/class-order';

/** The db handle or a transaction inside it. */
export type ClassOrderDb = Database | Parameters<Parameters<Database['transaction']>[0]>[0];

/** breed_groups.name → sortOrder, from the table — the RKC group order. */
export async function loadBreedGroupOrder(db: ClassOrderDb): Promise<BreedGroupOrder> {
  const rows = await db.query.breedGroups.findMany({
    columns: { name: true, sortOrder: true },
    orderBy: [asc(breedGroups.sortOrder)],
  });
  return breedGroupOrder(rows);
}

export async function loadClassOrderContext(db: ClassOrderDb, showId: string): Promise<ClassOrderContext> {
  const [show, groups, breedRows] = await Promise.all([
    db.query.shows.findFirst({ where: eq(shows.id, showId), columns: { showScope: true, showRuleset: true } }),
    loadBreedGroupOrder(db),
    db.query.showBreeds.findMany({ where: eq(showBreeds.showId, showId), columns: { breedId: true, displayOrder: true } }),
  ]);
  return classOrderContext(show ?? {}, groups, breedRows);
}

/** A breed with its group, as the order reads them. */
type BreedRow = { id: string; name: string; group: { name: string } | null };

/**
 * A breed given classes at a multi-breed show becomes one of the show's breeds
 * (show_breeds). The ONE writer, so every way of adding a class does it.
 *
 * `given`: a new show set up from an earlier schedule keeps that schedule's
 * breed order (Mandy 8683, 22 Dec 2026). A breed added to such a show later
 * goes where `placeForBreed` puts it. Any other show's breeds go by name, which
 * is display_order 0.
 */
async function addShowBreeds(
  db: ClassOrderDb,
  showId: string,
  breedIds: readonly string[],
  breedById: ReadonlyMap<string, BreedRow>,
  opts: { given: boolean },
): Promise<void> {
  const rows = await db.query.showBreeds.findMany({
    where: eq(showBreeds.showId, showId),
    columns: { breedId: true, displayOrder: true },
    orderBy: [asc(showBreeds.displayOrder)],
  });
  const known = new Set(rows.map((r) => r.breedId));
  const added = [...new Set(breedIds)].filter((id) => !known.has(id));
  if (added.length === 0) return;

  let order: string[] | null = null;
  if (opts.given) {
    order = [...rows.map((r) => r.breedId), ...added];
  } else if (rows.some((r) => r.displayOrder > 0)) {
    order = rows.map((r) => r.breedId);
    for (const id of added) {
      const breed = breedById.get(id);
      const group = order.filter((other) => breedById.get(other)?.group?.name === breed?.group?.name);
      const place = placeForBreed(group.map((other) => breedById.get(other)?.name ?? ''), breed?.name ?? '');
      const before = group[place];
      order.splice(before ? order.indexOf(before) : order.length, 0, id);
    }
  }
  const place = new Map(order?.map((id, i) => [id, i + 1]));
  await db
    .insert(showBreeds)
    .values((order ?? added).map((breedId) => ({ showId, breedId, ccOffered: false, displayOrder: place.get(breedId) ?? 0 })))
    .onConflictDoUpdate({
      target: [showBreeds.showId, showBreeds.breedId],
      set: { displayOrder: sql`excluded.display_order`, updatedAt: new Date() },
    });
}

/** A show's classes with everything the order reads. */
export async function loadOrderableClasses(db: ClassOrderDb, showId: string) {
  return db.query.showClasses.findMany({
    where: eq(showClasses.showId, showId),
    with: {
      classDefinition: { columns: { type: true, name: true, sortOrder: true } },
      breed: { columns: { name: true }, with: { group: { columns: { name: true, sortOrder: true } } } },
    },
  });
}

/** Rows per statement. 3 bind parameters a row; Postgres allows 65,535. */
const ROWS_PER_STATEMENT = 20_000;
/** A show_classes INSERT binds ~10 parameters a row. */
const INSERT_ROWS_PER_STATEMENT = 2_000;

/**
 * Write each class's sortOrder (and, with `numbers`, its classNumber) for one
 * show in ONE `UPDATE … FROM (VALUES …)` statement — a National-sized show
 * (~3,500 classes) is still one statement. Scoped by show_id, so an id from
 * another show is never touched.
 */
export async function writeClassOrder(
  db: ClassOrderDb,
  showId: string,
  rows: readonly { id: string; sortOrder: number; classNumber?: number | null }[],
  opts: { numbers: boolean },
): Promise<void> {
  for (let i = 0; i < rows.length; i += ROWS_PER_STATEMENT) {
    const chunk = rows.slice(i, i + ROWS_PER_STATEMENT);
    const values = sql.join(
      chunk.map((r) => sql`(${r.id}::uuid, ${r.sortOrder}::int, ${r.classNumber ?? null}::int)`),
      sql`, `,
    );
    const set = opts.numbers
      ? sql`sort_order = v.sort_order, class_number = v.class_number, updated_at = now()`
      : sql`sort_order = v.sort_order, updated_at = now()`;
    await db.execute(sql`
      UPDATE show_classes AS sc SET ${set}
      FROM (VALUES ${values}) AS v(id, sort_order, class_number)
      WHERE sc.id = v.id AND sc.show_id = ${showId}::uuid
    `);
  }
}

/** sortOrder 0..N-1 down the given order, and the numbers that order gives. */
export function orderRows<T extends OrderableClass>(ordered: readonly T[]) {
  const numbers = numberShowClasses(ordered);
  return ordered.map((cls, i) => ({ id: cls.id, sortOrder: i, classNumber: numbers.get(cls.id) ?? null }));
}

/**
 * Put a show's classes in THE order and save it, in one transaction: read the
 * classes, order them (keeping the secretary's order within each section;
 * `secretaryOrder` = a drag's new order), write sortOrder — and classNumber
 * when `numbers` — in one statement. Returns the written rows in order.
 */
export async function applyShowClassOrder(
  db: ClassOrderDb,
  showId: string,
  opts: { numbers: boolean; secretaryOrder?: readonly string[] },
) {
  return db.transaction(async (tx) => {
    const [ctx, classes] = await Promise.all([loadClassOrderContext(tx, showId), loadOrderableClasses(tx, showId)]);
    const ordered = opts.secretaryOrder
      ? orderAfterDrag(classes, opts.secretaryOrder, ctx)
      : orderShowClasses(classes, ctx);
    const rows = orderRows(ordered);
    await writeClassOrder(tx, showId, rows, { numbers: opts.numbers });
    return rows;
  });
}

/**
 * Add new classes to a show in their place (`placeNewClasses`) and save the
 * show's whole order in one transaction: one INSERT for the new rows, one
 * UPDATE for the rows already there. With `numbers`, every class is
 * renumbered down the new order; without, existing numbers stay and the new
 * classes have none until the secretary numbers them. `keepOrder`: see
 * `placeNewClasses`; `keepBreedOrder`: see `addShowBreeds`.
 */
export async function insertClassesInOrder<V extends typeof showClasses.$inferInsert>(
  db: ClassOrderDb,
  showId: string,
  values: readonly V[],
  opts: { numbers: boolean; keepOrder?: boolean; keepBreedOrder?: boolean },
) {
  if (values.length === 0) return [];
  return db.transaction(async (tx) => {
    const [show, existing, defs, breedRows] = await Promise.all([
      tx.query.shows.findFirst({ where: eq(shows.id, showId), columns: { showScope: true } }),
      loadOrderableClasses(tx, showId),
      tx.query.classDefinitions.findMany({ columns: { id: true, type: true, name: true, sortOrder: true } }),
      tx.query.breeds.findMany({
        columns: { id: true, name: true },
        with: { group: { columns: { name: true, sortOrder: true } } },
      }),
    ]);
    const defById = new Map(defs.map((d) => [d.id, d]));
    const breedById = new Map(breedRows.map((b) => [b.id, b]));
    if (isMultiBreedShow(show)) {
      await addShowBreeds(tx, showId, values.flatMap((v) => v.breedId ?? []), breedById, { given: opts.keepBreedOrder ?? false });
    }
    const ctx = await loadClassOrderContext(tx, showId);
    const added = values.map((v, i) => ({
      id: `new:${i}`,
      value: v,
      sortOrder: null,
      classNumber: null,
      sex: v.sex ?? null,
      svCoatType: v.svCoatType ?? null,
      breedId: v.breedId ?? null,
      classGroup: v.classGroup ?? null,
      breed: v.breedId ? breedById.get(v.breedId) ?? null : null,
      classDefinition: defById.get(v.classDefinitionId) ?? null,
    }));
    type Placed = (typeof existing)[number] | (typeof added)[number];
    const ordered = placeNewClasses<Placed>(existing, added, ctx, { keepOrder: opts.keepOrder });
    const rows = orderRows(ordered);
    const rowById = new Map(rows.map((r) => [r.id, r]));

    const toInsert = added.map((a) => {
      const row = rowById.get(a.id)!;
      return {
        ...a.value,
        sortOrder: row.sortOrder,
        classNumber: opts.numbers ? row.classNumber : (a.value.classNumber ?? null),
      };
    });
    // INSERTs in chunks, to stay under Postgres's bind-parameter limit.
    const inserted: (typeof showClasses.$inferSelect)[] = [];
    for (let i = 0; i < toInsert.length; i += INSERT_ROWS_PER_STATEMENT) {
      inserted.push(...(await tx.insert(showClasses).values(toInsert.slice(i, i + INSERT_ROWS_PER_STATEMENT)).returning()));
    }
    const existingRows = rows.filter((r) => !r.id.startsWith('new:'));
    if (existingRows.length > 0) await writeClassOrder(tx, showId, existingRows, { numbers: opts.numbers });
    return inserted;
  });
}
