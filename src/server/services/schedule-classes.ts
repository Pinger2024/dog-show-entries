/**
 * What a printed schedule says about its classes and, at a show of more than
 * one breed, who judges each breed. ONE owner: the schedule page and the print
 * pipeline each used to build this list for themselves.
 */
import type { ScheduleClass, ScheduleJudge } from '@/components/schedule/shared/types';
import type { showClasses as showClassesTable } from '@/server/db/schema';
import { buildClassLabelMap } from '@/lib/class-labels';
import { isMultiBreedShow } from '@/lib/class-order';
import type { JudgeForClassRow, JudgingShow } from '@/lib/judging/class-judge';
import { judgeDisplayName } from '@/lib/judging/display-name';
import { breedJudgeNames, judgesForShow, judgesWithTheirBreeds, type RosterRow } from '@/lib/judging/roster';
import type { ClassOrderDb } from './class-order';
import { loadClassPlaces } from './show-class-blocks';

type ScheduleClassRow = typeof showClassesTable.$inferSelect & {
  classDefinition?: { name: string; type: string; description: string | null } | null;
  breed?: { name: string; group?: { name: string } | null } | null;
};

export async function buildScheduleClasses(
  db: ClassOrderDb,
  show: JudgingShow & { id: string; showType: string | null; showRuleset?: 'rkc' | 'wusv' | null },
  rows: readonly ScheduleClassRow[],
  judgeRows: readonly (JudgeForClassRow & RosterRow)[],
  showBreeds: readonly { breedId: string; ccOffered: boolean }[],
): Promise<{
  classes: ScheduleClass[];
  /** Each breed's judge, for a breed whose classes name nobody of their own. */
  breedJudges: Record<string, string>;
  /** The list of judges at a show of more than one breed; null at a breed's own show. */
  judges: ScheduleJudge[] | null;
}> {
  const multiBreed = isMultiBreedShow(show);
  const roster = judgesForShow(judgeRows, rows);
  const people = new Map(roster.judges.map((j) => [j.judgeId, j]));
  const placeOf = await loadClassPlaces(db, show, judgeRows, (judge) => judgeDisplayName(people.get(judge.id) ?? judge));
  const labels = buildClassLabelMap([...rows], show.showRuleset);
  const ccOffered = new Set(showBreeds.filter((b) => b.ccOffered).map((b) => b.breedId));

  const classes = rows
    .toSorted((a, b) => (placeOf(a)?.place ?? 0) - (placeOf(b)?.place ?? 0))
    .map((sc): ScheduleClass => ({
      classNumber: sc.classNumber,
      classLabel: labels.get(sc.id) ?? '',
      className: sc.classDefinition?.name ?? 'Unknown Class',
      classDescription: sc.classDefinition?.description ?? null,
      sex: sc.sex,
      breedName: sc.breed?.name ?? null,
      classType: sc.classDefinition?.type ?? null,
      svCoatType: sc.svCoatType ?? null,
      breedGroupName: sc.breed?.group?.name ?? sc.classGroup ?? null,
      classGroup: sc.classGroup,
      entryFee: sc.entryFee ?? null,
      ccOffered: sc.breedId ? ccOffered.has(sc.breedId) : false,
      ...placeOf(sc)?.fields,
    }));
  return {
    classes,
    breedJudges: multiBreed ? breedJudgeNames(roster, true, judgeDisplayName) : {},
    judges: multiBreed ? judgesWithTheirBreeds(roster, new Set(rows.map((c) => c.breedId).filter(Boolean)).size) : null,
  };
}
