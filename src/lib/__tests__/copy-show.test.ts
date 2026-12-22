import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getTableColumns } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { shows } from '@/server/db/schema';
import {
  canCopyShow, copiedScheduleData, datesLikeLastTime, nextShowName, SCHEDULE_FIELDS, SHOW_COLUMNS,
  showDateGaps, suggestedStartDate,
} from '../copy-show';

const TODAY = '2026-12-22';
const at = (date: string) => new Date(`${date}T22:59:00Z`); // 23:59 UK in summer

describe('what is carried over is decided for every field', () => {
  it('every column of a show', () => {
    expect(Object.keys(SHOW_COLUMNS).sort(), 'decide it in src/lib/copy-show.ts').toEqual(Object.keys(getTableColumns(shows)).sort());
  });

  it('every schedule field', () => {
    const source = readFileSync(path.join(__dirname, '../../server/db/schema/shows.ts'), 'utf8');
    const body = source.slice(source.indexOf('export interface ScheduleData {'));
    const fields = [...body.slice(0, body.indexOf('\n}')).matchAll(/^  (\w+)\??:/gm)].map((m) => m[1]!);
    expect(fields.length).toBeGreaterThan(20);
    expect(Object.keys(SCHEDULE_FIELDS).sort(), 'decide it in src/lib/copy-show.ts').toEqual(fields.sort());
  });

  it("last time's sponsors, welcome and RKC return stay behind", () => {
    expect(
      copiedScheduleData({
        showManager: 'Helen', customStatements: ['UNBENCHED'], welcomeNote: 'Welcome to 2026', rkcSubmittedAt: '2026-08-20',
        sponsorships: [{ sponsorName: 'Acme', description: 'Rosettes' }], futureShowDates: 'Next show 8th August 2027',
      }),
    ).toEqual({ showManager: 'Helen', customStatements: ['UNBENCHED'] });
    expect(copiedScheduleData(null)).toBeNull();
  });
});

describe('the dates', () => {
  // South Western's 2026 show; its catalogue said "Next Show Sunday 8th August 2027".
  const sw = { startDate: '2026-08-09', endDate: '2026-08-09', entriesOpenDate: at('2026-05-31'), entryCloseDate: at('2026-07-26'), postalCloseDate: null };

  it('the same day of the week next year', () => {
    expect(suggestedStartDate('2026-08-09', TODAY)).toBe('2027-08-08');
    expect(suggestedStartDate('2024-08-11', TODAY)).toBe('2027-08-08');
  });

  it('the other dates fall as far ahead as last time', () => {
    expect(datesLikeLastTime(showDateGaps(sw), '2027-08-08', TODAY)).toEqual({
      startDate: '2027-08-08', endDate: '2027-08-08', entriesOpenDate: '2027-05-30', entryCloseDate: '2027-07-25', postalCloseDate: '',
    });
  });

  it('entries that closed a week before now close 13 days before', () => {
    const gaps = showDateGaps({ ...sw, startDate: '2026-10-04', endDate: '2026-10-05', entriesOpenDate: null, entryCloseDate: at('2026-09-27'), postalCloseDate: at('2026-09-20') });
    expect(datesLikeLastTime(gaps, '2027-10-03', TODAY)).toEqual({
      startDate: '2027-10-03', endDate: '2027-10-04', entriesOpenDate: '', entryCloseDate: '2027-09-20', postalCloseDate: '2027-09-19',
    });
  });

  it('a date already gone is left for the secretary', () => {
    expect(datesLikeLastTime(showDateGaps(sw), '2027-01-10', TODAY)).toMatchObject({ entriesOpenDate: '', entryCloseDate: '2026-12-27' });
  });
});

it('the name moves on a year', () => {
  expect(nextShowName('Winter Spectacular 2026', '2026-11-15', '2027-11-14')).toBe('Winter Spectacular 2027');
  expect(nextShowName('South Western GSD   Open Show ', '2026-08-09', '2027-08-08')).toBe('South Western GSD Open Show');
});

it('only a breed show that has been', () => {
  const show = { showScope: 'single_breed', status: 'completed', startDate: '2026-08-09' };
  expect(canCopyShow(show, TODAY)).toBe(true);
  expect(canCopyShow({ ...show, showScope: 'general' }, TODAY)).toBe(false);
  expect(canCopyShow({ ...show, status: 'cancelled' }, TODAY)).toBe(false);
  expect(canCopyShow({ ...show, startDate: '2027-08-08' }, TODAY)).toBe(false);
});
