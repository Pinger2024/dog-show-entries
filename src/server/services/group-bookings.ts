/**
 * The ONE writer of an order's sundry lines and of the Kennel Group
 * details that belong to them (British Sieger, Dec 2026).
 * What a group IS lives in src/lib/group-bookings.ts; this file stores it.
 *
 * Every path that sells extras comes here: checkout and guest checkout
 * (orders.placeOrder), add-extras after entry (orders.addExtras, and the
 * Stripe webhook that applies a paid top-up), and the secretary's manual
 * entry. So a group-kind line can never be written without its details, and
 * the details can never disagree with the number of groups paid for.
 * Guarded by src/__tests__/guards/group-bookings-one-writer.test.ts.
 *
 * Money is untouched here: a group's price is its sundry item's
 * `priceInPence`, carried on the line as `unitPrice` like any extra.
 */
import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import type { Database } from '@/server/db';
import {
  catalogueEntriesWhere,
  dogs as dogsTable,
  entries,
  orderGroupBookings,
  orderSundryItems,
  orders,
  shows,
  sundryItems,
  users,
} from '@/server/db/schema';
import { entryWindowOpen } from '@/lib/show-status';
import { getPaidOrderIdsForShow, isPaidOrder } from '@/server/services/show-metrics';
import { isGroupKind, type SundryKind } from '@/lib/sundry-kind';
import type { ManualPaymentMethod } from '@/lib/manual-payment-method';
import {
  carryDogLinks,
  normaliseGroupBooking,
  publicGroupDogs,
  resolveGroupDogs,
  type GroupDogCandidate,
  type ResolvedGroupDog,
  type GroupBookingDetails,
  type GroupBookingInput,
  type GroupBookingRecord,
} from '@/lib/group-bookings';

export type SundryLineToWrite = { sundryItemId: string; quantity: number; unitPrice: number };

type ItemInfo = { id: string; name: string; kind: SundryKind; showId: string };

async function loadItems(db: Database, ids: string[]): Promise<Map<string, ItemInfo>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: sundryItems.id, name: sundryItems.name, kind: sundryItems.kind, showId: sundryItems.showId })
    .from(sundryItems)
    .where(inArray(sundryItems.id, [...new Set(ids)]));
  return new Map(rows.map((r) => [r.id, r]));
}

function bad(message: string): TRPCError {
  return new TRPCError({ code: 'BAD_REQUEST', message });
}

/**
 * Check the group details against the lines being bought and tidy them.
 * Refuses (BAD_REQUEST, plain words) when:
 *  - a group names an item that isn't a Kennel Group line in this purchase;
 *  - a group has no kennel name;
 *  - a group line's quantity is not the number of groups described.
 * Never refuses on the schedule's counts (3-5 dogs etc.) - those are soft
 * warnings only (Mandy). Returns the tidy records per sundry item.
 */
export async function prepareGroupBookings(
  db: Database,
  params: { lines: ReadonlyArray<{ sundryItemId: string; quantity: number }>; groupBookings: readonly GroupBookingInput[] },
): Promise<Map<string, GroupBookingRecord[]>> {
  const { lines, groupBookings } = params;
  const items = await loadItems(db, [...lines.map((l) => l.sundryItemId), ...groupBookings.map((g) => g.sundryItemId)]);

  const qtyByItem = new Map<string, number>();
  for (const l of lines) qtyByItem.set(l.sundryItemId, (qtyByItem.get(l.sundryItemId) ?? 0) + l.quantity);

  const byItem = new Map<string, GroupBookingRecord[]>();
  for (const g of groupBookings) {
    const item = items.get(g.sundryItemId);
    if (!item || !qtyByItem.has(g.sundryItemId) || !isGroupKind(item.kind)) {
      throw bad(
        "These group details don't match a Kennel Group in your basket. Please remove the group and add it again.",
      );
    }
    const tidy = normaliseGroupBooking(g);
    if (!tidy.ok) throw bad(tidy.message);
    const list = byItem.get(g.sundryItemId) ?? [];
    list.push(tidy.record);
    byItem.set(g.sundryItemId, list);
  }

  for (const [sundryItemId, quantity] of qtyByItem) {
    const item = items.get(sundryItemId);
    if (!item || !isGroupKind(item.kind)) continue;
    const described = byItem.get(sundryItemId)?.length ?? 0;
    if (described !== quantity) {
      throw bad(
        `Each Kennel Group needs its details (the kennel name and the dogs). ` +
          `${quantity} booked, details given for ${described}.`,
      );
    }
  }
  return byItem;
}

/** The kinds of the given lines, for callers that must refuse groups. */
export async function linesIncludeGroups(
  db: Database,
  lines: ReadonlyArray<{ sundryItemId: string }>,
): Promise<boolean> {
  const items = await loadItems(db, lines.map((l) => l.sundryItemId));
  return [...items.values()].some((i) => isGroupKind(i.kind));
}

/** What the secretary typed from a paper form. */
export type PaperBooking = {
  bookerName: string;
  bookerEmail: string | null;
  /** Null only when the group is free. */
  paymentMethod: ManualPaymentMethod | null;
  recordedByUserId: string;
};

/**
 * A paper booking whose breeder has no Remi account is filed under the
 * secretary who typed it in. It is not HER booking: it never shows in her own
 * My Entries, and reports name the breeder.
 */
export function isFiledForSomeoneElse(
  row: { paperBookerName: string | null; paperBookerEmail: string | null; recordedByUserId: string | null },
  account: { id: string; email: string | null },
): boolean {
  if (row.paperBookerName === null || row.recordedByUserId !== account.id) return false;
  return (row.paperBookerEmail ?? '').toLowerCase() !== (account.email ?? '').toLowerCase();
}

/**
 * Who a paper booking's order is really for, by order id. Every secretary
 * list that names an order's buyer checks this first: the account on the order
 * may be the secretary who typed the form in.
 */
export async function paperBookersByOrder(db: Database, showId: string): Promise<Map<string, BookedGroup['booker']>> {
  const groups = await listBookedGroupsForShow(db, showId);
  return new Map(groups.filter((g) => g.paper).map((g) => [g.orderId, g.booker]));
}

function rowValues(orderId: string, showId: string, sundryItemId: string, r: GroupBookingRecord, paper?: PaperBooking) {
  return {
    paperBookerName: paper?.bookerName ?? null,
    paperBookerEmail: paper?.bookerEmail ?? null,
    paperPaymentMethod: paper?.paymentMethod ?? null,
    recordedByUserId: paper?.recordedByUserId ?? null,
    orderId,
    showId,
    sundryItemId,
    coat: r.coat,
    kennelName: r.kennelName,
    dogs: r.dogs,
  };
}

async function orderShowId(db: Database, orderId: string): Promise<string> {
  const order = await db.query.orders.findFirst({ where: eq(orders.id, orderId), columns: { showId: true } });
  if (!order) throw new TRPCError({ code: 'NOT_FOUND', message: 'Order not found' });
  return order.showId;
}

/**
 * Write an order's sundry lines and, for each group line, its group details,
 * in ONE transaction.
 *
 * `groupBookings`: the details as the buyer sent them - validated here (the
 *   same prepareGroupBookings a caller may have run earlier to refuse before
 *   creating anything).
 * `stagedFromPaymentId`: the Stripe webhook applying a paid top-up - the
 *   details were staged by stageGroupBookings when the payment was opened,
 *   and are linked to the new lines here. Payment has already succeeded, so
 *   this never refuses.
 */
export async function writeOrderSundryLines(
  db: Database,
  params: {
    orderId: string;
    lines: readonly SundryLineToWrite[];
    groupBookings?: readonly GroupBookingInput[];
    stagedFromPaymentId?: string;
    /** The secretary is adding these from a paper form. */
    paper?: PaperBooking;
  },
): Promise<{ orderSundryItemIds: string[] }> {
  const { orderId, lines, stagedFromPaymentId } = params;
  if (lines.length === 0) {
    if ((params.groupBookings ?? []).length > 0) {
      throw bad("These group details don't match a Kennel Group in your basket.");
    }
    return { orderSundryItemIds: [] };
  }
  const showId = await orderShowId(db, orderId);
  const items = await loadItems(db, lines.map((l) => l.sundryItemId));
  const prepared = stagedFromPaymentId
    ? null
    : await prepareGroupBookings(db, { lines, groupBookings: params.groupBookings ?? [] });

  const orderSundryItemIds: string[] = [];
  await db.transaction(async (tx) => {
    const taken = new Map<string, number>();
    for (const line of lines) {
      const [osi] = await tx
        .insert(orderSundryItems)
        .values({ orderId, sundryItemId: line.sundryItemId, quantity: line.quantity, unitPrice: line.unitPrice })
        .returning({ id: orderSundryItems.id });
      orderSundryItemIds.push(osi!.id);
      if (!isGroupKind(items.get(line.sundryItemId)?.kind)) continue;

      if (prepared) {
        const start = taken.get(line.sundryItemId) ?? 0;
        const records = (prepared.get(line.sundryItemId) ?? []).slice(start, start + line.quantity);
        taken.set(line.sundryItemId, start + records.length);
        if (records.length > 0) {
          await tx.insert(orderGroupBookings).values(
            records.map((r) => ({
              ...rowValues(orderId, showId, line.sundryItemId, r, params.paper),
              orderSundryItemId: osi!.id,
            })),
          );
        }
      } else {
        const staged = await tx
          .select({ id: orderGroupBookings.id })
          .from(orderGroupBookings)
          .where(
            and(
              eq(orderGroupBookings.orderId, orderId),
              eq(orderGroupBookings.sundryItemId, line.sundryItemId),
              eq(orderGroupBookings.pendingPaymentId, stagedFromPaymentId!),
              isNull(orderGroupBookings.orderSundryItemId),
            ),
          )
          .orderBy(asc(orderGroupBookings.createdAt), asc(orderGroupBookings.id))
          .limit(line.quantity);
        if (staged.length !== line.quantity) {
          console.error(
            `[group-bookings] order ${orderId}: ${line.quantity} group(s) paid for item ${line.sundryItemId}, ${staged.length} staged`,
          );
        }
        if (staged.length > 0) {
          await tx
            .update(orderGroupBookings)
            .set({ orderSundryItemId: osi!.id })
            .where(inArray(orderGroupBookings.id, staged.map((s) => s.id)));
        }
      }
    }
  });
  return { orderSundryItemIds };
}

/**
 * Add-extras with a card payment: the lines are written only when Stripe
 * says the payment succeeded (the webhook), but the group details exist only
 * now - so they are stored against the payment, unlinked (and so invisible
 * everywhere), and writeOrderSundryLines links them on success.
 */
export async function stageGroupBookings(
  db: Database,
  params: {
    orderId: string;
    paymentId: string;
    lines: ReadonlyArray<{ sundryItemId: string; quantity: number }>;
    groupBookings: readonly GroupBookingInput[];
  },
): Promise<void> {
  const prepared = await prepareGroupBookings(db, params);
  if (prepared.size === 0) return;
  const showId = await orderShowId(db, params.orderId);
  await db.insert(orderGroupBookings).values(
    [...prepared].flatMap(([sundryItemId, records]) =>
      records.map((r) => ({ ...rowValues(params.orderId, showId, sundryItemId, r), pendingPaymentId: params.paymentId })),
    ),
  );
}

/** A secretary correcting a group's details (kennel name, coat, dogs). */
export async function updateGroupBooking(
  db: Database,
  params: { id: string; showId: string; details: GroupBookingDetails },
): Promise<GroupBookingRecord & { id: string }> {
  const row = await db.query.orderGroupBookings.findFirst({
    where: and(eq(orderGroupBookings.id, params.id), eq(orderGroupBookings.showId, params.showId)),
    columns: { id: true, dogs: true },
  });
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' });
  const tidy = normaliseGroupBooking(params.details);
  if (!tidy.ok) throw bad(tidy.message);
  // The secretary's "which entry is this dog" picks stay with every dog
  // whose name is unchanged; the edit itself can never set one.
  const r = { ...tidy.record, dogs: carryDogLinks(row.dogs ?? [], tidy.record.dogs) };
  await db
    .update(orderGroupBookings)
    .set({ coat: r.coat, kennelName: r.kennelName, dogs: r.dogs, updatedAt: new Date() })
    .where(eq(orderGroupBookings.id, row.id));
  return { id: row.id, ...r };
}

/**
 * The booker changing their own group (Mandy, Dec 2026): the person whose
 * order it is, while entries are open (entryWindowOpen - the one owner of
 * "entries are open"); after that only the secretary. Another person's group,
 * or one not booked (unpaid, cancelled, refunded), is "not found" - never a
 * hint that it exists. Same writer as the secretary's edit. Returns names
 * only: whether a dog matched an entry is the secretary's business.
 */
export async function updateGroupBookingAsBooker(
  db: Database,
  params: { id: string; userId: string; details: GroupBookingDetails },
) {
  const [row] = await db
    .select({
      id: orderGroupBookings.id,
      showId: orderGroupBookings.showId,
      orderId: orderGroupBookings.orderId,
      linked: orderGroupBookings.orderSundryItemId,
      exhibitorId: orders.exhibitorId,
      showStatus: shows.status,
      entryCloseDate: shows.entryCloseDate,
    })
    .from(orderGroupBookings)
    .innerJoin(orders, eq(orderGroupBookings.orderId, orders.id))
    .innerJoin(shows, eq(orderGroupBookings.showId, shows.id))
    .where(eq(orderGroupBookings.id, params.id));
  const notFound = new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' });
  if (!row || row.exhibitorId !== params.userId || !row.linked) throw notFound;
  if (!(await getPaidOrderIdsForShow(db, row.showId)).includes(row.orderId)) throw notFound;
  if (!entryWindowOpen({ status: row.showStatus, entryCloseDate: row.entryCloseDate })) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Entries have closed, so this group can only be changed by the show secretary now. Please contact them.',
    });
  }
  const updated = await updateGroupBooking(db, { id: row.id, showId: row.showId, details: params.details });
  return { ...updated, dogs: publicGroupDogs(updated.dogs), showId: row.showId };
}

/**
 * The signed-in person's own booked groups, every show - for My Entries.
 * Names only (publicGroupDogs), never which entry a dog was matched to.
 */
export async function listMyGroupBookings(db: Database, userId: string) {
  const rows = await db
    .select({
      id: orderGroupBookings.id,
      orderId: orderGroupBookings.orderId,
      showId: orderGroupBookings.showId,
      itemName: sundryItems.name,
      coat: orderGroupBookings.coat,
      kennelName: orderGroupBookings.kennelName,
      dogs: orderGroupBookings.dogs,
      showStatus: shows.status,
      entryCloseDate: shows.entryCloseDate,
      accountId: users.id,
      accountEmail: users.email,
      paperBookerName: orderGroupBookings.paperBookerName,
      paperBookerEmail: orderGroupBookings.paperBookerEmail,
      recordedByUserId: orderGroupBookings.recordedByUserId,
    })
    .from(orderGroupBookings)
    .innerJoin(orders, eq(orderGroupBookings.orderId, orders.id))
    .innerJoin(users, eq(orders.exhibitorId, users.id))
    .innerJoin(shows, eq(orderGroupBookings.showId, shows.id))
    .innerJoin(sundryItems, eq(orderGroupBookings.sundryItemId, sundryItems.id))
    .where(
      and(
        eq(orders.exhibitorId, userId),
        isPaidOrder(),
        isNotNull(orderGroupBookings.orderSundryItemId),
      ),
    )
    .orderBy(asc(orderGroupBookings.createdAt), asc(orderGroupBookings.id));
  return rows
    .filter((r) => !isFiledForSomeoneElse(r, { id: r.accountId, email: r.accountEmail }))
    .map((r) => ({
      id: r.id,
      orderId: r.orderId,
      showId: r.showId,
      itemName: r.itemName,
      coat: r.coat,
      kennelName: r.kennelName,
      dogs: publicGroupDogs(r.dogs ?? []),
      canEdit: entryWindowOpen({ status: r.showStatus, entryCloseDate: r.entryCloseDate }),
    }));
}

/**
 * The show's confirmed entries a group dog could be - the catalogue and the
 * SECRETARY only (never an exhibitor-facing procedure). The catalogue number
 * is the stored one (services/catalogue-numbering.ts owns it, one per dog).
 */
export async function groupDogCandidates(db: Database, showId: string): Promise<GroupDogCandidate[]> {
  const rows = await db
    .select({
      entryId: entries.id,
      dogId: dogsTable.id,
      registeredName: dogsTable.registeredName,
      catalogueNumber: entries.catalogueNumber,
    })
    .from(entries)
    .innerJoin(dogsTable, eq(entries.dogId, dogsTable.id))
    // Exactly the entries the catalogue prints (one owner).
    .where(catalogueEntriesWhere(showId));
  return rows;
}

/** Booked groups with each dog resolved to its entry (resolveGroupDogs). */
export type BookedGroupWithDogs = BookedGroup & { resolvedDogs: ResolvedGroupDog[] };

export async function listBookedGroupsWithDogs(db: Database, showId: string): Promise<BookedGroupWithDogs[]> {
  const groups = await listBookedGroupsForShow(db, showId);
  if (groups.length === 0) return [];
  const candidates = await groupDogCandidates(db, showId);
  return groups.map((g) => ({ ...g, resolvedDogs: resolveGroupDogs(g.dogs, candidates) }));
}

/**
 * The secretary says which entry a group dog is (or clears it, back to
 * matching by name). The entry must be a confirmed entry at this show.
 */
export async function linkGroupDog(
  db: Database,
  params: { showId: string; id: string; dogIndex: number; dogName: string; entryId: string | null },
) {
  const row = await db.query.orderGroupBookings.findFirst({
    where: and(eq(orderGroupBookings.id, params.id), eq(orderGroupBookings.showId, params.showId)),
    columns: { id: true, dogs: true },
  });
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' });
  const dogs = [...(row.dogs ?? [])];
  const dog = dogs[params.dogIndex];
  // The booker may have changed the group since the secretary's page loaded.
  if (!dog || dog.name !== params.dogName) {
    throw new TRPCError({
      code: 'CONFLICT',
      message: 'This group has just been changed. Please look at it again and pick the entry once more.',
    });
  }
  if (params.entryId) {
    const ok = (await groupDogCandidates(db, params.showId)).some((c) => c.entryId === params.entryId);
    if (!ok) throw bad('That entry is not a confirmed entry at this show.');
    dogs[params.dogIndex] = { name: dog.name, entryId: params.entryId };
  } else {
    dogs[params.dogIndex] = { name: dog.name };
  }
  await db.update(orderGroupBookings).set({ dogs, updatedAt: new Date() }).where(eq(orderGroupBookings.id, row.id));
}

export type BookedGroup = GroupBookingRecord & {
  id: string;
  orderId: string;
  sundryItemId: string;
  itemName: string;
  booker: { name: string | null; email: string | null; phone: string | null };
  /** Set when the secretary added it from a paper form; null = booked online. */
  paper: { paymentMethod: ManualPaymentMethod | null } | null;
  createdAt: Date;
};

const bookedColumns = {
  id: orderGroupBookings.id,
  orderId: orderGroupBookings.orderId,
  sundryItemId: orderGroupBookings.sundryItemId,
  itemName: sundryItems.name,
  coat: orderGroupBookings.coat,
  kennelName: orderGroupBookings.kennelName,
  dogs: orderGroupBookings.dogs,
  createdAt: orderGroupBookings.createdAt,
  bookerName: users.name,
  bookerEmail: users.email,
  bookerPhone: users.phone,
  accountId: users.id,
  paperBookerName: orderGroupBookings.paperBookerName,
  paperBookerEmail: orderGroupBookings.paperBookerEmail,
  paperPaymentMethod: orderGroupBookings.paperPaymentMethod,
  recordedByUserId: orderGroupBookings.recordedByUserId,
};

function toBooked(r: {
  id: string; orderId: string; sundryItemId: string; itemName: string;
  coat: GroupBookingRecord['coat']; kennelName: string;
  dogs: GroupBookingRecord['dogs']; createdAt: Date;
  bookerName: string | null; bookerEmail: string | null; bookerPhone: string | null;
  accountId: string; paperBookerName: string | null; paperBookerEmail: string | null;
  paperPaymentMethod: ManualPaymentMethod | null; recordedByUserId: string | null;
}): BookedGroup {
  const someoneElse = isFiledForSomeoneElse(r, { id: r.accountId, email: r.bookerEmail });
  return {
    id: r.id,
    orderId: r.orderId,
    sundryItemId: r.sundryItemId,
    itemName: r.itemName,
    coat: r.coat,
    kennelName: r.kennelName,
    dogs: r.dogs ?? [],
    createdAt: r.createdAt,
    booker: someoneElse
      ? { name: r.paperBookerName, email: r.paperBookerEmail, phone: null }
      : { name: r.bookerName ?? r.paperBookerName, email: r.bookerEmail, phone: r.bookerPhone },
    paper: r.paperBookerName === null ? null : { paymentMethod: r.paperPaymentMethod },
  };
}

/**
 * Every group booked at a show: linked to its sundry line (so a top-up that
 * was never paid is out) on a PAID order - the same "paid" every report uses
 * (getPaidOrderIdsForShow), so refunded and cancelled orders are out.
 * The catalogue and the secretary's reports both read this.
 */
/**
 * Does any group booking - booked, or waiting on an add-extras payment -
 * point at this item? Then the item can't be deleted outright (the waiting
 * payment may still go through and must find it), only hidden.
 */
export async function groupBookingsReferenceItem(db: Database, sundryItemId: string): Promise<boolean> {
  const row = await db.query.orderGroupBookings.findFirst({
    where: eq(orderGroupBookings.sundryItemId, sundryItemId),
    columns: { id: true },
  });
  return !!row;
}

export async function listBookedGroupsForShow(db: Database, showId: string): Promise<BookedGroup[]> {
  const paid = await getPaidOrderIdsForShow(db, showId);
  if (paid.length === 0) return [];
  const rows = await db
    .select(bookedColumns)
    .from(orderGroupBookings)
    .innerJoin(orders, eq(orderGroupBookings.orderId, orders.id))
    .innerJoin(users, eq(orders.exhibitorId, users.id))
    .innerJoin(sundryItems, eq(orderGroupBookings.sundryItemId, sundryItems.id))
    .where(
      and(
        eq(orderGroupBookings.showId, showId),
        isNotNull(orderGroupBookings.orderSundryItemId),
        inArray(orderGroupBookings.orderId, paid),
      ),
    )
    .orderBy(asc(orderGroupBookings.createdAt), asc(orderGroupBookings.id));
  return rows.map(toBooked);
}

/** The groups on one order (linked lines only) - for its receipts. Pass the
 *  lines just added to list only the groups bought with them. */
export async function listGroupBookingsForOrder(
  db: Database,
  orderId: string,
  onlyOrderSundryItemIds?: readonly string[],
): Promise<BookedGroup[]> {
  if (onlyOrderSundryItemIds && onlyOrderSundryItemIds.length === 0) return [];
  const rows = await db
    .select(bookedColumns)
    .from(orderGroupBookings)
    .innerJoin(orders, eq(orderGroupBookings.orderId, orders.id))
    .innerJoin(users, eq(orders.exhibitorId, users.id))
    .innerJoin(sundryItems, eq(orderGroupBookings.sundryItemId, sundryItems.id))
    .where(
      and(
        eq(orderGroupBookings.orderId, orderId),
        onlyOrderSundryItemIds
          ? inArray(orderGroupBookings.orderSundryItemId, [...onlyOrderSundryItemIds])
          : isNotNull(orderGroupBookings.orderSundryItemId),
      ),
    )
    .orderBy(asc(orderGroupBookings.createdAt), asc(orderGroupBookings.id));
  return rows.map(toBooked);
}
