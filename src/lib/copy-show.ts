import { differenceInCalendarDays } from 'date-fns';
import type { ScheduleData, shows } from '@/server/db/schema/shows';
import { addCalendarDays } from './critique-schedule';
import { londonCalendarDateStr, parseLocalDate } from './date-utils';
import { latestPermissibleCloseDateInputValue } from './entry-close-rules';
import type { NewShowDates } from './new-show-dates';

/**
 * "Same as last time": what a breed club's next show takes from an earlier one,
 * and when it is likely to be. ONE owner. The writes are in
 * src/server/services/copy-show.ts.
 *
 * Every column of `shows` and every schedule field is listed, so a new one has
 * to be decided here (copy-show.test.ts fails until it is): a field quietly left
 * behind is one a secretary finds missing on a printed schedule.
 */
export type ShowColumn = keyof typeof shows.$inferSelect;

/** copy: the same next time. new: set for the new show. leave: last time's only. */
type Carry = 'copy' | 'new' | 'leave';

export const SHOW_COLUMNS: Record<ShowColumn, Carry> = {
  id: 'new',
  name: 'new',
  slug: 'new',
  startDate: 'new',
  endDate: 'new',
  entriesOpenDate: 'new',
  entryCloseDate: 'new',
  postalCloseDate: 'new',
  status: 'new',
  scheduleData: 'new', // field by field, SCHEDULE_FIELDS
  createdAt: 'new',
  updatedAt: 'new',

  showType: 'copy',
  showScope: 'copy',
  showRuleset: 'copy',
  organisationId: 'copy',
  venueId: 'copy',
  breedId: 'copy',
  startTime: 'copy',
  endTime: 'copy',
  showOpenTime: 'copy',
  secretaryUserId: 'copy',
  secretaryEmail: 'copy',
  secretaryName: 'copy',
  secretaryAddress: 'copy',
  secretaryPhone: 'copy',
  onCallVet: 'copy',
  acceptsPostalEntries: 'copy',
  classSexArrangement: 'copy',
  firstEntryFee: 'copy',
  subsequentEntryFee: 'copy',
  firstEntryFeeCc: 'copy',
  firstEntryFeeVariety: 'copy',
  nfcEntryFee: 'copy',
  juniorHandlerFee: 'copy',
  multiDogThreshold: 'copy',
  multiDogPackagePence: 'copy',
  regionalFeeConfig: 'copy',

  // The RKC licenses each show, and the picture is that show's own file (two
  // shows sharing one would lose it when either was deleted).
  kcLicenceNo: 'leave',
  scheduleUrl: 'leave',
  description: 'leave',
  bannerImageUrl: 'leave',
  bannerImageStorageKey: 'leave',
  // Starts on a date of last time's show.
  lateEntrySurchargePence: 'leave',
  lateEntrySurchargeFrom: 'leave',
  // What happened at last time's show.
  entryCloseExtendedFrom: 'leave',
  critiqueAutoInvitesAt: 'leave',
  resultsPublishedAt: 'leave',
  resultsLockedAt: 'leave',
  catalogueNumbersLockedAt: 'leave',
  // Which bibs the club had to hand that day.
  catalogueNumberStart: 'leave',
  catalogueNumberSkip: 'leave',
};

export const SCHEDULE_FIELDS: Record<keyof ScheduleData, Exclude<Carry, 'new'>> = {
  country: 'copy',
  publicAdmission: 'copy',
  wetWeatherAccommodation: 'copy',
  isBenched: 'copy',
  benchingRemovalTime: 'copy',
  acceptsNfc: 'copy',
  judgedOnGroupSystem: 'copy',
  latestArrivalTime: 'copy',
  showManager: 'copy',
  reserveShowManager: 'copy',
  guarantors: 'copy',
  officers: 'copy',
  firstAiders: 'copy',
  awardsDescription: 'copy',
  prizeMoney: 'copy',
  bestAwards: 'copy',
  hasBestVeteranInShow: 'copy',
  bestVeteranInShowEligibility: 'copy',
  customStatements: 'copy',
  what3words: 'copy',
  directions: 'copy',
  catering: 'copy',
  additionalNotes: 'copy',
  outsideAttraction: 'copy',

  // Last time's sponsors have not agreed to this one.
  sponsorships: 'leave',
  awardSponsors: 'leave',
  // "Next show 8th August 2027" and the catalogue's welcome are about one show.
  futureShowDates: 'leave',
  welcomeNote: 'leave',
  rkcSubmittedAt: 'leave',
};

const copied = <T extends object>(from: T, rule: Record<string, Carry>): Partial<T> =>
  Object.fromEntries(Object.entries(from).filter(([key]) => rule[key] === 'copy')) as Partial<T>;

export const copiedShowColumns = (show: typeof shows.$inferSelect) => copied(show, SHOW_COLUMNS);
export const copiedScheduleData = (data: ScheduleData | null): ScheduleData | null =>
  data && copied(data, SCHEDULE_FIELDS);

/**
 * A breed club's show that has been. Not an all-breed show (its breeds and
 * classes are copied, with this year's CC breeds to check, by all-breed-start),
 * and not one still to come: that is not "last time".
 */
export function canCopyShow(
  show: { showScope: string; status: string; startDate: string },
  today: string,
): boolean {
  return show.showScope === 'single_breed' && show.status !== 'cancelled' && show.startDate < today;
}

/** How many days before the show each date fell. */
export interface ShowDateGaps {
  days: number;
  opensBefore: number | null;
  closesBefore: number | null;
  postalBefore: number | null;
}

export function showDateGaps(show: {
  startDate: string;
  endDate: string;
  entriesOpenDate: Date | null;
  entryCloseDate: Date | null;
  postalCloseDate: Date | null;
}): ShowDateGaps {
  const start = parseLocalDate(show.startDate);
  const before = (instant: Date | null) =>
    instant && differenceInCalendarDays(start, parseLocalDate(londonCalendarDateStr(instant)));
  return {
    days: differenceInCalendarDays(parseLocalDate(show.endDate), start),
    opensBefore: before(show.entriesOpenDate),
    closesBefore: before(show.entryCloseDate),
    postalBefore: before(show.postalCloseDate),
  };
}

/** The same weekend next year: 52 weeks on keeps a Sunday show on its Sunday
 *  (9 August 2026 → 8 August 2027). An older show moves on until it is ahead. */
export function suggestedStartDate(lastStart: string, today: string): string {
  let next = addCalendarDays(lastStart, 52 * 7);
  while (next <= today) next = addCalendarDays(next, 52 * 7);
  return next;
}

/** The other dates for a show starting on `startDate`, as far ahead of it as
 *  last time. Closing dates keep to Remi's 13-day rule; a date already gone is
 *  left blank for the secretary. */
export function datesLikeLastTime(gaps: ShowDateGaps, startDate: string, today: string): Required<NewShowDates> {
  const before = (days: number | null, latest?: string) => {
    if (days === null) return '';
    const date = addCalendarDays(startDate, -days);
    const kept = latest && date > latest ? latest : date;
    return kept < today ? '' : kept;
  };
  const latestClose = latestPermissibleCloseDateInputValue(startDate);
  return {
    startDate,
    endDate: addCalendarDays(startDate, gaps.days),
    entriesOpenDate: before(gaps.opensBefore),
    entryCloseDate: before(gaps.closesBefore, latestClose),
    postalCloseDate: before(gaps.postalBefore, latestClose),
  };
}

/** Last time's name with the year moved on: "Winter Spectacular 2026" → 2027. */
export function nextShowName(name: string, lastStart: string, nextStart: string): string {
  return name
    .replace(/\s+/g, ' ')
    .trim()
    .replaceAll(lastStart.slice(0, 4), nextStart.slice(0, 4));
}
