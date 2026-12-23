/**
 * The class order owner's pure rules (lib/class-order.ts). The database paths
 * are covered by integration/class-order-owner.test.ts and
 * integration/class-order-live-shows.test.ts.
 */
import { describe, it, expect } from 'vitest';
import {
  breedsRunAtoZ,
  classBlock,
  classOrderContext,
  isMultiBreedShow,
  numberShowClasses,
  orderAfterDrag,
  orderShowClasses,
  placeForBreed,
  placeNewClasses,
  showBreedFold,
  type OrderableClass,
} from '@/lib/class-order';

const GROUPS = [
  { name: 'Gundog', sortOrder: 1 },
  { name: 'Hound', sortOrder: 2 },
  { name: 'Toy', sortOrder: 5 },
];
const single = classOrderContext({ showScope: 'single_breed', showRuleset: 'rkc' }, GROUPS);
const general = classOrderContext({ showScope: 'general', showRuleset: 'rkc' }, GROUPS);

const c = (id: string, sortOrder: number, o: Partial<OrderableClass> & { type?: string; def?: number } = {}): OrderableClass => ({
  id,
  sortOrder,
  sex: o.sex ?? null,
  breedId: o.breedId ?? null,
  classGroup: o.classGroup ?? null,
  breed: o.breed ?? null,
  classDefinition: { type: o.type ?? 'age', name: id, sortOrder: o.def ?? 0 },
});
const ids = (list: OrderableClass[]) => list.map((x) => x.id);

describe('isMultiBreedShow — the scope decides', () => {
  it('group and general are multi-breed; single-breed and no scope are not', () => {
    expect(isMultiBreedShow({ showScope: 'group' })).toBe(true);
    expect(isMultiBreedShow({ showScope: 'general' })).toBe(true);
    expect(isMultiBreedShow({ showScope: 'single_breed' })).toBe(false);
    expect(isMultiBreedShow({})).toBe(false);
    expect(isMultiBreedShow({ showScope: null })).toBe(false);
    // Any other scope is multi-breed (an older test fixture says 'multi_breed').
    expect(isMultiBreedShow({ showScope: 'multi_breed' })).toBe(true);
  });
});

describe('single-breed show — one block, sections, then the secretary’s order', () => {
  it('a mixed Veteran stored LAST still runs and numbers FIRST (BAGSD, SW Open)', () => {
    const ordered = orderShowClasses(
      [c('Puppy D', 0, { sex: 'dog' }), c('Puppy B', 1, { sex: 'bitch' }), c('JHA', 2, { type: 'junior_handler' }), c('Veteran', 3, { breedId: 'gsd', breed: { name: 'German Shepherd Dog' } })],
      single,
    );
    expect(ids(ordered)).toEqual(['Veteran', 'Puppy D', 'Puppy B', 'JHA']);
    expect([...numberShowClasses(ordered).values()]).toEqual([1, 2, 3, null]);
  });

  it('breed-less and breed-carrying classes are never split into two breeds (the fold)', () => {
    const blocks = new Set(
      [c('Puppy D', 0, { sex: 'dog' }), c('Veteran', 1, { breedId: 'gsd', breed: { name: 'German Shepherd Dog' } })].map(
        (x) => classBlock(x, single).key,
      ),
    );
    expect(blocks.size).toBe(1);
    const fold = showBreedFold({ showScope: 'single_breed' }, [{ breedId: null }, { breedId: 'gsd', breedName: 'GSD' }], (x) => x);
    expect(fold({ breedId: null })).toEqual(fold({ breedId: 'gsd', breedName: 'GSD' }));
  });

  it('keeps a secretary’s order within a section (North Eastern runs SLC Open before Open)', () => {
    const ordered = orderShowClasses(
      [c('Open D', 1, { sex: 'dog', def: 120 }), c('SLC Open D', 0, { sex: 'dog', def: 125 })],
      single,
    );
    expect(ids(ordered)).toEqual(['SLC Open D', 'Open D']);
  });
});

describe('multi-breed show — group → breed → group AV → variety → Special Awards → JH', () => {
  const pug = { name: 'Pug', group: { name: 'Toy', sortOrder: 5 } };
  const beagle = { name: 'Beagle', group: { name: 'Hound', sortOrder: 2 } };
  const basset = { name: 'Basset Hound', group: { name: 'Hound', sortOrder: 2 } };
  const all = [
    c('JHA', 0, { type: 'junior_handler' }),
    c('SAC', 1, { type: 'special', breedId: 'pug', breed: pug }),
    c('Puppy Stakes', 2, { type: 'special' }),
    c('AVNSC Hound', 3, { type: 'special', classGroup: 'Hound' }),
    c('AVNSC Nowhere', 4, { type: 'special', classGroup: 'No Such Group' }),
    c('Pug Open', 5, { breedId: 'pug', breed: pug }),
    c('Beagle Open', 6, { breedId: 'beagle', breed: beagle }),
    c('Basset Open', 7, { breedId: 'basset', breed: basset }),
  ];
  all[1]!.classDefinition!.name = 'Special Award Class - Open';

  it('orders the blocks by the rule; a class_group naming no group goes with the group-less classes', () => {
    expect(ids(orderShowClasses(all, general))).toEqual([
      'Basset Open', 'Beagle Open', 'AVNSC Hound', // Hound (2): breeds by name, then Hound's AV class
      'Pug Open', // Toy (5)
      'Puppy Stakes', 'AVNSC Nowhere', // group-less, in stored order
      'SAC',
      'JHA',
    ]);
  });

  it('a show set up from an earlier schedule keeps that schedule’s order, its groups and its breeds (Mandy 8683)', () => {
    const given = classOrderContext({ showScope: 'general' }, GROUPS, [
      { breedId: 'pug', displayOrder: 1 },
      { breedId: 'beagle', displayOrder: 2 },
      { breedId: 'basset', displayOrder: 3 },
    ]);
    expect(ids(orderShowClasses(all, given))).toEqual([
      'Pug Open', // Toy came first on that schedule
      'Beagle Open', 'Basset Open', 'AVNSC Hound',
      'Puppy Stakes', 'AVNSC Nowhere', 'SAC', 'JHA',
    ]);
    // display_order 0 = none set: by name.
    const none = classOrderContext({ showScope: 'general' }, GROUPS, [{ breedId: 'beagle', displayOrder: 0 }, { breedId: 'basset', displayOrder: 0 }]);
    expect(ids(orderShowClasses(all, none)).slice(0, 2)).toEqual(['Basset Open', 'Beagle Open']);
  });

  it('a breed added later goes after the last one before it by name', () => {
    expect(placeForBreed(['Beagle', 'Whippet'], 'Greyhound')).toBe(1);
    expect(placeForBreed(['Whippet', 'Beagle'], 'Greyhound')).toBe(2);
    expect(placeForBreed(['Whippet', 'Beagle'], 'Basset Hound')).toBe(0);
    expect(placeForBreed([], 'Pug')).toBe(0);
  });

  it('knows whether each group’s breeds run A to Z', () => {
    const row = (breedGroupName: string, breedName: string | null) => ({ breedGroupName, breedName });
    expect(breedsRunAtoZ([row('Hound', 'Beagle'), row('Hound', 'Whippet'), row('Hound', null), row('Toy', 'Affenpinscher')])).toBe(true);
    expect(breedsRunAtoZ([row('Hound', 'Whippet'), row('Hound', 'Beagle')])).toBe(false);
  });

  it('a drag within a section is kept; a drag across breeds lands back', () => {
    const list = [
      c('Beagle Puppy D', 0, { sex: 'dog', breedId: 'beagle', breed: beagle }),
      c('Beagle Open D', 1, { sex: 'dog', breedId: 'beagle', breed: beagle }),
      c('Pug Open D', 2, { sex: 'dog', breedId: 'pug', breed: pug }),
    ];
    expect(ids(orderAfterDrag(list, ['Pug Open D', 'Beagle Open D', 'Beagle Puppy D'], general))).toEqual([
      'Beagle Open D', 'Beagle Puppy D', 'Pug Open D',
    ]);
  });

  it('a new class goes into its section by class_definitions.sortOrder, never reordering the others', () => {
    const existing = [
      c('Veteran D', 0, { sex: 'dog', def: 900, breedId: 'beagle', breed: beagle }),
      c('Puppy D', 1, { sex: 'dog', def: 20, breedId: 'beagle', breed: beagle }),
      c('Open D', 2, { sex: 'dog', def: 120, breedId: 'beagle', breed: beagle }),
    ];
    const added = [c('Junior D', 0, { sex: 'dog', def: 30, breedId: 'beagle', breed: beagle })];
    // Toydog-style Veteran first stays first; Junior lands after Puppy (before Open).
    expect(ids(placeNewClasses(existing, added, general))).toEqual(['Veteran D', 'Puppy D', 'Junior D', 'Open D']);
  });
});
