/**
 * Which classes a dog (or a junior handler) may be entered in — the ONE owner
 * (CLAUDE.md "One owner per rule").
 *
 * Until 22 Dec 2026 this was written down in the enter wizard only. Checkout
 * trusted the screen for sex and coat, Edit Classes checked nothing at all and
 * could not even show a regional's classes (Mandy 8046), and the secretary's
 * Transfer Class box listed every class with no coat on it. Now:
 *
 *   - the wizard and Edit Classes OFFER only the classes this returns null for;
 *   - the server REFUSES the rest on every path an exhibitor can reach
 *     (server/services/entry-class-gate.ts: checkout, entries.create, class change);
 *   - the secretary is TOLD and may still go ahead (Transfer Class): the paper
 *     is in their hand.
 *
 * Age has its own owner (entryAgeError, lib/date-utils.ts) and so does what a
 * dog's record must hold (entryRequirements); `classRefusal` puts the first of
 * them beside these rules. Group classes ("AV Hound", AVNSC) are narrowed by
 * shows.getClasses through lib/variety-class.ts.
 *
 * Pure (no db imports).
 */
import { differenceInMonths } from 'date-fns';
import { classKindAtShow, isGsdBreed, isGsdOnlyClass } from './class-allowed';
import { isJuniorHandler, svCoatDisplayName } from './class-labels';
import { entryAgeError, isWithinAgeRange } from './date-utils';
import { hasWorkingTitle, svAgeClassAllowed } from './sv-entry-readiness';

export interface ClassToEnter {
  sex?: string | null;
  svCoatType?: 'stock' | 'long_stock' | null;
  breedId?: string | null;
  classDefinition: { name: string; type: string };
}

/** The dog as the rules read it. A field left out or blank is not held against
 *  the dog: what a record must hold is entryRequirements' call, not this one's. */
export interface DogToEnter {
  registeredName?: string | null;
  sex?: string | null;
  breedId?: string | null;
  breedName?: string | null;
  coatType?: string | null;
  dateOfBirth?: string | Date | null;
  workingTitle?: string | null;
}

export interface EntryForClass {
  entryType: string;
  isNfc?: boolean;
  dog?: DogToEnter | null;
  /** Junior Handling: the handler's own date of birth. */
  handlerDob?: string | null;
}

export type ClassClosed = {
  why: 'breed' | 'sex' | 'coat' | 'gsd_only' | 'needs_title' | 'has_title' | 'handling' | 'not_handling';
  message: string;
};

/** Why this dog may not go in this class, or null. Junior Handling is not a
 *  dog's class, so it is never closed here (see classClosedToEntry). */
export function classClosedToDog(cls: ClassToEnter, dog: DogToEnter): ClassClosed | null {
  if (isJuniorHandler(cls)) return null;
  const { name, type } = cls.classDefinition;
  const dogName = dog.registeredName ?? 'This dog';

  if (cls.breedId && dog.breedId && cls.breedId !== dog.breedId) {
    return {
      why: 'breed',
      message: `${dogName} (${dog.breedName ?? 'its breed'}) cannot be entered in the class "${name}" as it is restricted to a different breed.`,
    };
  }
  if (cls.sex && dog.sex && cls.sex !== dog.sex) {
    return {
      why: 'sex',
      message: `This ${name} class is for ${cls.sex === 'bitch' ? 'bitches' : 'dogs'}, and ${dogName} is a ${dog.sex}.`,
    };
  }
  if (cls.svCoatType && dog.coatType && cls.svCoatType !== dog.coatType) {
    return {
      why: 'coat',
      message: `This ${name} class is for ${svCoatDisplayName(cls.svCoatType)} dogs, and ${dogName} is registered as ${svCoatDisplayName(dog.coatType as 'stock' | 'long_stock')}.`,
    };
  }
  // "Special Long Coat" classes only apply to German Shepherd Dogs.
  if (isGsdOnlyClass(name) && !isGsdBreed(dog.breedName ?? '')) {
    return { why: 'gsd_only', message: `The class "${name}" is for German Shepherd Dogs only.` };
  }
  const titled = hasWorkingTitle(dog.workingTitle);
  if (type === 'sv_age' && !svAgeClassAllowed(name, titled)) {
    return titled
      ? { why: 'has_title', message: `${dogName} has a working title, so it goes in the Working class, not ${name}.` }
      : { why: 'needs_title', message: `The Working class needs a working title on ${dogName}'s record. Without one, this dog goes in Adult.` };
  }
  return null;
}

/** The same, for a whole entry: a dog's entry never goes in Junior Handling,
 *  and a handler's entry never goes anywhere else. */
export function classClosedToEntry(cls: ClassToEnter, entry: EntryForClass): ClassClosed | null {
  const handling = isJuniorHandler(cls);
  if (entry.entryType === 'junior_handler') {
    return handling ? null : { why: 'not_handling', message: 'A Junior Handling entry can only go in a Junior Handling class.' };
  }
  if (handling) {
    return { why: 'handling', message: `"${cls.classDefinition.name}" is a Junior Handling class. Please make a separate Junior Handling entry for the handler.` };
  }
  return entry.dog ? classClosedToDog(cls, entry.dog) : null;
}

type ClassWithAges = ClassToEnter & {
  classDefinition: { name: string; type: string; minAgeMonths: number | null; maxAgeMonths: number | null };
};

/** Is the handler the right age for this Junior Handling class on show day? */
export function handlerAgeFits(
  cls: { classDefinition: { minAgeMonths: number | null; maxAgeMonths: number | null } },
  handlerDob: string | Date,
  showDate: string | Date,
): boolean {
  const months = differenceInMonths(new Date(showDate), new Date(handlerDob));
  return isWithinAgeRange(months, cls.classDefinition.minAgeMonths, cls.classDefinition.maxAgeMonths);
}

/**
 * Everything about the CLASS that stops this entry going in it, age included,
 * or null. Says nothing about what the dog's record is still missing — that is
 * entryRequirements'.
 */
export function classRefusal(cls: ClassWithAges, entry: EntryForClass, showDate: string | Date): string | null {
  const closed = classClosedToEntry(cls, entry);
  if (closed) return closed.message;
  if (entry.entryType === 'junior_handler') {
    if (!entry.handlerDob || handlerAgeFits(cls, entry.handlerDob, showDate)) return null;
    return `The handler is not the right age for "${cls.classDefinition.name}" on show day.`;
  }
  if (!entry.dog?.dateOfBirth) return null;
  return entryAgeError({
    dogName: entry.dog.registeredName ?? 'This dog',
    dob: new Date(entry.dog.dateOfBirth),
    showDate: new Date(showDate),
    isNfc: entry.isNfc ?? false,
    classes: [cls.classDefinition],
  });
}

// ── Listing the classes on a screen ─────────────────────────────────────────

const SECTION_TITLES: readonly [type: string, title: string][] = [
  ['sv_age', 'SV Age Classes'],
  ['age', 'Age Classes'],
  ['achievement', 'Achievement Classes'],
  ['special', 'Special Classes'],
  ['junior_handler', 'Junior Handling'],
];

/**
 * Classes under their headings, in definition order. A kind of class with no
 * heading here still shows, under "Other Classes": Edit Classes once listed
 * three kinds by name, so a regional's page came out blank (Mandy 8046).
 */
export function classTypeSections<T extends { classDefinition: { name: string; type: string; sortOrder?: number | null } }>(
  classes: readonly T[],
  showRuleset: string | null | undefined,
): { title: string; classes: T[] }[] {
  const kind = (c: T) => classKindAtShow(c.classDefinition, showRuleset);
  const known = new Set(SECTION_TITLES.map(([type]) => type));
  const inOrder = [...classes].sort((a, b) => (a.classDefinition.sortOrder ?? 0) - (b.classDefinition.sortOrder ?? 0));
  return [
    ...SECTION_TITLES.map(([type, title]) => ({ title, classes: inOrder.filter((c) => kind(c) === type) })),
    { title: 'Other Classes', classes: inOrder.filter((c) => !known.has(kind(c))) },
  ].filter((section) => section.classes.length > 0);
}

// ── One class per dog at a regional ─────────────────────────────────────────

export const REGIONAL_ONE_CLASS_MESSAGE =
  'At a regional show, a dog can only be entered in one class. Please pick a single class for each dog.';

/** A regional dog has exactly ONE class: the SV model gives each dog one
 *  age/coat/sex class (Amanda 2026-05-26). NFC and Junior Handling are exempt. */
export function oneClassOnly(
  show: { showRuleset?: string | null } | null | undefined,
  entry: { entryType?: string | null; isNfc?: boolean | null } = {},
): boolean {
  return show?.showRuleset === 'wusv' && !entry.isNfc && entry.entryType !== 'junior_handler';
}

/** Tapping a class: at a one-class show it replaces the choice, elsewhere it adds or removes. */
export function toggleClassChoice(chosen: readonly string[], classId: string, only: boolean): string[] {
  if (chosen.includes(classId)) return chosen.filter((id) => id !== classId);
  return only ? [classId] : [...chosen, classId];
}
