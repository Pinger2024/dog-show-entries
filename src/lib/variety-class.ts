/**
 * Classes that belong to a GROUP or to the whole show, not to one breed — ONE
 * owner of which exist, what they are called and which dogs they are for.
 *
 * A printed schedule gives each group its own little class list: "AV Utility
 * Not Separately Classified: Puppy, Open", "Any Variety Utility: Puppy, Junior,
 * Open, Veteran". So the class is a KIND (AVNSC, Imported Register, Any
 * Variety, Rare Breeds) and a LEVEL (Puppy … Veteran). Both are in the class
 * definition's NAME ("AVNSC Puppy"), so every renderer that prints the class
 * name prints the right thing; which group it is for is `show_classes.class_group`.
 *
 * The definitions come from this fixed list only, never from an uploaded
 * file's wording, and are created the first time a show uses one
 * (server/services/classification.ts). Older shows hold level-less AVNSC /
 * AVIBR definitions; `varietyKind` reads those too.
 *
 * Pure (no db imports).
 */
export type VarietyKind = 'nsc' | 'imported' | 'any' | 'rare' | 'stakes';

/** The class levels a group or stakes class can be run at, in running order. */
export const VARIETY_LEVELS = [
  'Minor Puppy',
  'Puppy',
  'Junior',
  'Yearling',
  'Maiden',
  'Novice',
  'Undergraduate',
  'Graduate',
  'Post Graduate',
  'Mid Limit',
  'Limit',
  'Open',
  'Veteran',
  'Special Beginners',
  'Good Citizen Dog Scheme',
] as const;
export type VarietyLevel = (typeof VARIETY_LEVELS)[number];

const PREFIX: Record<Exclude<VarietyKind, 'stakes'>, string> = {
  nsc: 'AVNSC',
  imported: 'AV Imported Register',
  any: 'AV',
  rare: 'AV Rare Breeds',
};

/** What each kind is called on a secretary's screen. */
export const VARIETY_KIND_LABEL: Record<VarietyKind, string> = {
  nsc: 'AV Not Separately Classified',
  imported: 'AV Imported Register',
  any: 'Any Variety',
  rare: 'AV Rare Breeds',
  stakes: 'Stakes',
};

export const GROUP_VARIETY_KINDS = ['nsc', 'imported', 'any', 'rare'] as const satisfies readonly VarietyKind[];

export function varietyClassName(kind: VarietyKind, level: VarietyLevel): string {
  return kind === 'stakes' ? `AV ${level} Stakes` : `${PREFIX[kind]} ${level}`;
}

const BY_NAME = new Map<string, { kind: VarietyKind; level: VarietyLevel }>();
for (const kind of [...GROUP_VARIETY_KINDS, 'stakes'] as const) {
  for (const level of VARIETY_LEVELS) BY_NAME.set(varietyClassName(kind, level).toLowerCase(), { kind, level });
}

/** "AVNSC Puppy" → { kind: 'nsc', level: 'Puppy' }; null for any other class. */
export function parseVarietyClassName(name: string | null | undefined) {
  return BY_NAME.get((name ?? '').trim().toLowerCase()) ?? null;
}

/** AVNSC / AVIBR definitions from before levels existed. */
const LEGACY_NSC = /^(avnsc|a\.?v\.?|any variety) ?(not separately classified)?$/i;
const LEGACY_IMPORTED = /^(avibr|(a\.?v\.?|any variety) imported breeds? register( \(.+\))?)$/i;

/** Which kind of group or stakes class a definition is, by name; null for a breed class. */
export function varietyKind(name: string | null | undefined): VarietyKind | null {
  const parsed = parseVarietyClassName(name);
  if (parsed) return parsed.kind;
  const trimmed = (name ?? '').trim();
  if (/^avnsc$/i.test(trimmed) || (LEGACY_NSC.test(trimmed) && /classified/i.test(trimmed))) return 'nsc';
  if (LEGACY_IMPORTED.test(trimmed)) return 'imported';
  return null;
}

/**
 * A class's name where it stands alone, away from its group's heading: "AV Open
 * (Hound Group)". Every group has an "AV Open", so a judge's offer, the judge
 * list and the Add judge boxes must say which.
 */
export function classNameWithGroup(cls: {
  classGroup?: string | null;
  classDefinition?: { name?: string | null } | null;
} | null | undefined): string | null {
  const name = cls?.classDefinition?.name ?? null;
  return name && cls?.classGroup ? `${name} (${cls.classGroup} Group)` : name;
}

export const VARIETY_GROUP_NEEDED_MESSAGE = 'Choose the RKC breed group for this AVNSC or AVIBR class.';

/** AVNSC and AV Imported Register classes must name their group on a group-system show. */
export function varietyNeedsGroup(name: string | null | undefined): boolean {
  const kind = varietyKind(name);
  return kind === 'nsc' || kind === 'imported';
}

/**
 * Is a breed-less class offered to a dog of this breed? A class with a group is
 * for that group's breeds; AVNSC is only for breeds with no classes of their
 * own at the show. (Breed classes are the caller's own check.)
 */
export function varietyClassOpenToDog(
  cls: { className: string; classGroup?: string | null },
  dog: { breedGroupName?: string | null; breedHasOwnClasses: boolean },
): boolean {
  if (cls.classGroup && dog.breedGroupName && cls.classGroup !== dog.breedGroupName) return false;
  return !(varietyKind(cls.className) === 'nsc' && dog.breedHasOwnClasses);
}
