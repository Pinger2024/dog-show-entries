import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { RegionalClassesSummary, regionalClassesToAdd } from '@/components/shows/regional-classes-summary';
import { buildWusvClassRows } from '@/server/services/wusv-class-setup';

/**
 * Mandy, 22 Dec 2026, creating a regional: "worked well except the message at
 * the bottom which could lead to confusion where it says no classes but the
 * next page the classes are there". The Review page now lists what Remi adds.
 */
const ages = ['Baby Puppy', 'Minor Puppy', 'SV Puppy', 'SV Junior', 'SV Yearling', 'Adult', 'Working'];
const defs = [
  { id: 'open', name: 'Open', type: 'achievement', sortOrder: 1 },
  ...ages.map((name, i) => ({ id: name, name, type: 'sv_age', sortOrder: 100 + i })).reverse(),
  { id: 'jh1', name: 'Junior Handler (6-11)', type: 'junior_handler', sortOrder: 200 },
];

describe('new regional show - the Review page says which classes are coming', () => {
  it('lists every age in order, then both Junior Handling classes, never "no classes"', () => {
    const out = renderToStaticMarkup(<RegionalClassesSummary classDefinitions={defs} />);
    expect(out).toContain('Remi adds all 30 classes for you when you create the show.');
    expect(regionalClassesToAdd(defs).names).toEqual([
      'Baby Puppy', 'Minor Puppy', 'Puppy', 'Junior', 'Yearling', 'Adult', 'Working',
      'Junior Handling 6–11', 'Junior Handling 12–16',
    ]);
    expect(out).not.toMatch(/no classes/i);
    expect(out).not.toContain('Open');
  });

  it('promises exactly as many classes as creating the show makes', () => {
    const rows = buildWusvClassRows({
      showId: 's', entryFee: 2000, juniorHandlerFee: null, includeJh6_11: true, includeJh12_16: true,
      defs: {
        ageDefs: defs.filter((d) => d.type === 'sv_age').map((d) => ({ id: d.id })),
        jh6_11: { id: 'jh1' }, jh12_16: { id: 'jh2' },
      },
    });
    expect(regionalClassesToAdd(defs).total).toBe(rows.length);
  });

  it('the Review step uses it for a regional, and leaves out the fees a regional does not have', () => {
    const src = readFileSync(path.join('src', 'app', '(secretary)', 'secretary', 'shows', 'new', 'page.tsx'), 'utf8');
    const review = src.slice(src.indexOf('function ReviewStep('));
    expect(review).toMatch(/isRegional \? \(\s*<RegionalClassesSummary/);
    expect(review).toMatch(/!isRegional && \(\s*<>[\s\S]*?Subsequent[\s\S]*?NFC[\s\S]*?<\/>/);
  });
});
