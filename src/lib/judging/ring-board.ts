/**
 * The ring plan: which ring each class is in, and who judges there
 * (slice 2, 27 Nov 2026). A class is in the ring of the assignment row that
 * puts its judge on it — judgeForClass, the one matcher — never "the ring of
 * whichever row last named the class's breed". The old copies (the ring-board
 * route and generateRingBoardPdf) keyed rings by the row's breed, so on a
 * single-breed show every class fell back to `ringByBreed.get(null)`, the
 * ring of the last breed-less row, and the print pipeline's copy never placed
 * a breed-less class at all.
 *
 * Pure: the route and the print pipeline both call it.
 */
import { judgeForClass, type JudgeForClassRow, type JudgedClass, type JudgingShow } from './class-judge';
import type { RingBoardRing } from '@/components/ring-board/ring-board';

export interface RingBoardClass extends JudgedClass {
  sex?: string | null;
  breed?: { name: string } | null;
  classDefinition?: { type?: string | null; name?: string | null } | null;
}

export function ringBoardRings<C extends RingBoardClass>(
  show: JudgingShow,
  rings: readonly { number: number }[],
  rows: readonly JudgeForClassRow[],
  classes: readonly C[],
  labelOf: (cls: C) => string,
  entryCountOf: (cls: C) => number,
): RingBoardRing[] {
  const whoJudges = judgeForClass(show, rows);
  type Ring = { judges: string[]; breeds: Map<string, RingBoardRing['breeds'][number]> };
  const byNumber = new Map<number, Ring>();
  const ringOf = (n: number) => {
    if (!byNumber.has(n)) byNumber.set(n, { judges: [], breeds: new Map() });
    return byNumber.get(n)!;
  };
  for (const r of rings) ringOf(r.number);

  for (const cls of classes) {
    const judge = whoJudges(cls);
    if (judge?.ring == null) continue;
    const ring = ringOf(judge.ring);
    if (!ring.judges.includes(judge.name)) ring.judges.push(judge.name);
    const breedKey = cls.breed?.name ?? '__unspecified__';
    if (!ring.breeds.has(breedKey)) {
      ring.breeds.set(breedKey, { breedName: cls.breed?.name ?? null, classes: [], totalEntries: 0 });
    }
    const group = ring.breeds.get(breedKey)!;
    const entryCount = entryCountOf(cls);
    group.classes.push({
      classLabel: labelOf(cls),
      className: cls.classDefinition?.name ?? 'Unknown',
      sex: cls.sex ?? null,
      entryCount,
    });
    group.totalEntries += entryCount;
  }

  // A ring with no classes yet still names whoever is on it.
  for (const row of rows) {
    const n = row.ring?.number;
    const name = row.judge?.name;
    if (n == null || !name) continue;
    const ring = ringOf(n);
    if (ring.breeds.size === 0 && !ring.judges.includes(name)) ring.judges.push(name);
  }

  return [...byNumber.entries()]
    .sort(([a], [b]) => a - b)
    .map(([ringNumber, ring]) => ({
      ringNumber,
      judgeName: ring.judges.length > 0 ? ring.judges.join(' & ') : null,
      breeds: [...ring.breeds.values()],
    }));
}
