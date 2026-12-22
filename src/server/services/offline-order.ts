/**
 * An order the CLUB was paid for itself - cash, cheque, bank transfer - and
 * the secretary records on Remi. ONE owner for how that money is stored: a
 * paid order with NO `stripePaymentIntentId`, which is exactly how
 * show-metrics and the settlement tell "the club already holds this" from
 * "Remi owes the club this". Used by a manual entry
 * (secretary.createManualEntry) and by a Kennel Group from a paper form
 * (services/paper-kennel-group.ts).
 * Guarded by src/__tests__/guards/offline-order-one-owner.test.ts.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import type { Database } from '@/server/db';
import { orders, payments } from '@/server/db/schema';
import { showTakesManualRecords } from '@/lib/show-status';

export function assertShowTakesManualRecords(show: { status: string }): void {
  if (!showTakesManualRecords(show)) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Show is not in a state that accepts entries' });
  }
}

export async function createOfflineOrder(
  db: Database,
  values: {
    showId: string;
    exhibitorId: string;
    totalAmount: number;
    discountGroupId?: string | null;
    regionalMembership?: string | null;
    regionalMembershipNumber?: string | null;
  },
) {
  const [order] = await db.insert(orders).values({ ...values, status: 'paid' }).returning();
  return order!;
}

/** The payment itself: no Stripe id. `entryId` is null when no dog was entered. */
export async function recordOfflinePayment(
  db: Database,
  params: { orderId: string; entryId: string | null; amount: number },
): Promise<void> {
  await db.insert(payments).values({ ...params, status: 'succeeded', type: 'initial' });
}

/**
 * Undo a record that was a mistake. The order leaves every show total, and its
 * payment is marked refunded because admin totals add up payments themselves.
 * No refund amount is written: nothing went back through Remi. Returns false
 * when it isn't a live offline order.
 */
export async function cancelOfflineOrder(db: Database, orderId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const cancelled = await tx
      .update(orders)
      .set({ status: 'cancelled' })
      .where(and(eq(orders.id, orderId), eq(orders.status, 'paid'), isNull(orders.stripePaymentIntentId)))
      .returning({ id: orders.id });
    if (cancelled.length === 0) return false;
    await tx.update(payments).set({ status: 'refunded' }).where(eq(payments.orderId, orderId));
    return true;
  });
}
