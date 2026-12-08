/**
 * A real PDF of a 360-class all-breed schedule. With every class in one
 * react-pdf <Page> it failed outright ("unsupported number: -1.2e+22"), so a
 * show set up from Cleveland's 2027 schedule had no schedule (8 Dec 2026).
 */
import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToBuffer } from '@react-pdf/renderer';
import { ShowScheduleMultibreed } from '@/components/schedule/show-schedule-multibreed';
import { MAX_CLASSES_PER_RUN, classRuns } from '@/components/schedule/shared/class-pages';
import type { ScheduleClass, ScheduleShowInfo } from '@/components/schedule/shared/types';

const GROUPS = ['Gundog', 'Hound', 'Pastoral', 'Terrier', 'Toy', 'Utility'];
const classes = Array.from({ length: 360 }, (_, i) => ({
  classLabel: String(i + 1),
  classNumber: i + 1,
  className: ['Puppy', 'Post Graduate', 'Open'][i % 3]!,
  classType: 'age',
  classDescription: null,
  sex: null,
  breedName: `Breed ${Math.floor(i / 3)}`,
  breedGroupName: GROUPS[Math.floor(i / 60)]!,
  breedGroupSortOrder: Math.floor(i / 60),
})) as unknown as ScheduleClass[];

const show = {
  slug: 'big', name: 'Big Open Show', showType: 'open', showScope: 'general', date: '2027-06-01', endDate: '2027-06-01',
  firstEntryFee: 600, subsequentEntryFee: 100, discountGroups: [], scheduleData: {},
  organisation: { name: 'Big Society', logoUrl: null }, venue: null,
} as unknown as ScheduleShowInfo;

describe('all-breed schedule class runs', () => {
  it('draws a 360-class schedule', async () => {
    const pdf = await renderToBuffer(
      React.createElement(ShowScheduleMultibreed, { show, classes, judges: [] }) as Parameters<typeof renderToBuffer>[0],
    );
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  }, 60_000);

  it('packs groups together, cuts a huge group between breeds, and loses no class', () => {
    const section = (heading: string, n: number) => ({ heading, classes: Array.from({ length: n }, (_, i) => ({ id: `${heading}${i}`, breedName: `${heading} ${Math.floor(i / 7)}` })) });
    const sections = [section('A', 60), section('B', 60), section('C', 450)];
    const runs = classRuns(sections);
    expect(runs[0]!.map((s) => s.heading)).toEqual(['A', 'B']);
    expect(runs.every((run) => run.reduce((n, s) => n + s.classes.length, 0) <= MAX_CLASSES_PER_RUN)).toBe(true);
    expect(runs.flat().flatMap((s) => s.classes)).toEqual(sections.flatMap((s) => s.classes));
    const cut = runs.flat().filter((s) => s.heading === 'C');
    expect(cut.map((s) => s.continued)).toEqual([false, true, true]);
    expect(cut[0]!.classes.at(-1)!.breedName).not.toBe(cut[1]!.classes[0]!.breedName);
    expect(classRuns([])).toEqual([[]]);
  });
});
