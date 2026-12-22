/**
 * A Kennel Group that came in on a paper form, added by the secretary
 * (Mandy, 22 Dec 2026). No dog is entered with it. It is an ordinary booked
 * group in every report and in the catalogue; only the money differs - the
 * club was paid directly (services/offline-order.ts).
 * The router has already checked she runs this show.
 */
import { and, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import type { Database } from '@/server/db';
import { orderGroupBookings, orders, shows, sundryItems } from '@/server/db/schema';
import { isGroupKind } from '@/lib/sundry-kind';
import type { GroupBookingDetails } from '@/lib/group-bookings';
import { sundryViolationError, validateSundrySelection } from '@/server/services/sundry-selection';
import { prepareGroupBookings, writeOrderSundryLines, type PaperBooking } from '@/server/services/group-bookings';
import {
  assertShowTakesManualRecords,
  cancelOfflineOrder,
  createOfflineOrder,
  recordOfflinePayment,
} from '@/server/services/offline-order';

export async function addPaperKennelGroup(
  db: Database,
  params: {
    showId: string;
    sundryItemId: string;
    details: GroupBookingDetails;
    paper: PaperBooking;
    /** Whose order it is: the breeder's account, else the secretary's. */
    exhibitorId: string;
  },
): Promise<{ orderId: string }> {
  const { showId, sundryItemId, paper } = params;
  const show = await db.query.shows.findFirst({ where: eq(shows.id, showId), columns: { status: true } });
  if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
  assertShowTakesManualRecords(show);

  // Every refusal comes before anything is written.
  const selection = await validateSundrySelection(db, { showId, items: [{ sundryItemId, quantity: 1 }] });
  const blocking = selection.violations.find((v) => v.kind !== 'over_max');
  if (blocking) throw sundryViolationError(blocking);
  const item = await db.query.sundryItems.findFirst({ where: eq(sundryItems.id, sundryItemId), columns: { kind: true } });
  if (!isGroupKind(item?.kind)) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: "That extra isn't a Kennel Group." });
  }
  const line = { sundryItemId, quantity: 1, unitPrice: selection.items[0]!.unitPrice };
  if (line.unitPrice > 0 && !paper.paymentMethod) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Please say how they paid.' });
  }
  const groupBookings = [{ ...params.details, sundryItemId }];
  await prepareGroupBookings(db, { lines: [line], groupBookings });

  return db.transaction(async (tx) => {
    const conn = tx as unknown as Database;
    const order = await createOfflineOrder(conn, { showId, exhibitorId: params.exhibitorId, totalAmount: line.unitPrice });
    await writeOrderSundryLines(conn, { orderId: order.id, lines: [line], groupBookings, paper });
    await recordOfflinePayment(conn, { orderId: order.id, entryId: null, amount: line.unitPrice });
    return { orderId: order.id };
  });
}

/**
 * Take a paper one off again - typed in twice, or by mistake. Its order holds
 * nothing else, so the whole order is cancelled: it leaves the catalogue and
 * every total. One booked online was paid for by card and needs a refund.
 */
export async function removePaperKennelGroup(db: Database, params: { showId: string; id: string }): Promise<void> {
  const [row] = await db
    .select({ orderId: orders.id, status: orders.status, paperBookerName: orderGroupBookings.paperBookerName, stripeId: orders.stripePaymentIntentId })
    .from(orderGroupBookings)
    .innerJoin(orders, eq(orderGroupBookings.orderId, orders.id))
    .where(and(eq(orderGroupBookings.id, params.id), eq(orderGroupBookings.showId, params.showId)));
  if (!row || row.status !== 'paid') {
    throw new TRPCError({ code: 'NOT_FOUND', message: "That Kennel Group isn't there any more." });
  }
  if (row.paperBookerName === null || row.stripeId !== null) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'This group was booked online, so it needs a refund instead. You can do that on the Financial page.',
    });
  }
  await cancelOfflineOrder(db, row.orderId);
}
