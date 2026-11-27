import { describe, it, expect } from 'vitest';
import { pickSvCoverJudges } from '@/lib/schedule-judges';
import { judgesForShow, toScheduleJudges, type RosterRow } from '@/lib/judging/roster';
import type { JudgeAssignmentKind } from '@/lib/judging/kinds';

// Slice 2 (27 Nov 2026): the schedule/catalogue judge list is the roster's
// toScheduleJudges adapter (src/lib/judging/roster.ts), which replaced
// aggregateJudgeAssignments + buildScheduleJudges. These cases were written
// for the old builder; they now hold the adapter, with each judge's rows said
// by kind rather than by an aggregate's shape flags.

function row(name: string, kind: JudgeAssignmentKind, opts: Partial<RosterRow> & { affix?: string | null } = {}): RosterRow {
  return {
    kind,
    judge: { id: `id-${name}`, name, kennelClubAffix: opts.affix ?? null },
    breed: null,
    sex: null,
    ...opts,
  };
}
const JH_CLASSES = [{ id: 'jh', classDefinition: { type: 'junior_handler', name: 'Junior Handling' } }];
const schedule = (rows: RosterRow[], classes = JH_CLASSES) => toScheduleJudges(judgesForShow(rows, classes));

describe('toScheduleJudges', () => {
  it('puts breed judges before Junior Handling judges even when the JH judge was inserted first', () => {
    // Mo Lakin (JH judge) inserted BEFORE Daniel Hanswillemenke (Dogs &
    // Bitches) — mirrors the Midlands Region GSD Group data that produced
    // the 2026-09-04 cover-page bug.
    const judges = schedule([
      row('Mo Lakin', 'junior_handling'),
      row('Daniel Hanswillemenke', 'breed', { sex: 'dog' }),
      row('Daniel Hanswillemenke', 'breed', { sex: 'bitch' }),
    ]);
    expect(judges.map((j) => j.displayLabel)).toEqual([
      'Dogs & Bitches — Daniel Hanswillemenke',
      'Junior Handling — Mo Lakin',
    ]);
  });

  it('sorts alphabetically by name within each tier', () => {
    const judges = schedule([
      row('Zara JH', 'junior_handling'),
      row('Alan JH', 'junior_handling'),
      row('Zoe Breed', 'breed', { sex: 'dog' }),
      row('Amy Breed', 'breed', { sex: 'bitch' }),
    ]);
    expect(judges.map((j) => j.name)).toEqual(['Amy Breed', 'Zoe Breed', 'Alan JH', 'Zara JH']);
  });

  // Running order (Mandy 2026-07-28; again 3 Nov 2026 for Winter
  // Spectacular): the breed judge first, then Special Awards, then Junior
  // Handling — Special Awards used to land after the Junior Handling judge.
  it('lists breed judges, then Special Awards, then Junior Handling', () => {
    const judges = schedule([
      row('Jo JH', 'junior_handling'),
      row('Bea Breed', 'breed', { sex: 'dog' }),
      row('Bea Breed', 'breed', { sex: 'bitch' }),
      row('Sam SAC', 'special_awards_classes'),
    ]);
    expect(judges.map((j) => j.displayLabel)).toEqual([
      'Dogs & Bitches — Bea Breed',
      'Special Awards Classes — Sam SAC',
      'Junior Handling — Jo JH',
    ]);
  });

  it('appends an "also does JH" entry after Special Awards Classes for a judge who judges both breed and JH', () => {
    const judges = schedule([
      row('Pat Both', 'breed', { sex: 'dog' }),
      row('Pat Both', 'breed', { sex: 'bitch' }),
      row('Pat Both', 'junior_handling'),
      row('Sam SAC', 'special_awards_classes'),
    ]);
    expect(judges.map((j) => j.displayLabel)).toEqual([
      'Dogs & Bitches — Pat Both',
      'Special Awards Classes — Sam SAC',
      'Junior Handling — Pat Both',
    ]);
  });

  it('a both-sexes breed judge is never read as Junior Handling, with or without JH classes', () => {
    for (const classes of [[], JH_CLASSES]) {
      const judges = schedule([row('Solo Judge', 'breed')], classes);
      expect(judges).toHaveLength(1);
      expect(judges[0].role).toBeUndefined();
      expect(judges[0].displayLabel).toBe('Solo Judge');
    }
  });
});

describe('pickSvCoverJudges', () => {
  it('picks the single breed judge name only, stripping the role prefix, when the JH judge label comes first', () => {
    const labels = ['Junior Handling — Mo Lakin', 'Dogs & Bitches — Daniel Hanswillemenke'];
    expect(pickSvCoverJudges(labels)).toEqual(['Daniel Hanswillemenke']);
  });

  it('keeps the "(subject to RKC approval)" suffix when stripping the role prefix', () => {
    const labels = ['Dogs & Bitches — Daniel Hanswillemenke (subject to RKC approval)'];
    expect(pickSvCoverJudges(labels)).toEqual(['Daniel Hanswillemenke (subject to RKC approval)']);
  });

  it('prints one label per line, with role prefixes, when there are two breed judges', () => {
    const labels = ['Dogs — Alan Dogs', 'Bitches — Bea Bitches', 'Junior Handling — Jo JH'];
    expect(pickSvCoverJudges(labels)).toEqual(['Dogs — Alan Dogs', 'Bitches — Bea Bitches']);
  });

  it('returns Judge TBC when only a Junior Handling (and/or SAC) label is present', () => {
    expect(pickSvCoverJudges(['Junior Handling — Mo Lakin'])).toEqual(['Judge TBC']);
    expect(
      pickSvCoverJudges(['Junior Handling — Mo Lakin', 'Special Awards Classes — Sam SAC']),
    ).toEqual(['Judge TBC']);
  });

  it('returns Judge TBC for an empty list', () => {
    expect(pickSvCoverJudges([])).toEqual(['Judge TBC']);
  });
});

describe('judge naming — one owner', () => {
  it('prints the affix after the name, then the RKC approval note', () => {
    const judges = schedule([
      row('Sami Baggstrom', 'breed', { sex: 'dog', affix: 'Sensen Mann', subjectToRkcApproval: true }),
      row('Sami Baggstrom', 'breed', { sex: 'bitch', affix: 'Sensen Mann' }),
      // Lynne's Junior Handling row also names the breed — she is still the
      // Junior Handling judge, and comes after the breed judge (Winter
      // Spectacular, Mandy 3 Nov 2026).
      row('Lynne Harvey', 'junior_handling', { affix: 'Muscava', breed: { id: 'gsd', name: 'German Shepherd Dog' } }),
      row('Sam SAC', 'special_awards_classes', { affix: 'Sacaffix' }),
    ]);
    expect(judges.map((j) => j.displayLabel)).toEqual([
      'Dogs & Bitches — Sami Baggstrom (Sensen Mann) (subject to RKC approval)',
      'Special Awards Classes — Sam SAC (Sacaffix)',
      'Junior Handling — Lynne Harvey (Muscava)',
    ]);
    expect(judges.map((j) => j.affix)).toEqual(['Sensen Mann', 'Sacaffix', 'Muscava']);
  });
});
