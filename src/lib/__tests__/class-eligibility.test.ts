import { describe, expect, it } from 'vitest';
import { classKindAtShow } from '@/lib/class-allowed';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { classTypeEnum } from '@/server/db/schema/enums';
import {
  classClosedToDog, classClosedToEntry, classRefusal, classTypeSections, handlerAgeFits, oneClassOnly, toggleClassChoice,
} from '../class-eligibility';

const cls = (name: string, type: string, over: object = {}) => ({
  sex: null, svCoatType: null, breedId: null, ...over,
  classDefinition: { name, type, minAgeMonths: null, maxAgeMonths: null },
});
const kytana = { registeredName: 'Kytana', sex: 'dog', breedId: 'gsd', breedName: 'German Shepherd Dog', coatType: 'stock', workingTitle: 'IGP1' };

describe('which classes a dog may go in', () => {
  it('a titled dog is offered Working and not Adult; an untitled one the other way round', () => {
    const [adult, working] = [cls('Adult', 'sv_age'), cls('Working', 'sv_age')];
    expect(classClosedToDog(working, kytana)).toBeNull();
    expect(classClosedToDog(adult, kytana)?.why).toBe('has_title');
    const untitled = { ...kytana, workingTitle: null };
    expect(classClosedToDog(adult, untitled)).toBeNull();
    expect(classClosedToDog(working, untitled)?.why).toBe('needs_title');
    // An RKC class that happens to be called Working is not the SV one.
    expect(classClosedToDog(cls('Working', 'special'), untitled)).toBeNull();
  });

  it('sex, coat and breed must match; a class with none of them takes any dog', () => {
    expect(classClosedToDog(cls('Open', 'achievement', { sex: 'bitch' }), kytana)?.why).toBe('sex');
    expect(classClosedToDog(cls('Yearling', 'sv_age', { svCoatType: 'long_stock' }), kytana)?.why).toBe('coat');
    expect(classClosedToDog(cls('Open', 'achievement', { breedId: 'beagle' }), kytana)?.why).toBe('breed');
    expect(classClosedToDog(cls('Open', 'achievement'), kytana)).toBeNull();
    expect(classClosedToDog(cls('Special Long Coat Open', 'special'), { ...kytana, breedName: 'Beagle' })?.why).toBe('gsd_only');
  });

  it('a blank on the dog is never held against it here', () => {
    expect(classClosedToDog(cls('Yearling', 'sv_age', { svCoatType: 'long_stock', sex: 'dog' }), { registeredName: 'New dog' })).toBeNull();
  });

  it('handlers and dogs never share a class', () => {
    const handling = cls('Junior Handling 6-11', 'junior_handler');
    expect(classClosedToEntry(handling, { entryType: 'standard', dog: kytana })?.why).toBe('handling');
    expect(classClosedToEntry(cls('Open', 'achievement'), { entryType: 'junior_handler' })?.why).toBe('not_handling');
    expect(classClosedToEntry(handling, { entryType: 'junior_handler' })).toBeNull();
    const six = { ...handling, classDefinition: { ...handling.classDefinition, minAgeMonths: 72, maxAgeMonths: 143 } };
    expect(handlerAgeFits(six, '2017-05-01', '2026-09-05')).toBe(true);
    expect(classRefusal(six, { entryType: 'junior_handler', handlerDob: '2010-05-01' }, '2026-09-05')).toMatch(/not the right age/);
  });

  it('age is part of the refusal', () => {
    const puppy = { ...cls('Puppy', 'age'), classDefinition: { name: 'Puppy', type: 'age', minAgeMonths: 6, maxAgeMonths: 12 } };
    expect(classRefusal(puppy, { entryType: 'standard', dog: { ...kytana, dateOfBirth: '2020-01-01' } }, '2026-09-05')).toMatch(/too old/);
  });
});

describe('one class at a regional', () => {
  it('a tap replaces the choice there, and adds elsewhere', () => {
    expect(oneClassOnly({ showRuleset: 'wusv' })).toBe(true);
    expect(oneClassOnly({ showRuleset: 'wusv' }, { isNfc: true })).toBe(false);
    expect(oneClassOnly({ showRuleset: 'rkc' })).toBe(false);
    expect(toggleClassChoice(['adult'], 'working', true)).toEqual(['working']);
    expect(toggleClassChoice(['open'], 'limit', false)).toEqual(['open', 'limit']);
    expect(toggleClassChoice(['open', 'limit'], 'open', false)).toEqual(['limit']);
  });
});

describe('listing classes', () => {
  it('every kind of class has a heading, and an unknown kind still shows (Mandy 8046: a blank regional page)', () => {
    const all = [...classTypeEnum.enumValues, 'something_new'].map((type) => cls(type, type));
    const sections = classTypeSections(all, 'wusv');
    expect(sections.flatMap((s) => s.classes)).toHaveLength(all.length);
    expect(sections.at(-1)).toMatchObject({ title: 'Other Classes', classes: [{ classDefinition: { name: 'something_new' } }] });
    expect(sections.filter((s) => s.title === 'Other Classes')[0]!.classes).toHaveLength(1);
  });
});

describe('Baby Puppy, stored as an SV age class', () => {
  const baby = cls('Baby Puppy', 'sv_age');
  it('is an age class at an RKC show and an SV one at a regional', () => {
    expect(classTypeSections([baby], 'rkc').map((s) => s.title)).toEqual(['Age Classes']);
    expect(classTypeSections([baby], 'wusv').map((s) => s.title)).toEqual(['SV Age Classes']);
    expect(classKindAtShow({ name: 'SV Puppy', type: 'sv_age' }, 'rkc')).toBe('sv_age');
  });

  it('the entry page and the class manager ask the rule, never the raw kind', () => {
    for (const page of ['(shows)/shows/[id]/enter/page.tsx', '(secretary)/secretary/shows/[id]/_components/class-manager.tsx']) {
      const text = readFileSync(join(process.cwd(), 'src/app', page), 'utf8');
      expect(text).toContain('classKindAtShow(');
      expect(text).not.toMatch(/type [!=]== 'sv_age'/);
    }
  });
});

describe('one owner', () => {
  it('no screen or route works out the working-title, coat or German Shepherd rule for itself', () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
      const path = join(dir, f);
      if (statSync(path).isDirectory()) return f === '__tests__' ? [] : files(path);
      return /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [path] : [];
    });
    const copies = files(join(process.cwd(), 'src')).filter((f) =>
      !/lib\/(class-eligibility|sv-entry-readiness|class-templates|class-recommendation)\.ts$/.test(f) &&
      /\bsvAgeClassAllowed\(|\bisGsdOnlyClass\(|svCoatType\s*!==\s*\w+\.coatType/.test(readFileSync(f, 'utf8')));
    expect(copies).toEqual([]);
  });
});
