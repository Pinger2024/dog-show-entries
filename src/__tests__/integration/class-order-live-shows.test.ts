/**
 * Live single-breed shows keep their class order and numbers when the class
 * order owner (lib/class-order.ts) replaced the five hand-rolled sorts.
 *
 * The six real show exports in golden/fixtures (four RKC breed club shows,
 * two GSD regionals) are loaded as they are on live, then each write path
 * that orders or numbers classes is run on them. The output of every path was
 * recorded on the commit BEFORE the owner existed (golden/class-order/
 * before-owner.json, written by this file with RECORD_CLASS_ORDER=1). This test
 * holds the new output to that recording, except for the changes listed in
 * EXPECTED_CHANGES — each one a deliberate fix, named class by class.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { showClasses } from '@/server/db/schema';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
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
  const caller = createTestCaller(secretary);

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
  const { makeSecretaryWithOrgAndBreed, makeVenue } = await import('../helpers/factories');
  const { user, org, breed } = await makeSecretaryWithOrgAndBreed();
  // Picked in a scrambled order: the server puts them in order, not the client.
  const defs = [];
  for (const d of [...CREATE_DEFS].reverse()) defs.push(await makeClassDef({ ...d }));
  const created = await createTestCaller(user).shows.create({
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

describe.skipIf(RECORD)('placeholder until the owner lands', () => {
  it('has a recording', () => {
    expect(JSON.parse(readFileSync(RECORDING, 'utf8'))).toBeTruthy();
  });
});
