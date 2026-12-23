/**
 * Late online entry surcharge through every money path (Mandy, 27 Nov 2026:
 * "Add £__ per dog for entries made after __ (date)").
 *
 * Toydog-shaped show (UK Toydog: "Dogs entered online after the closing date
 * of postal entries will incur a £2 surcharge"): first class CC breeds £31,
 * other breeds £19, subsequent £5, five or more dogs £130; £2 per dog late.
 *
 * The date that decides is when the exhibitor checks out (server time), so
 * these tests set the start date relative to today (UK) rather than faking
 * the clock around the database. The 00:00 UK / BST boundary itself is a
 * pure unit test: src/lib/__tests__/late-entry-surcharge.test.ts.
 *
 * Money: the surcharge is the CLUB's, carried on
 * orders.late_entry_surcharge_total_pence and inside orders.total_amount —
 * never in entries.total_fee or entry_classes.fee.
 */
import { describe, it, expect } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { dogOwners, entries, orders, payments, shows } from '@/server/db/schema';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import { makeClassDef, makeDog, makeShowClass, makeUser, settleOrderLikeWebhook } from '../helpers/factories';
import { makeToydogShapedShow, type MultiBreedShowFixture } from '../fixtures/multibreed-show';
import { fromLondonDateTimeInput, londonDateOffset } from '@/lib/date-utils';
import { computeShowMetrics } from '@/server/services/show-metrics';
import { computeSettlementItemisation } from '@/server/services/settlement-itemisation';
import { reconcileSettlement } from '@/server/services/settlement-reconciliation';
import { lateEntrySurchargeSentence } from '@/lib/fee-wording';

const std = (dogId: string, classIds: string[]) => ({ entryType: 'standard' as const, dogId, classIds, isNfc: false });

/** £2 per dog from `daysFromToday` (negative = already late). */
const surchargeFrom = (daysFromToday: number) => ({
  lateEntrySurchargePence: 200,
  lateEntrySurchargeFrom: new Date(fromLondonDateTimeInput(londonDateOffset(daysFromToday))),
});
const LATE = surchargeFrom(-1);
const NOT_YET = surchargeFrom(1);

async function dogsOf(fx: MultiBreedShowFixture, breed: string, n: number, ownerId: string) {
  const breedId = fx.breeds[breed]!.breed.id;
  return Promise.all(Array.from({ length: n }, () => makeDog({ ownerId, breedId, sex: 'dog' })));
}

const ITEMISATION_OPTS = {
  packageFeePence: 0,
  packageFeeDescription: 'Test',
  discount: { mode: 'fixed' as const, value: 0, label: 'none' },
};

/** Settle like the webhook AND capture a Stripe fee, so reconcileSettlement can run. */
async function settle(orderId: string) {
  await settleOrderLikeWebhook(orderId);
  await testDb.update(payments).set({ feePence: 25 }).where(eq(payments.orderId, orderId));
}

async function orderRow(orderId: string) {
  return (await testDb.query.orders.findFirst({ where: eq(orders.id, orderId) }))!;
}

describe('late-entry surcharge — online checkout', () => {
  it('before the date: no surcharge, prices exactly as before', async () => {
    const fx = await makeToydogShapedShow(NOT_YET);
    const ex = await makeUser({ role: 'exhibitor' });
    const [pug] = await dogsOf(fx, 'Pug', 1, ex.id);
    const r = await createTestCaller(ex).orders.checkout({
      showId: fx.show.id,
      entries: [std(pug!.id, [fx.breedClass('Pug', 'Open', 'dog').id])],
    });
    expect(r.totalAmount).toBe(3100);
    expect((await orderRow(r.orderId)).lateEntrySurchargeTotalPence).toBe(0);
  });

  it('from the date: £2 × paying dogs, on the order, in total_amount, in the Stripe charge — never in an entry fee', async () => {
    const fx = await makeToydogShapedShow(LATE);
    const ex = await makeUser({ role: 'exhibitor' });
    const [pug, rt] = [...(await dogsOf(fx, 'Pug', 1, ex.id)), ...(await dogsOf(fx, 'Russian Toy', 1, ex.id))];
    const r = await createTestCaller(ex).orders.checkout({
      showId: fx.show.id,
      entries: [std(pug!.id, [fx.breedClass('Pug', 'Open', 'dog').id]), std(rt!.id, [fx.breedClass('Russian Toy', 'Open', 'dog').id])],
    });
    expect(r.totalAmount).toBe(3100 + 1900 + 400);
    const order = await orderRow(r.orderId);
    expect(order.lateEntrySurchargeTotalPence).toBe(400);
    expect(order.platformFeePence).toBe(100 + Math.round(5400 * 0.01));
    const pay = await testDb.query.payments.findFirst({ where: eq(payments.orderId, r.orderId) });
    expect(pay!.amount).toBe(5400 + order.platformFeePence);
    const rows = await testDb.query.entries.findMany({ where: eq(entries.orderId, r.orderId), with: { entryClasses: true } });
    expect(rows.reduce((s, e) => s + e.totalFee, 0)).toBe(5000);
    expect(rows.flatMap((e) => e.entryClasses).reduce((s, ec) => s + ec.fee, 0)).toBe(5000);
  });

  it('JH-only, NFC-only and Special-Award-only dogs are not charged; the paying dog is', async () => {
    const fx = await makeToydogShapedShow(LATE);
    const sacDef = await makeClassDef({ type: 'special', name: 'Special Award Class Veteran' });
    const sac = await makeShowClass({ showId: fx.show.id, classDefinitionId: sacDef.id, entryFee: 300 });
    const ex = await makeUser({ role: 'exhibitor' });
    const [nfcDog, sacDog, payDog] = await dogsOf(fx, 'Pug', 3, ex.id);
    const r = await createTestCaller(ex).orders.checkout({
      showId: fx.show.id,
      entries: [
        { entryType: 'junior_handler', classIds: [fx.handling[0]!.id], isNfc: false, handlerName: 'Jamie Handler', handlerDob: '2015-01-01' },
        { entryType: 'standard', dogId: nfcDog!.id, classIds: [], isNfc: true },
        std(sacDog!.id, [sac!.id]),
        std(payDog!.id, [fx.breedClass('Pug', 'Open', 'dog').id]),
      ],
    });
    expect((await orderRow(r.orderId)).lateEntrySurchargeTotalPence).toBe(200);
    expect(r.totalAmount).toBe(500 + 1000 + 300 + 3100 + 200);
  });

  it('a dog entered in an earlier paid basket adding a class after the date is not charged; a new dog is', async () => {
    const fx = await makeToydogShapedShow(NOT_YET);
    const ex = await makeUser({ role: 'exhibitor' });
    const [old, fresh] = await dogsOf(fx, 'Pug', 2, ex.id);
    const caller = createTestCaller(ex);
    const first = await caller.orders.checkout({ showId: fx.show.id, entries: [std(old!.id, [fx.breedClass('Pug', 'Open', 'dog').id])] });
    expect(first.totalAmount).toBe(3100);
    await settle(first.orderId);

    // The date passes.
    await testDb.update(shows).set(LATE).where(eq(shows.id, fx.show.id));
    const second = await caller.orders.checkout({
      showId: fx.show.id,
      entries: [std(old!.id, [fx.breedClass('Pug', 'Junior', 'dog').id]), std(fresh!.id, [fx.breedClass('Pug', 'Open', 'dog').id])],
    });
    expect((await orderRow(second.orderId)).lateEntrySurchargeTotalPence).toBe(200);
    expect(second.totalAmount).toBe(3100 + 3100 + 200);
  });

  it('a dog entered by someone else (a co-owner) is not charged again — the rule is per dog, not per exhibitor', async () => {
    const fx = await makeToydogShapedShow(LATE);
    const owner = await makeUser({ role: 'exhibitor' });
    const coOwner = await makeUser({ role: 'exhibitor' });
    const [pug] = await dogsOf(fx, 'Pug', 1, owner.id);
    await testDb.insert(dogOwners).values({
      dogId: pug!.id,
      userId: coOwner.id,
      ownerName: 'Co Owner',
      ownerAddress: '1 High Street',
      ownerEmail: coOwner.email,
    });
    const first = await createTestCaller(owner).orders.checkout({ showId: fx.show.id, entries: [std(pug!.id, [fx.breedClass('Pug', 'Open', 'dog').id])] });
    expect((await orderRow(first.orderId)).lateEntrySurchargeTotalPence).toBe(200);
    await settle(first.orderId);
    const second = await createTestCaller(coOwner).orders.checkout({ showId: fx.show.id, entries: [std(pug!.id, [fx.breedClass('Pug', 'Junior', 'dog').id])] });
    expect((await orderRow(second.orderId)).lateEntrySurchargeTotalPence).toBe(0);
    expect(second.totalAmount).toBe(3100);
  });

  it('the multi-dog package is unaffected and the surcharge sits outside it: 5 CC dogs late = £130 + £10', async () => {
    const fx = await makeToydogShapedShow(LATE);
    const ex = await makeUser({ role: 'exhibitor' });
    const pugs = await dogsOf(fx, 'Pomeranian', 5, ex.id);
    const r = await createTestCaller(ex).orders.checkout({
      showId: fx.show.id,
      entries: pugs.map((d) => std(d.id, [fx.breedClass('Pomeranian', 'Open', 'dog').id])),
    });
    expect(r.totalAmount).toBe(13000 + 1000);
    const rows = await testDb.query.entries.findMany({ where: eq(entries.orderId, r.orderId) });
    expect(rows.reduce((s, e) => s + e.totalFee, 0)).toBe(13000);
  });

  it('the enter-page standing says which basket dogs are already at the show', async () => {
    const fx = await makeToydogShapedShow(LATE);
    const ex = await makeUser({ role: 'exhibitor' });
    const [a, b] = await dogsOf(fx, 'Pug', 2, ex.id);
    const caller = createTestCaller(ex);
    const first = await caller.orders.checkout({ showId: fx.show.id, entries: [std(a!.id, [fx.breedClass('Pug', 'Open', 'dog').id])] });
    // Not paid yet → not holding a place.
    expect(await caller.entries.lateEntryStanding({ showId: fx.show.id, dogIds: [a!.id, b!.id] })).toEqual({ alreadyEnteredDogIds: [] });
    await settle(first.orderId);
    expect(await caller.entries.lateEntryStanding({ showId: fx.show.id, dogIds: [a!.id, b!.id] })).toEqual({ alreadyEnteredDogIds: [a!.id] });
    // Never says whether SOMEONE ELSE's dog is entered (no entered dogs are
    // ever revealed): a stranger asking about dog a gets nothing back.
    const stranger = await makeUser({ role: 'exhibitor' });
    expect(
      await createTestCaller(stranger).entries.lateEntryStanding({ showId: fx.show.id, dogIds: [a!.id] }),
    ).toEqual({ alreadyEnteredDogIds: [] });
  });

  it('a show with no first-entry fee (legacy per-class prices) never charges it — and never says it', async () => {
    const fx = await makeToydogShapedShow(LATE);
    await testDb.update(shows).set({ firstEntryFee: null }).where(eq(shows.id, fx.show.id));
    const ex = await makeUser({ role: 'exhibitor' });
    const [pug] = await dogsOf(fx, 'Pug', 1, ex.id);
    const r = await createTestCaller(ex).orders.checkout({
      showId: fx.show.id,
      entries: [std(pug!.id, [fx.breedClass('Pug', 'Open', 'dog').id])],
    });
    expect((await orderRow(r.orderId)).lateEntrySurchargeTotalPence).toBe(0);
    const show = (await testDb.query.shows.findFirst({ where: eq(shows.id, fx.show.id) }))!;
    expect(lateEntrySurchargeSentence(show)).toBeNull();
  });
});

describe('late-entry surcharge — exempt paths', () => {
  it('a secretary manual (postal) entry after the date is not charged', async () => {
    const fx = await makeToydogShapedShow(LATE);
    const ex = await makeUser({ role: 'exhibitor' });
    const [pug] = await dogsOf(fx, 'Pug', 1, ex.id);
    const secretary = createTestCaller(fx.secretary);
    const preview = await secretary.secretary.previewManualEntryFee({ showId: fx.show.id, classIds: [fx.breedClass('Pug', 'Open', 'dog').id], isNfc: false });
    expect(preview.entryFee).toBe(3100);
    const entry = await secretary.secretary.createManualEntry({
      showId: fx.show.id,
      dogId: pug!.id,
      classIds: [fx.breedClass('Pug', 'Open', 'dog').id],
      exhibitorEmail: ex.email,
    });
    expect(entry.totalFee).toBe(3100);
    const order = entry.orderId ? await orderRow(entry.orderId) : null;
    expect(order?.totalAmount ?? 3100).toBe(3100);
    expect(order?.lateEntrySurchargeTotalPence ?? 0).toBe(0);
  });

  it('a class change after the date never adds the surcharge, and never touches what the order already paid', async () => {
    const fx = await makeToydogShapedShow(LATE);
    const ex = await makeUser({ role: 'exhibitor' });
    const [pug, pom] = [...(await dogsOf(fx, 'Pug', 1, ex.id)), ...(await dogsOf(fx, 'Pomeranian', 1, ex.id))];
    const caller = createTestCaller(ex);
    const r = await caller.orders.checkout({
      showId: fx.show.id,
      entries: [std(pug!.id, [fx.breedClass('Pug', 'Open', 'dog').id]), std(pom!.id, [fx.breedClass('Pomeranian', 'Open', 'dog').id])],
    });
    expect(r.totalAmount).toBe(6200 + 400);
    await settle(r.orderId);
    const pugEntry = (await testDb.query.entries.findFirst({ where: and(eq(entries.orderId, r.orderId), eq(entries.dogId, pug!.id)) }))!;

    // Add a class: +£5 subsequent, nothing more.
    const up = await caller.entries.previewUpdate({ id: pugEntry.id, classIds: [fx.breedClass('Pug', 'Open', 'dog').id, fx.breedClass('Pug', 'Junior', 'dog').id] });
    expect(up.feeDiff).toBe(500);

    // Swap a class (no price change): applied at once, no refund, the
    // order's surcharge and the other dog untouched.
    const swap = await caller.entries.update({ id: pugEntry.id, classIds: [fx.breedClass('Pug', 'Junior', 'dog').id] });
    expect(swap.feeDiff).toBe(0);
    const order = await orderRow(r.orderId);
    expect(order.lateEntrySurchargeTotalPence).toBe(400);
    expect(order.totalAmount).toBe(6600);
    const rows = await testDb.query.entries.findMany({ where: eq(entries.orderId, r.orderId) });
    expect(rows.map((e) => e.totalFee).sort()).toEqual([3100, 3100]);
    const refunds = await testDb.query.payments.findMany({ where: and(eq(payments.orderId, r.orderId), eq(payments.type, 'refund')) });
    expect(refunds).toHaveLength(0);
  });
});

describe('late-entry surcharge — the money reconciles to the penny', () => {
  async function lateOrder() {
    const fx = await makeToydogShapedShow(LATE);
    const ex = await makeUser({ role: 'exhibitor' });
    const [pug, pom] = [...(await dogsOf(fx, 'Pug', 1, ex.id)), ...(await dogsOf(fx, 'Pomeranian', 1, ex.id))];
    const r = await createTestCaller(ex).orders.checkout({
      showId: fx.show.id,
      entries: [std(pug!.id, [fx.breedClass('Pug', 'Open', 'dog').id]), std(pom!.id, [fx.breedClass('Pomeranian', 'Open', 'dog').id])],
    });
    await settle(r.orderId);
    return { fx, orderId: r.orderId, pugId: pug!.id };
  }

  it('confirmed: show metrics, the settlement line and Stripe all agree, surcharge included', async () => {
    const { fx, orderId } = await lateOrder();
    const order = await orderRow(orderId);
    const m = await computeShowMetrics(testDb, fx.show.id);
    expect(m.clubReceivablePence).toBe(6600);
    expect(m.grossChargedPence).toBe(6600 + order.platformFeePence);
    const s = await computeSettlementItemisation(testDb, fx.show.id, ITEMISATION_OPTS);
    expect(s.viaRemi.lines.find((l) => l.label === 'Late entry surcharge')?.amountPence).toBe(400);
    expect(s.viaRemi.lines.find((l) => l.label === 'Multi-dog package discount')).toBeUndefined();
    expect(s.viaRemi.totalPence).toBe(6600);
    const rec = await reconcileSettlement(testDb, fx.show.id);
    expect(rec.ok).toBe(true);
  });

  it('a withdrawn dog keeps its fee AND the surcharge stays with the club', async () => {
    const { fx, orderId, pugId } = await lateOrder();
    await testDb.update(entries).set({ status: 'withdrawn' }).where(and(eq(entries.orderId, orderId), eq(entries.dogId, pugId)));
    expect((await computeShowMetrics(testDb, fx.show.id)).clubReceivablePence).toBe(6600);
    expect((await reconcileSettlement(testDb, fx.show.id)).ok).toBe(true);
  });

  it('refunding one dog (the default amount) refunds its entry fee; the surcharge stays with the club like the extras', async () => {
    const { fx, orderId, pugId } = await lateOrder();
    await testDb.update(entries).set({ status: 'withdrawn' }).where(and(eq(entries.orderId, orderId), eq(entries.dogId, pugId)));
    const pugEntry = (await testDb.query.entries.findFirst({ where: and(eq(entries.orderId, orderId), eq(entries.dogId, pugId)) }))!;
    const res = await createTestCaller(fx.secretary).secretary.issueRefund({ entryId: pugEntry.id });
    expect(res.amount).toBe(3100);
    const m = await computeShowMetrics(testDb, fx.show.id);
    expect(m.clubReceivablePence).toBe(6600 - 3100);
    const s = await computeSettlementItemisation(testDb, fx.show.id, ITEMISATION_OPTS);
    expect(s.viaRemi.lines.find((l) => l.label === 'Late entry surcharge')?.amountPence).toBe(400);
    expect(s.viaRemi.totalPence).toBe(3500);
    expect((await reconcileSettlement(testDb, fx.show.id)).ok).toBe(true);
  });

  it('refunding the whole order returns the surcharge too, and the order leaves the money', async () => {
    const { fx, orderId } = await lateOrder();
    const order = await orderRow(orderId);
    const res = await createTestCaller(fx.secretary).secretary.refundOrder({ orderId });
    expect(res.amount).toBe(6600 + order.platformFeePence);
    const m = await computeShowMetrics(testDb, fx.show.id);
    expect(m.clubReceivablePence).toBe(0);
    const s = await computeSettlementItemisation(testDb, fx.show.id, ITEMISATION_OPTS);
    expect(s.viaRemi.lines.find((l) => l.label === 'Late entry surcharge')).toBeUndefined();
    expect((await reconcileSettlement(testDb, fx.show.id)).ok).toBe(true);
  });
});

describe('late-entry surcharge — the secretary sets it', () => {
  it('shows.update saves the amount and a picked date as 00:00 UK time, and clears both', async () => {
    const fx = await makeToydogShapedShow();
    const caller = createTestCaller(fx.secretary);
    await caller.shows.update({ id: fx.show.id, lateEntrySurchargePence: 200, lateEntrySurchargeFrom: '2027-07-01' });
    let row = await testDb.query.shows.findFirst({ where: eq(shows.id, fx.show.id) });
    expect(row!.lateEntrySurchargePence).toBe(200);
    expect(row!.lateEntrySurchargeFrom!.toISOString()).toBe('2027-06-30T23:00:00.000Z');
    await caller.shows.update({ id: fx.show.id, lateEntrySurchargePence: null, lateEntrySurchargeFrom: null });
    row = await testDb.query.shows.findFirst({ where: eq(shows.id, fx.show.id) });
    expect(row!.lateEntrySurchargePence).toBeNull();
    expect(row!.lateEntrySurchargeFrom).toBeNull();
  });
});
