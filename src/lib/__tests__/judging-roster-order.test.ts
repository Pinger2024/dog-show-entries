/**
 * The judge list comes out the same however the database hands the rows over.
 *
 * The queries have no ORDER BY, so rows arrive in whatever order they sit on
 * disk, and any edit moves one. Found 22 Dec 2026: a results sheet could swap
 * its judges round by itself after a contract was updated.
 */
import { describe, expect, it } from 'vitest';
import { judgesForShow, reportJudgeNames, toPanelJudges, toScheduleJudges, type RosterRow } from '../judging/roster';

const row = (id: string, kind: string, name: string, more: Partial<RosterRow> = {}): RosterRow => ({
  id, kind, judge: { id: 'j-' + name, name, kennelClubAffix: null }, ...more,
});
const breed = (name: string) => ({ breed: { id: 'b-' + name, name } });
const rows: RosterRow[] = [
  row('1', 'breed', 'Zoe Dogs', { ...breed('Pug'), sex: 'dog' }),
  row('2', 'breed', 'Amy Bitches', { ...breed('Pug'), sex: 'bitch' }),
  row('3', 'breed', 'Cal Both', breed('Maltese')),
  row('4', 'breed', 'Cal Both', breed('Affenpinscher')),
  row('5', 'referee', 'Rea Referee', breed('Pug')),
  row('6', 'special_awards_classes', 'Sue Second'),
  row('7', 'special_awards_classes', 'Sam First'),
  row('8', 'junior_handling', 'Cal Both'),
  row('9', 'junior_handling', 'Amy Bitches'),
  row('10', 'class', 'Stu Stakes', { showClassId: 'stakes' }),
  row('11', 'best_in_show', 'Wildman'),
  row('12', 'group', 'Gail Group', { breedGroup: { name: 'Toy', sortOrder: 5 } }),
  row('13', 'group', 'Hugh Hound', { breedGroup: { name: 'Hound', sortOrder: 2 } }),
];
const classes = [
  { id: 'stakes', classDefinition: { type: 'special', name: 'Puppy Stakes' } },
  { id: 'jh', classDefinition: { type: 'junior_handler', name: 'JHA 6-11' } },
];
const all = (r: RosterRow[]) => {
  const roster = judgesForShow(r, classes);
  return { schedule: toScheduleJudges(roster), panel: toPanelJudges(roster), report: reportJudgeNames(roster) };
};

describe('judgesForShow puts the rows in order itself', () => {
  it('prints the same lists whichever way round the rows arrive', () => {
    const expected = all(rows);
    expect(all([...rows].reverse())).toEqual(expected);
    // Every rotation: any one row can be the one an edit has moved.
    for (let i = 1; i < rows.length; i++) expect(all([...rows.slice(i), ...rows.slice(0, i)])).toEqual(expected);
  });

  it('results sheet: breed by breed A to Z, the dog judge before the bitch judge, then referee and stakes', () => {
    expect(all([...rows].reverse()).report).toEqual({
      breed: ['Cal Both', 'Zoe Dogs', 'Amy Bitches', 'Rea Referee', 'Stu Stakes'],
      jh: ['Amy Bitches', 'Cal Both'],
    });
  });

  it('panel: groups in group order, then the show awards', () => {
    expect(all([...rows].reverse()).panel.map((p) => p.displayLabel)).toEqual(['Hugh Hound', 'Gail Group', 'Wildman']);
  });
});
