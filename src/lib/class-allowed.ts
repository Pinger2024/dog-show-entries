/**
 * May a class of this name be scheduled at this show? ONE owner: the class
 * lists a secretary is offered (lib/class-templates.ts and the class manager),
 * every server path that creates a class, and the RKC schedule check all ask
 * here. shows.create had no such check, so the all-breed wizard saved Baby Puppy
 * for 226 breeds (Mandy 8446, 7 Dec 2026).
 *
 * - Baby Puppy: breed club shows only, under RKC rules (F(1) 26.f). SV/WUSV
 *   regionals have their own class structure.
 * - Special Long Coat: German Shepherd Dogs only. Every breed club used to be
 *   offered them, and the German Shepherd class sets (audit, 2 Dec 2026).
 */
import { isBreedClubShow, isVarietiesShow } from './show-scope';

export interface ClassRuleShow {
  showScope?: string | null;
  showRuleset?: string | null;
  /** The breed of a single-breed show. Left out, it isn't judged. */
  breedName?: string | null;
}

export const isBabyPuppyClassName = (className: string) =>
  className.trim().toLowerCase() === 'baby puppy';

/**
 * The kind of class this is at this show. ONE owner. The one Baby Puppy class is
 * stored as an SV age class, for the regionals; at an RKC show it is an age
 * class like Puppy. Read raw, exhibitors saw "SV Age Classes" above it and the
 * class manager never offered it to an RKC breed club.
 */
export const classKindAtShow = (cls: { name: string; type: string }, showRuleset: string | null | undefined): string =>
  cls.type === 'sv_age' && showRuleset !== 'wusv' && isBabyPuppyClassName(cls.name) ? 'age' : cls.type;

export const isGsdOnlyClass = (className: string) => /^Special Long Coat/i.test(className);
export const isGsdBreed = (breedName: string) => /german shepherd/i.test(breedName);

export function babyPuppyAllowed(show: ClassRuleShow): boolean {
  return show.showRuleset === 'wusv' || (!!show.showScope && isBreedClubShow(show));
}

/** False only at a breed club show for a breed that is not the German Shepherd. */
export function gsdClassesAllowed(show: ClassRuleShow): boolean {
  if (isVarietiesShow(show)) return false;
  return show.showScope !== 'single_breed' || !show.breedName || isGsdBreed(show.breedName);
}

/** Why the first of these classes can't be scheduled at this show, or null. */
export function classNotAllowedReason(classNames: readonly string[], show: ClassRuleShow): string | null {
  if (!babyPuppyAllowed(show) && classNames.some(isBabyPuppyClassName)) {
    return 'Baby Puppy classes may only be scheduled at breed club shows under RKC rules.';
  }
  if (!gsdClassesAllowed(show) && classNames.some(isGsdOnlyClass)) {
    return 'Special Long Coat classes are only for German Shepherd Dogs.';
  }
  return null;
}

/** True when a class of this name may be scheduled at this show. */
export const classNameAllowedAtShow = (className: string, show: ClassRuleShow): boolean =>
  classNotAllowedReason([className], show) === null;
