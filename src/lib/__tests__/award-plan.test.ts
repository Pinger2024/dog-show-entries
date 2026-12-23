import { describe, expect, it } from 'vitest';
import { awardsByHeading, awardWriteIns } from '../award-plan';

const breed = (breedName: string, groupName: string) => ({ id: breedName, className: 'Open', sex: null, breedName, groupName });
const variety = (className: string, groupName: string | null) => ({ id: className + groupName, className, sex: null, breedName: null, groupName });
const lines = (show: { showScope: string; judgedOnGroupSystem?: boolean }, classes: Parameters<typeof awardWriteIns>[1]) =>
  awardWriteIns({ showType: 'open', startDate: '2027-05-09', ...show }, classes).map((a) => [a.name, a.slots.map((s) => s.label)]);
const SHOW = ['Best in Show', 'Reserve Best in Show', 'Best Puppy in Show', 'Reserve Best Puppy in Show', 'Best Veteran in Show', 'Reserve Best Veteran in Show'];

describe('the lines a catalogue leaves for the groups and Best in Show', () => {
  const classes = [breed('Beagle', 'Hound'), variety('Any Variety Not Separately Classified', 'Hound'), breed('Pug', 'Toy'), breed('Boxer', 'Working')];

  it('on the group system: first to fourth in each group, and what its variety classes give', () => {
    const places = ['Group 1st', 'Group 2nd', 'Group 3rd', 'Group 4th', 'Puppy Group 1st', 'Puppy Group 2nd', 'Puppy Group 3rd', 'Puppy Group 4th'];
    expect(lines({ showScope: 'general', judgedOnGroupSystem: true }, classes)).toEqual([
      ['Hound', ['Best AVNSC', 'Best AVNSC Puppy', ...places]],
      ['Toy', places],
      ['Working', places],
      ['Best in Show', SHOW],
    ]);
  });

  it('off the group system: no group placings', () => {
    expect(lines({ showScope: 'general' }, classes)).toEqual([['Hound', ['Best AVNSC', 'Best AVNSC Puppy']], ['Best in Show', SHOW]]);
  });

  it('at a one-group show: the places after Best in Show, with it', () => {
    expect(lines({ showScope: 'group' }, [breed('Pug', 'Toy'), breed('Papillon', 'Toy')])).toEqual([
      ['Best in Show', ['Best in Show', 'Reserve Best in Show', 'Group 3rd', 'Group 4th', 'Best Puppy in Show', 'Reserve Best Puppy in Show', 'Puppy Group 3rd', 'Puppy Group 4th', 'Best Veteran in Show', 'Reserve Best Veteran in Show']],
    ]);
  });

  it('adds Veteran Groups at a championship show, and Special Beginners where a breed has the class', () => {
    const beginners = { ...breed('Beagle', 'Hound'), id: 'sb', className: 'Special Beginners' };
    const found = awardWriteIns({ showType: 'championship', showScope: 'general', judgedOnGroupSystem: true, startDate: '2027-05-09' }, [...classes, beginners]);
    const hound = found.find((a) => a.name === 'Hound')!.slots.map((s) => s.label);
    expect(hound).toEqual(expect.arrayContaining(['Veteran Group 1st', 'Veteran Group 4th', 'Special Beginner Group 1st', 'Special Beginner Group 4th']));
    expect(found.at(-1)!.slots.map((s) => s.label)).toEqual([...SHOW, 'Best Special Beginner in Show', 'Reserve Best Special Beginner in Show']);
  });

  it('nothing at a breed club, whose page is its own list', () => {
    expect(lines({ showScope: 'single_breed' }, [breed('Beagle', 'Hound')])).toEqual([]);
  });
});

it('lists what was won as Best in Show, then the groups, then the breeds, a group from first to fourth', () => {
  const won = [
    { type: 'best_of_breed', breedName: 'Pug', groupName: 'Toy' },
    { type: 'group_placement', details: { groupPlace: 2 }, breedName: 'Pug', groupName: 'Toy' },
    { type: 'group_placement', details: { groupPlace: 1 }, breedName: 'Papillon', groupName: 'Toy' },
    { type: 'best_in_show', breedName: 'Papillon', groupName: 'Toy' },
    { type: 'best_of_breed', breedName: 'Beagle', groupName: 'Hound' },
  ];
  expect(awardsByHeading(won, (a) => a).map((h) => [h.title, h.awards.map((a) => won.indexOf(a))])).toEqual([
    ['Best in Show', [3]],
    ['Toy Group', [2, 1]],
    ['Beagle', [4]],
    ['Pug', [0]],
  ]);
});
