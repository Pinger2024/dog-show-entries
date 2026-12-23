import { describe, expect, it } from 'vitest';
import { judgeForClass } from '../judging/class-judge';
import { judgesForPublicPage, judgesOfClasses } from '../judging/public-judges';

type Judge = { id: string; name: string; kennelClubAffix: string | null };
const tate: Judge = { id: 't', name: 'Miss R Tate', kennelClubAffix: 'Ashbrook' };
const hartley: Judge = { id: 'h', name: 'Mr G Hartley', kennelClubAffix: null };
const harding: Judge = { id: 'p', name: 'Mrs P Harding', kennelClubAffix: null };
const BREEDS = ['Beagle', 'Borzoi', 'Deerhound', 'Harrier', 'Saluki', 'Whippet'];
const classesOf = (breeds: string[]) =>
  breeds.flatMap((name) => (['dog', 'bitch'] as const).map((sex) => ({ id: `${name} ${sex}`, breedId: name, sex, classDefinition: { type: 'age', name: 'Open' } })));
const row = (judge: Judge, kind: string, breed: string | null, sex: 'dog' | 'bitch' | null, more = {}) => ({
  kind, judge, judgeId: judge.id, breedId: breed, breed: breed ? { id: breed, name: breed } : null, sex, ...more,
});
const allBreed = { showScope: 'general' };

describe('the judges on a show page', () => {
  it('says what each judges, and counts only the classes that are theirs', () => {
    const rows = [
      ...BREEDS.map((b) => row(tate, 'breed', b, 'dog')),
      ...BREEDS.slice(0, 2).map((b) => row(hartley, 'breed', b, 'bitch')),
      row(harding, 'best_in_show', null, null),
      row(harding, 'group', null, null, { breedGroup: { name: 'Hound', sortOrder: 1 } }),
    ];
    expect(judgesForPublicPage(allBreed, rows, classesOf(BREEDS)).map((j) => [j.name, j.affix, j.role, j.classCount])).toEqual([
      ['Miss R Tate', 'Ashbrook', 'Dogs of every breed', 6],
      ['Mr G Hartley', null, 'Beagle (Bitches), Borzoi (Bitches)', 2],
      ['Mrs P Harding', null, 'Hound Group, Best in Show', 0],
    ]);
  });

  it('counts a long run of breeds, and names both judges of one breed', () => {
    const rows = [
      ...BREEDS.slice(0, 5).map((b) => row(tate, 'breed', b, null)),
      row(hartley, 'breed', 'Whippet', 'dog'),
      row(harding, 'breed', 'Whippet', 'bitch'),
    ];
    const classes = classesOf(BREEDS);
    expect(judgesForPublicPage(allBreed, rows, classes, { mostBreeds: 4 })[0]!.role).toBe('5 breeds');
    const whoJudges = judgeForClass(allBreed, rows);
    expect(judgesOfClasses(classes.filter((c) => c.breedId === 'Whippet'), whoJudges)).toBe('Mr G Hartley & Mrs P Harding');
  });

  it('at a breed club show, gives each judge their own classes', () => {
    const show = { showScope: 'single_breed', breedId: 'Beagle' };
    const classes = [
      ...classesOf(['Beagle']).map((c) => ({ ...c, breedId: null })),
      { id: 'jh', breedId: null, sex: null, classDefinition: { type: 'junior_handler', name: 'JH' } },
    ];
    const rows = [row(tate, 'breed', null, 'dog'), row(hartley, 'breed', null, 'bitch'), row(hartley, 'junior_handling', null, null)];
    expect(judgesForPublicPage(show, rows, classes).map((j) => [j.name, j.role, j.classCount])).toEqual([
      ['Miss R Tate', 'Dogs', 1],
      ['Mr G Hartley', 'Bitches, Junior Handling', 2],
    ]);
  });
});
