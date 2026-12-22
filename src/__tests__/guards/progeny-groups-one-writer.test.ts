import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findFiles } from '../helpers/static-scan';

// GUARD (16 Dec 2026, British Sieger - Progeny Groups found by the
// organisers, never booked):
//  1. Every path that CREATES an entry stores the Progeny Group tickbox
//     through progenyGroupConsentToStore (lib/progeny-groups.ts). CLAUDE.md:
//     entry creation paths drift - a new insert that skips it would silently
//     store "unticked" for a dog whose owner ticked, or "ticked" on an RKC show.
//  2. Only services/progeny-groups.ts CHANGES the tickbox afterwards, and
//     only it writes show_progeny_groups (the confirmed groups).
// If this fails, call progenyGroupConsentToStore / setProgenyGroupConsent /
// confirmProgenyGroup / removeProgenyGroup instead.

const SRC = path.join(__dirname, '..', '..');
const OWNER = path.join('server', 'services', 'progeny-groups.ts');
const MIGRATIONS = path.join('server', 'db', 'startup-migrations.ts');
/** Where the columns and table are declared (not written). */
const SCHEMA_DIR = path.join('server', 'db', 'schema') + path.sep;

const ENTRY_INSERT = /\.insert\(\s*(?:schema\.)?entries\s*\)/g;
const CONSENT_OWNER_CALL = /progenyGroupConsentToStore\(/g;

/** Files that insert entries without calling the owner once per insert. */
export function entryInsertsWithoutConsent(files: Array<{ file: string; text: string }>): string[] {
  const hits: string[] = [];
  for (const { file, text } of files) {
    const inserts = (text.match(ENTRY_INSERT) ?? []).length;
    if (inserts === 0) continue;
    const calls = (text.match(CONSENT_OWNER_CALL) ?? []).length;
    if (calls < inserts) hits.push(`${path.relative(SRC, file)}: ${inserts} entry insert(s), ${calls} progenyGroupConsentToStore call(s)`);
  }
  return hits;
}

const FORBIDDEN: Array<{ label: string; re: RegExp }> = [
  // An update of entries that sets the tickbox (multi-line .set({...})).
  {
    label: 'update(entries).set({ progenyGroupConsent })',
    re: /\.update\(\s*(?:schema\.)?entries\s*\)\s*\.set\(\s*\{[^}]*progenyGroupConsent/,
  },
  { label: 'progeny_group_consent in raw SQL', re: /progeny_group_consent/ },
  { label: 'insert(showProgenyGroups)', re: /\.insert\(\s*(?:schema\.)?showProgenyGroups\s*\)/ },
  { label: 'update(showProgenyGroups)', re: /\.update\(\s*(?:schema\.)?showProgenyGroups\s*\)/ },
  { label: 'delete(showProgenyGroups)', re: /\.delete\(\s*(?:schema\.)?showProgenyGroups\s*\)/ },
  { label: 'show_progeny_groups written in raw SQL', re: /(insert\s+into|update|delete\s+from)\s+show_progeny_groups/i },
];

/** Second writers of the tickbox / the confirmed groups outside the owner. */
export function findSecondWriters(files: Array<{ file: string; text: string }>): string[] {
  const hits: string[] = [];
  for (const { file, text } of files) {
    if (file.endsWith(OWNER) || file.endsWith(MIGRATIONS) || file.includes(SCHEMA_DIR)) continue;
    for (const { label, re } of FORBIDDEN) {
      const m = re.exec(text);
      if (m) {
        const line = text.slice(0, m.index).split('\n').length;
        hits.push(`${path.relative(SRC, file)}:${line}  ${label}`);
      }
    }
  }
  return hits;
}

function sourceFiles(): Array<{ file: string; text: string }> {
  return findFiles('src', ['.ts', '.tsx'])
    .filter((f) => !f.includes(`${path.sep}__tests__${path.sep}`) && !/\.test\.(ts|tsx)$/.test(f))
    .map((file) => ({ file, text: readFileSync(file, 'utf8') }));
}

describe('Progeny Groups: one owner for the tickbox and the confirmed groups', () => {
  it('every entry insert stores the tickbox through progenyGroupConsentToStore', () => {
    const files = sourceFiles();
    // The known creation paths are found at all (a scanner that finds
    // nothing proves nothing).
    const inserting = files.filter((f) => (f.text.match(ENTRY_INSERT) ?? []).length > 0).map((f) => path.relative(SRC, f.file));
    expect(inserting).toEqual(
      expect.arrayContaining([
        path.join('server', 'trpc', 'routers', 'orders.ts'),
        path.join('server', 'trpc', 'routers', 'secretary.ts'),
        path.join('server', 'trpc', 'routers', 'entries.ts'),
        path.join('server', 'services', 'test-data-generator.ts'),
      ]),
    );
    expect(entryInsertsWithoutConsent(files)).toEqual([]);
  });

  it('nothing outside services/progeny-groups.ts changes the tickbox or writes show_progeny_groups', () => {
    expect(findSecondWriters(sourceFiles())).toEqual([]);
  });

  it('the scanners themselves catch each pattern, and spare the owner', () => {
    expect(entryInsertsWithoutConsent([{ file: path.join(SRC, 'x.ts'), text: 'await db.insert(entries).values({ showId })' }])).not.toEqual([]);
    expect(
      entryInsertsWithoutConsent([
        { file: path.join(SRC, 'x.ts'), text: 'db.insert(schema.entries).values({ progenyGroupConsent: progenyGroupConsentToStore(c, t) })' },
      ]),
    ).toEqual([]);
    const bad = [
      'await db.update(entries).set({\n  progenyGroupConsent: true,\n})',
      "sql`UPDATE entries SET progeny_group_consent = true`",
      'await tx.insert(showProgenyGroups).values(x)',
      'await db.update(showProgenyGroups).set({})',
      'await db.delete(showProgenyGroups).where(x)',
      'sql`DELETE FROM show_progeny_groups`',
    ];
    for (const text of bad) {
      expect(findSecondWriters([{ file: path.join(SRC, 'x.ts'), text }]), text).not.toEqual([]);
      expect(findSecondWriters([{ file: path.join(SRC, OWNER), text }]), text).toEqual([]);
    }
    // An ordinary entries update that doesn't touch the tickbox is fine.
    expect(findSecondWriters([{ file: path.join(SRC, 'x.ts'), text: 'db.update(entries).set({ status: "withdrawn" })' }])).toEqual([]);
  });
});
