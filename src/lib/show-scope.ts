/**
 * What a show covers — the ONE owner of the four kinds, their names, and which
 * of them is a breed club's show. (`isMultiBreedShow`, whether a show runs breed
 * by breed, stays with the class order in lib/class-order.ts.)
 *
 *   single_breed  a breed club, one breed
 *   sub_group     a breed club whose show has several varieties or breeds, each
 *                 with its own classes and Best of Breed: Dachshunds, Poodles,
 *                 Chihuahuas. The RKC's "breed club show confined to a
 *                 sub-group", F(1) 27.d(2).
 *   group         one RKC group
 *   general       all breeds
 */
export const SHOW_SCOPES = ['single_breed', 'group', 'general', 'sub_group'] as const;
export type ShowScope = (typeof SHOW_SCOPES)[number];

export const SHOW_SCOPE_LABELS: Record<ShowScope, string> = {
  single_breed: 'Single Breed',
  sub_group: 'Breed Club, Several Varieties',
  group: 'Group',
  general: 'All-Breed',
};

export const showScopeLabel = (scope: string): string => SHOW_SCOPE_LABELS[scope as ShowScope] ?? scope;

type Scoped = { showScope?: string | null };

/** A breed club's show with several varieties, each judged as its own breed. */
export const isVarietiesShow = (show: Scoped | null | undefined): boolean => show?.showScope === 'sub_group';

/** A breed club's show, of one breed or several varieties. No scope counts as one breed. */
export const isBreedClubShow = (show: Scoped | null | undefined): boolean =>
  !show?.showScope || show.showScope === 'single_breed' || isVarietiesShow(show);

/**
 * The breeds a breed club's show takes, by id; null when any breed may be
 * entered. ONE owner: checkout, entries.create and the entry page all ask here.
 * One breed: the show's own, or (older shows that name none) its classes' and
 * judges'. Several varieties: the ones with classes. No breed anywhere refuses
 * nobody.
 */
export function breedsShowTakes(
  show: Scoped & { breedId?: string | null },
  classBreedIds: readonly (string | null | undefined)[],
  judgeBreedIds: readonly (string | null | undefined)[] = [],
): ReadonlySet<string> | null {
  if (!show.showScope || !isBreedClubShow(show)) return null;
  const ids = isVarietiesShow(show) ? classBreedIds : show.breedId ? [show.breedId] : [...classBreedIds, ...judgeBreedIds];
  const breeds = new Set(ids.filter((id) => id != null));
  return breeds.size > 0 ? breeds : null;
}

/** What a judge with no breed of their own is down for. */
export const wholeShowLabel = (show: Scoped | null | undefined): string =>
  isVarietiesShow(show) ? 'All Varieties' : isBreedClubShow(show) ? 'Breed Classes' : 'All Breeds';

/** Breeds the RKC registers separately but one club usually shows together, by the name before the bracket. */
const FAMILIES = [
  'Basset Griffon Vendeen', 'Belgian Shepherd Dog', 'Chihuahua', 'Collie', 'Dachshund',
  'Fox Terrier', 'German Spitz', 'Poodle', 'Welsh Corgi',
];
export const breedFamily = (breedName: string): string | null =>
  FAMILIES.find((f) => breedName.startsWith(`${f} (`)) ?? null;

/** Every breed of the same family, this one included; empty for a breed that has no others. */
export function breedVarieties<T extends { name: string }>(breedName: string | null | undefined, breeds: readonly T[]): T[] {
  const family = breedName ? breedFamily(breedName) : null;
  return family ? breeds.filter((b) => breedFamily(b.name) === family) : [];
}
