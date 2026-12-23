/**
 * The classes of a show of more than one breed, in the show's own order, each
 * with its block (group, breed, variety, stakes, handling) and its judge. ONE
 * owner: the catalogue and the schedule both ask here, so they cannot list a
 * breed in two places or under two judges.
 */
import type { ShowClassInfo } from '@/components/catalogue/catalogue-types';
import { isMultiBreedShow, showClassBlocks } from '@/lib/class-order';
import { isVarietiesShow } from '@/lib/show-scope';
import { judgeForClass, type JudgedClass, type JudgeForClassRow, type JudgingShow } from '@/lib/judging/class-judge';
import { loadClassOrderContext, loadOrderableClasses, type ClassOrderDb } from './class-order';

export interface ClassPlace {
  place: number;
  fields: Required<Pick<ShowClassInfo, 'showClassId' | 'block' | 'judge'>>;
}

/** Where each class is printed. Nothing is known (undefined) at a single-breed show, whose layout is its own. */
export async function loadClassPlaces(
  db: ClassOrderDb,
  show: JudgingShow & { id: string },
  judgeRows: readonly JudgeForClassRow[],
  /** How a judge is named: plain in the catalogue, with the affix in the schedule. */
  nameOf: (judge: { id: string; name: string }) => string,
): Promise<(cls: JudgedClass) => ClassPlace | undefined> {
  if (!isMultiBreedShow(show)) return () => undefined;
  const [rows, order] = await Promise.all([loadOrderableClasses(db, show.id), loadClassOrderContext(db, show.id)]);
  const places = new Map<string, Pick<ClassPlace, 'place'> & Pick<ClassPlace['fields'], 'block'>>();
  for (const { block, classes } of showClassBlocks(rows, order)) {
    const { key, kind, breedName } = block;
    // One breed's varieties are all in one group, and it is not judged as one.
    const groupName = isVarietiesShow(show) ? null : block.groupName;
    for (const c of classes) places.set(c.id, { place: places.size, block: { key, kind, groupName, breedName } });
  }
  const whoJudges = judgeForClass(show, judgeRows);
  return (cls) => {
    const at = places.get(cls.id);
    if (!at) return undefined;
    const judge = whoJudges(cls);
    return { place: at.place, fields: { showClassId: cls.id, block: at.block, judge: judge ? nameOf(judge) : null } };
  };
}
