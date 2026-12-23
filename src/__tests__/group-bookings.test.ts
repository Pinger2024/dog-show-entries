import { describe, it, expect } from 'vitest';
import {
  KENNEL_GROUP_RULES_TEXT,
  defaultSundryForGroupKind,
  groupBookingInputSchema,
  groupBookingTitle,
  groupBookingWarnings,
  normaliseGroupBooking,
  sundryLinesForGroups,
  resolveGroupDogs,
  carryDogLinks,
  publicGroupDogs,
  STARTING_DOG_FIELDS,
} from '@/lib/group-bookings';
import {
  SUNDRY_KINDS,
  SUNDRY_KIND_LABELS,
  isGroupKind,
  isSundryKind,
  sundryKindAllowedOnShow,
  sundryKindsForShow,
} from '@/lib/sundry-kind';

const ITEM = '00000000-0000-4000-8000-000000000001';
const dogs = (...names: string[]) => names.map((name) => ({ name }));

describe('group kinds in the sundry-kind owner', () => {
  it('has the Kennel Group kind, labelled, appended after "other" (matches the Postgres enum order)', () => {
    expect(SUNDRY_KINDS.at(-1)).toBe('kennel_group');
    expect(SUNDRY_KIND_LABELS.kennel_group).toBe('Kennel Group');
    expect(isGroupKind('kennel_group')).toBe(true);
    expect(isGroupKind('printed_catalogue')).toBe(false);
    expect(isGroupKind(undefined)).toBe(false);
  });

  it('has no Progeny Group kind: progeny groups are found by the organisers, never booked (Mandy, 16 Dec 2026)', () => {
    expect(SUNDRY_KINDS as readonly string[]).not.toContain('progeny_group');
    expect(isSundryKind('progeny_group')).toBe(false);
    expect(isGroupKind('progeny_group' as never)).toBe(false);
    expect(sundryKindsForShow('wusv') as readonly string[]).not.toContain('progeny_group');
    expect(defaultSundryForGroupKind('progeny_group' as never)).toBeNull();
  });

  it('offers groups to the secretary on regional (WUSV) shows only, with "Something else" last', () => {
    expect(sundryKindsForShow('wusv')).toContain('kennel_group');
    expect(sundryKindsForShow('rkc')).not.toContain('kennel_group');
    expect(sundryKindsForShow(null)).not.toContain('kennel_group');
    expect(sundryKindsForShow('wusv').at(-1)).toBe('other');
    expect(sundryKindsForShow('rkc').at(-1)).toBe('other');
    expect(sundryKindAllowedOnShow('kennel_group', 'rkc')).toBe(false);
    expect(sundryKindAllowedOnShow('kennel_group', 'wusv')).toBe(true);
    expect(sundryKindAllowedOnShow('parking', 'rkc')).toBe(true);
  });
});

describe('group-bookings lib', () => {
  it('starts the form with 3 dog boxes', () => {
    expect(STARTING_DOG_FIELDS).toBe(3);
  });

  it('default item text: the rules, under the sundry description limit of 500', () => {
    const k = defaultSundryForGroupKind('kennel_group')!;
    expect(k.name).toBe('Kennel Group');
    expect(k.description).toBe(KENNEL_GROUP_RULES_TEXT);
    expect(k.description.length).toBeLessThanOrEqual(500);
    expect(defaultSundryForGroupKind('parking')).toBeNull();
    // Wording rules: Short Coat (never "Standard Coat"), RKC never written as KC.
    expect(KENNEL_GROUP_RULES_TEXT).not.toMatch(/standard coat/i);
    expect(KENNEL_GROUP_RULES_TEXT).not.toMatch(/\bKC\b|Kennel Club/);
  });

  it('normalise: trims and collapses names, drops blank dog boxes', () => {
    const r = normaliseGroupBooking({
      kennelName: '  vom   Haus ',
      coat: 'long_stock',
      dogs: dogs(' Arko  vom Haus ', '', '   ', 'Bella vom Haus'),
    });
    expect(r).toEqual({
      ok: true,
      record: {
        coat: 'long_stock',
        kennelName: 'vom Haus',
        dogs: [{ name: 'Arko vom Haus' }, { name: 'Bella vom Haus' }],
      },
    });
  });

  it('normalise: a group needs a kennel name (the catalogue prints it)', () => {
    expect(normaliseGroupBooking({ kennelName: '  ', coat: 'stock', dogs: [] }).ok).toBe(false);
  });

  it('soft warnings only - counts, blanks and repeats', () => {
    expect(groupBookingWarnings({ dogs: dogs('A', 'B', 'C') })).toEqual([]);
    expect(groupBookingWarnings({ dogs: dogs('A', 'B', 'C', 'D', 'E') })).toEqual([]);
    expect(groupBookingWarnings({ dogs: dogs('A', 'B') })[0]).toMatch(/3 to 5 .* named 2/);
    expect(groupBookingWarnings({ dogs: dogs('A', 'B', 'C', 'D', 'E', 'F') })[0]).toMatch(/named 6/);
    expect(groupBookingWarnings({ dogs: dogs('', ' ') })[0]).toMatch(/No dogs named/);
    expect(groupBookingWarnings({ dogs: dogs('Arko', 'B', 'arko ') })).toContain('arko is named twice.');
  });

  it('titles in plain words, "Long Coat" / "Short Coat" from the coat owner', () => {
    expect(groupBookingTitle({ coat: 'long_stock', kennelName: 'vom Haus' })).toBe('Kennel Group: vom Haus (Long Coat)');
    expect(groupBookingTitle({ coat: 'stock', kennelName: 'vom Haus' })).toBe('Kennel Group: vom Haus (Short Coat)');
  });

  it('turns a basket of groups into one sundry line per item', () => {
    const other = '00000000-0000-4000-8000-000000000002';
    expect(sundryLinesForGroups([{ sundryItemId: ITEM }, { sundryItemId: other }, { sundryItemId: ITEM }])).toEqual([
      { sundryItemId: ITEM, quantity: 2 },
      { sundryItemId: other, quantity: 1 },
    ]);
  });

  it('input schema: a kennel group needs a coat; a progeny-shaped group is refused', () => {
    expect(groupBookingInputSchema.safeParse({ sundryItemId: ITEM, kennelName: 'K', dogs: [] }).success).toBe(false);
    expect(groupBookingInputSchema.safeParse({ sundryItemId: ITEM, kennelName: 'K', coat: 'standard', dogs: [] }).success).toBe(false);
    expect(groupBookingInputSchema.safeParse({ sundryItemId: ITEM, kennelName: 'K', coat: 'stock', dogs: [] }).success).toBe(true);
    expect(
      groupBookingInputSchema.safeParse({ sundryItemId: ITEM, groupType: 'progeny', parentRole: 'dam', parentName: 'P', dogs: [] }).success,
    ).toBe(false);
  });
});

describe('which entry is each group dog (resolveGroupDogs / carryDogLinks)', () => {
  const candidates = [
    { entryId: 'e1', dogId: 'd1', registeredName: 'Arko vom Haus (IMP DEU)', catalogueNumber: '11' },
    { entryId: 'e2', dogId: 'd2', registeredName: "Bella's Pride", catalogueNumber: '12' },
    { entryId: 'e3', dogId: 'd3', registeredName: 'Cara vom Haus', catalogueNumber: '13' },
    { entryId: 'e4', dogId: 'd4', registeredName: 'Cara vom Haus', catalogueNumber: '14' },
    // One dog, two entry rows (e.g. a second order) - still one dog, one number.
    { entryId: 'e5', dogId: 'd5', registeredName: 'Dino vom Haus', catalogueNumber: null },
    { entryId: 'e6', dogId: 'd5', registeredName: 'Dino vom Haus', catalogueNumber: '15' },
  ];

  it('matches by name, never guesses between two, and prefers a still-valid secretary pick', () => {
    const out = resolveGroupDogs(
      [
        { name: 'ARKO v. haus' },
        { name: 'bellas pride' },
        { name: 'Cara vom Haus' },
        { name: 'Cara vom Haus', entryId: 'e4' },
        { name: 'Arko vom Haus', entryId: 'gone' },
        { name: 'Nobody' },
        { name: 'dino v haus' },
      ],
      candidates,
    );
    expect(out.map((d) => [d.match, d.catalogueNumber])).toEqual([
      ['name', '11'],
      ['name', '12'],
      ['ambiguous', null],
      ['picked', '14'],
      ['name', '11'], // a pick whose entry is gone falls back to the name
      ['none', null],
      ['name', '15'], // one dog with two entry rows is not ambiguous
    ]);
  });

  it('keeps a pick for a dog whose name is unchanged (spelling aside) and drops it for a renamed dog', () => {
    expect(
      carryDogLinks(
        [{ name: 'Cara vom Haus', entryId: 'e4' }, { name: 'Arko', entryId: 'e1' }],
        [{ name: 'CARA V HAUS' }, { name: 'Arkos' }, { name: 'New' }],
      ),
    ).toEqual([{ name: 'CARA V HAUS', entryId: 'e4' }, { name: 'Arkos' }, { name: 'New' }]);
  });

  it('what anyone but the secretary sees is names only', () => {
    expect(publicGroupDogs([{ name: 'A', entryId: 'e1' }, { name: 'B' }])).toEqual([{ name: 'A' }, { name: 'B' }]);
  });
});
