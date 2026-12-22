import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blockClassTitle, blockRuns, catalogueBlocks } from '../catalogue-blocks';
import type { CatalogueEntry, ShowClassInfo } from '../catalogue-types';

type Block = NonNullable<ShowClassInfo['block']>;
let n = 0;
const cls = (block: Block, className: string, sex: string | null = null, judge: string | null = null): ShowClassInfo => {
  n += 1;
  return { className, classNumber: n, classLabel: String(n), sortOrder: n, sex, showClassId: `c${n}`, block, judge };
};
const breed = (groupName: string, breedName: string): Block => ({ key: `breed:${breedName}`, kind: 'breed', groupName, breedName });
const HOUND = 'Hound', TOY = 'Toy';
// The schedule's own order: Toy before Hound, Whippet before Beagle.
const CLASSES = [
  cls(breed(TOY, 'Pug'), 'Puppy', 'dog', 'Ann'), cls(breed(TOY, 'Pug'), 'Open', 'bitch', 'Bea'),
  cls(breed(HOUND, 'Whippet'), 'Open', null, 'Cal'),
  cls(breed(HOUND, 'Beagle'), 'Open', null, 'Dee'),
  cls({ key: 'group:Hound', kind: 'group_variety', groupName: HOUND, breedName: null }, 'AVNSC Open', null, 'Cal'),
  cls({ key: 'variety', kind: 'variety', groupName: null, breedName: null }, 'Puppy Stakes', null, 'Eve'),
  cls({ key: 'variety', kind: 'variety', groupName: null, breedName: null }, 'Open Stakes', null, 'Flo'),
  cls({ key: 'variety', kind: 'variety', groupName: null, breedName: null }, 'Veteran Stakes', null, 'Gus'),
  cls({ key: 'jh', kind: 'jh', groupName: null, breedName: null }, 'Junior Handling', null, 'Hal'),
];
const dog = (catalogueNumber: string, breedName: string, ...classes: number[]) =>
  ({
    catalogueNumber, breed: breedName, dogName: `Dog ${catalogueNumber}`, owners: [], entryType: 'standard',
    classes: classes.map((i) => ({ name: CLASSES[i]!.className, sex: CLASSES[i]!.sex, classLabel: CLASSES[i]!.classLabel, showClassId: CLASSES[i]!.showClassId })),
  }) as unknown as CatalogueEntry;

const ENTRIES = [
  dog('10', 'Beagle', 3), dog('2', 'Pug', 5, 0), dog('1', 'Pug', 0), dog('7', 'Azawakh', 4, 6),
  // Bought a second class later: a second entry, the same number.
  dog('1', 'Pug', 5),
];
const blocks = catalogueBlocks({ allShowClasses: CLASSES }, ENTRIES);
const at = (heading: string) => blocks.find((b) => (b.heading ?? b.band) === heading)!;

describe('an all-breed catalogue', () => {
  it("runs in the show's own order, not by name", () => {
    expect(blocks.map((b) => [b.band, b.heading])).toEqual([
      [TOY, 'Pug'], [HOUND, 'Whippet'], [HOUND, 'Beagle'], [HOUND, 'Variety Classes'], ['Variety and Stakes Classes', null], ['Junior Handling', null],
    ]);
  });

  it('prints each dog in full once, at its first class', () => {
    expect(blocks.map((b) => b.dogs.map((d) => d.catalogueNumber))).toEqual([['1', '2'], [], ['10'], ['7'], [], []]);
  });

  it('lists a class once, with every dog in it, whatever the breed', () => {
    const stakes = at('Variety and Stakes Classes').classes;
    expect(stakes.map((c) => c.entries.map((e) => e.catalogueNumber))).toEqual([['1', '2'], ['7'], []]);
  });

  it('names the judge once where it can, and on each class where it must', () => {
    expect(at('Pug').judge).toBe('Ann (Dogs), Bea (Bitches)');
    expect(at('Whippet').judge).toBe('Cal');
    expect(at('Variety and Stakes Classes').judge).toBeNull();
    expect(at('Variety and Stakes Classes').classes.map((c) => c.judge)).toEqual(['Eve', 'Flo', 'Gus']);
    expect(at('Pug').classes.map((c) => c.judge)).toEqual([null, null]);
  });

  it('titles a class with its number and sex', () => {
    expect(at('Pug').classes.map(blockClassTitle)).toEqual(['1. Puppy Dog', '2. Open Bitch']);
  });

  it('starts a new page run at each band, and before one grows too heavy', () => {
    const names = (limit: number) => blockRuns(blocks, () => 1, limit).map((r) => r.map((b) => b.heading ?? b.band));
    expect(names(10)).toEqual([['Pug'], ['Whippet', 'Beagle', 'Variety Classes'], ['Variety and Stakes Classes'], ['Junior Handling']]);
    expect(names(2)[1]).toEqual(['Whippet', 'Beagle']);
  });

  it('still prints a snapshot stored before blocks were', () => {
    const old = CLASSES.map(({ block: _b, judge: _j, ...c }) => c);
    expect(catalogueBlocks({ allShowClasses: old }, ENTRIES).map((b) => [b.band, b.dogs.length])).toEqual([['Classes', 4]]);
  });

  it('no format sorts breeds or groups for itself', () => {
    for (const f of ['catalogue-by-breed', 'catalogue-marked', 'catalogue-ringside', 'catalogue-judging']) {
      const source = readFileSync(`src/components/catalogue/${f}.tsx`, 'utf8');
      expect(source, f).toContain('catalogueBlocks(');
      if (f === 'catalogue-by-breed') expect(source).not.toMatch(/groupSortOrder|breeds\.entries/);
    }
  });
});
