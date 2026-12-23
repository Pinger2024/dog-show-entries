/**
 * RKC registration flags — NAF / TAF / CNAF.
 *
 * Printed immediately after a dog's name wherever a show document names it:
 * "JOTOLEMAR SHOW STOPPER NAF TAF".
 *
 * - **NAF** — Name Applied For: registration applied for but not confirmed by
 *   the entry closing date; the dog is entered under its first-choice name.
 * - **TAF** — Transfer Applied For: ownership transfer applied for, not yet
 *   confirmed.
 * - **CNAF** — Change of Name Applied For.
 *
 * The RKC explicitly allows more than one at once ("write NAF or TAF or both
 * after it"), so these are independent booleans rather than a single status.
 *
 * They live on the ENTRY, not the dog — the status is judged as at the entry
 * closing date, so it is a per-show fact. See `entries.naf/taf/cnaf`.
 *
 * This module is the ONE place the suffix is built. Every render site must go
 * through it so the catalogue, the secretary's preview and the paperwork
 * exports can never disagree.
 */

import { isRegionalShow } from '@/lib/show-types';

export type RegistrationFlags = {
  naf?: boolean | null;
  taf?: boolean | null;
  cnaf?: boolean | null;
  /** Authority to Compete number for a dog resident outside the UK, e.g.
   *  "ATC01234SWE". Unlike the three above this is granted rather than
   *  pending, so it carries a number rather than being a yes/no. */
  atcNumber?: string | null;
};

/** Fixed print order — NAF, then TAF, then CNAF (ATC follows, see below). */
const FLAG_ORDER: ReadonlyArray<[keyof RegistrationFlags, string]> = [
  ['naf', 'NAF'],
  ['taf', 'TAF'],
  ['cnaf', 'CNAF'],
];

/**
 * Tidy an ATC number for printing. RKC numbers already begin with "ATC"
 * (ATC01234SWE), but exhibitors type what they see on the paperwork, so a
 * bare "01234SWE" gets the prefix added rather than printing a number nobody
 * recognises. Case and stray spaces are normalised for the same reason.
 */
export function formatAtcNumber(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim().replace(/\s+/g, '').toUpperCase();
  if (!trimmed) return null;
  return trimmed.startsWith('ATC') ? trimmed : `ATC${trimmed}`;
}

/**
 * Does this show ask for an Authority to Compete number at all? ATC is an RKC
 * requirement for a dog living outside the UK. Regional shows (GSDL British
 * Regional Group, WUSV rules) don't need one: Mandy 2026-12-10, "it doesn't
 * need an ATC number for the British Sieger or any regional". Offering the box
 * there would make an overseas exhibitor think they had to fill it in.
 *
 * The ONE owner: the entry page, the secretary's paperwork dialog and every
 * server path that saves an entry ask this, never `isRegionalShow` directly.
 */
export function atcAppliesToShow(showRuleset: string | null | undefined): boolean {
  return !isRegionalShow(showRuleset);
}

/** The ATC number to store for an entry at this show: tidied by
 *  `formatAtcNumber`, or null on a show that doesn't take ATC numbers. */
export function atcNumberForShow(
  raw: string | null | undefined,
  showRuleset: string | null | undefined,
): string | null {
  return atcAppliesToShow(showRuleset) ? formatAtcNumber(raw) : null;
}

/**
 * The suffix to print after a dog's name, INCLUDING its leading space —
 * `" NAF TAF (ATC01234SWE)"` — or an empty string when nothing is set, so
 * callers can concatenate unconditionally without risking a trailing space.
 *
 * The ATC number is bracketed here (Mandy 2026-08-10) but stored unbracketed:
 * brackets are presentation, so `entries.atc_number` stays a clean number that
 * can be searched and compared.
 */
export function registrationFlagSuffix(
  flags: RegistrationFlags | null | undefined
): string {
  if (!flags) return '';
  const parts = FLAG_ORDER.filter(([key]) => flags[key] === true).map(([, label]) => label);
  const atc = formatAtcNumber(flags.atcNumber);
  if (atc) parts.push(`(${atc})`);
  return parts.length > 0 ? ` ${parts.join(' ')}` : '';
}

/**
 * Append the registration flags to an already-formatted dog name.
 * Safe with an empty/nullish name (returns it unchanged) so catalogue rows for
 * a missing dog don't turn into a bare " NAF".
 */
export function appendRegistrationFlags(
  name: string | null | undefined,
  flags: RegistrationFlags | null | undefined
): string | null {
  if (name === null || name === undefined) return null;
  if (name === '') return '';
  return `${name}${registrationFlagSuffix(flags)}`;
}
