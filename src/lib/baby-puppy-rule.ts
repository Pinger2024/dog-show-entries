/**
 * Baby Puppy classes may only be scheduled at breed club (single-breed) shows
 * under RKC rules. SV/WUSV regionals have their own class structure.
 *
 * ONE owner: the class lists a secretary is offered (lib/class-templates.ts and
 * the class manager), every server path that creates a class, and the RKC
 * schedule check all ask here. shows.create had no such check, so the all-breed
 * wizard saved Baby Puppy for 226 breeds (Mandy 8446, 7 Dec 2026).
 */
export interface BabyPuppyRuleShow {
  showScope?: string | null;
  showRuleset?: string | null;
}

export const BABY_PUPPY_NOT_ALLOWED_MESSAGE =
  'Baby Puppy classes may only be scheduled at breed club shows under RKC rules.';

export const isBabyPuppyClassName = (className: string) =>
  className.trim().toLowerCase() === 'baby puppy';

export function babyPuppyAllowed(show: BabyPuppyRuleShow): boolean {
  return show.showRuleset === 'wusv' || show.showScope === 'single_breed';
}

/** True when a class of this name may be scheduled at this show. */
export function classNameAllowedAtShow(className: string, show: BabyPuppyRuleShow): boolean {
  return !isBabyPuppyClassName(className) || babyPuppyAllowed(show);
}
