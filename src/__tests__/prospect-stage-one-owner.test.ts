import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { PROJECT_ROOT, findFiles } from './helpers/static-scan';

/**
 * "Where does a club to contact stand" (not contacted / contacted / replied /
 * interested / not now / not interested / on Remi / do not contact) has ONE
 * owner: prospectStage() in src/lib/prospect-stage.ts. It is never a column and
 * never re-derived in SQL or in a component. Every other file imports the
 * stage names, labels or the function from there.
 *
 * This scan fails if any other file under src/:
 *  - spells a stage-only name as a string literal ('not_contacted', 'contacted',
 *    'replied', 'on_remi'),
 *  - decides on the direction of a log entry ('in' / 'out') or compares an
 *    outcome (that is how a stage is derived), or
 *  - compares log dates by hand ("which entry is the latest" is latestLogEntry()),
 *  - puts the do-not-contact flag and the organisation link on one line
 *    (the first two rules of the stage).
 * Tests, the Drizzle schema and the startup migration (column and enum
 * definitions, not decisions) are exempt.
 */
const OWNER = 'src/lib/prospect-stage.ts';
const EXEMPT = [
  OWNER,
  'src/server/db/schema/',
  'src/server/db/startup-migrations.ts',
  'src/__tests__/',
];

const RULES: Array<{ name: string; pattern: RegExp }> = [
  { name: 'a stage-only name as a literal', pattern: /['"`](not_contacted|contacted|replied|on_remi)['"`]/ },
  { name: 'a decision on the direction of a log entry', pattern: /\bdirection\s*[!=]==?\s*['"`](in|out)['"`]/ },
  { name: 'a comparison on an outcome', pattern: /\boutcome\s*[!=]==?\s*['"`](interested|not_now|not_interested)['"`]/ },
  { name: 'a hand-rolled "latest log entry" comparison (use latestLogEntry)', pattern: /\bhappenedOn\s*(>|<|>=|<=|===|!==)\s*[a-zA-Z_.]/ },
  { name: 'the do-not-contact flag and the organisation link together', pattern: /(doNotContact.*organisationId|organisationId.*doNotContact|do_not_contact.*organisation_id|organisation_id.*do_not_contact)/ },
];

function offenders() {
  const found: string[] = [];
  const files = findFiles('src', ['.ts', '.tsx']);
  for (const filePath of files) {
    const rel = path.relative(PROJECT_ROOT, filePath);
    if (EXEMPT.some((e) => rel === e || rel.startsWith(e))) continue;
    const lines = fs.readFileSync(filePath, 'utf-8').split('\n');
    lines.forEach((line, i) => {
      for (const rule of RULES) {
        if (rule.pattern.test(line)) found.push(`${rel}:${i + 1} ${rule.name}: ${line.trim()}`);
      }
    });
  }
  return found;
}

describe('prospect stage: one owner', () => {
  it('the owner module exists and exports prospectStage', () => {
    const src = fs.readFileSync(path.resolve(PROJECT_ROOT, OWNER), 'utf-8');
    expect(src).toMatch(/export function prospectStage\(/);
  });

  it('no other file derives a stage (use prospectStage from lib/prospect-stage.ts)', () => {
    expect(offenders()).toEqual([]);
  });
});
