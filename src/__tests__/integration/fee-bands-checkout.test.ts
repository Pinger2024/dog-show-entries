/**
 * First-entry fee bands through the money paths (27 Nov 2026) — checkout,
 * the secretary's manual entry and a class change must give the same totals.
 * Engine cases: lib/__tests__/fee-bands.test.ts.
 *
 * UK Toydog Ch 2026 (the Toydog fixture): first class CC breeds £31; non-CC
 * breeds £19; stakes not entered in breed £19 (£5 if entered in breed);
 * subsequent £5; five or more dogs £130 — first entry only.
 * National Terrier Ch: first entry £28 members / £30 non-members; stakes £15
 * as a first entry; subsequent £5.
 */
import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { entries } from '@/server/db/schema';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import {
  makeBreed,
  makeClassDef,
  makeDog,
  makeSecretaryWithOrg,
  makeShow,
  makeShowClass,
  makeUser,
  settleOrderLikeWebhook,
} from '../helpers/factories';
import { makeToydogShapedShow, type MultiBreedShowFixture } from '../fixtures/multibreed-show';

const std = (dogId: string, classIds: string[]) => ({ entryType: 'standard' as const, dogId, classIds, isNfc: false });

async function dogsOf(fx: MultiBreedShowFixture, breed: string, n: number, ownerId: string) {
  const breedId = fx.breeds[breed]!.breed.id;
  return Promise.all(Array.from({ length: n }, () => makeDog({ ownerId, breedId, sex: 'dog' })));
}

const stake = (fx: MultiBreedShowFixture, name: 'Puppy Stakes' | 'Champion Stakes') =>
  fx.stakes.find((c) => c.className === name)!;

describe('fee bands — Toydog through checkout', () => {
  it('a CC dog in a breed class + stakes pays £31 + £5 = £36, the £31 on the breed class', async () => {
    const fx = await makeToydogShapedShow();
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const [pug] = await dogsOf(fx, 'Pug', 1, exhibitor.id);
    const open = fx.breedClass('Pug', 'Open', 'dog');
    const r = await createTestCaller(exhibitor).orders.checkout({
      showId: fx.show.id,
      // stakes listed FIRST — the £31 still lands on the breed class
      entries: [std(pug!.id, [stake(fx, 'Champion Stakes').id, open.id])],
    });
    expect(r.totalAmount).toBe(3600);
    const entry = await testDb.query.entries.findFirst({
      where: eq(entries.orderId, r.orderId),
      with: { entryClasses: true },
    });
    const feeByClass = new Map(entry!.entryClasses.map((ec) => [ec.showClassId, ec.fee]));
    expect(feeByClass.get(open.id)).toBe(3100);
    expect(feeByClass.get(stake(fx, 'Champion Stakes').id)).toBe(500);
  });

  it('a non-CC dog (Russian Toy) in a breed class + stakes pays £19 + £5', async () => {
    const fx = await makeToydogShapedShow();
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const [rt] = await dogsOf(fx, 'Russian Toy', 1, exhibitor.id);
    const r = await createTestCaller(exhibitor).orders.checkout({
      showId: fx.show.id,
      entries: [std(rt!.id, [fx.breedClass('Russian Toy', 'Open', 'dog').id, stake(fx, 'Puppy Stakes').id])],
    });
    expect(r.totalAmount).toBe(2400);
  });

  it('a CC-breed dog entered ONLY in stakes pays £19', async () => {
    const fx = await makeToydogShapedShow();
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const [pug] = await dogsOf(fx, 'Pug', 1, exhibitor.id);
    const r = await createTestCaller(exhibitor).orders.checkout({
      showId: fx.show.id,
      entries: [std(pug!.id, [stake(fx, 'Champion Stakes').id])],
    });
    expect(r.totalAmount).toBe(1900);
  });

  it('5 CC dogs → the £130 package; 5 non-CC dogs → their own £95', async () => {
    const fx = await makeToydogShapedShow();
    const a = await makeUser({ role: 'exhibitor' });
    const ccDogs = await dogsOf(fx, 'Pomeranian', 5, a.id);
    const cc = await createTestCaller(a).orders.checkout({
      showId: fx.show.id,
      entries: ccDogs.map((d) => std(d.id, [fx.breedClass('Pomeranian', 'Open', 'dog').id])),
    });
    expect(cc.totalAmount).toBe(13000);

    const b = await makeUser({ role: 'exhibitor' });
    const nonCc = await dogsOf(fx, 'Russian Toy', 5, b.id);
    const r = await createTestCaller(b).orders.checkout({
      showId: fx.show.id,
      entries: nonCc.map((d) => std(d.id, [fx.breedClass('Russian Toy', 'Open', 'dog').id])),
    });
    expect(r.totalAmount).toBe(9500);
  });

  it('mixed basket: 4 CC + 1 non-CC (£143 own) → £130, stakes extra at £5, and no dog is recorded paying more than its own first fee', async () => {
    const fx = await makeToydogShapedShow();
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const pugs = await dogsOf(fx, 'Pug', 4, exhibitor.id);
    const [rt] = await dogsOf(fx, 'Russian Toy', 1, exhibitor.id);
    const r = await createTestCaller(exhibitor).orders.checkout({
      showId: fx.show.id,
      entries: [
        std(pugs[0]!.id, [fx.breedClass('Pug', 'Open', 'dog').id, stake(fx, 'Champion Stakes').id]),
        ...pugs.slice(1).map((d) => std(d.id, [fx.breedClass('Pug', 'Open', 'dog').id])),
        std(rt!.id, [fx.breedClass('Russian Toy', 'Open', 'dog').id]),
      ],
    });
    expect(r.totalAmount).toBe(13000 + 500);
    const rows = await testDb.query.entries.findMany({ where: eq(entries.orderId, r.orderId) });
    expect(rows.reduce((s, e) => s + e.totalFee, 0)).toBe(13500);
    const rtRow = rows.find((e) => e.dogId === rt!.id)!;
    expect(rtRow.totalFee).toBeLessThanOrEqual(1900);
  });

  it('a later basket: 2 CC dogs paid £62, 3 more CC dogs pay what is left of the £130 (£68)', async () => {
    const fx = await makeToydogShapedShow();
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const pugs = await dogsOf(fx, 'Pug', 5, exhibitor.id);
    const open = fx.breedClass('Pug', 'Open', 'dog').id;
    const caller = createTestCaller(exhibitor);
    const first = await caller.orders.checkout({ showId: fx.show.id, entries: pugs.slice(0, 2).map((d) => std(d.id, [open])) });
    expect(first.totalAmount).toBe(6200);
    await settleOrderLikeWebhook(first.orderId);
    const second = await caller.orders.checkout({ showId: fx.show.id, entries: pugs.slice(2).map((d) => std(d.id, [open])) });
    expect(second.totalAmount).toBe(6800);
  });
});

describe('fee bands — National Terrier members and stakes, through checkout', () => {
  async function ntc() {
    const fx = await makeToydogShapedShow({
      firstEntryFee: 3000,
      firstEntryFeeCc: null,
      firstEntryFeeVariety: 1500,
      subsequentEntryFee: 500,
      multiDogThreshold: null,
      multiDogPackagePence: null,
    });
    const members = await createTestCaller(fx.secretary).secretary.createDiscountGroup({
      showId: fx.show.id,
      label: 'Members',
      firstEntryFeePence: 2800,
      multiDogPackagePence: null,
    });
    return { fx, members };
  }

  it('member £28 breed, member stakes-only £15, non-member £30, non-member stakes-only £15', async () => {
    const { fx, members } = await ntc();
    const price = async (classIds: string[], discountGroupId?: string) => {
      const exhibitor = await makeUser({ role: 'exhibitor' });
      const [dog] = await dogsOf(fx, 'Pug', 1, exhibitor.id);
      const r = await createTestCaller(exhibitor).orders.checkout({
        showId: fx.show.id,
        entries: [std(dog!.id, classIds)],
        ...(discountGroupId ? { discountGroupId } : {}),
      });
      return r.totalAmount;
    };
    const open = fx.breedClass('Pug', 'Open', 'dog').id;
    const stakes = stake(fx, 'Puppy Stakes').id;
    expect(await price([open], members.id)).toBe(2800);
    expect(await price([stakes], members.id)).toBe(1500);
    expect(await price([open, stakes], members.id)).toBe(2800 + 500);
    expect(await price([open])).toBe(3000);
    expect(await price([stakes])).toBe(1500);
  });
});

describe('fee bands — manual entry and a class change price exactly as checkout', () => {
  it('manual entry: CC breed + stakes £36, stakes only £19, non-CC breed £19 — the checkout figures', async () => {
    const fx = await makeToydogShapedShow();
    const secretary = createTestCaller(fx.secretary);
    const preview = (classIds: string[]) =>
      secretary.secretary.previewManualEntryFee({ showId: fx.show.id, classIds, isNfc: false }).then((p) => p.entryFee);
    expect(await preview([fx.breedClass('Pug', 'Open', 'dog').id, stake(fx, 'Champion Stakes').id])).toBe(3600);
    expect(await preview([stake(fx, 'Champion Stakes').id])).toBe(1900);
    expect(await preview([fx.breedClass('Russian Toy', 'Open', 'dog').id])).toBe(1900);
  });

  it('class change: a stakes-only CC dog (£19) adding its breed class re-prices to £36 (+£17)', async () => {
    const fx = await makeToydogShapedShow();
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const [pug] = await dogsOf(fx, 'Pug', 1, exhibitor.id);
    const stakes = stake(fx, 'Champion Stakes').id;
    const caller = createTestCaller(exhibitor);
    const r = await caller.orders.checkout({ showId: fx.show.id, entries: [std(pug!.id, [stakes])] });
    expect(r.totalAmount).toBe(1900);
    await settleOrderLikeWebhook(r.orderId);
    const entry = await testDb.query.entries.findFirst({ where: eq(entries.orderId, r.orderId) });
    const preview = await caller.entries.previewUpdate({
      id: entry!.id,
      classIds: [stakes, fx.breedClass('Pug', 'Open', 'dog').id],
    });
    expect(preview.newFee).toBe(3600);
    expect(preview.feeDiff).toBe(1700);
  });
});

// Coordinator, 27 Nov 2026: on a SINGLE-BREED show most show_classes have no
// breed_id (the breed is implicit) — they are breed classes of the show's
// breed, never the stakes / Any Variety band.
describe('fee bands — single-breed show', () => {
  it('a stakes price set on a single-breed show never charges its breed-less breed classes', async () => {
    const { org } = await makeSecretaryWithOrg();
    const breed = await makeBreed();
    const show = await makeShow({
      organisationId: org.id,
      breedId: breed.id,
      showScope: 'single_breed',
      showType: 'open',
      status: 'entries_open',
      firstEntryFee: 2000,
      firstEntryFeeVariety: 1000,
      subsequentEntryFee: 500,
    });
    const def = await makeClassDef({ type: 'age' });
    const puppyDog = await makeShowClass({ showId: show.id, classDefinitionId: def!.id, sex: 'dog', entryFee: 2000 });
    expect(puppyDog!.breedId).toBeNull();
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const dog = await makeDog({ ownerId: exhibitor.id, breedId: breed.id, sex: 'dog' });
    const r = await createTestCaller(exhibitor).orders.checkout({
      showId: show.id,
      entries: [std(dog.id, [puppyDog!.id])],
    });
    expect(r.totalAmount).toBe(2000);
  });
});
