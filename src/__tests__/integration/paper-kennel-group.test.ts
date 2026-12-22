/**
 * A Kennel Group sent in on a paper form, added by the secretary (Mandy, 22
 * Dec 2026, asked whether she should be able to: "yes can add manually").
 *
 * The money rule matters most: the club took this money itself, so it counts
 * as the club's income and is NEVER part of what Remi owes it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';

vi.mock('@/server/services/email', async () => {
  return await vi.importActual<typeof import('@/server/services/email')>('@/server/services/email');
});

import { resendMocks } from '../helpers/resend-mocks';
import { createTestCaller } from '../helpers/context';
import { testDb } from '../helpers/db';
import { makeBreed, makeSecretaryWithOrg, makeShow, makeSundryItem, makeUser } from '../helpers/factories';
import { orders, payments, shows, sundryItems } from '@/server/db/schema';
import { listBookedGroupsForShow } from '@/server/services/group-bookings';
import { computeShowMetrics } from '@/server/services/show-metrics';
import { computeSettlementItemisation } from '@/server/services/settlement-itemisation';
import { reconcileSettlement } from '@/server/services/settlement-reconciliation';
import { buildCatalogueSnapshot } from '@/server/services/catalogue-snapshot';

beforeEach(() => resendMocks.send.mockClear());

async function regional(pence = 1000) {
  const { user: secretary, org } = await makeSecretaryWithOrg();
  const breed = await makeBreed();
  const show = await makeShow({ organisationId: org.id, breedId: breed.id, status: 'entries_open', showRuleset: 'wusv' });
  const kennel = await makeSundryItem({ showId: show.id, name: 'Kennel Group', priceInPence: pence, kind: 'kennel_group' });
  return { secretary, show, kennel, caller: createTestCaller(secretary) };
}

const form = (showId: string, sundryItemId: string, over: Record<string, unknown> = {}) => ({
  showId,
  sundryItemId,
  breederName: 'Bea Breeder',
  paymentMethod: 'cash' as const,
  details: { kennelName: 'Hundark', coat: 'stock' as const, dogs: [{ name: 'Hundark Ace' }, { name: 'Hundark Bella' }, { name: 'Hundark Cody' }] },
  ...over,
});
const sent = () => (resendMocks.send.mock.calls as unknown as Array<[{ to: string; html: string }]>).map((c) => c[0]);

describe('the secretary adds a Kennel Group from a paper form', () => {
  it("is booked and printed, and the money is the club's own - never owed by Remi", async () => {
    const { show, kennel, caller } = await regional();
    await caller.secretary.addPaperKennelGroup(form(show.id, kennel.id));

    const [group] = await listBookedGroupsForShow(testDb, show.id);
    expect(group).toMatchObject({ kennelName: 'Hundark', booker: { name: 'Bea Breeder', email: null, phone: null }, paper: { paymentMethod: 'cash' } });
    const snap = await buildCatalogueSnapshot(testDb, show.id);
    expect(snap.showInfoBase.kennelGroups!.map((g) => g.kennelName)).toEqual(['Hundark']);

    const m = await computeShowMetrics(testDb, show.id);
    expect(m.offlineCollectedPence).toBe(1000);
    expect(m.clubReceivablePence).toBe(0);
    expect(m.totalClubRevenuePence).toBe(1000);
    const [order] = await testDb.select().from(orders).where(eq(orders.showId, show.id));
    expect(order).toMatchObject({ status: 'paid', totalAmount: 1000, platformFeePence: 0, stripePaymentIntentId: null });
    const pay = await testDb.select().from(payments).where(eq(payments.orderId, order!.id));
    expect(pay).toHaveLength(1);
    expect(pay[0]).toMatchObject({ amount: 1000, entryId: null, stripePaymentId: null, status: 'succeeded' });
  });

  it("the club's statement lists it under paid direct, not via Remi, and still reconciles", async () => {
    const { show, kennel, caller } = await regional();
    await caller.secretary.addPaperKennelGroup(form(show.id, kennel.id));
    const statement = await computeSettlementItemisation(testDb, show.id, {
      packageFeePence: 0, packageFeeDescription: 'none', discount: { mode: 'fixed', value: 0, label: 'none' },
    });
    expect([statement.direct.totalPence, statement.viaRemi.totalPence]).toEqual([1000, 0]);
    expect((await reconcileSettlement(testDb, show.id)).deltaPence).toBe(0);
  });

  it('every list of buyers names the breeder on the form, never the secretary who typed it in', async () => {
    const { show, kennel, caller } = await regional();
    await caller.secretary.addPaperKennelGroup(form(show.id, kennel.id, { breederEmail: 'nobody@example.test' }));
    const report = await caller.secretary.getPaymentReport({ showId: show.id });
    expect(report.rows.map((r) => r.exhibitor)).toEqual([{ name: 'Bea Breeder', email: 'nobody@example.test' }]);
    const list = await caller.secretary.getRefundableOrders({ showId: show.id });
    expect(list.map((o) => [o.exhibitor?.name, o.exhibitor?.email])).toEqual([['Bea Breeder', 'nobody@example.test']]);
  });

  it('asks how it was paid unless the group is free', async () => {
    const paid = await regional();
    await expect(
      paid.caller.secretary.addPaperKennelGroup(form(paid.show.id, paid.kennel.id, { paymentMethod: undefined })),
    ).rejects.toThrow(/how they paid/);
    expect(await listBookedGroupsForShow(testDb, paid.show.id)).toEqual([]);
    const free = await regional(0);
    await free.caller.secretary.addPaperKennelGroup(form(free.show.id, free.kennel.id, { paymentMethod: undefined }));
    expect((await listBookedGroupsForShow(testDb, free.show.id))[0]!.paper).toEqual({ paymentMethod: null });
  });

  it('a breeder who is on Remi gets it in their own My Entries, and a receipt that says how it was paid', async () => {
    const { show, kennel, caller } = await regional();
    const breeder = await makeUser({ role: 'exhibitor', name: 'Bea B', email: 'bea@example.test' });
    const res = await caller.secretary.addPaperKennelGroup(form(show.id, kennel.id, { breederEmail: ' Bea@Example.test ' }));
    expect(res.confirmationEmailedTo).toBe('bea@example.test');
    expect((await createTestCaller(breeder).orders.myGroupBookings()).map((g) => g.kennelName)).toEqual(['Hundark']);
    await vi.waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]!.to).toBe('bea@example.test');
    expect(sent()[0]!.html).toContain('Added for you by the show secretary');
    expect(sent()[0]!.html).toContain('Paid in cash');
    expect(sent()[0]!.html).toContain('Hundark Ace');
  });

  it("a breeder who isn't on Remi: no email, and it never looks like the secretary's own booking", async () => {
    const { show, kennel, caller } = await regional();
    const res = await caller.secretary.addPaperKennelGroup(form(show.id, kennel.id, { breederEmail: 'nobody@example.test' }));
    expect(res.confirmationEmailedTo).toBeNull();
    expect((await listBookedGroupsForShow(testDb, show.id))[0]!.booker).toEqual({ name: 'Bea Breeder', email: 'nobody@example.test', phone: null });
    expect(await caller.orders.myGroupBookings()).toEqual([]);
    expect(await caller.orders.myExtrasOnlyOrders()).toEqual([]);
    const summary = await caller.secretary.getExtrasSummary({ showId: show.id });
    expect(summary.sundrySections[0]!.buyers.map((b) => b.name)).toEqual(['Bea Breeder']);
    expect(sent()).toHaveLength(0);
  });

  it('can be taken off again if it was a mistake: out of the catalogue and out of the money', async () => {
    const { show, kennel, caller } = await regional();
    await caller.secretary.addPaperKennelGroup(form(show.id, kennel.id));
    const [group] = await listBookedGroupsForShow(testDb, show.id);
    await caller.secretary.removePaperKennelGroup({ showId: show.id, id: group!.id });
    expect(await listBookedGroupsForShow(testDb, show.id)).toEqual([]);
    const m = await computeShowMetrics(testDb, show.id);
    expect([m.offlineCollectedPence, m.clubReceivablePence, m.totalClubRevenuePence, m.refundedPence]).toEqual([0, 0, 0, 0]);
    // Admin totals add up payments themselves, whatever the order says.
    const [order] = await testDb.select().from(orders).where(eq(orders.showId, show.id));
    const pay = await testDb.select().from(payments).where(eq(payments.orderId, order!.id));
    expect(pay.map((p) => p.status)).toEqual(['refunded']);
    expect((await caller.secretary.getPaymentReport({ showId: show.id })).rows).toEqual([]);
    await expect(caller.secretary.removePaperKennelGroup({ showId: show.id, id: group!.id })).rejects.toThrow(/isn't there/);
  });

  it('only a paper one can be taken off this way - one bought online needs a refund', async () => {
    const { show, kennel, caller } = await regional(0);
    const breeder = await makeUser({ role: 'exhibitor' });
    await createTestCaller(breeder).orders.checkout({
      showId: show.id, entries: [], sundryItems: [{ sundryItemId: kennel.id, quantity: 1 }],
      groupBookings: [{ sundryItemId: kennel.id, ...form(show.id, kennel.id).details }],
    });
    const [group] = await listBookedGroupsForShow(testDb, show.id);
    expect(group!.paper).toBeNull();
    await expect(caller.secretary.removePaperKennelGroup({ showId: show.id, id: group!.id })).rejects.toThrow(/booked online/);
    expect(await listBookedGroupsForShow(testDb, show.id)).toHaveLength(1);
  });

  it('works after entries close, and refuses before anything is saved when something is wrong', async () => {
    const { show, kennel, caller } = await regional();
    const parking = await makeSundryItem({ showId: show.id, name: 'Parking', priceInPence: 500, kind: 'other' });
    const none = async () => expect(await testDb.select().from(orders).where(eq(orders.showId, show.id))).toHaveLength(0);
    await expect(caller.secretary.addPaperKennelGroup(form(show.id, parking.id))).rejects.toThrow(/Kennel Group/);
    await expect(caller.secretary.addPaperKennelGroup(form(show.id, kennel.id, { breederName: '  ' }))).rejects.toThrow();
    await expect(caller.secretary.addPaperKennelGroup(form(show.id, kennel.id, { details: { ...form('', '').details, kennelName: ' ' } }))).rejects.toThrow();
    const stranger = await makeSecretaryWithOrg();
    await expect(createTestCaller(stranger.user).secretary.addPaperKennelGroup(form(show.id, kennel.id))).rejects.toThrow();
    await testDb.update(shows).set({ status: 'draft' }).where(eq(shows.id, show.id));
    await expect(caller.secretary.addPaperKennelGroup(form(show.id, kennel.id))).rejects.toThrow(/accepts entries/);
    await none();
    await testDb.update(shows).set({ status: 'entries_closed' }).where(eq(shows.id, show.id));
    await testDb.update(sundryItems).set({ enabled: false }).where(eq(sundryItems.id, kennel.id));
    await expect(caller.secretary.addPaperKennelGroup(form(show.id, kennel.id))).rejects.toThrow();
    await none();
    await testDb.update(sundryItems).set({ enabled: true }).where(eq(sundryItems.id, kennel.id));
    await caller.secretary.addPaperKennelGroup(form(show.id, kennel.id));
    expect(await listBookedGroupsForShow(testDb, show.id)).toHaveLength(1);
  });
});
