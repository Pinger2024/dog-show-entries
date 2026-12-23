/**
 * Real PDFs of all-breed schedules. With every class in one react-pdf <Page> a
 * table of 360 failed outright ("unsupported number: -1.2e+22"), so a show set
 * up from Cleveland's 2027 schedule had no schedule (8 Dec 2026). And what the
 * class list says: each breed once, with its judge and its classes under it.
 */
import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToBuffer } from '@react-pdf/renderer';
import { ShowScheduleMultibreed } from '@/components/schedule/show-schedule-multibreed';
import { scheduleBlocks } from '@/components/schedule/shared/breed-class-list';
import type { ScheduleClass, ScheduleJudge, ScheduleShowInfo } from '@/components/schedule/shared/types';

const GROUPS = ['Gundog', 'Hound', 'Pastoral', 'Terrier', 'Toy', 'Utility'];
const classesOf = (n: number) => Array.from({ length: n }, (_, i) => ({
  classLabel: String(i + 1),
  classNumber: i + 1,
  className: ['Puppy', 'Post Graduate', 'Open'][i % 3]!,
  classType: 'age',
  classDescription: null,
  sex: null,
  breedName: `Breed ${Math.floor(i / 3)}`,
  breedGroupName: GROUPS[Math.floor(i / (n / 6))]!,
  judge: 'Mrs P Harding',
})) as unknown as ScheduleClass[];

const show = {
  slug: 'big', name: 'Big Open Show', showType: 'open', showScope: 'general', date: '2027-06-01', endDate: '2027-06-01',
  firstEntryFee: 600, subsequentEntryFee: 100, discountGroups: [], scheduleData: {},
  organisation: { name: 'Big Society', logoUrl: null }, venue: null,
} as unknown as ScheduleShowInfo;

async function draw(classes: ScheduleClass[], judges: ScheduleJudge[] = []) {
  const said: unknown[] = [];
  const warn = console.warn;
  console.warn = (...args) => void said.push(args.join(' '));
  try {
    const pdf = await renderToBuffer(
      React.createElement(ShowScheduleMultibreed, { show, classes, judges }) as Parameters<typeof renderToBuffer>[0],
    );
    return { pdf: pdf.toString('latin1'), said };
  } finally {
    console.warn = warn;
  }
}
const pages = (pdf: string) => (pdf.match(/\/Type \/Page\b/g) ?? []).length;

describe('all-breed schedule class list', () => {
  it('draws the biggest shows there are, 120 breeds in a dozen pages', async () => {
    // As a table with a row for every class these ran to 18.
    const few = pages((await draw(classesOf(6))).pdf);
    const { pdf } = await draw(classesOf(360));
    expect(pdf.slice(0, 4)).toBe('%PDF');
    expect(pages(pdf) - few).toBeLessThanOrEqual(12);
    expect((await draw(classesOf(2100))).pdf.slice(0, 4)).toBe('%PDF');
  }, 90_000);

  it('lets five judges with thirty breeds each run on to the next page', async () => {
    const judges = Array.from({ length: 5 }, (_, j) => ({
      name: `Judge ${j}`, breeds: [], sex: null, displayLabel: `Judge ${j}`,
      role: Array.from({ length: 30 }, (_, b) => `Belgian Shepherd Dog (Variety ${j}-${b})`).join(', '),
    })) as ScheduleJudge[];
    const { said } = await draw(classesOf(9), judges);
    expect(said.filter((s) => String(s).includes("can't wrap"))).toEqual([]);
  }, 60_000);

  it('names a breed once, with its judge, and loses no class', () => {
    const cls = (label: string, over: Partial<ScheduleClass>) => ({ ...classesOf(1)[0]!, classLabel: label, ...over }) as ScheduleClass;
    const classes = [
      cls('1', { breedName: 'Beagle', sex: 'dog', judge: 'Miss R Tate', ccOffered: true }),
      cls('2', { breedName: 'Beagle', sex: 'bitch', judge: 'Mr G Hartley', ccOffered: true }),
      cls('3', { breedName: 'Whippet', judge: null }),
      cls('4', { breedName: null, classGroup: 'Hound', className: 'AV Open', judge: 'Mrs L Bowes' }),
      cls('SAC1', { breedName: null, classType: 'special', className: 'Special Award Class - Open', judge: null }),
      cls('JHA', { breedName: null, classType: 'junior_handler', className: 'Junior Handling', judge: null }),
    ];
    const blocks = scheduleBlocks(classes, { Whippet: 'Miss R Tate & Mr G Hartley' });
    expect(blocks.map((b) => [b.heading ?? b.band, b.judge, b.ccOffered])).toEqual([
      ['Beagle', 'Miss R Tate (Dogs), Mr G Hartley (Bitches)', true],
      ['Whippet', 'Miss R Tate & Mr G Hartley', false],
      ['Variety Classes', 'Mrs L Bowes', false],
      ['Special Award Classes', null, false],
      ['Junior Handling', null, false],
    ]);
    expect(blocks.flatMap((b) => b.classes.map((c) => c.label))).toEqual(['1', '2', '3', '4', 'SAC1', 'JHA']);
    expect(blocks[3]!.classes[0]!.name).toBe('Special Award Open');
  });
});
