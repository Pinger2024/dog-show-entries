/**
 * THE class order and numbers (lib/class-order.ts) on multi-breed shows, and
 * the split-sex single-breed shape that showed the old routines disagreeing.
 *
 * Domain facts, from real 2026 schedules (remi-prospects/national-gap):
 *  - Class numbers run continuously across breeds, group by group in RKC
 *    order; a group's own AV classes (AVNSC, AV Imported Register) come after
 *    that group's breeds; then stakes and variety classes with no group;
 *    Special Award Classes and Junior Handling carry no number.
 *  - The order within a sex is the SHOW's: the National runs Special
 *    Beginners first and Veteran last in each sex; UK Toydog runs a mixed
 *    Special Beginners first and Veteran FIRST in each sex. A resort or a
 *    renumber must keep whichever the secretary set.
 */
import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { shows, showClasses } from '@/server/db/schema';
import { testDb } from '../helpers/db';
import { createTestCaller, type TestSessionUser } from '../helpers/context';
import { makeBreed, makeBreedGroup, makeClassDef, makeSecretaryWithOrgAndBreed, makeShow, makeShowClass, makeVenue } from '../helpers/factories';
import { makeClevelandShapedShow, makeToydogShapedShow } from '../fixtures/multibreed-show';
import { applyShowClassOrder } from '@/server/services/class-order';

type Row = { name: string; breed: string | null; sex: string | null; group: string | null; sortOrder: number; classNumber: number | null };

async function rows(showId: string): Promise<Row[]> {
  const list = await testDb.query.showClasses.findMany({
    where: eq(showClasses.showId, showId),
    with: { classDefinition: { columns: { name: true } }, breed: { columns: { name: true } } },
  });
  return list
    .map((r) => ({
      name: r.classDefinition.name,
      breed: r.breed?.name ?? null,
      sex: r.sex,
      group: r.classGroup,
      sortOrder: r.sortOrder,
      classNumber: r.classNumber,
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

const short = (r: Row) => `${r.breed ?? r.group ?? '-'}:${r.name}${r.sex ? ` ${r.sex[0]!.toUpperCase()}` : ''}`;

/** Stored order and numbers agree, and numbers run 1..N with no gaps. */
function expectContinuousNumbers(list: Row[], unnumbered: (r: Row) => boolean) {
  const numbered = list.filter((r) => !unnumbered(r));
  expect(numbered.map((r) => r.classNumber)).toEqual(numbered.map((_, i) => i + 1));
  expect(list.filter(unnumbered).map((r) => r.classNumber)).toEqual(list.filter(unnumbered).map(() => null));
}

describe('class order owner — multi-breed shows', () => {
  it('Cleveland-shaped general show: numbers run 1..N group → breed → that group’s AV classes → stakes; handling unnumbered', async () => {
    const fx = await makeClevelandShapedShow();
    const caller = createTestCaller(fx.secretary as TestSessionUser);
    await caller.secretary.autoAssignClassNumbers({ showId: fx.show.id });
    const list = await rows(fx.show.id);

    const perBreed = (breed: string) => ['Puppy', 'Post Graduate', 'Open'].map((c) => `${breed}:${c}`);
    const av = (group: string) => [`${group}:Any Variety Not Separately Classified`, `${group}:Any Variety Imported Breed Register`];
    expect(list.map(short)).toEqual([
      // Gundog (group 1): breeds by name, then Gundog's own AV classes.
      ...perBreed('Cocker Spaniel'), ...perBreed('Golden Retriever'), ...perBreed('Labrador Retriever'), ...av('Gundog'),
      // Terrier (group 4).
      ...perBreed('Border Terrier'), ...perBreed('Staffordshire Bull Terrier'), ...perBreed('West Highland White Terrier'), ...av('Terrier'),
      // Toy (group 5).
      ...perBreed('Cavalier King Charles Spaniel'), ...perBreed('Chihuahua (Long Coat)'), ...perBreed('Yorkshire Terrier'), ...av('Toy'),
      // Group-less stakes / variety, then handling.
      '-:Puppy Stakes', '-:Variety Class',
      '-:Handling (6-11)', '-:Handling (12-17)',
    ]);
    expectContinuousNumbers(list, (r) => r.name.startsWith('Handling'));
  });

  it('Toydog-shaped Ch show keeps the secretary’s order — mixed Special Beginners first, Veteran FIRST in each sex — through resort and renumber', async () => {
    const fx = await makeToydogShapedShow();
    const caller = createTestCaller(fx.secretary as TestSessionUser);
    const [sb, vet] = await Promise.all([
      makeClassDef({ name: 'Special Beginners', type: 'special', sortOrder: 140 }),
      makeClassDef({ name: 'Veteran', type: 'age', sortOrder: 900 }),
    ]);
    // The secretary adds SB (Dog or Bitch) and Veteran Dog / Bitch to every breed …
    for (const b of Object.values(fx.breeds)) {
      for (const sex of [null, 'dog', 'bitch'] as const) {
        await caller.secretary.addShowClass({
          showId: fx.show.id,
          classDefinitionId: sex ? vet.id : sb.id,
          breedId: b.breed.id,
          sex,
          entryFee: 3100,
        });
      }
    }
    // … and drags Veteran to the top of each sex, as the 2026 schedule runs.
    const before = await testDb.query.showClasses.findMany({
      where: eq(showClasses.showId, fx.show.id),
      with: { classDefinition: { columns: { name: true } } },
    });
    before.sort((a, b) => a.sortOrder - b.sortOrder);
    const dragged = [
      ...before.filter((c) => c.classDefinition.name === 'Veteran'),
      ...before.filter((c) => c.classDefinition.name !== 'Veteran'),
    ].map((c) => c.id);
    await caller.secretary.reorderClasses({ showId: fx.show.id, classIds: dragged });

    const breedBlock = (breed: string) => [
      `${breed}:Special Beginners`,
      ...['Veteran', 'Puppy', 'Junior', 'Post Graduate', 'Open'].map((c) => `${breed}:${c} D`),
      ...['Veteran', 'Puppy', 'Junior', 'Post Graduate', 'Open'].map((c) => `${breed}:${c} B`),
    ];
    const expected = [
      ...breedBlock('Cavalier King Charles Spaniel'),
      ...breedBlock('Pomeranian'),
      ...breedBlock('Pug'),
      ...breedBlock('Russian Toy'),
      '-:Puppy Stakes',
      '-:Champion Stakes',
      '-:YKC Junior Handling (6-24)',
    ];
    const afterDrag = await rows(fx.show.id);
    expect(afterDrag.map(short)).toEqual(expected);

    await caller.secretary.resortShowClasses({ showId: fx.show.id });
    expect((await rows(fx.show.id)).map(short)).toEqual(expected);
    await caller.secretary.autoAssignClassNumbers({ showId: fx.show.id });
    const final = await rows(fx.show.id);
    expect(final.map(short)).toEqual(expected);
    expectContinuousNumbers(final, (r) => r.name.startsWith('YKC'));
    // UK Toydog 2026: "1 SBD/B 2 VD 3 PD …"
    expect(final.slice(0, 3).map((r) => [short(r), r.classNumber])).toEqual([
      ['Cavalier King Charles Spaniel:Special Beginners', 1],
      ['Cavalier King Charles Spaniel:Veteran D', 2],
      ['Cavalier King Charles Spaniel:Puppy D', 3],
    ]);
  });

  it('National-style order — Special Beginners first, Veteran last in each sex — is kept through resort and renumber', async () => {
    const { user, org } = await makeSecretaryWithOrgAndBreed();
    const caller = createTestCaller(user as TestSessionUser);
    const [gundog, hound] = await Promise.all([
      makeBreedGroup({ name: 'Gundog', sortOrder: 1 }),
      makeBreedGroup({ name: 'Hound', sortOrder: 2 }),
    ]);
    const [beagle, setter] = await Promise.all([
      makeBreed({ name: 'Beagle', groupId: hound!.id }),
      makeBreed({ name: 'English Setter', groupId: gundog!.id }),
    ]);
    const defs = await Promise.all([
      makeClassDef({ name: 'Minor Puppy', type: 'age', sortOrder: 10 }),
      makeClassDef({ name: 'Puppy', type: 'age', sortOrder: 20 }),
      makeClassDef({ name: 'Open', type: 'achievement', sortOrder: 120 }),
      makeClassDef({ name: 'Special Beginners', type: 'special', sortOrder: 140 }),
      makeClassDef({ name: 'Veteran', type: 'age', sortOrder: 900 }),
    ]);
    const show = await makeShow({ organisationId: org.id, showScope: 'general', showType: 'championship' });
    // Beagle ticked first: the order must still be Gundog before Hound.
    await caller.secretary.bulkCreateClasses({
      showId: show!.id,
      breedIds: [beagle!.id, setter!.id],
      classDefinitionIds: defs.map((d) => d!.id),
      entryFee: 2500,
      splitBySex: true,
    });
    const created = await rows(show!.id);
    const block = (breed: string, order: string[]) => [
      ...order.map((c) => `${breed}:${c} D`),
      ...order.map((c) => `${breed}:${c} B`),
    ];
    // The default: class_definitions.sortOrder.
    const byDefinition = ['Minor Puppy', 'Puppy', 'Open', 'Special Beginners', 'Veteran'];
    expect(created.map(short)).toEqual([...block('English Setter', byDefinition), ...block('Beagle', byDefinition)]);
    expectContinuousNumbers(created, () => false);

    // The secretary drags Special Beginners to the top of each sex (National 2026).
    const list = await testDb.query.showClasses.findMany({
      where: eq(showClasses.showId, show!.id),
      with: { classDefinition: { columns: { name: true } } },
    });
    list.sort((a, b) => a.sortOrder - b.sortOrder);
    const ids = [
      ...list.filter((c) => c.classDefinition.name === 'Special Beginners'),
      ...list.filter((c) => c.classDefinition.name !== 'Special Beginners'),
    ].map((c) => c.id);
    await caller.secretary.reorderClasses({ showId: show!.id, classIds: ids });

    const national = ['Special Beginners', 'Minor Puppy', 'Puppy', 'Open', 'Veteran'];
    const expected = [...block('English Setter', national), ...block('Beagle', national)];
    expect((await rows(show!.id)).map(short)).toEqual(expected);
    await caller.secretary.resortShowClasses({ showId: show!.id });
    await caller.secretary.autoAssignClassNumbers({ showId: show!.id });
    const final = await rows(show!.id);
    expect(final.map(short)).toEqual(expected);
    expectContinuousNumbers(final, () => false);
  });

  it('all-breed shows.create numbers its classes, group by group in RKC order, breeds by name', async () => {
    const { user, org } = await makeSecretaryWithOrgAndBreed();
    const caller = createTestCaller(user as TestSessionUser);
    const [gundog, terrier] = await Promise.all([
      makeBreedGroup({ name: 'Gundog', sortOrder: 1 }),
      makeBreedGroup({ name: 'Terrier', sortOrder: 4 }),
    ]);
    const [border, cocker, lab] = await Promise.all([
      makeBreed({ name: 'Border Terrier', groupId: terrier!.id }),
      makeBreed({ name: 'Cocker Spaniel', groupId: gundog!.id }),
      makeBreed({ name: 'Labrador Retriever', groupId: gundog!.id }),
    ]);
    const [open, puppy] = await Promise.all([
      makeClassDef({ name: 'Open', type: 'achievement', sortOrder: 120 }),
      makeClassDef({ name: 'Puppy', type: 'age', sortOrder: 20 }),
    ]);
    const created = await caller.shows.create({
      name: 'General Open Show',
      showType: 'open',
      showScope: 'general',
      organisationId: org.id,
      venueId: (await makeVenue({ organisationId: org.id })).id,
      startDate: '2030-06-01',
      endDate: '2030-06-01',
      entryFee: 600,
      // Ticked in no particular order, classes too.
      allBreedClassData: {
        breedIds: [border!.id, lab!.id, cocker!.id],
        classDefinitionIds: [open!.id, puppy!.id],
        splitBySex: false,
        ccBreedIds: [],
      },
    });
    const list = await rows(created.id);
    expect(list.map(short)).toEqual([
      'Cocker Spaniel:Puppy', 'Cocker Spaniel:Open',
      'Labrador Retriever:Puppy', 'Labrador Retriever:Open',
      'Border Terrier:Puppy', 'Border Terrier:Open',
    ]);
    expectContinuousNumbers(list, () => false);
  });
});

describe('class order owner — single-breed shows', () => {
  it('a mixed class on a split single-breed show sorts AND numbers first (SW Open, Nov 2026)', async () => {
    const { user, org, breed } = await makeSecretaryWithOrgAndBreed();
    const caller = createTestCaller(user as TestSessionUser);
    const show = await makeShow({ organisationId: org.id, breedId: breed!.id, classSexArrangement: 'separate_sex' });
    const [puppy, open, vet] = await Promise.all([
      makeClassDef({ name: 'Puppy', type: 'age', sortOrder: 20 }),
      makeClassDef({ name: 'Open', type: 'achievement', sortOrder: 120 }),
      makeClassDef({ name: 'Veteran', type: 'age', sortOrder: 900 }),
    ]);
    // Live shape: Dog/Bitch classes carry no breed; the mixed Veteran, added
    // last, carries the show's breed and sits LAST in the stored order.
    let so = 0;
    for (const sex of ['dog', 'bitch'] as const) {
      for (const d of [puppy, open]) await makeShowClass({ showId: show!.id, classDefinitionId: d!.id, sex, sortOrder: so++ });
    }
    await makeShowClass({ showId: show!.id, classDefinitionId: vet!.id, breedId: breed!.id, sortOrder: so++ });

    const expected = ['Veteran', 'Puppy D', 'Open D', 'Puppy B', 'Open B'];
    const label = (r: Row) => `${r.name}${r.sex ? ` ${r.sex[0]!.toUpperCase()}` : ''}`;

    await caller.secretary.resortShowClasses({ showId: show!.id });
    const afterResort = await rows(show!.id);
    expect(afterResort.map(label)).toEqual(expected);
    expect(afterResort.map((r) => r.classNumber)).toEqual([1, 2, 3, 4, 5]);

    await caller.secretary.autoAssignClassNumbers({ showId: show!.id });
    const afterNumber = await rows(show!.id);
    expect(afterNumber.map(label)).toEqual(expected);
    expect(afterNumber.map((r) => r.classNumber)).toEqual([1, 2, 3, 4, 5]);
  });

  it('the regional class editor (setupWusvClasses) numbers through the owner: SV order, Junior Handling unnumbered', async () => {
    const { user, org, breed } = await makeSecretaryWithOrgAndBreed();
    const caller = createTestCaller(user as TestSessionUser);
    const show = await makeShow({ organisationId: org.id, breedId: breed!.id, showRuleset: 'wusv' });
    const [junior, puppy] = await Promise.all([
      makeClassDef({ name: 'Junior', type: 'sv_age', sortOrder: 40 }),
      makeClassDef({ name: 'Puppy', type: 'sv_age', sortOrder: 30 }),
      makeClassDef({ name: 'Junior Handler (6-11)', type: 'junior_handler', sortOrder: 360 }),
      makeClassDef({ name: 'Junior Handler (12-16)', type: 'junior_handler', sortOrder: 361 }),
    ]);
    await caller.secretary.setupWusvClasses({
      showId: show!.id,
      entryFee: 2500,
      selectedAgeDefIds: [junior!.id, puppy!.id],
      includeJh6_11: true,
      includeJh12_16: true,
    });
    const list = await testDb.query.showClasses.findMany({
      where: eq(showClasses.showId, show!.id),
      with: { classDefinition: { columns: { name: true } } },
    });
    const label = (r: (typeof list)[number]) =>
      `${r.classDefinition.name}${r.sex ? ` ${r.sex}` : ''}${r.svCoatType ? ` ${r.svCoatType}` : ''}`;
    const inOrder = [...list].sort((a, b) => a.sortOrder - b.sortOrder);
    // Age band, bitch before dog, Long before Short (canonicalSvClassOrder).
    expect(inOrder.map(label)).toEqual([
      'Puppy bitch long_stock', 'Puppy bitch stock', 'Puppy dog long_stock', 'Puppy dog stock',
      'Junior bitch long_stock', 'Junior bitch stock', 'Junior dog long_stock', 'Junior dog stock',
      'Junior Handler (6-11)', 'Junior Handler (12-16)',
    ]);
    // Before: Junior Handling took numbers 9 and 10.
    expect(inOrder.map((r) => r.classNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, null, null]);
  });

  it('renumbering is ONE statement, inside a transaction (applyShowClassOrder, which every renumber path calls)', async () => {
    const fx = await makeClevelandShapedShow();
    const counts = { transaction: 0, execute: 0, update: 0, insert: 0 };
    const countingTx = (tx: object) =>
      new Proxy(tx, {
        get(target, prop, receiver) {
          if (prop === 'execute') counts.execute++;
          if (prop === 'update') counts.update++;
          if (prop === 'insert') counts.insert++;
          return Reflect.get(target, prop, receiver);
        },
      });
    const db = new Proxy(testDb, {
      get(target, prop, receiver) {
        if (prop === 'transaction') {
          return (fn: (tx: unknown) => Promise<unknown>) => {
            counts.transaction++;
            return target.transaction((tx) => fn(countingTx(tx)));
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    }) as typeof testDb;
    const written = await applyShowClassOrder(db, fx.show.id, { numbers: true });
    expect(written).toHaveLength(fx.allClasses.length);
    expect(counts).toEqual({ transaction: 1, execute: 1, update: 0, insert: 0 });
    const list = await rows(fx.show.id);
    expect(list.filter((r) => r.classNumber != null)).toHaveLength(fx.allClasses.length - fx.handling.length);
  });

  it('locked catalogue numbers and a published show do not block class renumbering — unchanged behaviour', async () => {
    const fx = await makeClevelandShapedShow({ status: 'entries_closed' });
    await testDb.update(shows).set({ catalogueNumbersLockedAt: new Date() }).where(eq(shows.id, fx.show.id));
    const caller = createTestCaller(fx.secretary as TestSessionUser);
    await expect(caller.secretary.autoAssignClassNumbers({ showId: fx.show.id })).resolves.toBeTruthy();
    await expect(caller.secretary.resortShowClasses({ showId: fx.show.id })).resolves.toBeTruthy();
  });
});
