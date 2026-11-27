/**
 * The multi-dog package can never cost more than the dogs' own first fees —
 * through orders.checkout, the money path, on a Toydog-shaped group
 * Championship show. (The engine cases are in lib/__tests__/fee-calc.test.ts.)
 *
 * UK Toydog Society Ch 2026: first class £31 for a CC breed, £19 for a non-CC
 * breed (Australian Silky Terrier, Russian Toy), "five or more dogs for a
 * flat fee of £130 — first entry only". Five non-CC dogs are £95; until 27 Nov
 * 2026 Remi charged the £130 package whenever five dogs were in one basket
 * (National gap check, 26 Nov — latent: no one on prod had been overcharged).
 *
 * The per-breed first fee isn't in the schema yet (a later slice), so the
 * "non-CC show" here sets the show's one first fee to £19 — the price every
 * dog in the basket would pay — which is exactly the engine input a non-CC
 * basket will get once fee tiers exist.
 */
import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { entries } from '@/server/db/schema';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import { makeDog, makeUser } from '../helpers/factories';
import { makeToydogShapedShow, type MultiBreedShowFixture } from '../fixtures/multibreed-show';

const std = (dogId: string, classIds: string[]) => ({ entryType: 'standard' as const, dogId, classIds, isNfc: false });

async function fiveRussianToys(fx: MultiBreedShowFixture) {
  const exhibitor = await makeUser({ role: 'exhibitor' });
  const breedId = fx.breeds['Russian Toy']!.breed.id;
  const dogs = await Promise.all(
    (['dog', 'bitch', 'dog', 'bitch', 'dog'] as const).map((sex) => makeDog({ ownerId: exhibitor.id, breedId, sex })),
  );
  const entryFor = (d: (typeof dogs)[number]) => std(d.id, [fx.breedClass('Russian Toy', 'Open', d.sex as 'dog' | 'bitch').id]);
  return { exhibitor, dogs, entryFor };
}

describe("multi-dog package cap — through checkout", () => {
  it('five non-CC dogs at £19 are charged £95, not the £130 package', async () => {
    const fx = await makeToydogShapedShow({ firstEntryFee: 1900 });
    const { exhibitor, dogs, entryFor } = await fiveRussianToys(fx);

    const result = await createTestCaller(exhibitor).orders.checkout({
      showId: fx.show.id,
      entries: dogs.map(entryFor),
    });
    expect(result.totalAmount).toBe(5 * 1900);
    const rows = await testDb.query.entries.findMany({ where: eq(entries.orderId, result.orderId) });
    expect(rows.map((r) => r.totalFee)).toEqual([1900, 1900, 1900, 1900, 1900]);
  });

  it('five CC-breed dogs at £31 (£155) do get the £130 package', async () => {
    const fx = await makeToydogShapedShow();
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const breedId = fx.breeds.Pug!.breed.id;
    const dogs = await Promise.all([1, 2, 3, 4, 5].map(() => makeDog({ ownerId: exhibitor.id, breedId, sex: 'dog' })));
    const result = await createTestCaller(exhibitor).orders.checkout({
      showId: fx.show.id,
      entries: dogs.map((d) => std(d.id, [fx.breedClass('Pug', 'Open', 'dog').id])),
    });
    expect(result.totalAmount).toBe(13000);
  });

  it('a discount group with no package of its own (£19) does not fall back to the dearer £130 package', async () => {
    const fx = await makeToydogShapedShow();
    const group = await createTestCaller(fx.secretary).secretary.createDiscountGroup({
      showId: fx.show.id,
      label: 'Members',
      firstEntryFeePence: 1900,
      multiDogPackagePence: null,
    });
    const { exhibitor, dogs, entryFor } = await fiveRussianToys(fx);

    const result = await createTestCaller(exhibitor).orders.checkout({
      showId: fx.show.id,
      entries: dogs.map(entryFor),
      discountGroupId: group.id,
    });
    expect(result.totalAmount).toBe(5 * 1900);
  });
});
