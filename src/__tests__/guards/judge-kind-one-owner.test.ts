import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findFiles, PROJECT_ROOT } from '../helpers/static-scan';

// GUARD (27 Nov 2026, judge-assignment redesign slice 1): what a judge
// assignment IS — breed judge, Junior Handling, Special Awards Classes, a
// group or Best in Show panel role — is the row's `kind`, written by ONE
// builder (src/lib/judging/assignment-values.ts) and read through the
// predicates in src/lib/judging/kinds.ts.
//
// Before the kind existed every reader guessed it from the row's shape: "no
// breed AND no sex" meant Junior Handling (a both-sexes breed judge saved
// with no breed has that shape too), `isSpecialAwardsClassesJudge` meant SAC,
// a `judgeRoleId` meant a panel judge. Winter Spectacular's Junior Handling
// judge, saved WITH the breed, was a breed judge to the offer, the critique
// list, the may-not-exhibit rule and the results sheet, and the judges' book
// printed their class as TBC. And the add-judge wizard sent Junior Handling
// and a both-sexes breed judge as the same {breedId: null, sex: null}, so the
// second was dropped as a duplicate.
//
// Repro: golden/judge-outputs-single-breed-unchanged.test.ts (KIND_CORRECTIONS)
// and integration/judge-kind-migration.test.ts.

/** Source with comments removed and whitespace collapsed, so a test written
 *  across several lines is caught and prose about the old rule is not. */
function code(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    .replace(/\s+/g, ' ');
}

const rel = (f: string) => path.relative(PROJECT_ROOT, f).split(path.sep).join('/');

function sourceFiles(dirs: string[]): string[] {
  return dirs.flatMap((d) => findFiles(d, ['.ts', '.tsx']));
}

const OWNER_DIR = 'src/lib/judging/';

// A reader that still decides a row's role from its shape. Each entry is
// removed as its slice moves it onto the kind; a NEW one anywhere fails.
//
// NOT caught by these patterns, and left on purpose until slice 2's roll-up
// (judgesForShow) replaces them, because moving them changes what schedules
// and catalogues print: the per-JUDGE Junior Handling inference from
// aggregated rows — hasNullSexAssignment / hasJhAssignment / juniorClassBreedIds
// in lib/schedule-judges.ts buildScheduleJudges, the schedule route and
// pdf-generation copies, and onlyJh / hasNullSex in the public show page
// (show-preview.tsx) — and the prize-card overprint's "breed=null AND
// sex!=null" filter. A green run here does not mean none are left.
const SLICE_2_READERS: Record<string, string> = {
  // The BIS & Group panel indexes its own rows by (group, role) — slice 2
  // gives it kinds and drops judge_roles.
  'src/components/judges/group-judges-panel.tsx': 'panel rows by judgeRole',
};

// Reads the legacy flag on purpose: a browser still on the pre-kind bundle
// posts it, and it is turned into a kind at the door.
const LEGACY_INPUT: Record<string, string> = {
  'src/server/trpc/routers/secretary.ts': 'addAndAssignJudge: the old bundle posts isSpecialAwardsClassesJudge',
};

const ROLE_SHAPE_TESTS: Array<{ name: string; re: RegExp }> = [
  // no breed AND no sex = Junior Handling (either order; breed, breedId or breed?.name)
  { name: 'no-breed-no-sex', re: /!\s*[\w$.?]+\.breed(Id)?(\?\.name)?\s*&&\s*!\s*[\w$.?]+\.sex\b/ },
  { name: 'no-sex-no-breed', re: /!\s*[\w$.?]+\.sex\s*&&\s*!\s*[\w$.?]+\.breed(Id)?\b/ },
  { name: 'breedId-null-and-sex-null', re: /[\w$.?]+\.breedId\s*===?\s*null\s*&&\s*[\w$.?]+\.sex\s*===?\s*null/ },
  { name: 'sex-null-and-breedId-null', re: /[\w$.?]+\.sex\s*===?\s*null\s*&&\s*[\w$.?]+\.breedId\s*===?\s*null/ },
  { name: 'the old shape helpers', re: /\b(isJhShape|isJuniorHandlingOnlyAssignment)\b/ },
  // the SAC flag, read
  { name: 'isSpecialAwardsClassesJudge read', re: /\.isSpecialAwardsClassesJudge\b/ },
  // a judge role (or its id) as the panel test
  { name: 'judgeRole truthiness', re: /(!\s*[\w$.?]+\.judgeRole(Id)?\b|\bif\s*\(\s*[\w$.?]+\.judgeRole(Id)?\s*\)|[\w$.?]+\.judgeRole(Id)?\s*(&&|\|\|)|[\w$.?]+\.judgeRole(Id)?\s*[!=]==?\s*null)/ },
];

describe('a judge assignment says what it is: one owner for the kind', () => {
  it('no reader outside src/lib/judging decides Junior Handling, SAC or panel from the row\'s shape', () => {
    const hits: string[] = [];
    for (const f of sourceFiles(['src'])) {
      const r = rel(f);
      if (r.includes('/__tests__/') || r.startsWith(OWNER_DIR) || r.startsWith('src/server/db/schema/')) continue;
      if (SLICE_2_READERS[r]) continue;
      const c = code(readFileSync(f, 'utf8'));
      for (const { name, re } of ROLE_SHAPE_TESTS) {
        if (name === 'isSpecialAwardsClassesJudge read' && LEGACY_INPUT[r]) continue;
        const m = c.match(re);
        if (m) hits.push(`${r}: ${name} — "${m[0]}"`);
      }
    }
    expect(hits, 'read the row\'s kind through src/lib/judging/kinds.ts').toEqual([]);
  });

  it('the allowlists only name files that still need them', () => {
    for (const r of Object.keys(SLICE_2_READERS)) {
      const c = code(readFileSync(path.join(PROJECT_ROOT, r), 'utf8'));
      expect(ROLE_SHAPE_TESTS.some(({ re }) => re.test(c)), `${r} no longer needs its slice-2 entry`).toBe(true);
    }
    for (const r of Object.keys(LEGACY_INPUT)) {
      const c = code(readFileSync(path.join(PROJECT_ROOT, r), 'utf8'));
      expect(/\.isSpecialAwardsClassesJudge\b/.test(c), `${r} no longer needs its legacy-input entry`).toBe(true);
    }
  });

  it('every judge_assignments insert is built by assignmentValues (src, tests, scripts)', () => {
    const hits: string[] = [];
    for (const f of sourceFiles(['src', 'scripts'])) {
      const r = rel(f);
      const c = code(readFileSync(f, 'utf8'));
      const re = /\.insert\(\s*(?:[\w$]+\.)?judgeAssignments\s*\)\s*\.values\(\s*(\[?\s*[\w$]*)/g;
      for (const m of c.matchAll(re)) {
        const arg = m[1].replace(/\s+/g, '');
        if (/^\[?assignmentValues(OrBadRequest)?$/.test(arg)) continue;
        // A variable: the file must build it with the owner.
        if (/^[\w$]+$/.test(arg) && /\bassignmentValues(OrBadRequest)?\(/.test(c)) continue;
        hits.push(`${r}: .values(${arg || m[1]}…`);
      }
      // Every .insert(judgeAssignments) must be followed by .values( — catch a
      // shape the regex above cannot read.
      const inserts = c.match(/\.insert\(\s*(?:[\w$]+\.)?judgeAssignments\s*\)/g)?.length ?? 0;
      const read = [...c.matchAll(re)].length;
      if (inserts !== read) hits.push(`${r}: ${inserts - read} insert(s) this guard cannot read`);
    }
    expect(hits, 'build judge_assignments rows with assignmentValues (src/lib/judging/assignment-values.ts)').toEqual([]);
  });

  it('raw SQL inserts into judge_assignments only where a row is copied whole', () => {
    const allowed = new Set([
      // the backfill's SPLIT twin: a copy of a row the CHECK has accepted
      'src/server/db/startup-migrations.ts',
      // seeds LEGACY rows (no kind) on purpose, to test the backfill
      'src/__tests__/integration/judge-kind-migration.test.ts',
    ]);
    const hits = sourceFiles(['src', 'scripts'])
      .filter((f) => /INSERT\s+INTO\s+judge_assignments\b/i.test(code(readFileSync(f, 'utf8'))))
      .map(rel)
      .filter((r) => !allowed.has(r));
    expect(hits).toEqual([]);
  });
});
