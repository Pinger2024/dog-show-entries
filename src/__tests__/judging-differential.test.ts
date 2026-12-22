/**
 * Differential: the slice-2 owners against the readers they replaced
 * (helpers/legacy-judge-oracle.ts, verbatim copies), over a generated matrix
 * of single-breed shapes — every row shape a single-breed show can hold
 * (breed rows with or without the show's breed, by sex or both; Junior
 * Handling and Special Awards rows with or without the breed), one to three
 * rows, one person or several, against the class shapes live shows carry.
 *
 * Where old and new agree nothing is said. Where they differ, the difference
 * must be one of the named corrections below, each of which is a place the
 * old code put the wrong judge on a class (or the wrong role on a schedule);
 * anything else fails, naming the input.
 *
 * The 13 real fixtures are held byte-for-byte by
 * golden/judge-outputs-single-breed-unchanged.test.ts; this covers the shapes
 * those shows do not happen to have.
 */
import { describe, it, expect } from 'vitest';
import { judgeForClass } from '@/lib/judging/class-judge';
import { judgingSlots, slotCoverage } from '@/lib/judging/slots';
import { judgesForShow, toScheduleJudges } from '@/lib/judging/roster';
import type { JudgeAssignmentKind } from '@/lib/judging/kinds';
import {
  legacyCoverage,
  legacyResolveJudgeForClass,
  legacyScheduleJudges,
  type LegacyCoverageClass,
} from './helpers/legacy-judge-oracle';

const GSD = 'b-gsd';
const show = { showScope: 'single_breed', breedId: GSD };

type Shape = { kind: JudgeAssignmentKind; breedId: string | null; sex: 'dog' | 'bitch' | null };
const SHAPES: Shape[] = [
  ...[null, GSD].flatMap((breedId) =>
    ([null, 'dog', 'bitch'] as const).map((sex) => ({ kind: 'breed' as const, breedId, sex }))),
  { kind: 'junior_handling', breedId: null, sex: null },
  { kind: 'junior_handling', breedId: GSD, sex: null },
  { kind: 'special_awards_classes', breedId: null, sex: null },
  { kind: 'special_awards_classes', breedId: GSD, sex: null },
];

type TestClass = LegacyCoverageClass & { id: string; classDefinition: { type: string; name: string } };
const mk = (id: string, name: string, type: string, breedId: string | null, sex: 'dog' | 'bitch' | null): TestClass => ({
  id, breedId, sex, breed: breedId ? { name: 'German Shepherd Dog' } : null, classDefinition: { type, name },
});
const C = {
  dog: mk('dog', 'Open', 'achievement', null, 'dog'),
  bitch: mk('bitch', 'Open', 'achievement', null, 'bitch'),
  dogB: mk('dogB', 'Puppy', 'age', GSD, 'dog'),
  bitchB: mk('bitchB', 'Puppy', 'age', GSD, 'bitch'),
  vet: mk('vet', 'Veteran', 'age', GSD, null),
  jh: mk('jh', 'Handling (6-11)', 'junior_handler', null, null),
  jhB: mk('jhB', 'Junior Handler (6-11)', 'junior_handler', GSD, null),
  sac: mk('sac', 'Special Award Class - Open', 'special', GSD, null),
  sacN: mk('sacN', 'Special Award Class - Junior', 'special', null, null),
};
/** Class lists as live single-breed shows carry them. */
const SHOWS: Record<string, TestClass[]> = {
  'breed club (Veteran carries the breed)': [C.dog, C.bitch, C.vet, C.jh, C.sac],
  'Winter Spectacular (JH carries the breed)': [C.dog, C.bitch, C.jhB],
  'South Western (some classes carry the breed)': [C.dog, C.bitch, C.dogB, C.bitchB, C.jh, C.sac],
  'regional (no SAC, no Veteran)': [C.dog, C.bitch, C.jh, C.sacN],
};

function combos<T>(items: T[], max: number): T[][] {
  const out: T[][] = [];
  const walk = (start: number, acc: T[]) => {
    if (acc.length > 0) out.push([...acc]);
    if (acc.length === max) return;
    for (let i = start; i < items.length; i++) walk(i + 1, [...acc, items[i]!]);
  };
  walk(0, []);
  return out;
}

type Row = Shape & { id: string; judgeId: string; judge: { id: string; name: string; kennelClubAffix: null }; breed: { id: string; name: string } | null };
function rowSets(): Array<{ label: string; rows: Row[] }> {
  const sets: Array<{ label: string; rows: Row[] }> = [];
  for (const picked of combos(SHAPES, 3)) {
    for (const people of ['one person', 'one person per row'] as const) {
      const rows = picked.map((s, i) => {
        const who = people === 'one person' ? 'A' : String.fromCharCode(65 + i);
        return {
          ...s,
          id: `r${i}`,
          judgeId: `j${who}`,
          judge: { id: `j${who}`, name: who, kennelClubAffix: null },
          breed: s.breedId ? { id: s.breedId, name: 'German Shepherd Dog' } : null,
        };
      });
      sets.push({ label: `${people}: ${picked.map((s) => `${s.kind}/${s.breedId ? 'GSD' : '-'}/${s.sex ?? 'both'}`).join(' + ')}`, rows });
    }
  }
  return sets;
}

/** May `name` judge `cls` on this single-breed show? The ground truth the
 *  corrections are checked against. */
function mayJudge(rows: Row[], name: string, cls: TestClass): boolean {
  const mine = rows.filter((r) => r.judge.name === name);
  if (cls.classDefinition.type === 'junior_handler') return mine.some((r) => r.kind === 'junior_handling');
  if (cls.classDefinition.name.startsWith('Special Award Class')) return mine.some((r) => r.kind === 'special_awards_classes');
  const breedRows = rows.filter((r) => r.kind === 'breed');
  const soleJudge = new Set(breedRows.map((r) => r.judge.name)).size === 1 && breedRows[0]?.judge.name === name;
  return mine.some((r) => r.kind === 'breed' && (r.sex === null || r.sex === cls.sex)) || soleJudge;
}
const hasExactSex = (rows: Row[], name: string, cls: TestClass) =>
  cls.sex !== null && rows.some((r) => r.judge.name === name && r.kind === 'breed' && r.sex === cls.sex);

const SETS = rowSets();

describe('differential: judgeForClass against the old resolveJudgeForClass', () => {
  it('differs only where the old resolver put the wrong judge on a class', () => {
    const counts: Record<string, number> = { same: 0 };
    const unexplained: string[] = [];
    for (const { label, rows } of SETS) {
      const oldJ = legacyResolveJudgeForClass(rows);
      const newJ = judgeForClass(show, rows);
      for (const cls of Object.values(C)) {
        const o = oldJ(cls)?.name ?? null;
        const n = newJ(cls)?.name ?? null;
        if (o === n) { counts.same!++; continue; }
        const why =
          // the old resolver named someone who does not judge this class
          // (another sex's judge, the first breed judge of all, a judge of
          // another kind) — now TBC, or the right person
          o !== null && !mayJudge(rows, o, cls) && (n === null || mayJudge(rows, n, cls)) ? 'old named a judge who does not judge this class'
          // the old resolver missed the class (a JH row that names the breed)
          : o === null && n !== null && mayJudge(rows, n, cls) ? 'old left the class TBC'
          // both may judge it; the new one judges exactly this sex
          : o !== null && n !== null && mayJudge(rows, o, cls) && hasExactSex(rows, n, cls) && !hasExactSex(rows, o, cls)
            ? 'new prefers the judge of this sex over a both-sexes judge'
          // two people hold the same role (two both-sexes rows, or two dog
          // rows): either may print; the old fallback took the first row, the
          // new rule the last, as every other tier always has
          : o !== null && n !== null && mayJudge(rows, o, cls) && mayJudge(rows, n, cls) &&
            hasExactSex(rows, n, cls) === hasExactSex(rows, o, cls)
            ? 'two people hold the same role'
          : null;
        if (why) counts[why] = (counts[why] ?? 0) + 1;
        else unexplained.push(`${label} | class ${cls.id}: old ${o} → new ${n}`);
      }
    }
    expect(unexplained).toEqual([]);
    expect(counts.same).toBeGreaterThan(0);
    console.info('judgeForClass differential:', counts);
  });
});

describe('differential: toScheduleJudges against the old aggregate + buildScheduleJudges', () => {
  it('byte-identical except where the old roll-up guessed Junior Handling from the shape', () => {
    let same = 0;
    let corrected = 0;
    const unexplained: string[] = [];
    for (const [showLabel, classes] of Object.entries(SHOWS)) {
      const hasJhClasses = classes.some((c) => c.classDefinition.type === 'junior_handler');
      for (const { label, rows } of SETS) {
        const before = JSON.stringify(legacyScheduleJudges(rows, classes));
        const after = JSON.stringify(toScheduleJudges(judgesForShow(rows, classes)));
        if (before === after) { same++; continue; }
        // The old roll-up decided "Junior Handling only" from the shape: no
        // sexed row and a no-sex row at a show with JH classes (a both-sexes
        // breed judge read as JH), or every breed the judge's rows name is on
        // JH classes only (at Winter Spectacular, where the JH classes carry
        // the breed, a breed judge whose row names it — or a judge doing dogs
        // whose JH row names it — lost their breed role). The new one reads
        // the kind. Every difference must be a judge on whom the two verdicts
        // disagree; anything else would be a change to what prints.
        const jhClassBreeds = new Set(classes.filter((c) => c.breedId && c.classDefinition.type === 'junior_handler').map((c) => c.breedId));
        const breedClassBreeds = new Set(classes.filter((c) => c.breedId && c.classDefinition.type !== 'junior_handler').map((c) => c.breedId));
        const people = [...new Set(rows.map((r) => r.judge.name))];
        const guessed = people.some((p) => {
          const mine = rows.filter((r) => r.judge.name === p && r.kind !== 'special_awards_classes');
          if (mine.length === 0) return false;
          const breedIds = new Set(mine.map((r) => r.breedId).filter(Boolean));
          const oldOnlyJhBreeds = breedIds.size > 0 && [...breedIds].every((b) => jhClassBreeds.has(b) && !breedClassBreeds.has(b));
          const oldNullSexInJhShow = hasJhClasses && mine.some((r) => r.sex === null) && !mine.some((r) => r.sex !== null);
          const oldJhOnly = oldOnlyJhBreeds || oldNullSexInJhShow;
          const newJhOnly = mine.every((r) => r.kind === 'junior_handling');
          return oldJhOnly !== newJhOnly;
        });
        if (guessed) corrected++;
        else unexplained.push(`${showLabel} | ${label}\n  before ${before}\n  after  ${after}`);
      }
    }
    expect(unexplained).toEqual([]);
    expect(same).toBeGreaterThan(0);
    console.info('toScheduleJudges differential:', { same, corrected });
  });
});

describe('differential: coverage against the old computeJudgeCoverage matching', () => {
  it('same lines; judges differ only where the old catch-all crossed kinds', () => {
    let same = 0;
    let corrected = 0;
    const unexplained: string[] = [];
    for (const [showLabel, classes] of Object.entries(SHOWS)) {
      const slots = judgingSlots(show, classes);
      for (const { label, rows } of SETS) {
        const before = legacyCoverage('single_breed', classes, rows);
        const cover = slotCoverage(show, rows, slots, (r) => r.judgeId);
        const after = slots.map((s, i) => ({
          label: s.label, sex: s.sex, classCount: s.classes.length, isSpecialAwards: s.isSpecialAwards,
          covered: cover[i]!.covered, judges: [...new Set(cover[i]!.rows.map((r) => r.judge.name))],
        }));
        const shape = (xs: Array<{ label: string; sex: string | null; classCount: number; isSpecialAwards: boolean }>) =>
          JSON.stringify(xs.map((x) => [x.label, x.sex, x.classCount, x.isSpecialAwards]));
        // The lines themselves never change on these shows.
        expect(shape(after), `${showLabel} | ${label}`).toBe(shape(before));
        const b = JSON.stringify(before.map((x) => [x.covered, x.judges.map((j) => j.judgeName)]));
        const a = JSON.stringify(after.map((x) => [x.covered, x.judges]));
        if (a === b) { same++; continue; }
        // Explained: every line that moved now names exactly who judges its
        // classes in the judges' book (judgeForClass), where the old matching
        // counted a Junior Handling row on a breed line, a breed row on the
        // Junior Handling line, or missed a judge the book prints.
        const book = judgeForClass(show, rows);
        const ok = after.every((x, i) => {
          if (JSON.stringify([x.covered, x.judges]) === JSON.stringify([before[i]!.covered, before[i]!.judges.map((j) => j.judgeName)])) return true;
          const printed = new Set(slots[i]!.classes.map((c) => book(c)?.name ?? null));
          if (!x.covered) {
            // uncovered now: the book prints TBC, or only the other sex's
            // sole judge (the fallback that is not an assignment)
            return [...printed].every((p) => p === null || !rows.some((r) => r.judge.name === p && r.kind === 'breed' && (r.sex === null || r.sex === slots[i]!.sex)));
          }
          return [...printed].every((p) => p !== null && x.judges.includes(p));
        });
        if (ok) corrected++;
        else unexplained.push(`${showLabel} | ${label}\n  before ${b}\n  after  ${a}`);
      }
    }
    expect(unexplained).toEqual([]);
    expect(same).toBeGreaterThan(0);
    console.info('coverage differential:', { same, corrected });
  });
});
