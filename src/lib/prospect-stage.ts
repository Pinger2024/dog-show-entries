import { format } from 'date-fns';
import { parseLocalDate } from '@/lib/date-utils';

/**
 * "Clubs to contact": where a club stands, decided HERE and nowhere else.
 *
 * The stage is never stored in a column and never re-expressed in SQL or in a
 * component: callers load the club and its log rows and ask prospectStage().
 * (src/__tests__/prospect-stage-one-owner.test.ts fails if a second copy
 * appears.) Pure: no database.
 */

export const PROSPECT_STAGES = [
  'not_contacted',
  'contacted',
  'replied',
  'interested',
  'not_now',
  'not_interested',
  'on_remi',
  'do_not_contact',
] as const;
export type ProspectStage = (typeof PROSPECT_STAGES)[number];

export type ProspectOutcome = 'interested' | 'not_now' | 'not_interested';
export type ProspectDirection = 'out' | 'in';
export type ProspectChannel = 'phone' | 'letter' | 'email' | 'facebook' | 'in_person' | 'other';

export interface ProspectStageClub {
  doNotContact: boolean;
  organisationId: string | null;
}
export interface ProspectStageLogEntry {
  /** YYYY-MM-DD */
  happenedOn: string;
  createdAt: Date;
  direction: ProspectDirection;
  outcome: ProspectOutcome | null;
}

/** The latest log entry (by date, then when it was logged), optionally only
 *  among those passing `keep`. The ONE place that comparison lives. */
export function latestLogEntry<T extends { happenedOn: string; createdAt: Date }>(
  log: ReadonlyArray<T>,
  keep?: (entry: T) => boolean,
): T | null {
  let latest: T | null = null;
  for (const e of log) {
    if (keep && !keep(e)) continue;
    if (
      !latest ||
      e.happenedOn > latest.happenedOn ||
      (e.happenedOn === latest.happenedOn && e.createdAt.getTime() > latest.createdAt.getTime())
    ) {
      latest = e;
    }
  }
  return latest;
}

/**
 * Priority, first match wins:
 *  1. do not contact
 *  2. linked to a club on Remi
 *  3. the LATEST log entry that carries an outcome (by date, then when it was logged)
 *  4. any entry from them
 *  5. any entry from us
 *  6. nothing yet
 */
export function prospectStage(
  club: ProspectStageClub,
  log: ReadonlyArray<ProspectStageLogEntry>,
): ProspectStage {
  if (club.doNotContact) return 'do_not_contact';
  if (club.organisationId) return 'on_remi';

  const latest = latestLogEntry(log, (e) => e.outcome != null);
  if (latest?.outcome) return latest.outcome;

  if (log.some((e) => e.direction === 'in')) return 'replied';
  if (log.some((e) => e.direction === 'out')) return 'contacted';
  return 'not_contacted';
}

export const PROSPECT_STAGE_LABELS: Record<ProspectStage, string> = {
  not_contacted: 'Not contacted',
  contacted: 'Contacted',
  replied: 'Replied',
  interested: 'Interested',
  not_now: 'Not now',
  not_interested: 'Not interested',
  on_remi: 'On Remi',
  do_not_contact: 'Do not contact',
};

export function isContacted(stage: ProspectStage): boolean {
  return stage !== 'not_contacted';
}

export const PROSPECT_CHANNEL_LABELS: Record<ProspectChannel, string> = {
  phone: 'Phone call',
  letter: 'Letter',
  email: 'Email',
  facebook: 'Facebook',
  in_person: 'In person',
  other: 'Other',
};

export const PROSPECT_DIRECTION_LABELS: Record<ProspectDirection, string> = {
  out: 'We contacted them',
  in: 'They contacted us',
};

export const PROSPECT_OUTCOME_LABELS: Record<ProspectOutcome, string> = {
  interested: 'Interested',
  not_now: 'Not now',
  not_interested: 'Not interested',
};

/** The import key: lower-case, punctuation stripped (a hyphen or slash
 *  separates words, so "Flat-Coated" and "Flat Coated" match), whitespace
 *  collapsed, and a LEADING "the" dropped so "The Newfoundland Club" and
 *  "Newfoundland Club" are one club. Only a leading word: never mid-name. */
export function prospectClubKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[-\u2010-\u2015/]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^the (?=\S)/, '');
}

export interface ProspectShowLike {
  date: string;
  type: string;
  note?: string | null;
}

/** The earliest show on or after `today` (both YYYY-MM-DD), or null. */
export function nextKnownShow<T extends ProspectShowLike>(
  shows: ReadonlyArray<T>,
  today: string,
): T | null {
  let best: T | null = null;
  for (const s of shows) {
    if (s.date < today) continue;
    if (!best || s.date < best.date) best = s;
  }
  return best;
}

/** "3 Nov 2026" from a date-only value, without shifting by timezone. */
export function formatProspectDate(isoDate: string): string {
  return format(parseLocalDate(isoDate), 'd MMM yyyy');
}
