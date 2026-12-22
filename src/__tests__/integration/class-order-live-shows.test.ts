/**
 * Live single-breed shows keep their class order and numbers when the class
 * order owner (lib/class-order.ts) replaced the five hand-rolled sorts.
 *
 * Seven real show exports in golden/fixtures (five RKC breed club shows, two
 * GSD regionals) are loaded as they are on live — most classes with no
 * breed_id, Veteran and the Special Award Classes carrying the show's breed —
 * then each write path that orders or numbers classes is run on them. The
 * output of every path was recorded on the commit BEFORE the owner existed
 * (golden/class-order/before-owner.json, written by this file with
 * RECORD_CLASS_ORDER=1).
 *
 * What the recording showed, and what is now held:
 *  - Auto-number already gave every RKC show its live numbers; it still does.
 *  - Resort, a drag that moves nothing, and a bulk add each RENUMBERED live
 *    shows: BAGSD's mixed Veteran went from class 1 to class 19 (resort put it
 *    last, the drag and bulk add numbered in raw sortOrder). Now every path
 *    gives the live numbers.
 *  - On the regionals, Auto-number numbered all dogs before all bitches and
 *    resort flipped Short Coat before Long — against the SV order the classes
 *    were created in. Now the live (SV) numbers are kept.
 *  - The one live number that changes: South Western's two Junior Handling
 *    classes carried numbers 23/24 (an old import); every renumber, old and
 *    new, clears them — JH carries no number (isUnnumberedClassDef).
 *  - Stored sortOrder now follows THE order (a mixed Veteran stored last moves
 *    to the top of the list, Junior Handling to the bottom) — the numbers and
 *    the list finally read the same way.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { showClasses } from '@/server/db/schema';
import { testDb } from '../helpers/db';
import { createTestCaller, type TestSessionUser } from '../helpers/context';
import { makeMembership, makeUser, makeClassDef } from '../helpers/factories';
import { loadShowFixture } from '../helpers/show-fixture';
import type { ShowFixture } from '../../../scripts/lib/export-show-fixture-core';

export const LIVE_FIXTURES = [
  'bagsd-champ-2026',
  'south-western-champ-2026',
  'north-eastern-champ-2026',
  'clyde-valley-open-2026',
  'gsd-scotland-champ-2026',
  'winter-spectacular-2026',
  'ne-regional-2026',
] as const;

export type Op = 'stored' | 'autoAssign' | 'resort' | 'reorderAsStored' | 'bulkAddSpecialBeginners';
export const OPS: Op[] = ['stored', 'autoAssign', 'resort', 'reorderAsStored', 'bulkAddSpecialBeginners'];

/** One class as the snapshot records it — by what a secretary would see, not by id. */
export type Row = { cls: string; sortOrder: number; classNumber: number | null };

function label(c: { sex: string | null; svCoatType: string | null; breedId: string | null; classDefinition: { name: string } | null }) {
  return [c.classDefinition?.name ?? '?', c.sex ?? 'mixed', c.svCoatType ?? '', c.breedId ? 'breed' : 'no-breed']
    .filter(Boolean)
    .join(' | ');
}

async function snapshot(showId: string): Promise<Row[]> {
  const rows = await testDb.query.showClasses.findMany({
    where: eq(showClasses.showId, showId),
    with: { classDefinition: { columns: { name: true } } },
  });
  return rows
    .map((r) => ({ cls: label(r), sortOrder: r.sortOrder, classNumber: r.classNumber }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.cls.localeCompare(b.cls));
}

async function runOp(fixtureName: string, op: Op): Promise<Row[]> {
  const fixture = JSON.parse(
    readFileSync(path.join(__dirname, '..', 'golden', 'fixtures', `${fixtureName}.json`), 'utf8'),
  ) as ShowFixture;
  const { showId, organisationId } = await loadShowFixture(testDb, fixture);
  const secretary = await makeUser({ role: 'secretary' });
  await makeMembership({ userId: secretary.id, organisationId });
  const caller = createTestCaller(secretary as TestSessionUser);

  if (op === 'autoAssign') await caller.secretary.autoAssignClassNumbers({ showId });
  if (op === 'resort') await caller.secretary.resortShowClasses({ showId });
  if (op === 'reorderAsStored') {
    // The order the stored sortOrder already holds — a drag that moved nothing.
    const rows = await testDb.query.showClasses.findMany({ where: eq(showClasses.showId, showId) });
    const ids = rows.sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id)).map((r) => r.id);
    await caller.secretary.reorderClasses({ showId, classIds: ids });
  }
  if (op === 'bulkAddSpecialBeginners') {
    const sb = await makeClassDef({ name: 'Special Beginners (test)', type: 'special', sortOrder: 140 });
    await caller.secretary.bulkCreateClasses({ showId, breedIds: [], classDefinitionIds: [sb.id], entryFee: 500 });
  }
  return snapshot(showId);
}

/** A new single-breed show from the wizard, with the class list live GSD clubs pick. */
export const CREATE_DEFS = [
  { name: 'Minor Puppy', type: 'age', sortOrder: 10 },
  { name: 'Puppy', type: 'age', sortOrder: 20 },
  { name: 'Junior', type: 'age', sortOrder: 30 },
  { name: 'Yearling', type: 'age', sortOrder: 40 },
  { name: 'Post Graduate', type: 'achievement', sortOrder: 90 },
  { name: 'Limit', type: 'achievement', sortOrder: 110 },
  { name: 'Open', type: 'achievement', sortOrder: 120 },
  { name: 'Special Long Coat Open', type: 'achievement', sortOrder: 125 },
  { name: 'Veteran', type: 'age', sortOrder: 900 },
  { name: 'Special Award Class - Puppy', type: 'special', sortOrder: 200 },
  { name: 'JHA Handling (6-11)', type: 'junior_handler', sortOrder: 360 },
] as const;

async function runCreate(arrangement: 'separate_sex' | 'combined_sex'): Promise<Row[]> {
  const { makeBreed, makeSecretaryWithOrg, makeVenue } = await import('../helpers/factories');
  const { user, org } = await makeSecretaryWithOrg();
  // These lists hold Special Long Coat classes, which are the German Shepherd's.
  const breed = await makeBreed({ name: 'German Shepherd Dog' });
  // Picked in a scrambled order: the server puts them in order, not the client.
  const defs = [];
  for (const d of [...CREATE_DEFS].reverse()) defs.push(await makeClassDef({ ...d }));
  const created = await createTestCaller(user as TestSessionUser).shows.create({
    name: 'Live-shaped breed club show',
    showType: 'championship',
    showScope: 'single_breed',
    organisationId: org.id,
    venueId: (await makeVenue({ organisationId: org.id })).id,
    breedId: breed.id,
    startDate: '2030-06-01',
    endDate: '2030-06-01',
    classSexArrangement: arrangement,
    classDefinitionIds: defs.map((d) => d.id),
    entryFee: 1000,
    juniorHandlerFee: 300,
  });
  return snapshot(created.id);
}

const RECORDING = path.join(__dirname, '..', 'golden', 'class-order', 'before-owner.json');
const RECORD = process.env.RECORD_CLASS_ORDER === '1';

describe.skipIf(!RECORD)('record the class order of live shows (run once, on the commit before the owner)', () => {
  it('records every path on every live show', async () => {
    const out: Record<string, Record<string, Row[]>> = {};
    for (const f of LIVE_FIXTURES) {
      out[f] = {};
      for (const op of OPS) {
        // Each op on a fresh load — cleanDb runs only between tests, so clear by hand.
        const { cleanDb } = await import('../helpers/db');
        await cleanDb();
        out[f]![op] = await runOp(f, op);
      }
    }
    for (const arrangement of ['separate_sex', 'combined_sex'] as const) {
      const { cleanDb } = await import('../helpers/db');
      await cleanDb();
      out[`create-${arrangement}`] = { create: await runCreate(arrangement) };
    }
    mkdirSync(path.dirname(RECORDING), { recursive: true });
    writeFileSync(RECORDING, JSON.stringify(out, null, 1) + '\n');
  }, 120_000);
});

export { runOp, runCreate, RECORDING };

const recording = (): Record<string, Record<string, Row[]>> =>
  RECORD ? {} : JSON.parse(readFileSync(RECORDING, 'utf8'));
const isHandling = (cls: string) => /Handl/.test(cls);
// Resort clears a Junior Handling class's breed (it always has) — key JH by name alone.
const key = (cls: string) => (isHandling(cls) ? cls.replace(/ \| (no-)?breed$/, '') : cls);
const numbersOf = (list: Row[]) => Object.fromEntries(list.map((r) => [key(r.cls), r.classNumber]));
/** The live numbers, less the numbers a Junior Handling class should never have carried. */
const liveNumbers = (list: Row[]) =>
  Object.fromEntries(list.map((r) => [key(r.cls), isHandling(r.cls) ? null : r.classNumber]));
/** Down the stored order, the numbered classes count 1, 2, 3 … — the list and the numbers agree. */
function expectNumbersFollowStoredOrder(list: Row[]) {
  const numbered = [...list].sort((a, b) => a.sortOrder - b.sortOrder).filter((r) => r.classNumber != null);
  expect(numbered.map((r) => r.classNumber)).toEqual(numbered.map((_, i) => i + 1));
}

describe.skipIf(RECORD)('live breed club shows keep their class numbers through every path', () => {
  for (const f of LIVE_FIXTURES) {
    for (const op of ['autoAssign', 'resort', 'reorderAsStored'] as const) {
      it(`${f}: ${op} gives the live numbers, in the stored order`, async () => {
        const live = recording()[f]!.stored!;
        const after = await runOp(f, op);
        expect(numbersOf(after)).toEqual(liveNumbers(live));
        expectNumbersFollowStoredOrder(after);
      });
    }

    it(`${f}: a bulk-added class takes its place; every other class keeps its order`, async () => {
      const live = recording()[f]!.stored!;
      const after = await runOp(f, 'bulkAddSpecialBeginners');
      expectNumbersFollowStoredOrder(after);
      // The classes already there run in the same order as Auto-number puts them.
      const autoAssigned = recording()[f]!.autoAssign!;
      const ranked = (list: Row[]) =>
        list.filter((r) => r.classNumber != null && !r.cls.startsWith('Special Beginners')).sort((a, b) => a.classNumber! - b.classNumber!).map((r) => r.cls);
      const wusv = f.includes('regional') || f.includes('winter');
      expect(ranked(after)).toEqual(ranked(wusv ? live : autoAssigned));
      // A Special Beginners Dog or Bitch is a mixed class: it runs first on an
      // RKC show (as the National and UK Toydog schedules run it), after the
      // SV classes on a regional.
      const sb = after.find((r) => r.cls.startsWith('Special Beginners'))!;
      expect(sb.classNumber).toBe(wusv ? after.filter((r) => r.classNumber != null).length : 1);
    });
  }

  for (const arrangement of ['separate_sex', 'combined_sex'] as const) {
    it(`a new ${arrangement} breed club show from the wizard gets the same numbers as before`, async () => {
      const before = recording()[`create-${arrangement}`]!.create!;
      const after = await runCreate(arrangement);
      expect(numbersOf(after)).toEqual(numbersOf(before));
      expectNumbersFollowStoredOrder(after);
    });
  }
});
