/**
 * The multi-breed fixtures (src/__tests__/fixtures/multibreed-show.ts) are the
 * shape real group / general shows schedule, and an entry at them is priced
 * the way their schedules say — through orders.checkout, the money path.
 *
 * Cleveland DS Open 2027: first entry £6 per dog, subsequent £1, NFC £1,
 * handling £2. UK Toydog Ch 2026: first class £31 (CC breeds), subsequent £5.
 */
import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { showBreeds } from '@/server/db/schema';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import { makeDog, makeUser } from '../helpers/factories';
import { makeClevelandShapedShow, makeToydogShapedShow } from '../fixtures/multibreed-show';

const std = (dogId: string, classIds: string[], isNfc = false) => ({
  entryType: 'standard' as const,
  dogId,
  classIds,
  isNfc,
});

describe('multi-breed fixtures — shape', () => {
  it('Cleveland-shaped: 3 groups, mixed D/B breed classes, per-group variety classes, continuous numbers', async () => {
    const fx = await makeClevelandShapedShow();
    expect(fx.show.showScope).toBe('general');
    expect(Object.keys(fx.groups).sort()).toEqual(['Gundog', 'Terrier', 'Toy']);
    expect(Object.keys(fx.breeds)).toHaveLength(9);

    const breedClasses = Object.values(fx.breeds).flatMap((b) => b.classes);
    expect(breedClasses.every((c) => c.sex === null && c.breedId != null)).toBe(true);
    // AVNSC + AV Imported Register for each group, breed-less, labelled with the group.
    expect(fx.varietyClasses.map((c) => `${c.classGroup}:${c.className}`)).toEqual([
      'Gundog:Any Variety Not Separately Classified',
      'Gundog:Any Variety Imported Breed Register',
      'Terrier:Any Variety Not Separately Classified',
      'Terrier:Any Variety Imported Breed Register',
      'Toy:Any Variety Not Separately Classified',
      'Toy:Any Variety Imported Breed Register',
    ]);
    expect(fx.varietyClasses.every((c) => c.breedId === null)).toBe(true);

    // Breeds, then variety, then stakes numbered 1..N with no gaps; handling after, unnumbered.
    const numbered = fx.allClasses.filter((c) => c.classNumber != null).map((c) => c.classNumber);
    expect(numbered).toEqual(Array.from({ length: numbered.length }, (_, i) => i + 1));
    expect(numbered).toHaveLength(9 * 3 + 6 + 2);
    expect(fx.handling.every((c) => c.classNumber === null && c.entryFee === 200)).toBe(true);
    const lastStakesSort = Math.max(...fx.stakes.map((c) => c.sortOrder));
    const firstHandlingSort = Math.min(...fx.handling.map((c) => c.sortOrder));
    expect(firstHandlingSort).toBeGreaterThan(lastStakesSort);
  });

  it('Toydog-shaped: Toy only, Dog/Bitch split, one breed without CCs', async () => {
    const fx = await makeToydogShapedShow();
    expect(fx.show.showType).toBe('championship');
    expect(fx.show.showScope).toBe('group');
    expect(Object.keys(fx.groups)).toEqual(['Toy']);

    const rows = await testDb.query.showBreeds.findMany({ where: eq(showBreeds.showId, fx.show.id) });
    expect(rows).toHaveLength(4);
    expect(rows.filter((r) => !r.ccOffered).map((r) => r.breedId)).toEqual([fx.breeds['Russian Toy']!.breed.id]);

    for (const b of Object.values(fx.breeds)) {
      expect(b.classes.filter((c) => c.sex === 'dog')).toHaveLength(4);
      expect(b.classes.filter((c) => c.sex === 'bitch')).toHaveLength(4);
    }
    expect(fx.show.multiDogThreshold).toBe(5);
    expect(fx.show.multiDogPackagePence).toBe(13000);
  });

  it('both shows can be built in one test (shared groups, breeds and class definitions)', async () => {
    const a = await makeClevelandShapedShow();
    const b = await makeToydogShapedShow();
    expect(a.groups.Toy!.id).toBe(b.groups.Toy!.id);
    expect(a.breeds['Cavalier King Charles Spaniel']!.breed.id).toBe(b.breeds['Cavalier King Charles Spaniel']!.breed.id);
  });
});

describe('multi-breed fixtures — priced through checkout', () => {
  it('Cleveland: a dog in two breed classes and a stake pays £6 + £1 + £1; an NFC dog pays £1', async () => {
    const fx = await makeClevelandShapedShow();
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const lab = fx.breeds['Labrador Retriever']!.breed;
    const border = fx.breeds['Border Terrier']!.breed;
    const [dog1, dog2] = await Promise.all([
      makeDog({ ownerId: exhibitor.id, breedId: lab.id }),
      makeDog({ ownerId: exhibitor.id, breedId: border.id }),
    ]);
    const stake = fx.stakes.find((c) => c.className === 'Variety Class')!;
    const result = await createTestCaller(exhibitor).orders.checkout({
      showId: fx.show.id,
      entries: [
        std(dog1.id, [fx.breedClass('Labrador Retriever', 'Post Graduate').id, fx.breedClass('Labrador Retriever', 'Open').id, stake.id]),
        std(dog2.id, [], true),
      ],
    });
    expect(result.totalAmount).toBe(600 + 100 + 100 + 100);
  });

  it('Toydog: a CC-breed dog in Open Dog and Champion Stakes pays £31 + £5', async () => {
    const fx = await makeToydogShapedShow();
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const pug = fx.breeds.Pug!.breed;
    const dog = await makeDog({ ownerId: exhibitor.id, breedId: pug.id, sex: 'dog' });
    const champStakes = fx.stakes.find((c) => c.className === 'Champion Stakes')!;
    const result = await createTestCaller(exhibitor).orders.checkout({
      showId: fx.show.id,
      entries: [std(dog.id, [fx.breedClass('Pug', 'Open', 'dog').id, champStakes.id])],
    });
    expect(result.totalAmount).toBe(3100 + 500);
  });
});
