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
 *                 One group only: Best in Group IS Best in Show, and the show's
 *                 Reserve is the dog second in the group.
 *   27.c          Not on the group system: Best in Show straight from the
 *                 Bests of Breed, Best AVNSC and Best Imported Register.
 *   27.d(2)       A breed club's show of several varieties: Best in Show from the
 *                 Bests of Breed. Reserve: those left, and the Reserve Best of
 *                 Breed to the Best in Show dog, who is another of that breed's
 *                 best of sex or reserve.
 *   26.e          Best Puppy in Show: the Puppy Group winners.
 *   23.d          Best of Sex is decided apart from the CC, so a withheld CC
 *                 does not stop a dog going for Best of Breed.
 * Best Veteran in Show is F(1) 27 as amended for 2027, and the same show by show
 * in the RKC's specimen schedules (October 2026):
 *   A breed club's show of several varieties: from the Best Veterans in Breed.
 *   A championship show: from the Veteran Group winners, and those from
 *   the Best Veterans in Breed and of the group's AVNSC and Imported classes.
 *   Any other show: the best of its Any Variety Veteran classes. A show with
 *   none, or whose schedule prints the club's own rule, offers every veteran no
 *   other veteran has beaten.
 *
 * The booklet doesn't cover these. They are how 18 shows' published results from
 * October to December 2026 were judged:
 *   Reserve Best of Breed: a class winner, or second to the Best of Breed. Given
 *   by some shows and not others, so it can be left blank.
 *   Best Special Beginner in Breed: the winner of the breed's Special Beginners
 *   class. They go on to a group, or straight to Best Special Beginner in Show.
 */
import { isMultiBreedShow } from './class-order';
import { achievementLabels, type AchievementType } from './placements';
import { getRkcRegulationYear } from './rkc-schedule-profile';
import { isVarietiesShow } from './show-scope';
import { awardFilter, buildPlacementIndex, eligibleCandidates, type TopAward } from './top-awards';
import { parseVarietyClassName, varietyKind } from './variety-class';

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
  show: {
    showScope?: string | null; showType?: string | null; startDate: string; judgedOnGroupSystem?: boolean | null;
    /** The club wrote its own rule for Best Veteran in Show, and its schedule prints that. */
    ownVeteranRule?: boolean;
  };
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

/**
 * The competitions that run from the breeds, through the groups where there
 * are any, to the end of the show. Each is judged the same way.
 */
const COMPETITIONS = [
  { place: 'group_placement', group: 'Group', best: 'best_in_show', reserve: 'reserve_best_in_show', breed: 'Best of Breed' },
  { place: 'puppy_group_placement', group: 'Puppy Group', best: 'best_puppy_in_show', reserve: 'reserve_best_puppy_in_show', breed: 'Best Puppy in Breed' },
  { place: 'veteran_group_placement', group: 'Veteran Group', best: 'best_veteran_in_show', reserve: 'reserve_best_veteran_in_show', breed: 'Best Veteran in Breed' },
  {
    place: 'special_beginner_group_placement', group: 'Special Beginner Group', best: 'best_special_beginner_in_show',
    reserve: 'reserve_best_special_beginner_in_show', breed: 'Best Special Beginner in Breed',
  },
] as const satisfies readonly { place: AchievementType; group: string; best: AchievementType; reserve: AchievementType; breed: string }[];
type Competition = (typeof COMPETITIONS)[number];

const competitionOf = (type: string): Competition | undefined => COMPETITIONS.find((c) => c.place === type || c.best === type || c.reserve === type);

const isSpecialBeginners = (c: Pick<SheetClass, 'className'>) => /special beginner/i.test(c.className);

/** Is this competition held at the show at all? */
function isHeld(sheet: AwardSheet, { place }: Competition): boolean {
  return place !== 'special_beginner_group_placement' || sheet.classes.some((c) => c.breedName && isSpecialBeginners(c));
}

/** Is it placed first to fourth in each group? The RKC has Veteran Groups at championship shows only. */
function hasPlaces(sheet: AwardSheet, { place }: Competition): boolean {
  return awardShape(sheet) !== 'direct' && (place !== 'veteran_group_placement' || sheet.show.showType === 'championship');
}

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
    const championship = sheet.show.showType === 'championship';
    const cc = championship && sheet.ccBreeds.has(breed);
    areas.push(area('breed', breed, classes[0]!.groupName, [
      ...(cc
        ? CC_AWARDS
        : hasSex('dog') && hasSex('bitch')
          ? ([
              ['best_dog', 'Best Dog'],
              ...(championship ? [['reserve_best_dog', 'Reserve Best Dog', { optional: true }]] : []),
              ['best_bitch', 'Best Bitch'],
              ...(championship ? [['reserve_best_bitch', 'Reserve Best Bitch', { optional: true }]] : []),
            ] as [AchievementType, string, { optional: boolean }?][])
          : []),
      ['best_of_breed', 'Best of Breed'],
      ['reserve_best_of_breed', 'Reserve Best of Breed', { optional: true }],
      ['best_puppy_in_breed', 'Best Puppy in Breed', { optional: true }],
      ['best_veteran_in_breed', 'Best Veteran in Breed', { optional: true }],
      ...(classes.some(isSpecialBeginners)
        ? ([['best_special_beginner_in_breed', 'Best Special Beginner in Breed', { optional: true }]] as [AchievementType, string, { optional: boolean }][])
        : []),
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
  const held = COMPETITIONS.filter((c) => isHeld(sheet, c));
  const places = (c: Competition, from: number) =>
    hasPlaces(sheet, c)
      ? PLACES.map((p, i) => [c.place, `${c.group} ${p}`, { place: i + 1, optional: from > 1 || c.place !== 'group_placement' }] as [AchievementType, string, { place: number; optional: boolean }]).slice(from - 1)
      : [];
  for (const group of groupsAt(sheet)) {
    const slots = [...variety(group), ...(shape === 'group_system' ? held.flatMap((c) => places(c, 1)) : [])];
    if (slots.length) areas.push(area('group', group, group, slots));
  }

  areas.push(area('show', 'Best in Show', null, [
    ...variety(null),
    ...held.flatMap((c): [AchievementType, string, { place?: number; optional?: boolean }][] => [
      [c.best, achievementLabels[c.best]!, { optional: c.best !== 'best_in_show' }],
      [c.reserve, achievementLabels[c.reserve]!, { optional: c.best !== 'best_in_show' }],
      // At a show with one group, first in the group is Best in Show and second
      // is the Reserve, so only third and fourth are left to give.
      ...(shape === 'one_group' ? places(c, 3) : []),
    ]),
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

/** A breed's awards that come with a reserve. */
const WITH_RESERVE: readonly (readonly AchievementType[])[] = [
  ['best_of_breed', 'reserve_best_of_breed'], ['dog_cc', 'reserve_dog_cc'], ['bitch_cc', 'reserve_bitch_cc'],
  ['best_dog', 'reserve_best_dog'], ['best_bitch', 'reserve_best_bitch'],
];

/** The stored awards that recording this dog in this slot replaces: the slot's own, and one the dog can't hold as well (its other place in the group, or the reserve to what it is now best of). */
export function replacedBy(sheet: AwardSheet, area: AwardArea, slot: AwardSlot, dogId: string): SheetAward[] {
  const competition = competitionOf(slot.type);
  const ladder: readonly string[] = !competition
    ? (WITH_RESERVE.find((pair) => pair.includes(slot.type)) ?? [])
    : awardShape(sheet) === 'one_group'
      ? [competition.best, competition.reserve, competition.place]
      : slot.type === competition.place ? [competition.place] : [competition.best, competition.reserve];
  const moved = sheet.awards.filter((a) => ladder.includes(a.type) && a.dogId === dogId && inArea(sheet, area, a));
  return [...new Set([...slotHolders(sheet, area, slot), ...moved])];
}

/** The award in each breed that a competition's dogs come from. */
const breedAward = ({ place }: Competition): AchievementType =>
  place === 'group_placement' ? 'best_of_breed'
    : place === 'puppy_group_placement' ? 'best_puppy_in_breed'
      : place === 'veteran_group_placement' ? 'best_veteran_in_breed' : 'best_special_beginner_in_breed';

/**
 * Is this award worth a line on the screen? An optional one is left out when
 * there is nobody for it, but not when its dogs are only waiting for an award
 * before it: then the line says what to record first.
 */
export function isAwardShown(sheet: AwardSheet, areas: readonly AwardArea[], area: AwardArea, slot: AwardSlot): boolean {
  if (!slot.optional || slotHolders(sheet, area, slot).length || awardChoice(sheet, area, slot).dogIds.length) return true;
  const competition = competitionOf(slot.type);
  if (!competition) return false;
  const breeds = areas.filter((a) => a.kind === 'breed' && (area.kind === 'show' || a.groupName === area.name)
    && a.slots.some((s) => s.type === breedAward(competition) && awardChoice(sheet, a, s).dogIds.length));
  // On the group system one dog goes forward from each group, otherwise one from each breed.
  const byGroup = area.kind === 'show' && awardShape(sheet) === 'group_system' && hasPlaces(sheet, competition);
  const dogs = byGroup ? new Set(breeds.map((b) => b.groupName)).size : breeds.length;
  return dogs >= (slot.type === competition.reserve ? 2 : (slot.place ?? 1));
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
  /** The dogs who go forward from the breeds, and from the classes for breeds with none of their own. */
  const fromBreeds = ({ place }: Competition, groupName?: string): string[] => {
    switch (place) {
      case 'group_placement':
        return winners(BESTS, null, groupName);
      case 'puppy_group_placement':
        return winners(PUPPY_BESTS, null, groupName);
      case 'veteran_group_placement':
        return [
          ...winners(['best_veteran_in_breed'], null, groupName),
          ...(['nsc', 'imported'] as const).flatMap((kind) =>
            unbeaten(sheet.classes.filter((c) => !c.breedName && varietyKind(c.className) === kind && (groupName === undefined || c.groupName === groupName)), 'best_veteran_in_breed')),
        ];
      case 'special_beginner_group_placement':
        return winners(['best_special_beginner_in_breed'], null, groupName);
    }
  };
  /** Any Variety Veteran classes, or every class where the show has none or the club wrote its own rule. */
  const veteranClasses = (): readonly SheetClass[] => {
    const found = sheet.classes.filter((c) => {
      const variety = c.breedName ? null : parseVarietyClassName(c.className);
      return variety?.level === 'Veteran' && (variety.kind === 'any' || variety.kind === 'stakes');
    });
    return found.length && !sheet.show.ownVeteranRule ? found : sheet.classes;
  };

  const competition = competitionOf(slot.type);
  if (competition?.place === slot.type) {
    return choice(
      // At a one-group show the best and the reserve have first and second already.
      without(fromBreeds(competition, area.groupName ?? undefined), area.kind === 'show' ? [competition.best, competition.reserve] : []),
      `Record each ${competition.breed} first.`,
    );
  }
  if (competition) {
    const left = (ids: string[]) => (slot.type === competition.best ? ids : without([...new Set(ids)], [competition.best]));
    if (awardShape(sheet) === 'group_system' && hasPlaces(sheet, competition)) {
      return choice(left(winners([competition.place], 1)), `Record each ${competition.group} winner first.`);
    }
    // Before 2027 it came from the Best Veterans in Breed everywhere (F(1)27).
    if (competition.best === 'best_veteran_in_show' && sheet.show.showType !== 'championship' && !isVarietiesShow(sheet.show)
      && (getRkcRegulationYear(sheet.show.startDate) >= 2027 || sheet.show.ownVeteranRule)) {
      return choice(left(unbeaten(veteranClasses(), slot.type)), NOT_JUDGED);
    }
    const pool = fromBreeds(competition);
    if (slot.type === 'reserve_best_in_show' && isVarietiesShow(sheet.show)) {
      const best = sheet.dogs.get(slotHoldersOf(['best_in_show'])[0] ?? '');
      const sameBreed = (types: readonly AchievementType[]) => winners(types).filter((id) => best && id !== best.dogId && sheet.dogs.get(id)?.breedName === best.breedName);
      const reserve = sameBreed(['reserve_best_of_breed']);
      pool.push(...(reserve.length ? reserve : sameBreed(BESTS_OF_SEX)));
      return choice(left(pool), best
        ? `Record another Best of Breed, or the Reserve Best of Breed in ${best.breedName}, first.`
        : 'Record Best in Show first.');
    }
    return choice(left(pool), `Record each ${competition.breed} first.`);
  }

  switch (slot.type) {
    case 'reserve_dog_cc':
      return choice(without(unbeaten(breedClasses, slot.type), ['dog_cc']), NOT_JUDGED);
    case 'reserve_bitch_cc':
      return choice(without(unbeaten(breedClasses, slot.type), ['bitch_cc']), NOT_JUDGED);
    case 'reserve_best_dog':
      return choice(without(unbeaten(breedClasses, slot.type), ['best_dog']), NOT_JUDGED);
    case 'reserve_best_bitch':
      return choice(without(unbeaten(breedClasses, slot.type), ['best_bitch']), NOT_JUDGED);
    case 'reserve_best_of_breed': {
      // Beaten by nobody in some class once the Best of Breed is out of it: a
      // class winner, or second to the Best of Breed.
      const [best] = slotHoldersOf(['best_of_breed']);
      if (!best) return choice([], 'Record Best of Breed first.');
      const top = breedClasses.flatMap((c) => {
        const placed = c.results.filter((r) => r.placement != null && r.dogId && r.dogId !== best);
        const first = Math.min(...placed.map((r) => r.placement!));
        return placed.filter((r) => r.placement === first && (first === 1 || c.results.some((o) => o.dogId === best && o.placement === first - 1))).map((r) => r.dogId!);
      });
      const adults = new Set(unbeaten(breedClasses, slot.type));
      return choice(top.filter((id) => adults.has(id)), NOT_JUDGED);
    }
    case 'best_special_beginner_in_breed':
      return choice(unbeaten(breedClasses.filter(isSpecialBeginners), slot.type, true), NOT_JUDGED);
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
    default:
      return choice(unbeaten(breedClasses, slot.type), NOT_JUDGED);
  }
}

/** Everything that is not one breed's own award, in the order it is read out. */
const SHOW_AWARDS: readonly string[] = [
  'best_in_show', 'reserve_best_in_show', 'best_puppy_in_show', 'reserve_best_puppy_in_show',
  'best_veteran_in_show', 'reserve_best_veteran_in_show', 'best_special_beginner_in_show', 'reserve_best_special_beginner_in_show',
  'best_long_coat_in_show',
];
const GROUP_AWARDS: readonly string[] = [
  'group_placement', 'puppy_group_placement', 'veteran_group_placement', 'special_beginner_group_placement', 'best_veteran_in_group',
  'best_avnsc', 'best_avnsc_puppy', 'best_imported_register', 'best_imported_register_puppy',
];
const BREED_AWARDS: readonly string[] = [
  'best_of_breed', 'reserve_best_of_breed', 'best_opposite_sex', 'dog_cc', 'reserve_dog_cc', 'best_dog', 'reserve_best_dog',
  'bitch_cc', 'reserve_bitch_cc', 'best_bitch', 'reserve_best_bitch', 'best_puppy_in_breed', 'best_veteran_in_breed',
  'best_special_beginner_in_breed',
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
  return slot.place ? `${area.name} ${slot.label}` : `${area.name} Group: ${slot.label}`;
}
