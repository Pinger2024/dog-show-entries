/**
 * Kennel Groups at a regional show (British Sieger, Mandy Dec 2026). Booked
 * as extras - the price is the sundry item's own price, which the secretary
 * sets per show and may be £0 - with each group's details (kennel, coat, the
 * dogs' names) stored by the ONE writer, services/group-bookings.ts, on every
 * path that sells extras. Progeny Groups are NOT sold (Mandy, 16 Dec 2026):
 * the last describe block proves nothing accepts them as an extra.
 */
import { describe, it, expect, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import * as stripeService from '@/server/services/stripe';
import {
  orders,
  orderGroupBookings,
  orderSundryItems,
  payments,
  shows,
  sundryItems as sundryItemsTable,
} from '@/server/db/schema';
import { createCaller } from '@/server/trpc/router';
import { resetGuestCheckoutLimits } from '@/server/services/rate-limit';
import { listBookedGroupsForShow } from '@/server/services/group-bookings';
import {
  buildCatalogueSnapshot,
  computeSnapshotHash,
  renderCatalogueFromSnapshot,
} from '@/server/services/catalogue-snapshot';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import {
  makeBreed,
  makeDog,
  makeEntry,
  makeOrder,
  makeSecretaryWithOrg,
  makeShow,
  makeShowClass,
  makeUser,
} from '../helpers/factories';
import { injectStripeEvent, buildStripeWebhookRequest } from '../helpers/stripe-event';
import { POST as stripeWebhook } from '@/app/api/webhooks/stripe/route';

type Kind = 'kennel_group' | 'printed_catalogue';

async function regionalShow(opts: { kennelPence?: number; status?: 'entries_open' | 'entries_closed' } = {}) {
  const { user: secretary, org } = await makeSecretaryWithOrg();
  const breed = await makeBreed();
  const show = await makeShow({
    organisationId: org.id,
    breedId: breed.id,
    status: opts.status ?? 'entries_open',
    showRuleset: 'wusv',
  });
  const item = async (name: string, kind: Kind, priceInPence: number) =>
    (await testDb.insert(sundryItemsTable).values({ showId: show.id, name, kind, priceInPence, enabled: true }).returning())[0]!;
  const kennel = await item('Kennel Group', 'kennel_group', opts.kennelPence ?? 1000);
  const catalogue = await item('Printed Catalogue', 'printed_catalogue', 500);
  return { secretary, org, breed, show, kennel, catalogue };
}

const dogs = (...names: string[]) => names.map((name) => ({ name }));

function pdfText(pdf: Buffer): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'group-bookings-'));
  try {
    const file = path.join(dir, 'doc.pdf');
    writeFileSync(file, pdf);
    return execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function kennelGroup(sundryItemId: string, coat: 'long_stock' | 'stock', kennelName = 'vom Haus') {
  return {
    sundryItemId,
    kennelName,
    coat,
    dogs: dogs(`${coat} One`, `${coat} Two`, `${coat} Three`),
  };
}

/**
 * A database from an earlier build of this branch, when Progeny Groups were
 * sold, holds a 'progeny_group' sundry kind (Postgres can't drop an enum
 * value). Recreate one such item by raw SQL - this build's types can't.
 */
async function legacyProgenyItem(showId: string): Promise<string> {
  await testDb.execute(sql.raw(`ALTER TYPE sundry_kind ADD VALUE IF NOT EXISTS 'progeny_group'`));
  const rows = (await testDb.execute(sql`
    INSERT INTO sundry_items (show_id, name, kind, price_in_pence, enabled)
    VALUES (${showId}, 'Progeny Group', 'progeny_group', 1500, true)
    RETURNING id
  `)) as unknown as Array<{ id: string }>;
  return rows[0]!.id;
}

async function settleByWebhook(orderId: string) {
  const order = await testDb.query.orders.findFirst({ where: eq(orders.id, orderId) });
  const metadata = vi.mocked(stripeService.createPaymentIntent).mock.calls.at(-1)![1];
  injectStripeEvent({ type: 'payment_intent.succeeded', data: { object: { id: order!.stripePaymentIntentId, metadata } } });
  expect((await stripeWebhook(buildStripeWebhookRequest() as never)).status).toBe(200);
}

async function groupRows(orderId: string) {
  return testDb.query.orderGroupBookings.findMany({ where: eq(orderGroupBookings.orderId, orderId) });
}

async function paidEntryOnRegional(opts: { kennelPence?: number } = {}) {
  const ctx = await regionalShow(opts);
  const exhibitor = await makeUser({ role: 'exhibitor' });
  const showClass = await makeShowClass({ showId: ctx.show.id, breedId: ctx.breed.id, entryFee: 1000 });
  const dog = await makeDog({ ownerId: exhibitor.id, breedId: ctx.breed.id });
  const order = await makeOrder({ showId: ctx.show.id, exhibitorId: exhibitor.id, status: 'paid', totalAmount: 1000 });
  const entry = await makeEntry({
    showId: ctx.show.id, dogId: dog.id, exhibitorId: exhibitor.id, status: 'confirmed', totalFee: 1000, orderId: order.id,
  });
  void showClass;
  return { ...ctx, exhibitor, order, entry };
}

describe('Kennel Groups - booking journey', () => {
  it('extras-only checkout: two Kennel Groups (Long + Short); the total is the items\' prices; details stored on their lines', async () => {
    const { show, kennel, catalogue } = await regionalShow();
    const breeder = await makeUser({ role: 'exhibitor', name: 'Bea Breeder' });

    const result = await createTestCaller(breeder).orders.checkout({
      showId: show.id,
      entries: [],
      sundryItems: [
        { sundryItemId: kennel.id, quantity: 2 },
        { sundryItemId: catalogue.id, quantity: 1 },
      ],
      groupBookings: [
        kennelGroup(kennel.id, 'long_stock'),
        { ...kennelGroup(kennel.id, 'stock'), dogs: dogs('Pup A', ' ', 'Pup B') },
      ],
    });
    expect(result.totalAmount).toBe(2 * 1000 + 500);
    expect(result.freeEntry).toBe(false);

    const lines = await testDb.query.orderSundryItems.findMany({ where: eq(orderSundryItems.orderId, result.orderId) });
    const kennelLine = lines.find((l) => l.sundryItemId === kennel.id)!;
    expect(kennelLine.quantity).toBe(2);
    expect(kennelLine.unitPrice).toBe(1000);

    const rows = await groupRows(result.orderId);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.coat).sort()).toEqual(['long_stock', 'stock']);
    expect(rows.every((r) => r.orderSundryItemId === kennelLine.id && r.kennelName === 'vom Haus')).toBe(true);
    expect(rows.find((r) => r.coat === 'stock')!.dogs).toEqual(dogs('Pup A', 'Pup B')); // blank box dropped
    expect(rows.every((r) => r.showId === show.id && r.placement === null)).toBe(true);

    // Not booked until paid.
    expect(await listBookedGroupsForShow(testDb, show.id)).toHaveLength(0);
    await settleByWebhook(result.orderId);
    const booked = await listBookedGroupsForShow(testDb, show.id);
    expect(booked).toHaveLength(2);
    expect(booked[0]!.booker.name).toBe('Bea Breeder');
  });

  it('guest checkout (no sign-in, no dog) books a Kennel Group under the typed email', async () => {
    resetGuestCheckoutLimits();
    const { show, kennel } = await regionalShow();
    const guest = createCaller({ db: testDb, session: null, impersonating: null, callerIsAdmin: false, clientIp: '203.0.113.9' });
    const result = await guest.orders.guestCheckout({
      showId: show.id,
      sundryItems: [{ sundryItemId: kennel.id, quantity: 1 }],
      groupBookings: [kennelGroup(kennel.id, 'stock', '  vom   Haus ')],
      buyer: { name: 'Dee Damowner', email: 'dee@test.local' },
    });
    expect(result.totalAmount).toBe(1000);
    const rows = await groupRows(result.orderId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.kennelName).toBe('vom Haus'); // tidied
    const order = await testDb.query.orders.findFirst({ where: eq(orders.id, result.orderId), with: { exhibitor: true } });
    expect(order!.exhibitor.email).toBe('dee@test.local');
  });

  it('a group priced at £0 books free: order paid at once, no Stripe, group booked', async () => {
    const { show, kennel } = await regionalShow({ kennelPence: 0 });
    const breeder = await makeUser({ role: 'exhibitor' });
    vi.mocked(stripeService.createPaymentIntent).mockClear();
    const result = await createTestCaller(breeder).orders.checkout({
      showId: show.id,
      entries: [],
      sundryItems: [{ sundryItemId: kennel.id, quantity: 1 }],
      groupBookings: [kennelGroup(kennel.id, 'stock')],
    });
    expect(result.totalAmount).toBe(0);
    expect(result.freeEntry).toBe(true);
    expect(stripeService.createPaymentIntent).not.toHaveBeenCalled();
    const order = await testDb.query.orders.findFirst({ where: eq(orders.id, result.orderId) });
    expect(order!.status).toBe('paid');
    expect(order!.platformFeePence).toBe(0);
    expect(await listBookedGroupsForShow(testDb, show.id)).toHaveLength(1);
  });

  it('refuses, before anything is written, when the details do not match the groups bought', async () => {
    const { show, kennel, catalogue } = await regionalShow();
    const breeder = await makeUser({ role: 'exhibitor' });
    const caller = createTestCaller(breeder);

    // Two booked, one described.
    await expect(
      caller.orders.checkout({
        showId: show.id,
        entries: [],
        sundryItems: [{ sundryItemId: kennel.id, quantity: 2 }],
        groupBookings: [kennelGroup(kennel.id, 'long_stock')],
      }),
    ).rejects.toThrow(/Each Kennel Group needs its details.*2 booked, details given for 1/);
    // A group item with no details at all.
    await expect(
      caller.orders.checkout({ showId: show.id, entries: [], sundryItems: [{ sundryItemId: kennel.id, quantity: 1 }] }),
    ).rejects.toThrow(/Each Kennel Group needs its details/);
    // Details for a group not in the basket.
    await expect(
      caller.orders.checkout({
        showId: show.id,
        entries: [],
        sundryItems: [{ sundryItemId: catalogue.id, quantity: 1 }],
        groupBookings: [{ ...kennelGroup(kennel.id, 'stock') }],
      }),
    ).rejects.toThrow(/don't match a Kennel Group in your basket/);
    // Details against an item that isn't a group.
    await expect(
      caller.orders.checkout({
        showId: show.id,
        entries: [],
        sundryItems: [{ sundryItemId: catalogue.id, quantity: 1 }],
        groupBookings: [kennelGroup(catalogue.id, 'stock')],
      }),
    ).rejects.toThrow(/don't match/);
    // No kennel name.
    await expect(
      caller.orders.checkout({
        showId: show.id,
        entries: [],
        sundryItems: [{ sundryItemId: kennel.id, quantity: 1 }],
        groupBookings: [kennelGroup(kennel.id, 'stock', '   ')],
      }),
    ).rejects.toThrow(/kennel name/);

    expect(await testDb.query.orders.findMany({ where: eq(orders.showId, show.id) })).toHaveLength(0);
    expect(await testDb.select().from(orderGroupBookings)).toHaveLength(0);
  });

  it('never refuses on the schedule\'s counts - a Kennel Group of 1 dog books (soft warning only)', async () => {
    const { show, kennel } = await regionalShow();
    const breeder = await makeUser({ role: 'exhibitor' });
    const result = await createTestCaller(breeder).orders.checkout({
      showId: show.id,
      entries: [],
      sundryItems: [{ sundryItemId: kennel.id, quantity: 1 }],
      groupBookings: [{ ...kennelGroup(kennel.id, 'stock'), dogs: dogs('Only One') }],
    });
    expect((await groupRows(result.orderId))[0]!.dogs).toEqual(dogs('Only One'));
  });


  it('add extras after entry, free: the group is written at once on its line', async () => {
    const { show, kennel, exhibitor, order, entry } = await paidEntryOnRegional({ kennelPence: 0 });
    const res = await createTestCaller(exhibitor).orders.addExtras({
      orderId: order.id,
      entryId: entry.id,
      items: [{ sundryItemId: kennel.id, quantity: 1 }],
      groupBookings: [kennelGroup(kennel.id, 'long_stock')],
    });
    expect(res.requiresPayment).toBe(false);
    const rows = await groupRows(order.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.orderSundryItemId).not.toBeNull();
    expect(await listBookedGroupsForShow(testDb, show.id)).toHaveLength(1);
  });

  it('add extras after entry, paid: details wait unlinked (invisible) until the webhook applies the payment', async () => {
    const { show, kennel, exhibitor, order, entry } = await paidEntryOnRegional();
    vi.mocked(stripeService.createPaymentIntent).mockClear();
    await expect(
      createTestCaller(exhibitor).orders.addExtras({
        orderId: order.id, entryId: entry.id, items: [{ sundryItemId: kennel.id, quantity: 1 }],
      }),
    ).rejects.toThrow(/Each Kennel Group needs its details/);
    expect(stripeService.createPaymentIntent).not.toHaveBeenCalled();

    const res = await createTestCaller(exhibitor).orders.addExtras({
      orderId: order.id,
      entryId: entry.id,
      items: [{ sundryItemId: kennel.id, quantity: 1 }],
      groupBookings: [kennelGroup(kennel.id, 'stock', 'Haus Short')],
    });
    expect(res.requiresPayment).toBe(true);
    const staged = await groupRows(order.id);
    expect(staged).toHaveLength(1);
    expect(staged[0]!.orderSundryItemId).toBeNull();
    expect(staged[0]!.pendingPaymentId).not.toBeNull();
    expect(await listBookedGroupsForShow(testDb, show.id)).toHaveLength(0); // order is paid, but this top-up isn't

    const pay = await testDb.query.payments.findFirst({ where: and(eq(payments.orderId, order.id), eq(payments.type, 'adjustment')) });
    const metadata = vi.mocked(stripeService.createPaymentIntent).mock.calls.at(-1)![1];
    injectStripeEvent({ type: 'payment_intent.succeeded', data: { object: { id: pay!.stripePaymentId, metadata } } });
    expect((await stripeWebhook(buildStripeWebhookRequest() as never)).status).toBe(200);

    const linked = await groupRows(order.id);
    expect(linked).toHaveLength(1);
    const line = await testDb.query.orderSundryItems.findFirst({ where: eq(orderSundryItems.orderId, order.id) });
    expect(linked[0]!.orderSundryItemId).toBe(line!.id);
    const booked = await listBookedGroupsForShow(testDb, show.id);
    expect(booked.map((g) => g.kennelName)).toEqual(['Haus Short']);

    // A replay links nothing twice.
    injectStripeEvent({ type: 'payment_intent.succeeded', data: { object: { id: pay!.stripePaymentId, metadata } } });
    await stripeWebhook(buildStripeWebhookRequest() as never);
    expect(await testDb.query.orderSundryItems.findMany({ where: eq(orderSundryItems.orderId, order.id) })).toHaveLength(1);
    expect(await listBookedGroupsForShow(testDb, show.id)).toHaveLength(1);
  });

  it('manual entry refuses a group item with a clear message, writing nothing', async () => {
    const { secretary, show, breed, kennel } = await regionalShow();
    const exhibitor = await makeUser({ role: 'exhibitor', email: 'postal@test.local' });
    const dog = await makeDog({ ownerId: exhibitor.id, breedId: breed.id });
    const cls = await makeShowClass({ showId: show.id, breedId: breed.id, entryFee: 1000 });
    await expect(
      createTestCaller(secretary).secretary.createManualEntry({
        showId: show.id,
        dogId: dog.id,
        classIds: [cls.id],
        exhibitorEmail: exhibitor.email,
        sundryItems: [{ sundryItemId: kennel.id, quantity: 1 }],
      }),
    ).rejects.toThrow(/can't be added to a manual entry.*Kennel & Progeny Groups page/);
    expect(await testDb.query.orders.findMany({ where: eq(orders.showId, show.id) })).toHaveLength(0);
  });
});

describe('Kennel Groups - secretary', () => {
  it('group kinds can be created on a regional show only', async () => {
    const { user, org } = await makeSecretaryWithOrg();
    const caller = createTestCaller(user as never);
    const rkc = await makeShow({ organisationId: org.id, showRuleset: 'rkc' });
    const wusv = await makeShow({ organisationId: org.id, showRuleset: 'wusv' });
    await expect(
      caller.secretary.createSundryItem({ showId: rkc.id, name: 'Kennel Group', kind: 'kennel_group', priceInPence: 0 }),
    ).rejects.toThrow(/only be offered at regional shows/);
    await expect(
      caller.secretary.bulkCreateSundryItems({
        showId: rkc.id, items: [{ name: 'Kennel Group', kind: 'kennel_group', priceInPence: 0 }],
      }),
    ).rejects.toThrow(/only be offered at regional shows/);
    const plain = await caller.secretary.createSundryItem({ showId: rkc.id, name: 'Raffle', kind: 'other', priceInPence: 100 });
    await expect(
      caller.secretary.updateSundryItem({ id: plain!.id, showId: rkc.id, kind: 'kennel_group' }),
    ).rejects.toThrow(/only be offered at regional shows/);

    const made = await caller.secretary.createSundryItem({
      showId: wusv.id, name: 'Kennel Group', kind: 'kennel_group', priceInPence: 0,
    });
    expect(made!.kind).toBe('kennel_group');
    expect(made!.priceInPence).toBe(0);
  });

  it('an item already bought cannot switch into or out of being a group', async () => {
    const { secretary, show, kennel, catalogue } = await regionalShow({ kennelPence: 0 });
    const breeder = await makeUser({ role: 'exhibitor' });
    await createTestCaller(breeder).orders.checkout({
      showId: show.id, entries: [],
      sundryItems: [{ sundryItemId: kennel.id, quantity: 1 }, { sundryItemId: catalogue.id, quantity: 1 }],
      groupBookings: [kennelGroup(kennel.id, 'stock')],
    });
    const caller = createTestCaller(secretary);
    await expect(caller.secretary.updateSundryItem({ id: kennel.id, showId: show.id, kind: 'other' })).rejects.toThrow(
      /already been bought/,
    );
    await expect(
      caller.secretary.updateSundryItem({ id: catalogue.id, showId: show.id, kind: 'kennel_group' }),
    ).rejects.toThrow(/already been bought/);
    // Price and name can still change.
    const ok = await caller.secretary.updateSundryItem({ id: kennel.id, showId: show.id, priceInPence: 2500, name: 'Kennel Group (BRG)' });
    expect(ok.priceInPence).toBe(2500);
  });

  it('the report lists each booked group with its booker; the secretary can correct its details', async () => {
    const { secretary, show, kennel } = await regionalShow({ kennelPence: 0 });
    const breeder = await makeUser({ role: 'exhibitor', name: 'Bea Breeder', email: 'bea@test.local' });
    await createTestCaller(breeder).orders.checkout({
      showId: show.id, entries: [],
      sundryItems: [{ sundryItemId: kennel.id, quantity: 1 }],
      groupBookings: [kennelGroup(kennel.id, 'long_stock')],
    });
    const caller = createTestCaller(secretary);
    const summary = await caller.secretary.getExtrasSummary({ showId: show.id });
    expect(summary.groupBookings).toHaveLength(1);
    const k = summary.groupBookings[0]!;
    expect(k.booker.email).toBe('bea@test.local');
    expect(k.dogs.map((d) => d.name)).toEqual(['long_stock One', 'long_stock Two', 'long_stock Three']);

    const edited = await caller.secretary.updateGroupBooking({
      showId: show.id,
      id: k.id,
      details: { kennelName: ' vom Haus Neu ', coat: 'stock', dogs: dogs('A', '', 'B') },
    });
    expect(edited).toMatchObject({ kennelName: 'vom Haus Neu', coat: 'stock', dogs: dogs('A', 'B') });
    const row = await testDb.query.orderGroupBookings.findFirst({ where: eq(orderGroupBookings.id, k.id) });
    expect(row).toMatchObject({ kennelName: 'vom Haus Neu', coat: 'stock' });

    // A progeny-shaped edit is not a Kennel Group's details.
    await expect(
      caller.secretary.updateGroupBooking({
        showId: show.id, id: k.id, details: { groupType: 'progeny', parentRole: 'dam', parentName: 'X', dogs: [] } as never,
      }),
    ).rejects.toThrow();

    // Another club's secretary can't touch it.
    const { user: stranger } = await makeSecretaryWithOrg();
    await expect(
      createTestCaller(stranger as never).secretary.updateGroupBooking({
        showId: show.id, id: k.id, details: { kennelName: 'Hijack', coat: 'stock', dogs: [] },
      }),
    ).rejects.toThrow();
  });
});

describe('Kennel Groups - abandoned checkouts and deletes', () => {
  it('an abandoned checkout\'s groups never show; the next checkout cancels it and only its own groups are booked', async () => {
    const { show, kennel } = await regionalShow();
    const breeder = await makeUser({ role: 'exhibitor', name: 'Bea Breeder' });
    const first = await createTestCaller(breeder).orders.checkout({
      showId: show.id, entries: [], sundryItems: [{ sundryItemId: kennel.id, quantity: 1 }],
      groupBookings: [kennelGroup(kennel.id, 'long_stock', 'Abandoned Kennel')],
    });
    const second = await createTestCaller(breeder).orders.checkout({
      showId: show.id, entries: [], sundryItems: [{ sundryItemId: kennel.id, quantity: 1 }],
      groupBookings: [kennelGroup(kennel.id, 'long_stock', 'Kept Kennel')],
    });
    expect((await testDb.query.orders.findFirst({ where: eq(orders.id, first.orderId) }))!.status).toBe('cancelled');
    await settleByWebhook(second.orderId);
    expect((await listBookedGroupsForShow(testDb, show.id)).map((g) => g.kennelName)).toEqual(['Kept Kennel']);
  });

  it('deleting a group item that only an unpaid add-extras holds hides it instead (no database error), and a later payment still links', async () => {
    const { secretary, show, kennel, exhibitor, order, entry } = await paidEntryOnRegional();
    vi.mocked(stripeService.createPaymentIntent).mockClear();
    await createTestCaller(exhibitor).orders.addExtras({
      orderId: order.id, entryId: entry.id, items: [{ sundryItemId: kennel.id, quantity: 1 }],
      groupBookings: [kennelGroup(kennel.id, 'stock', 'Haus Pending')],
    });
    expect(await testDb.query.orderSundryItems.findMany({ where: eq(orderSundryItems.orderId, order.id) })).toHaveLength(0);

    const res = await createTestCaller(secretary).secretary.deleteSundryItem({ id: kennel.id, showId: show.id });
    expect(res.softDeleted).toBe(true);
    const item = await testDb.query.sundryItems.findFirst({ where: eq(sundryItemsTable.id, kennel.id) });
    expect(item!.enabled).toBe(false);

    const pay = await testDb.query.payments.findFirst({ where: and(eq(payments.orderId, order.id), eq(payments.type, 'adjustment')) });
    const metadata = vi.mocked(stripeService.createPaymentIntent).mock.calls.at(-1)![1];
    injectStripeEvent({ type: 'payment_intent.succeeded', data: { object: { id: pay!.stripePaymentId, metadata } } });
    expect((await stripeWebhook(buildStripeWebhookRequest() as never)).status).toBe(200);
    expect((await listBookedGroupsForShow(testDb, show.id)).map((g) => g.kennelName)).toEqual(['Haus Pending']);
  });

  it('a group item nobody has booked deletes outright', async () => {
    const { secretary, show, kennel } = await regionalShow();
    const res = await createTestCaller(secretary).secretary.deleteSundryItem({ id: kennel.id, showId: show.id });
    expect(res.softDeleted).toBe(false);
    expect(await testDb.query.sundryItems.findFirst({ where: eq(sundryItemsTable.id, kennel.id) })).toBeUndefined();
  });
});

describe('Kennel Groups - catalogue', () => {
  it('the snapshot lists paid groups only, in catalogue order; a refunded order drops out', async () => {
    const { secretary, show, kennel } = await regionalShow({ kennelPence: 1000 });
    const a = await makeUser({ role: 'exhibitor', name: 'Ann Alpha' });
    const b = await makeUser({ role: 'exhibitor', name: 'Bob Beta' });
    const c = await makeUser({ role: 'exhibitor', name: 'Cat Gamma' });

    // Paid orders (by the webhook).
    const aOrder = await createTestCaller(a).orders.checkout({
      showId: show.id, entries: [],
      sundryItems: [{ sundryItemId: kennel.id, quantity: 2 }],
      groupBookings: [kennelGroup(kennel.id, 'stock', 'Zeta Kennel'), kennelGroup(kennel.id, 'long_stock', 'Zeta Kennel')],
    });
    await settleByWebhook(aOrder.orderId);
    const bOrder = await createTestCaller(b).orders.checkout({
      showId: show.id, entries: [],
      sundryItems: [{ sundryItemId: kennel.id, quantity: 1 }],
      groupBookings: [kennelGroup(kennel.id, 'long_stock', 'Alpha Kennel')],
    });
    await settleByWebhook(bOrder.orderId);
    // An unpaid order (abandoned checkout): never in the catalogue.
    const unpaid = await makeOrder({ showId: show.id, exhibitorId: c.id, status: 'pending_payment', totalAmount: 0 });
    const [line] = await testDb.insert(orderSundryItems).values({ orderId: unpaid.id, sundryItemId: kennel.id, quantity: 1, unitPrice: 0 }).returning();
    await testDb.insert(orderGroupBookings).values({
      orderId: unpaid.id, showId: show.id, sundryItemId: kennel.id, orderSundryItemId: line!.id,
      coat: 'stock', kennelName: 'Unpaid Kennel', dogs: dogs('Nope'),
    });

    const snap = await buildCatalogueSnapshot(testDb, show.id);
    const groups = snap.showInfoBase.kennelGroups!;
    expect(groups.map((g) => [g.coat, g.kennelName])).toEqual([
      ['long_stock', 'Alpha Kennel'],
      ['long_stock', 'Zeta Kennel'],
      ['stock', 'Zeta Kennel'],
    ]);
    // The kennel name only - never who booked it (Mandy, 22 Dec 2026: "catalogue
    // should just have the name of the kennel ie Hundark"). toEqual, so the
    // booker can't come back in the catalogue's data either.
    expect(groups[0]).toEqual({
      coat: 'long_stock', kennelName: 'Alpha Kennel',
      dogs: ['long_stock One', 'long_stock Two', 'long_stock Three'].map((name) => ({ name, catalogueNumber: null })),
    });
    expect(JSON.stringify(snap)).not.toContain('Bob Beta');

    // Bob's order refunded: his group leaves the catalogue. (The webhook
    // helper swapped getStripe's stub for one without refunds; put one back.)
    vi.mocked(stripeService.getStripe).mockReturnValue({
      refunds: {
        create: vi.fn(async (o: { payment_intent: string; amount: number }) => ({
          id: 're_test_groups', payment_intent: o.payment_intent, amount: o.amount, status: 'succeeded',
        })),
      },
    } as never);
    await createTestCaller(secretary).secretary.refundOrder({ orderId: bOrder.orderId });
    expect((await testDb.query.orders.findFirst({ where: eq(orders.id, bOrder.orderId) }))!.status).toBe('refunded');
    const after = await buildCatalogueSnapshot(testDb, show.id);
    expect(after.showInfoBase.kennelGroups!.map((g) => g.kennelName)).toEqual(['Zeta Kennel', 'Zeta Kennel']);
  });

  it('the regional catalogue prints a Kennel Groups page (by coat)', async () => {
    const { show, kennel } = await regionalShow({ kennelPence: 0, status: 'entries_closed' });
    const breeder = await makeUser({ role: 'exhibitor', name: 'Bea Breeder' });
    // Booked while open, printed after close.
    await testDb.update(shows).set({ status: 'entries_open' }).where(eq(shows.id, show.id));
    await createTestCaller(breeder).orders.checkout({
      showId: show.id, entries: [],
      sundryItems: [{ sundryItemId: kennel.id, quantity: 2 }],
      groupBookings: [kennelGroup(kennel.id, 'stock', 'Haus Kurz'), kennelGroup(kennel.id, 'long_stock', 'Haus Lang')],
    });
    await testDb.update(shows).set({ status: 'entries_closed' }).where(eq(shows.id, show.id));

    const snapshot = await buildCatalogueSnapshot(testDb, show.id);
    // The marked catalogue has the page too (Mandy, 22 Dec 2026).
    const marked = pdfText(await renderCatalogueFromSnapshot(snapshot, 'marked')).replace(/\s+/g, ' ');
    expect(marked).toMatch(/Long Coat Haus Lang 1\. LONG_STOCK ONE/);

    const text = pdfText(await renderCatalogueFromSnapshot(snapshot, 'by-class'));
    const flat = text.replace(/\s+/g, ' ');
    expect(flat).toMatch(/Kennel Groups/i);
    expect(flat).toMatch(/Long Coat Haus Lang 1\. LONG_STOCK ONE/);
    expect(flat).not.toMatch(/Breeder|Bea/);
    expect(flat).toMatch(/Short Coat Haus Kurz/);
    expect(flat.indexOf('Haus Lang')).toBeLessThan(flat.indexOf('Haus Kurz'));
    // No confirmed Progeny Groups at this show, so no Progeny Groups page.
    expect(flat).not.toMatch(/Progeny Groups/i);
  }, 60_000);

  it('a show with no groups carries no kennelGroups key at all (its snapshot hash is unchanged by this feature)', async () => {
    const { show } = await regionalShow();
    const snap = await buildCatalogueSnapshot(testDb, show.id);
    expect('kennelGroups' in snap.showInfoBase).toBe(false);
    // Deterministic, and a key holding undefined WOULD have changed it.
    const withUndefined = { ...snap, showInfoBase: { ...snap.showInfoBase, kennelGroups: undefined } };
    expect(computeSnapshotHash(withUndefined)).not.toBe(computeSnapshotHash(snap));
  });
});

describe('Progeny Groups are not sold as extras (Mandy, 16 Dec 2026)', () => {
  it("'progeny_group' is refused as a kind on create, bulk create and update, even on a regional show", async () => {
    const { secretary, show, catalogue } = await regionalShow();
    const caller = createTestCaller(secretary);
    await expect(
      caller.secretary.createSundryItem({ showId: show.id, name: 'Progeny Group', kind: 'progeny_group' as never, priceInPence: 0 }),
    ).rejects.toThrow();
    await expect(
      caller.secretary.bulkCreateSundryItems({
        showId: show.id, items: [{ name: 'Progeny Group', kind: 'progeny_group' as never, priceInPence: 0 }],
      }),
    ).rejects.toThrow();
    await expect(
      caller.secretary.updateSundryItem({ id: catalogue.id, showId: show.id, kind: 'progeny_group' as never }),
    ).rejects.toThrow();
    const kinds = (await testDb.query.sundryItems.findMany({ where: eq(sundryItemsTable.showId, show.id) })).map((i) => i.kind as string);
    expect(kinds).not.toContain('progeny_group');
  });

  it("an old database's 'progeny_group' extra is never offered, sold at checkout, guest checkout, add-extras or a manual entry", async () => {
    const { secretary, show, breed } = await regionalShow({ kennelPence: 0 });
    const progenyId = await legacyProgenyItem(show.id);

    // Not in the public list, even though it is switched on.
    const offered = await createCaller({ db: testDb, session: null, impersonating: null, callerIsAdmin: false, clientIp: '203.0.113.7' })
      .shows.getSundryItems({ showId: show.id });
    expect(offered.map((i) => i.id)).not.toContain(progenyId);

    const buyer = await makeUser({ role: 'exhibitor' });
    await expect(
      createTestCaller(buyer).orders.checkout({ showId: show.id, entries: [], sundryItems: [{ sundryItemId: progenyId, quantity: 1 }] }),
    ).rejects.toThrow(/not found or not available/);

    resetGuestCheckoutLimits();
    await expect(
      createCaller({ db: testDb, session: null, impersonating: null, callerIsAdmin: false, clientIp: '203.0.113.8' }).orders.guestCheckout({
        showId: show.id,
        sundryItems: [{ sundryItemId: progenyId, quantity: 1 }],
        buyer: { name: 'Gail Guest', email: 'gail@test.local' },
      }),
    ).rejects.toThrow(/not found or not available/);

    const { exhibitor, order, entry } = await (async () => {
      const exhibitor = await makeUser({ role: 'exhibitor' });
      const dog = await makeDog({ ownerId: exhibitor.id, breedId: breed.id });
      const order = await makeOrder({ showId: show.id, exhibitorId: exhibitor.id, status: 'paid', totalAmount: 1000 });
      const entry = await makeEntry({ showId: show.id, dogId: dog.id, exhibitorId: exhibitor.id, status: 'confirmed', totalFee: 1000, orderId: order.id });
      return { exhibitor, order, entry };
    })();
    await expect(
      createTestCaller(exhibitor).orders.addExtras({ orderId: order.id, entryId: entry.id, items: [{ sundryItemId: progenyId, quantity: 1 }] }),
    ).rejects.toThrow();

    const postal = await makeUser({ role: 'exhibitor', email: 'postal-progeny@test.local' });
    const dog = await makeDog({ ownerId: postal.id, breedId: breed.id });
    const cls = await makeShowClass({ showId: show.id, breedId: breed.id, entryFee: 1000 });
    await expect(
      createTestCaller(secretary).secretary.createManualEntry({
        showId: show.id, dogId: dog.id, classIds: [cls.id], exhibitorEmail: postal.email,
        sundryItems: [{ sundryItemId: progenyId, quantity: 1 }],
      }),
    ).rejects.toThrow();

    const sold = await testDb.select().from(orderSundryItems).where(eq(orderSundryItems.sundryItemId, progenyId));
    expect(sold).toHaveLength(0);
  });

  it('a progeny-shaped group in a checkout is refused, never stored', async () => {
    const { show, kennel } = await regionalShow({ kennelPence: 0 });
    const buyer = await makeUser({ role: 'exhibitor' });
    await expect(
      createTestCaller(buyer).orders.checkout({
        showId: show.id,
        entries: [],
        sundryItems: [{ sundryItemId: kennel.id, quantity: 1 }],
        groupBookings: [{ sundryItemId: kennel.id, groupType: 'progeny', parentRole: 'sire', parentName: 'Arko', dogs: dogs('A') } as never],
      }),
    ).rejects.toThrow();
    expect(await testDb.select().from(orderGroupBookings)).toHaveLength(0);
  });
});
