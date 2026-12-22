/**
 * Cuts an all-breed schedule's class list into runs, one react-pdf <Page> each.
 *
 * react-pdf fails outright ("unsupported number: -1.2e+22") once one flowing
 * <Page> holds too many rows: 301 classes drew, 302 did not (8 Dec 2026; the
 * same limit catalogue-by-class.tsx hit). Groups are packed together up to the
 * limit, so a small show stays one run and no page is wasted; a group bigger
 * than the limit (a championship show's Hounds) is cut between two breeds.
 */
export const MAX_CLASSES_PER_RUN = 200;

export interface ClassSection<C> {
  heading: string;
  classes: C[];
}

export function classRuns<C extends { breedName?: string | null }, S extends ClassSection<C>>(
  sections: readonly S[],
  max = MAX_CLASSES_PER_RUN,
): (S & { continued: boolean })[][] {
  const runs: (S & { continued: boolean })[][] = [];
  let room = 0;
  const add = (piece: S & { continued: boolean }) => {
    if (piece.classes.length > room || runs.length === 0) {
      runs.push([]);
      room = max;
    }
    runs[runs.length - 1]!.push(piece);
    room -= piece.classes.length;
  };
  for (const section of sections) {
    let rest = section.classes;
    let continued = false;
    while (rest.length > max) {
      let cut = max;
      while (cut > 1 && rest[cut]!.breedName && rest[cut]!.breedName === rest[cut - 1]!.breedName) cut--;
      if (cut === 1) cut = max;
      add({ ...section, classes: rest.slice(0, cut), continued });
      rest = rest.slice(cut);
      continued = true;
    }
    add({ ...section, classes: rest, continued });
  }
  // No breed classes yet: still one page, for the heading and any Special Awards.
  return runs.length > 0 ? runs : [[]];
}
