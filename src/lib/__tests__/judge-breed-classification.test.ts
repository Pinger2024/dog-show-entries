import { describe, it, expect } from 'vitest';
import { buildJudgeBreedAndClassification } from '../judge-breed-classification';

describe('buildJudgeBreedAndClassification', () => {
  it('RKC single-breed: explicit breedId + Dogs + Bitches → "{Breed} Dogs & Bitches classes"', () => {
    const result = buildJudgeBreedAndClassification(
      [
        { kind: 'breed', breed: { name: 'German Shepherd Dog' }, sex: 'dog' },
        { kind: 'breed', breed: { name: 'German Shepherd Dog' }, sex: 'bitch' },
      ],
      ['German Shepherd Dog'],
      'GSD Champ Show',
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
      'Midland Regional GSD Group',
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
    const result = buildJudgeBreedAndClassification([], ['Labrador', 'Poodle'], 'Autumn All-Breeds Show');
    expect(result.breedLine).toBe('Labrador, Poodle');
  });

  it('general (multi-breed) show: SAC classification is prefixed with a breed name, not bare', () => {
    const result = buildJudgeBreedAndClassification(
      [{ kind: 'special_awards_classes', breed: null, sex: null }],
      ['Labrador', 'Poodle'],
    );
    expect(result.classificationLine).toBe('Labrador Special Award Classes');
  });
});
