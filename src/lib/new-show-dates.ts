import { z } from 'zod';
import { closeInputForPickedDate, fromLondonDateTimeInput } from './date-utils';
import { checkCloseInput } from './entry-close-rules';

/**
 * The dates of a new show, as every way of making one takes them: the Create
 * New Show steps and "same as last time". One set of rules, one conversion.
 */
export interface NewShowDates {
  startDate: string;
  endDate: string;
  entriesOpenDate?: string;
  entryCloseDate?: string;
  postalCloseDate?: string;
}

/** For a form schema's `superRefine`: each problem lands on its own date. */
export function checkNewShowDates(data: NewShowDates, ctx: z.RefinementCtx): void {
  const issue = (path: keyof NewShowDates, message: string) => ctx.addIssue({ code: 'custom', message, path: [path] });
  if (data.entriesOpenDate && data.entryCloseDate && new Date(data.entryCloseDate) < new Date(data.entriesOpenDate)) {
    issue('entryCloseDate', 'Entry close date must be on or after the entries open date');
  }
  if (data.entriesOpenDate && data.postalCloseDate && new Date(data.postalCloseDate) < new Date(data.entriesOpenDate)) {
    issue('postalCloseDate', 'Postal close date must be on or after the entries open date');
  }
  if (data.startDate && data.endDate && new Date(data.endDate) < new Date(data.startDate)) {
    issue('endDate', 'End date must be on or after the start date');
  }
  // Mandy's hard rule (2026-08-04): entries — and postal entries — must
  // close at least 13 calendar days before the show ("two weeks give or
  // take a day"). Same helper + message the server uses, so the client can
  // never drift from what the server accepts. checkCloseInput never throws: a
  // date that isn't complete yet (e.g. a 5-digit year) is a message on the
  // field, not a crash.
  if (data.entryCloseDate) {
    const check = checkCloseInput(closeInputForPickedDate(data.entryCloseDate), data.startDate, 'entry close date');
    if (!check.ok) issue('entryCloseDate', check.message);
  }
  if (data.postalCloseDate) {
    const check = checkCloseInput(closeInputForPickedDate(data.postalCloseDate), data.startDate, 'postal close date');
    if (!check.ok) issue('postalCloseDate', check.message);
  }
}

/**
 * The new show's open / close instants exactly as the server takes them (and
 * as the Review step shows them). The pickers hold bare dates:
 * - entries OPEN at 00:00 UK time on the picked date;
 * - entries — and postal entries — CLOSE at 23:59 UK time on the picked date
 *   (founder rule, commit 44ffeaad; owner `closeInputForPickedDate`). Until
 *   2026-09-22 this stored 00:00, closing entries at the start of the last
 *   day the schedule advertised.
 * UK time whatever zone the browser is in. Throws on a date that isn't
 * real — call it before anything is written.
 */
export function newShowDatesPayload(values: Pick<NewShowDates, 'entriesOpenDate' | 'entryCloseDate' | 'postalCloseDate'>) {
  return {
    entriesOpenDate: values.entriesOpenDate ? fromLondonDateTimeInput(values.entriesOpenDate) : undefined,
    entryCloseDate: values.entryCloseDate
      ? fromLondonDateTimeInput(closeInputForPickedDate(values.entryCloseDate))
      : undefined,
    postalCloseDate: values.postalCloseDate
      ? fromLondonDateTimeInput(closeInputForPickedDate(values.postalCloseDate))
      : undefined,
  };
}
