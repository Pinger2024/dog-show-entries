import { expect, it } from 'vitest';
import type { JudgesBookClass } from '@/app/api/judges-book/[showId]/route';
import { buildAllBreedBookPages } from '../judges-book-pages';

const cls = (className: string, breedName: string | null, entries = 1) =>
  ({ classLabel: '', className, breedName, exhibits: Array.from({ length: entries }, () => ({ catalogueNumber: '1', dogName: 'A', absent: false })) }) as unknown as JudgesBookClass;

it('goes breed by breed, each with its own sign-off, then the groups and Best in Show; an empty class has no page', () => {
  const pages = buildAllBreedBookPages(
    [cls('Puppy', 'Beagle'), cls('Open', 'Beagle'), cls('Veteran', 'Beagle', 0), cls('Puppy', 'Pug', 0), cls('Open', 'Whippet'), cls('AV Open', null)],
    [
      { kind: 'breed', name: 'Beagle', title: 'Beagle', awards: ['Best of Breed'] },
      { kind: 'breed', name: 'Pug', title: 'Pug', awards: ['Best of Breed'] },
      { kind: 'breed', name: 'Whippet', title: 'Whippet', awards: [] },
      { kind: 'group', name: 'Hound', title: 'Hound Group', awards: ['Group 1st'] },
      { kind: 'show', name: 'Best in Show', title: 'Best in Show', awards: ['Best in Show'] },
    ],
  );
  expect(pages.map((p) => (p.kind === 'class' ? `${p.class.breedName ?? 'any'} ${p.class.className}` : `sign ${p.title}`))).toEqual([
    'Beagle Puppy', 'Beagle Open', 'sign Beagle', 'Whippet Open', 'any AV Open', 'sign Hound Group', 'sign Best in Show',
  ]);
});
