import { describe, it, expect } from 'vitest';
import { buildJudgeBreedAndClassification } from '../judge-breed-classification';

// Slice 2 (27 Nov 2026): the multi-breed kinds. A referee judges no classes
// (it used to read as the breed's Dogs & Bitches judge), a class judge's line
// is their class, and a group role names its group.
describe('buildJudgeBreedAndClassification — referee, class and group judges', () => {
  const SHOW_BREEDS = ['Cavalier King Charles Spaniel', 'Pug'];

  it('a referee is "Pug Referee", never "Pug Dogs & Bitches classes"', () => {
    const r = buildJudgeBreedAndClassification([{ kind: 'referee', breed: { name: 'Pug' }, sex: null }], SHOW_BREEDS);
    expect(r.classificationLine).toBe('Pug Referee');
    expect(r.breedLine).toBe('Pug');
  });

  it("a class judge's line is their class", () => {
    const r = buildJudgeBreedAndClassification(
      [{ kind: 'class', breed: null, sex: null, showClass: { classDefinition: { name: 'Puppy Stakes' } } }],
      SHOW_BREEDS,
    );
    expect(r.classificationLine).toBe('Puppy Stakes');
  });

  it('a Pug dog judge who also judges the Puppy Stakes', () => {
    const r = buildJudgeBreedAndClassification(
      [
        { kind: 'breed', breed: { name: 'Pug' }, sex: 'dog' },
        { kind: 'class', breed: null, sex: null, showClass: { classDefinition: { name: 'Puppy Stakes' } } },
      ],
      SHOW_BREEDS,
    );
    expect(r.classifications).toEqual(['Pug Dogs classes', 'Puppy Stakes']);
  });

  it('a group role names its group', () => {
    const r = buildJudgeBreedAndClassification(
      [
        { kind: 'group', breed: null, sex: null, breedGroup: { name: 'Toy' } },
        { kind: 'puppy_group', breed: null, sex: null, breedGroup: { name: 'Toy' } },
        { kind: 'best_in_show', breed: null, sex: null },
      ],
      SHOW_BREEDS,
    );
    expect(r.classifications).toEqual(['Toy Group', 'Toy Puppy Group', 'Best in Show']);
  });
});

describe('buildJudgeBreedAndClassification', () => {
  it('RKC single-breed: explicit breedId + Dogs + Bitches → "{Breed} Dogs & Bitches classes"', () => {
    const result = buildJudgeBreedAndClassification(
      [
        { kind: 'breed', breed: { name: 'German Shepherd Dog' }, sex: 'dog' },
        { kind: 'breed', breed: { name: 'German Shepherd Dog' }, sex: 'bitch' },
      ],
      ['German Shepherd Dog'],
      { name: 'GSD Champ Show', showClasses: [{ svCoatType: null }] },
    );
    expect(result.breedLine).toBe('German Shepherd Dog');
    expect(result.classificationLine).toBe('German Shepherd Dog Dogs & Bitches classes');
  });

  it('JH only: a single sex=null, breed=null row → "Junior Handling"', () => {
    const result = buildJudgeBreedAndClassification(
      [{ kind: 'junior_handling', breed: null, sex: null }],
      ['German Shepherd Dog'],
    );
    expect(result.classificationLine).toBe('Junior Handling');
  });

  // Amanda 2026-05-22 — SV regional bug. The wizard saves assignments with
  // breed_id=NULL because the breed is implicit on the show row. Before the
  // fix the breed-class rows (sex='dog'/'bitch' but no breed) were dropped
  // and only the JH row survived, so the contract said "Junior Handling".
  it('SV fallback: null breedId on single-breed show resolves to the show breed', () => {
    const result = buildJudgeBreedAndClassification(
      [
        { kind: 'breed', breed: null, sex: 'dog' },
        { kind: 'breed', breed: null, sex: 'bitch' },
        { kind: 'junior_handling', breed: null, sex: null }, // separate JH row
      ],
      ['German Shepherd Dog'],
      { name: 'Midland Regional GSD Group', showClasses: [] },
    );
    expect(result.breedLine).toBe('German Shepherd Dog');
    expect(result.classificationLine).toBe(
      'German Shepherd Dog Dogs & Bitches classes / Junior Handling',
    );
  });

  it('SV fallback does NOT apply to multi-breed shows (ambiguous breed)', () => {
    // breed=null + sex='dog' on a multi-breed show stays dropped — we can't
    // guess which breed it refers to. Only fully-specified rows render.
    const result = buildJudgeBreedAndClassification(
      [
        { kind: 'breed', breed: null, sex: 'dog' },
        { kind: 'breed', breed: { name: 'Labrador' }, sex: 'dog' },
      ],
      ['Labrador', 'Poodle'],
    );
    expect(result.classificationLine).toBe('Labrador Dogs classes');
  });

  it('SAC judge across the show breed list', () => {
    const result = buildJudgeBreedAndClassification(
      [{ kind: 'special_awards_classes', breed: null, sex: null }],
      ['German Shepherd Dog'],
    );
    expect(result.classificationLine).toBe('German Shepherd Dog Special Award Classes');
  });

  it('returns TBC when nothing matches', () => {
    const result = buildJudgeBreedAndClassification([], ['German Shepherd Dog']);
    expect(result.classificationLine).toBe('TBC');
    expect(result.breedLine).toBe('German Shepherd Dog');
  });

  it('exposes the unjoined classifications array alongside the joined line', () => {
    const result = buildJudgeBreedAndClassification(
      [
        { kind: 'breed', breed: { name: 'Labrador' }, sex: 'dog' },
        { kind: 'special_awards_classes', breed: null, sex: null },
        { kind: 'junior_handling', breed: null, sex: null },
      ],
      ['Labrador', 'Poodle'],
    );
    expect(result.classifications).toEqual([
      'Labrador Dogs classes',
      'Labrador Special Award Classes',
      'Junior Handling',
    ]);
    expect(result.classificationLine).toBe(result.classifications.join(' / '));
  });

  // 2026-09-18 one-owner fix: judge-section.tsx's own deriveJudgeLabels
  // (src/app/(secretary)/secretary/shows/[id]/_components/judge-section.tsx)
  // used to fall back to the SHOW NAME on a general (multi-breed) show with
  // no assignments yet, and to bare "Special Award Classes" with no breed
  // prefix — because it only ever looked at showData.breed (null on a
  // general show) rather than the full breed list. The shared function
  // already used the richer showBreedNames-based fallback everywhere else
  // (the offer email, the contract PDF); routing the client through it picks
  // up that richer behaviour too. These cases assert what the client now
  // renders, which is a real (desirable) change from what it rendered
  // before this fix.
  it('general (multi-breed) show: breedLine falls back to the full breed list, not the show name', () => {
    const result = buildJudgeBreedAndClassification([], ['Labrador', 'Poodle'], { name: 'Autumn All-Breeds Show', showClasses: [] });
    expect(result.breedLine).toBe('Labrador, Poodle');
  });

  it('general (multi-breed) show: SAC classification is prefixed with a breed name, not bare', () => {
    const result = buildJudgeBreedAndClassification(
      [{ kind: 'special_awards_classes', breed: null, sex: null }],
      ['Labrador', 'Poodle'],
    );
    expect(result.classificationLine).toBe('Labrador Special Award Classes');
  });

  describe('a regional names the coats (a judge asked "Only long coat?????", 15 Dec 2026)', () => {
    const GSD = ['German Shepherd Dog'];
    const row = [{ kind: 'breed' as const, breed: null, sex: 'dog' }];
    const regional = (coats: ('stock' | 'long_stock' | null)[]) => ({
      name: 'National Longcoat GSD Regional Show',
      showClasses: coats.map((svCoatType) => ({ svCoatType })),
    });

    it('both coats, Long Coat first', () => {
      const r = buildJudgeBreedAndClassification(row, GSD, regional(['stock', 'long_stock', 'stock', null]));
      expect(r.classificationLine).toBe('German Shepherd Dog Dogs classes, Long Coat and Short Coat');
    });

    it('one coat only', () => {
      const r = buildJudgeBreedAndClassification(row, GSD, regional(['long_stock']));
      expect(r.classificationLine).toBe('German Shepherd Dog Dogs classes, Long Coat');
    });

    it('a show whose classes have no coats reads as before', () => {
      const r = buildJudgeBreedAndClassification(row, GSD, regional([null, null]));
      expect(r.classificationLine).toBe('German Shepherd Dog Dogs classes');
    });
  });
});
