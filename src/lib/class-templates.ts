/**
 * Class template presets for quick show setup.
 * Each template defines which class definition names to include.
 */

import { classNameAllowedAtShow } from './baby-puppy-rule';

/** "Special Long Coat" classes are restricted to German Shepherd Dogs only. */
const GSD_ONLY_CLASS_RE = /^Special Long Coat/i;
const GSD_BREED_RE = /german shepherd/i;

export const isGsdOnlyClass = (className: string) => GSD_ONLY_CLASS_RE.test(className);
export const isGsdBreed = (breedName: string) => GSD_BREED_RE.test(breedName);

export interface ClassTemplate {
  id: string;
  name: string;
  description: string;
  classNames: string[];
  defaultFeePence: number;
  splitBySex: boolean;
  isHandling?: boolean;
  /** Show types this template is relevant for. If undefined, shown for all types. */
  showTypes?: string[];
  /** Show scopes this template is valid for. Prevents breed-club-only classes
   *  such as Baby Puppy leaking into multi-breed schedules. */
  showScopes?: string[];
  /** If true, only shown for GSD single-breed shows. */
  gsdOnly?: boolean;
}

/** Filter templates to those relevant for a given show type and scope.
 *  GSD-only templates are shown for single-breed shows (user picks if relevant).
 *  WUSV/SV shows have their own class management UI (/wusv-classes) — the
 *  RKC class templates don't apply, so for SV shows we only surface the
 *  handling add-ons.
 *  Classes the show may not schedule (Baby Puppy outside a breed club show) are
 *  left out of each template, so read classNames from HERE, not CLASS_TEMPLATES. */
export function getRelevantTemplates(
  showType?: string,
  showScope?: string,
  showRuleset?: 'rkc' | 'wusv',
): ClassTemplate[] {
  return CLASS_TEMPLATES.filter((t) => {
    // WUSV shows don't use the RKC class templates — only handling add-ons.
    if (showRuleset === 'wusv') return t.isHandling === true;
    // Handling templates always shown (they're add-ons)
    if (t.isHandling) return true;
    // GSD-only templates: show for single-breed shows, hide for all-breed
    if (t.gsdOnly && showScope !== 'single_breed') return false;
    // If template has showTypes restriction, check it
    if (t.showTypes && showType && !t.showTypes.includes(showType)) return false;
    if (t.showScopes && showScope && !t.showScopes.includes(showScope)) return false;
    return true;
  }).map((t) =>
    showScope
      ? { ...t, classNames: t.classNames.filter((n) => classNameAllowedAtShow(n, { showScope, showRuleset })) }
      : t,
  );
}

/** The templates that can be set up once per breed at a multi-breed show.
 *  Handling classes belong to the show, not to each breed, so they are left
 *  out: picking one here used to create it for every breed ticked. */
export function getPerBreedTemplates(showType: string, showScope: string): ClassTemplate[] {
  return getRelevantTemplates(showType, showScope, 'rkc').filter((t) => !t.isHandling);
}

/** How many classes a per-breed setup creates: Dog and Bitch count separately. */
export function perBreedClassTotal(breeds: number, classesPerBreed: number, splitBySex: boolean): number {
  return breeds * classesPerBreed * (splitBySex ? 2 : 1);
}

export const CLASS_TEMPLATES: ClassTemplate[] = [
  {
    id: 'championship_standard',
    name: 'Championship Standard',
    description: 'Full RKC championship class schedule with all standard classes, split by sex.',
    showTypes: ['championship'],
    showScopes: ['single_breed'],
    classNames: [
      'Baby Puppy',
      'Minor Puppy',
      'Puppy',
      'Junior',
      'Yearling',
      'Maiden',
      'Novice',
      'Graduate',
      'Post Graduate',
      'Limit',
      'Open',
      'Veteran',
    ],
    defaultFeePence: 2500,
    splitBySex: true,
  },
  {
    id: 'championship_multibreed_standard',
    name: 'Championship Breed Classes',
    description: 'RKC championship classes for a CC breed, with Open and Limit split by sex.',
    showTypes: ['championship'],
    showScopes: ['general', 'group'],
    classNames: [
      'Minor Puppy',
      'Puppy',
      'Junior',
      'Yearling',
      'Novice',
      'Post Graduate',
      'Limit',
      'Open',
      'Veteran',
    ],
    defaultFeePence: 2500,
    splitBySex: true,
  },
  {
    id: 'open_standard',
    name: 'Open Standard',
    description: 'Standard open show class schedule with popular classes.',
    showTypes: ['open', 'premier_open'],
    showScopes: ['single_breed'],
    classNames: [
      'Baby Puppy',
      'Minor Puppy',
      'Puppy',
      'Junior',
      'Yearling',
      'Maiden',
      'Novice',
      'Graduate',
      'Post Graduate',
      'Limit',
      'Open',
      'Veteran',
    ],
    defaultFeePence: 500,
    splitBySex: false,
  },
  {
    id: 'open_multibreed_standard',
    name: 'Open Show Breed Classes',
    description: 'RKC multi-breed Open show classes. Baby Puppy is excluded as required.',
    showTypes: ['open', 'premier_open'],
    showScopes: ['general', 'group'],
    classNames: ['Minor Puppy', 'Puppy', 'Junior', 'Yearling', 'Novice', 'Post Graduate', 'Limit', 'Open', 'Veteran'],
    defaultFeePence: 500,
    splitBySex: false,
  },
  {
    id: 'limited_basic',
    name: 'Limited Basic',
    description: 'Basic limited show schedule with core classes.',
    showTypes: ['limited', 'primary'],
    showScopes: ['single_breed'],
    classNames: [
      'Baby Puppy',
      'Minor Puppy',
      'Puppy',
      'Junior',
      'Yearling',
      'Maiden',
      'Novice',
      'Graduate',
      'Post Graduate',
      'Limit',
      'Open',
      'Veteran',
    ],
    defaultFeePence: 300,
    splitBySex: false,
  },
  {
    id: 'limited_multibreed_basic',
    name: 'Limited Show Breed Classes',
    description: 'Core RKC multi-breed Limited show classes. Baby Puppy is excluded as required.',
    showTypes: ['limited', 'primary'],
    showScopes: ['general', 'group'],
    classNames: ['Puppy', 'Junior', 'Novice', 'Post Graduate', 'Limit', 'Open'],
    defaultFeePence: 300,
    splitBySex: false,
  },
  {
    id: 'gsd_championship_single_breed',
    name: 'GSD Championship (Single Breed)',
    description: 'Full class schedule for GSD single-breed championship shows, including Long Coat varieties.',
    showTypes: ['championship'],
    gsdOnly: true,
    classNames: [
      'Baby Puppy',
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
      'Special Long Coat Puppy',
      'Special Long Coat Junior',
      'Special Long Coat Yearling',
      'Special Long Coat Open',
    ],
    defaultFeePence: 2500,
    splitBySex: true,
  },
  {
    id: 'gsd_open_single_breed',
    name: 'GSD Open (Single Breed)',
    description: 'Standard open show schedule for GSD single-breed shows, including Long Coat varieties.',
    showTypes: ['open', 'premier_open'],
    gsdOnly: true,
    classNames: [
      'Baby Puppy',
      'Minor Puppy',
      'Puppy',
      'Junior',
      'Yearling',
      'Novice',
      'Undergraduate',
      'Post Graduate',
      'Mid Limit',
      'Limit',
      'Open',
      'Veteran',
      'Special Long Coat Puppy',
      'Special Long Coat Junior',
      'Special Long Coat Yearling',
      'Special Long Coat Open',
    ],
    defaultFeePence: 500,
    splitBySex: false,
  },
  {
    id: 'companion',
    name: 'Companion',
    description: 'Companion show schedule for fun and social events.',
    showTypes: ['companion'],
    classNames: [
      'Baby Puppy',
      'Puppy',
      'Open',
      'Veteran',
      'Special Beginners',
    ],
    defaultFeePence: 200,
    splitBySex: false,
  },
  {
    id: 'ykc_handling',
    name: 'YKC Handling',
    description: 'Young Kennel Club handling classes — official RKC route with Crufts qualifier pathway.',
    classNames: [
      'YKC Handling (6-11)',
      'YKC Handling (12-17)',
      'YKC Handling (18-24)',
    ],
    defaultFeePence: 0,
    splitBySex: false,
    isHandling: true,
  },
  {
    id: 'jha_handling',
    name: 'JHA Handling',
    description: 'Junior Handling Association classes — independent organisation with its own finals pathway.',
    classNames: [
      'JHA Handling (6-11)',
      'JHA Handling (12-16)',
    ],
    defaultFeePence: 0,
    splitBySex: false,
    isHandling: true,
  },
];
