/**
 * The slice-2 owners of the judge-assignment redesign, pure: judgeForClass
 * (src/lib/judging/class-judge.ts), judgingSlots + slotCoverage (slots.ts)
 * and judgesForShow with its adapters (roster.ts).
 */
import { describe, it, expect } from 'vitest';
import { judgeForClass, matchClassJudges, type JudgedClass } from '@/lib/judging/class-judge';
import { judgingSlots, slotCoverage } from '@/lib/judging/slots';
import { judgesForShow, reportJudgeNames, toPanelJudges, toScheduleJudges, type RosterRow } from '@/lib/judging/roster';
import { effectiveBreedId } from '@/lib/show-class-breed';
import type { JudgeAssignmentKind } from '@/lib/judging/kinds';

const GSD = 'gsd';
const PUG = 'pug';
const CAV = 'cav';
const RUS = 'rus';

const single = { showScope: 'single_breed', breedId: GSD };
const toy = { showScope: 'group', breedId: null };

let n = 0;
type Row = RosterRow & { id: string; kind: JudgeAssignmentKind; breedId: string | null; sex: 'dog' | 'bitch' | null; showClassId: string | null };
function row(judge: string, kind: JudgeAssignmentKind, opts: Partial<Row> = {}): Row {
  n++;
  return {
    id: `row-${n}`,
    kind,
    judge: { id: `j-${judge}`, name: judge, kennelClubAffix: null },
    breedId: null,
    breed: opts.breedId ? { id: opts.breedId, name: opts.breedId.toUpperCase() } : null,
    sex: null,
    showClassId: null,
    ...opts,
  };
}
type Cls = JudgedClass & { breed?: { id: string; name: string } | null; classDefinition: { type: string; name: string } };
function cls(id: string, name: string, opts: { breedId?: string | null; sex?: 'dog' | 'bitch' | null; type?: string } = {}): Cls {
  return {
    id,
    breedId: opts.breedId ?? null,
    breed: opts.breedId ? { id: opts.breedId, name: opts.breedId.toUpperCase() } : null,
    sex: opts.sex ?? null,
    classDefinition: { type: opts.type ?? 'age', name },
  };
}

describe('effectiveBreedId', () => {
  it('a single-breed show is its breed whatever the row says', () => {
    expect(effectiveBreedId(single, { breedId: null })).toBe(GSD);
    expect(effectiveBreedId(single, { breedId: GSD })).toBe(GSD);
    expect(effectiveBreedId({ showScope: 'single_breed', breedId: null }, { breedId: GSD })).toBe(GSD);
  });
  it('a multi-breed show reads the row\'s own breed; none is none', () => {
    expect(effectiveBreedId(toy, { breedId: PUG })).toBe(PUG);
    expect(effectiveBreedId(toy, { breedId: null })).toBeNull();
  });
});

describe('judgeForClass — single-breed', () => {
  const dog = cls('c1', 'Open', { sex: 'dog' });
  const bitch = cls('c2', 'Open', { sex: 'bitch' });
  const vet = cls('c3', 'Veteran', { breedId: GSD });
  const jh = cls('c4', 'Junior Handling', { type: 'junior_handler' });
  const sac = cls('c5', 'Special Award Class - Open', { breedId: GSD, type: 'special' });

  it('dog and bitch judges judge their own sex; JH and SAC judges their own classes only', () => {
    const rows = [row('Dogman', 'breed', { sex: 'dog' }), row('Bitchwoman', 'breed', { sex: 'bitch' }), row('Junior', 'junior_handling'), row('Sac', 'special_awards_classes', { breedId: GSD })];
    const j = judgeForClass(single, rows);
    expect(j(dog)?.name).toBe('Dogman');
    expect(j(bitch)?.name).toBe('Bitchwoman');
    expect(j(jh)?.name).toBe('Junior');
    expect(j(sac)?.name).toBe('Sac');
    // two people judge the breed and neither does both sexes: the mixed Veteran is TBC
    expect(j(vet)).toBeNull();
  });

  it('a breed row that names the show\'s breed and one that names none are the same breed', () => {
    const j = judgeForClass(single, [row('A', 'breed', { breedId: GSD, sex: 'dog' })]);
    expect(j(dog)?.name).toBe('A');
  });

  it('one person doing dogs and bitches on two rows judges the mixed Veteran (the sole judge)', () => {
    const rows = [row('Both', 'breed', { sex: 'dog' }), row('Both', 'breed', { sex: 'bitch' }), row('Junior', 'junior_handling')];
    const j = judgeForClass(single, rows);
    expect(j(vet)?.name).toBe('Both');
    expect(matchClassJudges(single, rows, (r) => r.judge?.id)(vet)?.tier).toBe('sole_judge');
    // the Junior Handling judge never picks up a breed class, and vice versa
    expect(j(jh)?.name).toBe('Junior');
    expect(judgeForClass(single, [row('Both', 'breed')])(jh)).toBeNull();
  });

  it('a Junior Handling row that names the breed (Winter Spectacular) judges Junior Handling, not the breed', () => {
    const rows = [row('Breedy', 'breed', { sex: 'dog' }), row('Breedy', 'breed', { sex: 'bitch' }), row('XMG', 'junior_handling', { breedId: GSD })];
    const j = judgeForClass(single, rows);
    expect(j(cls('jh', 'Junior Handler (6-11)', { breedId: GSD, type: 'junior_handler' }))?.name).toBe('XMG');
    expect(j(vet)?.name).toBe('Breedy');
  });

  it('a referee or a panel judge judges no class', () => {
    const j = judgeForClass(single, [row('Ref', 'referee'), row('Bis', 'best_in_show')]);
    for (const c of [dog, bitch, vet, jh, sac]) expect(j(c)).toBeNull();
  });
});

describe('judgeForClass — Toydog-shaped (multi-breed)', () => {
  const pugDog = cls('pd', 'Open', { breedId: PUG, sex: 'dog' });
  const pugBitch = cls('pb', 'Open', { breedId: PUG, sex: 'bitch' });
  const cavDog = cls('cd', 'Open', { breedId: CAV, sex: 'dog' });
  const rusDog = cls('rd', 'Open', { breedId: RUS, sex: 'dog' });
  const stakes = cls('ps', 'Puppy Stakes', { type: 'special' });
  const champStakes = cls('cs', 'Champion Stakes', { type: 'special' });
  const ykc = cls('jh', 'YKC Junior Handling (6-24)', { type: 'junior_handler' });
  const rows = [
    row('Pugdog', 'breed', { breedId: PUG, sex: 'dog' }),
    row('Pugbitch', 'breed', { breedId: PUG, sex: 'bitch' }),
    row('Referee', 'referee', { breedId: PUG }),
    row('Cavalier', 'breed', { breedId: CAV }),
    row('Stakes', 'class', { showClassId: 'ps' }),
    row('Group', 'group', { breedGroup: { name: 'Toy', sortOrder: 5 } }),
    row('Wildman', 'best_in_show'),
    row('Wildman', 'best_puppy_in_show'),
    row('Wildman', 'best_veteran_in_show'),
  ];
  const j = judgeForClass(toy, rows);

  it('each breed is judged by its own judges, by sex', () => {
    expect(j(pugDog)?.name).toBe('Pugdog');
    expect(j(pugBitch)?.name).toBe('Pugbitch');
    expect(j(cavDog)?.name).toBe('Cavalier');
  });

  it('a breed with no judge is TBC — never another breed\'s judge of the same sex', () => {
    expect(j(rusDog)).toBeNull();
  });

  it('a stakes class is judged by its class judge; another stakes class with none is TBC', () => {
    expect(j(stakes)?.name).toBe('Stakes');
    expect(j(champStakes)).toBeNull();
    expect(j(ykc)).toBeNull();
  });

  it('there is no sole-judge rule on a multi-breed show: a mixed Pug class with split judges is TBC', () => {
    expect(j(cls('pv', 'Veteran', { breedId: PUG }))).toBeNull();
  });
});

describe('judgingSlots + slotCoverage', () => {
  it('single-breed: slots keep the dashboard\'s lines, and a sex with no judge is not covered by the other sex\'s judge', () => {
    const classes = [
      cls('d1', 'Puppy', { sex: 'dog' }), cls('d2', 'Open', { sex: 'dog' }),
      cls('b1', 'Puppy', { sex: 'bitch' }),
      cls('v', 'Veteran', { breedId: GSD }),
      cls('jh', 'Junior Handling', { type: 'junior_handler' }),
      cls('s', 'Special Award Class - Open', { breedId: GSD, type: 'special' }),
    ];
    const slots = judgingSlots(single, classes);
    expect(slots.map((s) => [s.label, s.sex, s.classes.length, s.need])).toEqual([
      ['Breed Classes', 'dog', 2, 'breed'],
      ['Breed Classes', 'bitch', 1, 'breed'],
      ['GSD', null, 1, 'breed'],
      ['Junior Handling', null, 1, 'junior_handling'],
      ['GSD — Special Awards Classes', null, 1, 'special_awards_classes'],
    ]);
    const onlyBitch = [row('Bitchy', 'breed', { sex: 'bitch' })];
    const cover = slotCoverage(single, onlyBitch, slots, (r) => r.judge?.id);
    expect(cover.map((c) => c.covered)).toEqual([false, true, true, false, false]);
    // the bitch judge would print on the dog classes (the sole judge), but
    // that is not an assignment: the dog slot names nobody
    expect(cover[0]!.rows).toEqual([]);
  });

  it('Toydog: a slot per breed and sex, one per stakes class; referee and panel rows never count', () => {
    const classes = [
      cls('pd', 'Open', { breedId: PUG, sex: 'dog' }), cls('pb', 'Open', { breedId: PUG, sex: 'bitch' }),
      cls('rd', 'Open', { breedId: RUS, sex: 'dog' }),
      cls('ps', 'Puppy Stakes', { type: 'special' }), cls('cs', 'Champion Stakes', { type: 'special' }),
    ];
    const slots = judgingSlots(toy, classes);
    expect(slots.map((s) => [s.label, s.sex, s.need, s.showClassId])).toEqual([
      ['PUG', 'dog', 'breed', null],
      ['PUG', 'bitch', 'breed', null],
      ['RUS', 'dog', 'breed', null],
      ['Puppy Stakes', null, 'class', 'ps'],
      ['Champion Stakes', null, 'class', 'cs'],
    ]);
    const rows = [
      row('Pugdog', 'breed', { breedId: PUG, sex: 'dog' }),
      row('Referee', 'referee', { breedId: PUG }),
      row('Stakes', 'class', { showClassId: 'ps' }),
      row('Wildman', 'best_in_show'),
    ];
    const cover = slotCoverage(toy, rows, slots, (r) => r.judge?.id);
    expect(cover.map((c) => [c.covered, c.rows.map((r) => r.judge?.name)])).toEqual([
      [true, ['Pugdog']],
      [false, []],
      [false, []],
      [true, ['Stakes']],
      [false, []],
    ]);
  });
});

describe('judgesForShow adapters', () => {
  const classes = [
    { id: 'ps', classDefinition: { type: 'special', name: 'Puppy Stakes' } },
    { id: 'jh', classDefinition: { type: 'junior_handler', name: 'YKC Junior Handling (6-24)' } },
  ];
  const rows = [
    row('Pugdog', 'breed', { breedId: PUG, sex: 'dog' }),
    row('Pugbitch', 'breed', { breedId: PUG, sex: 'bitch' }),
    row('Referee', 'referee', { breedId: PUG }),
    row('Cavalier', 'breed', { breedId: CAV, sex: 'dog' }),
    row('Cavalier', 'breed', { breedId: CAV, sex: 'bitch' }),
    row('Stakes', 'class', { showClassId: 'ps' }),
    row('Shields', 'group', { breedGroup: { name: 'Toy', sortOrder: 5 } }),
    row('Wildman', 'best_in_show'),
    row('Wildman', 'best_puppy_in_show'),
    row('Wildman', 'best_veteran_in_show'),
    row('Junior', 'junior_handling', { judge: { id: 'j-Junior', name: 'Junior', kennelClubAffix: 'Affixed' }, subjectToRkcApproval: true }),
  ];
  const roster = judgesForShow(rows, classes);

  it('one person once, every role a line', () => {
    expect(roster.judges.map((j) => [j.name, j.lines.map((l) => l.kind)])).toEqual([
      ['Cavalier', ['breed', 'breed']],
      ['Pugdog', ['breed']],
      ['Pugbitch', ['breed']],
      ['Referee', ['referee']],
      ['Junior', ['junior_handling']],
      ['Stakes', ['class']],
      ['Shields', ['group']],
      ['Wildman', ['best_in_show', 'best_puppy_in_show', 'best_veteran_in_show']],
    ]);
  });

  it('the schedule list: breed judges, then the referee and the stakes judge, then Junior Handling', () => {
    expect(toScheduleJudges(roster).map((j) => [j.displayLabel, j.breeds])).toEqual([
      ['Dogs & Bitches — Cavalier', ['CAV']],
      ['Bitches — Pugbitch', ['PUG']],
      ['Dogs — Pugdog', ['PUG']],
      ['Referee — Referee', ['PUG']],
      ['Puppy Stakes — Stakes', []],
      ['Junior Handling — Junior (Affixed) (subject to RKC approval)', []],
    ]);
  });

  it('the BIS & Group panel: the group judge with their group, and one person holding BIS, BPIS and BVIS', () => {
    expect(toPanelJudges(roster).map((p) => [p.roleShortLabel, p.displayLabel, p.groupName, p.isGroupLevel])).toEqual([
      ['Group', 'Shields', 'Toy', true],
      ['BIS', 'Wildman', null, false],
      ['BPIS', 'Wildman', null, false],
      ['BVIS', 'Wildman', null, false],
    ]);
  });

  it('results names: who judged dogs, and who judged Junior Handling', () => {
    expect(reportJudgeNames(roster)).toEqual({
      breed: ['Cavalier', 'Pugdog', 'Pugbitch', 'Referee', 'Stakes'],
      jh: ['Junior'],
    });
  });
});
