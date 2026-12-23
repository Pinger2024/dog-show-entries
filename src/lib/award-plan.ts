/**
 * The awards of a group or all-breed show, and which dogs can win each — the
 * ONE owner. The steward's screen, the secretary's results page and the server
 * (server/services/show-awards.ts) all ask this file. A breed club's show is
 * lib/top-awards.ts, which also owns the beaten rule used here.
 *
 * The rules are the RKC's Show Regulations F(1), 2026 booklet:
 *   6.b / 27.a    Best of Breed: only a dog with a first prize in a breed class.
 *                 Classes for each sex: a Best of each Sex must be declared.
 *   6.c / 26.c(1) Best Puppy in Breed: a puppy unbeaten by another puppy.
 *   6.d–f         Best AVNSC and Best Imported Register, from those classes.
 *   27.b(1)       Best of Group and placings: the group's Bests of Breed, its
 *                 Best AVNSC and its Best Imported Register.
 *   26.c(2)       Best Puppy in Group: the same, from the puppies.
 *   27.b(2)       Best in Show: the group winners. Reserve: those left.
 *                 One group only: Best in Group IS Best in Show.
 *   27.c          Not on the group system: Best in Show straight from the
 *                 Bests of Breed, Best AVNSC and Best Imported Register.
 *   27.d(2)       A breed club's show of several varieties: Best in Show from the
 *                 Bests of Breed. Reserve: those left, and the Reserve Best of
 *                 Breed to the Best in Show dog, who is another of that breed's
 *                 best of sex or reserve.
 *   26.e          Best Puppy in Show: the Puppy Group winners.
 *   23.d          Best of Sex is decided apart from the CC, so a withheld CC
 *                 does not stop a dog going for Best of Breed.
 * The booklet says nothing about who may go for Best Veteran in Show, so every
 * veteran no other veteran has beaten is offered.
 */
import { isMultiBreedShow } from './class-order';
import type { AchievementType } from './placements';
import { isVarietiesShow } from './show-scope';
import { awardFilter, buildPlacementIndex, eligibleCandidates, type TopAward } from './top-awards';
import { varietyKind } from './variety-class';

export interface SheetClass {
  id: string;
  className: string;
  sex: string | null;
  breedName: string | null;
  /** The breed's group, or the group a breed-less class was given. */
  groupName: string | null;
  results: { dogId: string | null; placement: number | null; dogDateOfBirth?: string | null }[];
}

export interface SheetDog {
  dogId: string;
  sex: string | null;
  breedName: string | null;
  groupName: string | null;
}

/** An award as it is stored: `place` is 1 to 4 for a group placing, else null. */
export interface SheetAward {
  id: string;
  type: string;
  place: number | null;
  dogId: string;
}

/** Everything the rules read about a show. */
export interface AwardSheet {
  show: { showScope?: string | null; showType?: string | null; startDate: string; judgedOnGroupSystem?: boolean | null };
  /** In the show's own order. */
  classes: readonly SheetClass[];
  dogs: ReadonlyMap<string, SheetDog>;
  awards: readonly SheetAward[];
  /** Breeds with Challenge Certificates on offer. */
  ccBreeds: ReadonlySet<string>;
}

export interface AwardArea {
  key: string;
  kind: 'breed' | 'group' | 'show';
  /** "Beagle", "Hound", "Best in Show". */
  name: string;
  groupName: string | null;
  slots: AwardSlot[];
}

export interface AwardSlot {
  key: string;
  type: AchievementType;
  place: number | null;
  label: string;
  /** May have nobody to win it (no puppy was placed): not shown until somebody can. */
  optional: boolean;
}

export interface AwardChoice {
  dogIds: string[];
  /** Why nobody can be chosen yet. */
  waitingFor: string | null;
}

const PLACES = ['1st', '2nd', '3rd', '4th'] as const;
const GROUP_TYPES: ReadonlySet<string> = new Set(['group_placement', 'puppy_group_placement']);

/** At a one-group show these are first in the group. */
const FIRST_IN_GROUP: Partial<Record<string, AchievementType>> = { best_in_show: 'group_placement', best_puppy_in_show: 'puppy_group_placement' };

type Shape = 'group_system' | 'one_group' | 'direct';

/** The groups with classes at the show, in the show's order. */
function groupsAt(sheet: AwardSheet): string[] {
  return [...new Set(sheet.classes.map((c) => c.groupName).filter((g): g is string => !!g))];
}

/** How the show gets from its breeds to Best in Show. */
export function awardShape(sheet: AwardSheet): Shape {
  // Several varieties are all in one group, but it is not a group show.
  if (isVarietiesShow(sheet.show)) return 'direct';
  if (sheet.show.showScope === 'group' || groupsAt(sheet).length === 1) return 'one_group';
  return sheet.show.judgedOnGroupSystem ? 'group_system' : 'direct';
}

function varietyClasses(sheet: AwardSheet, kind: 'nsc' | 'imported', groupName: string | null): SheetClass[] {
  return sheet.classes.filter((c) => !c.breedName && varietyKind(c.className) === kind && c.groupName === groupName);
}

/** What a breed with Challenge Certificates gives before its Best of Breed. The award screens and the catalogue's fill-in lines both read it. */
export const CC_AWARDS: readonly [AchievementType, string][] = [
  ['dog_cc', 'Dog CC'], ['reserve_dog_cc', 'Reserve Dog CC'], ['bitch_cc', 'Bitch CC'], ['reserve_bitch_cc', 'Reserve Bitch CC'],
];

/** Every award the show gives: breed by breed, then group by group, then the show's own. */
export function awardAreas(sheet: AwardSheet): AwardArea[] {
  if (!isMultiBreedShow(sheet.show)) return [];
  const shape = awardShape(sheet);
  const area = (kind: AwardArea['kind'], name: string, groupName: string | null, slots: [AchievementType, string, { place?: number; optional?: boolean }?][]): AwardArea => {
    const key = kind === 'show' ? 'show' : `${kind}:${name}`;
    return {
      key, kind, name, groupName,
      slots: slots.map(([type, label, { place, optional = false } = {}]) => ({
        key: [key, type, place].filter((p) => p != null).join('|'), type, label, place: place ?? null, optional,
      })),
    };
  };

  const areas: AwardArea[] = [];
  for (const breed of new Set(sheet.classes.map((c) => c.breedName).filter((b): b is string => !!b))) {
    const classes = sheet.classes.filter((c) => c.breedName === breed);
    const hasSex = (sex: string) => classes.some((c) => c.sex === sex);
    const cc = sheet.show.showType === 'championship' && sheet.ccBreeds.has(breed);
    areas.push(area('breed', breed, classes[0]!.groupName, [
      ...(cc
        ? CC_AWARDS
        : hasSex('dog') && hasSex('bitch')
          ? ([['best_dog', 'Best Dog'], ['best_bitch', 'Best Bitch']] as [AchievementType, string][])
          : []),
      ['best_of_breed', 'Best of Breed'],
      ['best_puppy_in_breed', 'Best Puppy in Breed', { optional: true }],
      ['best_veteran_in_breed', 'Best Veteran in Breed', { optional: true }],
    ]));
  }

  const variety = (groupName: string | null): [AchievementType, string, { optional?: boolean }?][] => [
    ...(varietyClasses(sheet, 'nsc', groupName).length
      ? ([['best_avnsc', 'Best AVNSC'], ['best_avnsc_puppy', 'Best AVNSC Puppy', { optional: true }]] as [AchievementType, string, { optional?: boolean }?][])
      : []),
    ...(varietyClasses(sheet, 'imported', groupName).length
      ? ([['best_imported_register', 'Best Imported Register'], ['best_imported_register_puppy', 'Best Imported Register Puppy', { optional: true }]] as [AchievementType, string, { optional?: boolean }?][])
      : []),
  ];
  // At a show with one group, first in the group is Best in Show, so the other
  // places are given with it.
  const oneGroup = shape === 'one_group';
  const places = (type: AchievementType, name: string, optional: boolean) =>
    PLACES.flatMap((p, i) => (oneGroup && i === 0 ? [] : [[type, `${name} ${p}`, { place: i + 1, optional }] as [AchievementType, string, { place: number; optional: boolean }]]));
  for (const group of groupsAt(sheet)) {
    const slots = [...variety(group), ...(shape === 'group_system' ? [...places('group_placement', 'Group', false), ...places('puppy_group_placement', 'Puppy Group', true)] : [])];
    if (slots.length) areas.push(area('group', group, group, slots));
  }

  areas.push(area('show', 'Best in Show', null, [
    ...variety(null),
    ['best_in_show', 'Best in Show'],
    ['reserve_best_in_show', 'Reserve Best in Show'],
    ...(oneGroup ? places('group_placement', 'Group', true) : []),
    ['best_puppy_in_show', 'Best Puppy in Show', { optional: true }],
    ['reserve_best_puppy_in_show', 'Reserve Best Puppy in Show', { optional: true }],
    ...(oneGroup ? places('puppy_group_placement', 'Puppy Group', true) : []),
    ['best_veteran_in_show', 'Best Veteran in Show', { optional: true }],
    ['reserve_best_veteran_in_show', 'Reserve Best Veteran in Show', { optional: true }],
  ]));
  return areas;
}

/** The lines to write winners on in a printed catalogue: each group, then Best in Show. A breed's own are printed with the breed. */
export function awardWriteIns(show: AwardSheet['show'], classes: readonly Omit<SheetClass, 'results'>[]): Pick<AwardArea, 'kind' | 'name' | 'slots'>[] {
  const sheet: AwardSheet = { show, classes: classes.map((c) => ({ ...c, results: [] })), dogs: new Map(), awards: [], ccBreeds: new Set() };
  return awardAreas(sheet).filter((a) => a.kind !== 'breed');
}

/** Is this stored award one this area gives? */
function inArea(sheet: AwardSheet, area: AwardArea, award: SheetAward): boolean {
  const dog = sheet.dogs.get(award.dogId);
  if (area.kind === 'show') return true;
  if (!dog) return false;
  return area.kind === 'breed' ? dog.breedName === area.name : dog.groupName === area.name;
}

/** The stored awards that fill a slot. More than one only if two were saved for it. */
export function slotHolders(sheet: AwardSheet, area: AwardArea, slot: Pick<AwardSlot, 'type' | 'place'>): SheetAward[] {
  return sheet.awards.filter((a) => a.type === slot.type && a.place === slot.place && inArea(sheet, area, a));
}

/** The stored awards that recording this dog in this slot replaces: the slot's own, and the dog's other place in the same group. */
export function replacedBy(sheet: AwardSheet, area: AwardArea, slot: AwardSlot, dogId: string): SheetAward[] {
  const placeType = GROUP_TYPES.has(slot.type) ? slot.type : awardShape(sheet) === 'one_group' ? FIRST_IN_GROUP[slot.type] : undefined;
  const moved = placeType ? sheet.awards.filter((a) => a.type === placeType && a.dogId === dogId && inArea(sheet, area, a)) : [];
  return [...new Set([...slotHolders(sheet, area, slot), ...moved])];
}

/** Who can be given this award now. */
export function awardChoice(sheet: AwardSheet, area: AwardArea, slot: AwardSlot): AwardChoice {
  const choice = (dogIds: Iterable<string>, waitingFor: string): AwardChoice => {
    // A group's awards go to its own breeds, even if a dog was put in another group's class.
    const ids = [...new Set(dogIds)].filter((id) => area.kind !== 'group' || sheet.dogs.get(id)?.groupName === area.name);
    return { dogIds: ids, waitingFor: ids.length ? null : waitingFor };
  };
  const winners = (types: readonly AchievementType[], place: number | null = null, groupName?: string) =>
    sheet.awards
      .filter((a) => types.includes(a.type as AchievementType) && a.place === place && (groupName === undefined || sheet.dogs.get(a.dogId)?.groupName === groupName))
      .map((a) => a.dogId);
  const without = (ids: string[], types: readonly AchievementType[]) => {
    const taken = new Set(slotHoldersOf(types));
    return ids.filter((id) => !taken.has(id));
  };
  const slotHoldersOf = (types: readonly AchievementType[]) =>
    sheet.awards.filter((a) => types.includes(a.type as AchievementType) && inArea(sheet, area, a)).map((a) => a.dogId);

  /** The beaten rule (lib/top-awards.ts) within some classes. */
  const unbeaten = (classes: readonly SheetClass[], type: AchievementType, firstPrize = false): string[] => {
    const first = new Set(classes.flatMap((c) => c.results.filter((r) => r.placement === 1).map((r) => r.dogId)));
    const placed = [...new Set(classes.flatMap((c) => c.results.map((r) => r.dogId)))]
      .flatMap((id) => (id && sheet.dogs.has(id) ? [sheet.dogs.get(id)!] : []));
    const index = buildPlacementIndex(classes.map((c) => ({ key: c.id, className: c.className, results: [...c.results] })), sheet.show.startDate);
    const award: TopAward = { name: slot.label, type, filter: awardFilter(type) };
    return eligibleCandidates(award, placed, index).map((d) => d.dogId).filter((id) => !firstPrize || first.has(id));
  };

  const breedClasses = area.kind === 'breed' ? sheet.classes.filter((c) => c.breedName === area.name) : [];
  const BESTS: AchievementType[] = ['best_of_breed', 'best_avnsc', 'best_imported_register'];
  const BESTS_OF_SEX: AchievementType[] = [
    'dog_cc', 'bitch_cc', 'reserve_dog_cc', 'reserve_bitch_cc', 'best_dog', 'best_bitch', 'reserve_best_dog', 'reserve_best_bitch',
  ];
  const PUPPY_BESTS: AchievementType[] = ['best_puppy_in_breed', 'best_avnsc_puppy', 'best_imported_register_puppy'];
  const NOT_JUDGED = 'No class placings recorded yet.';
  const groupSystem = awardShape(sheet) === 'group_system';

  switch (slot.type) {
    case 'reserve_dog_cc':
      return choice(without(unbeaten(breedClasses, slot.type), ['dog_cc']), NOT_JUDGED);
    case 'reserve_bitch_cc':
      return choice(without(unbeaten(breedClasses, slot.type), ['bitch_cc']), NOT_JUDGED);
    case 'best_of_breed': {
      const bests = slotHoldersOf(['dog_cc', 'bitch_cc', 'best_dog', 'best_bitch']);
      const sexes = new Set(bests.map((id) => sheet.dogs.get(id)?.sex));
      if (sexes.has('dog') && sexes.has('bitch')) return choice(bests, NOT_JUDGED);
      return choice(unbeaten(breedClasses, slot.type, true), NOT_JUDGED);
    }
    case 'best_avnsc':
    case 'best_avnsc_puppy':
      return choice(unbeaten(varietyClasses(sheet, 'nsc', area.groupName), slot.type), NOT_JUDGED);
    case 'best_imported_register':
    case 'best_imported_register_puppy':
      return choice(unbeaten(varietyClasses(sheet, 'imported', area.groupName), slot.type, slot.type === 'best_imported_register'), NOT_JUDGED);
    case 'group_placement':
    case 'puppy_group_placement': {
      const puppy = slot.type === 'puppy_group_placement';
      return choice(
        // At a one-group show the Best in Show dog has first place already.
        without(winners(puppy ? PUPPY_BESTS : BESTS, null, area.groupName ?? undefined), area.kind === 'show' ? [puppy ? 'best_puppy_in_show' : 'best_in_show'] : []),
        puppy ? 'Record each Best Puppy in Breed first.' : 'Record each Best of Breed first.',
      );
    }
    case 'best_in_show':
    case 'reserve_best_in_show': {
      const pool = groupSystem ? winners(['group_placement'], 1) : winners(BESTS);
      if (slot.type === 'reserve_best_in_show' && isVarietiesShow(sheet.show)) {
        const best = sheet.dogs.get(slotHoldersOf(['best_in_show'])[0] ?? '');
        if (best) pool.push(...winners(BESTS_OF_SEX).filter((id) => sheet.dogs.get(id)?.breedName === best.breedName));
      }
      return choice(
        slot.type === 'best_in_show' ? pool : without([...new Set(pool)], ['best_in_show']),
        groupSystem ? 'Record each Group winner first.' : 'Record each Best of Breed first.',
      );
    }
    case 'best_puppy_in_show':
    case 'reserve_best_puppy_in_show': {
      const pool = groupSystem ? winners(['puppy_group_placement'], 1) : winners(PUPPY_BESTS);
      return choice(
        slot.type === 'best_puppy_in_show' ? pool : without(pool, ['best_puppy_in_show']),
        groupSystem ? 'Record each Puppy Group winner first.' : 'Record each Best Puppy in Breed first.',
      );
    }
    case 'best_veteran_in_show':
      return choice(unbeaten(sheet.classes, slot.type), NOT_JUDGED);
    case 'reserve_best_veteran_in_show':
      return choice(without(unbeaten(sheet.classes, slot.type), ['best_veteran_in_show']), NOT_JUDGED);
    default:
      return choice(unbeaten(breedClasses, slot.type), NOT_JUDGED);
  }
}

/** Everything that is not one breed's own award, in the order it is read out. */
const SHOW_AWARDS: readonly string[] = [
  'best_in_show', 'reserve_best_in_show', 'best_puppy_in_show', 'reserve_best_puppy_in_show',
  'best_veteran_in_show', 'reserve_best_veteran_in_show', 'best_long_coat_in_show',
];
const GROUP_AWARDS: readonly string[] = [
  'group_placement', 'puppy_group_placement', 'best_veteran_in_group',
  'best_avnsc', 'best_avnsc_puppy', 'best_imported_register', 'best_imported_register_puppy',
];
const BREED_AWARDS: readonly string[] = [
  'best_of_breed', 'best_opposite_sex', 'dog_cc', 'reserve_dog_cc', 'best_dog', 'reserve_best_dog',
  'bitch_cc', 'reserve_bitch_cc', 'best_bitch', 'reserve_best_bitch', 'best_puppy_in_breed', 'best_veteran_in_breed',
];

export interface AwardHeading {
  kind: AwardArea['kind'];
  /** "Best in Show", "Hound Group", "Beagle". */
  title: string;
}

/** Which heading a recorded award is printed under at a group or all-breed show. */
export function awardHeading(award: { type: string; breedName?: string | null; groupName?: string | null }): AwardHeading {
  if (SHOW_AWARDS.includes(award.type)) return { kind: 'show', title: 'Best in Show' };
  if (GROUP_AWARDS.includes(award.type)) return { kind: 'group', title: award.groupName ? `${award.groupName} Group` : 'Groups' };
  return { kind: 'breed', title: award.breedName ?? 'Other awards' };
}

/** Recorded awards under their headings: Best in Show, then each group, then each breed. */
export function awardsByHeading<T>(awards: readonly T[], read: (a: T) => { type: string; details?: unknown; breedName?: string | null; groupName?: string | null }): (AwardHeading & { awards: T[] })[] {
  const kinds = ['show', 'group', 'breed'];
  const order = [...SHOW_AWARDS, ...GROUP_AWARDS, ...BREED_AWARDS];
  const rank = (a: T) => {
    const { type, details } = read(a);
    const at = order.indexOf(type);
    return (at < 0 ? order.length : at) * 10 + Number((details as { groupPlace?: number | null } | null | undefined)?.groupPlace ?? 0);
  };
  const found = new Map<string, AwardHeading & { awards: T[] }>();
  for (const a of awards) {
    const heading = awardHeading(read(a));
    const key = `${heading.kind}:${heading.title}`;
    if (!found.has(key)) found.set(key, { ...heading, awards: [] });
    found.get(key)!.awards.push(a);
  }
  return [...found.values()]
    .map((h) => ({ ...h, awards: h.awards.toSorted((a, b) => rank(a) - rank(b)) }))
    .toSorted((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || a.title.localeCompare(b.title));
}

/** An award's full name away from its heading: "Hound Group 1st", "Beagle: Best of Breed". */
export function awardFullName(area: AwardArea, slot: AwardSlot): string {
  if (area.kind === 'show') return slot.label;
  if (area.kind === 'breed') return `${area.name}: ${slot.label}`;
  return GROUP_TYPES.has(slot.type) ? `${area.name} ${slot.label}` : `${area.name} Group: ${slot.label}`;
}
