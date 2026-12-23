import { describe, it, expect } from 'vitest';
import { ShowSchedule } from '@/components/schedule/show-schedule';
import type { ScheduleShowInfo, ScheduleClass, ScheduleJudge } from '@/components/schedule/shared/types';

/**
 * The Special Award Classes block on the printed schedule used to carry one
 * club's own paragraph ("As a Club we endeavour to assist aspiring judges…
 * We have liaised with The Royal Kennel Club… at our Championship Shows"),
 * copied from the South Western GSD specimen and hard-coded for EVERY show
 * with Special Award Classes. That put a claim in another club's mouth: a
 * Maltese open show would print that it had liaised with the RKC about its
 * championship shows.
 *
 * Mandy, 2 Dec 2026 (Telegram 8424): "keep the standard wording for special
 * awards but remove the specific south western wording". The standard wording
 * is the N.B. that a dog beaten in a Special Award Class is not a beaten dog.
 * A club that wants its own paragraph types it into its show's notes.
 *
 * `ShowSchedule` is a plain function component with no hooks, so it is called
 * directly and the element tree is walked for its text (same approach as
 * show-schedule-section-order.test.tsx).
 */

function collectText(node: unknown, out: string[] = []): string[] {
  if (node == null || typeof node === 'boolean') return out;
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) collectText(child, out);
    return out;
  }
  if (typeof node === 'object' && 'props' in (node as object)) {
    const el = node as { type: unknown; props?: { children?: unknown } };
    // Function components (TwoColSectionHeader etc.) are not expanded here;
    // the wording under test is written inline in ShowSchedule's own JSX.
    if (el.props?.children !== undefined) collectText(el.props.children, out);
  }
  return out;
}

const scheduleText = (tree: unknown) => collectText(tree).join(' ').replace(/\s+/g, ' ');

function malteseClasses(): ScheduleClass[] {
  const classes: ScheduleClass[] = [];
  let n = 1;
  for (const sex of ['dog', 'bitch'] as const) {
    for (const name of ['Puppy', 'Junior', 'Post Graduate', 'Open']) {
      classes.push({
        classNumber: n,
        classLabel: String(n),
        className: name,
        classDescription: null,
        sex,
        breedName: 'Maltese',
        classType: 'age',
      });
      n++;
    }
  }
  ['Special Award Class - Junior', 'Special Award Class - Open'].forEach((name, i) => {
    classes.push({
      classNumber: null,
      classLabel: ['A', 'B'][i]!,
      className: name,
      classDescription: null,
      sex: null,
      breedName: 'Maltese',
      classType: 'special',
    });
  });
  return classes;
}

const judges: ScheduleJudge[] = [
  { name: 'A Judge', breeds: ['Maltese'], sex: null, role: 'Dogs & Bitches', displayLabel: 'A Judge — Dogs & Bitches' },
  { name: 'B Judge', breeds: [], sex: null, role: 'Special Awards Classes', displayLabel: 'B Judge — Special Awards Classes' },
];

const show: ScheduleShowInfo = {
  slug: 'maltese-club-open-2027',
  name: 'Maltese Club Open Show',
  showType: 'open',
  showScope: 'single_breed',
  date: '2027-03-06',
  endDate: '2027-03-06',
  startTime: '10:00',
  entriesOpenDate: null,
  entryCloseDate: null,
  postalCloseDate: null,
  kcLicenceNo: null,
  secretaryEmail: null,
  secretaryName: null,
  secretaryAddress: null,
  secretaryPhone: null,
  showOpenTime: '9:00',
  onCallVet: null,
  description: null,
  firstEntryFee: 500,
  subsequentEntryFee: 300,
  nfcEntryFee: null,
  juniorHandlerFee: null,
  multiDogThreshold: null,
  multiDogPackagePence: null,
  discountGroups: [],
  acceptsPostalEntries: false,
  showRuleset: 'rkc',
  breedName: 'Maltese',
  scheduleData: null,
  organisation: {
    name: 'Maltese Club',
    contactEmail: null,
    contactPhone: null,
    website: null,
    logoUrl: null,
  },
  venue: null,
};

describe('ShowSchedule — Special Award Classes wording belongs to no one club', () => {
  const text = scheduleText(ShowSchedule({ show, classes: malteseClasses(), judges }));

  it('still prints the Special Award Classes and the standard not-a-beaten-dog note', () => {
    expect(text).toContain('Special Award Junior Dog or Bitch');
    expect(text).toContain('IT IS NOT CLASSED AS A BEATEN DOG');
    expect(text).toContain('judged as an entirely separate entity from the show proper');
  });

  it('does not print another club’s own paragraph', () => {
    expect(text).not.toMatch(/As a Club we endeavour/i);
    expect(text).not.toMatch(/We have liaised with The Royal Kennel Club/i);
    expect(text).not.toMatch(/at our Championship Shows/i);
  });
});
