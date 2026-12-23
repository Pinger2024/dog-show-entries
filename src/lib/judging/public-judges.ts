/**
 * The judges on a show's web pages: each person once, what they judge, and how
 * many classes. ONE owner for the show page and the schedule page.
 *
 * The show page worked this out from the shape of the rows: it gave every class
 * of a breed to the first of its two judges, and called a Best in Show judge
 * "Breed Classes" (22 Dec 2026).
 * Pure: no db imports.
 */
import { isMultiBreedShow } from '../class-order';
import { judgeForClass, type JudgeForClassRow, type JudgedClass, type JudgingShow } from './class-judge';
import { judgesForShow, judgesWithTheirBreeds, toScheduleJudges, type RosterClass, type RosterRow } from './roster';

export interface PublicJudge {
  id: string;
  name: string;
  affix: string | null;
  role: string;
  classCount: number;
}

export function judgesForPublicPage(
  show: JudgingShow,
  rows: readonly (RosterRow & JudgeForClassRow)[],
  classes: readonly (RosterClass & JudgedClass)[],
  { mostBreeds }: { mostBreeds?: number } = {},
): PublicJudge[] {
  const roster = judgesForShow(rows, classes);
  const list = isMultiBreedShow(show)
    ? judgesWithTheirBreeds(roster, new Set(classes.map((c) => c.breedId).filter(Boolean)).size, { panel: true, mostBreeds })
    : toScheduleJudges(roster);

  const whoJudges = judgeForClass(show, rows);
  const counts = new Map<string, number>();
  for (const cls of classes) {
    const judge = whoJudges(cls);
    if (judge) counts.set(judge.id, (counts.get(judge.id) ?? 0) + 1);
  }

  const out = new Map<string, PublicJudge>();
  for (const j of list) {
    const person = roster.judges.find((p) => p.name === j.name)!;
    const role = j.role ?? (j.breeds.length === 1 ? j.breeds[0]! : 'Breed Classes');
    const already = out.get(person.judgeId);
    if (already) already.role = [already.role, role].join(', ');
    else out.set(person.judgeId, { id: person.judgeId, name: j.name, affix: person.affix, role, classCount: counts.get(person.judgeId) ?? 0 });
  }
  return [...out.values()];
}

/** Whoever judges these classes, in running order, each once: "Miss R Tate & Mr G Hartley". */
export function judgesOfClasses<T extends JudgedClass>(classes: readonly T[], whoJudges: (cls: T) => { name: string } | null): string | undefined {
  return [...new Set(classes.map((c) => whoJudges(c)?.name).filter(Boolean))].join(' & ') || undefined;
}
