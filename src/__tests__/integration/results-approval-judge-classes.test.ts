/**
 * The results-approval page shows a judge the classes THEY judged — the
 * classes judgeForClass gives them (src/lib/judging/class-judge.ts), never
 * "every class carrying the breed their row names" (slice 2, 27 Nov 2026).
 *
 * Winter Spectacular's Junior Handling judge's approval is pending on live.
 * Its shape: a single-breed GSD show; Dog and Bitch classes carry no breed;
 * the Veteran and the Junior Handler class carry the breed; the breed judge's
 * rows name no breed, the Junior Handling judge's row names the breed. By row
 * breed the old page gave the breed judge EVERY class (no breed named → no
 * filter), the Junior Handling judge the Veteran as well as Junior Handling,
 * and a breed-less Junior Handling judge (the regional shape) every class.
 */
import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { judgeAssignments } from '@/server/db/schema';
import { assignmentValues } from '@/lib/judging/assignment-values';
import { testDb } from '../helpers/db';
import { loadShowFixture } from '../helpers/show-fixture';
import type { ShowFixture } from '../../../scripts/lib/export-show-fixture-core';
import {
  makeSecretaryWithOrgAndBreed,
  makeShow,
  makeJudge,
  makeShowClass,
  makeClassDef,
  makeDog,
  makeEntry,
  makeEntryClass,
  makeResult,
  makeUser,
  makeAchievement,
} from '../helpers/factories';
import { GET as resultsApprovalGET } from '@/app/api/results-approval/[token]/route';

async function pageFor(rowIds: string[]): Promise<string> {
  const token = randomUUID();
  for (const id of rowIds) {
    await testDb.update(judgeAssignments).set({ approvalToken: token, approvalStatus: 'pending' }).where(eq(judgeAssignments.id, id));
  }
  const res = await resultsApprovalGET(
    new NextRequest(`http://localhost/api/results-approval/${token}`),
    { params: Promise.resolve({ token }) },
  );
  expect(res.status).toBe(200);
  return res.text();
}

async function insertRow(values: Parameters<typeof assignmentValues>[0], legacy = false) {
  const [row] = await testDb.insert(judgeAssignments).values(assignmentValues(values, { keepLegacyColumns: legacy })).returning();
  return row!;
}

async function wsShapedShow(opts: { jhRowNamesBreed: boolean }) {
  const { org, breed } = await makeSecretaryWithOrgAndBreed();
  const show = await makeShow({ organisationId: org.id, breedId: breed.id, showScope: 'single_breed', status: 'in_progress' });
  const exhibitor = await makeUser({ role: 'exhibitor' });
  const steward = await makeUser({ role: 'steward' });
  const classes: Record<string, string> = {};
  const spec = [
    { key: 'dog', name: 'Openzz Dog Class', type: 'achievement' as const, sex: 'dog' as const, breedId: null },
    { key: 'bitch', name: 'Openzz Bitch Class', type: 'achievement' as const, sex: 'bitch' as const, breedId: null },
    { key: 'vet', name: 'Veteranzz', type: 'age' as const, sex: null, breedId: breed.id },
    { key: 'jh', name: 'Junior Handlerzz (6-11)', type: 'junior_handler' as const, sex: null, breedId: opts.jhRowNamesBreed ? breed.id : null },
  ];
  let first: string | null = null;
  for (const c of spec) {
    const def = await makeClassDef({ name: c.name, type: c.type });
    const sc = await makeShowClass({ showId: show.id, classDefinitionId: def.id, sex: c.sex, breedId: c.breedId ?? undefined });
    classes[c.key] = sc!.id;
    const dog = await makeDog({ ownerId: exhibitor.id, breedId: breed.id, registeredName: `Dog of ${c.key}` });
    first ??= dog.id;
    const entry = await makeEntry({ showId: show.id, dogId: dog.id, exhibitorId: exhibitor.id, status: 'confirmed' });
    const ec = await makeEntryClass({ entryId: entry.id, showClassId: sc!.id });
    await makeResult({ entryClassId: ec.id, placement: 1, recordedBy: steward.id });
  }
  // Best of Breed went to the dog in the dog class.
  await makeAchievement({ dogId: first!, showId: show.id, type: 'best_of_breed', date: '2030-06-01' });

  const breedJudge = await makeJudge({ name: 'Breedy Judge' });
  const jhJudge = await makeJudge({ name: 'Handler Judge' });
  const dogRow = await insertRow({ showId: show.id, judgeId: breedJudge.id, kind: 'breed', sex: 'dog' });
  const bitchRow = await insertRow({ showId: show.id, judgeId: breedJudge.id, kind: 'breed', sex: 'bitch' });
  const jhRow = await insertRow(
    { showId: show.id, judgeId: jhJudge.id, kind: 'junior_handling', breedId: opts.jhRowNamesBreed ? breed.id : null },
    opts.jhRowNamesBreed,
  );
  return { breed, dogRow, bitchRow, jhRow };
}

describe('results approval: a judge approves the classes they judged', () => {
  it('Winter Spectacular shape: the breed judge sees the breed classes and Veteran, not Junior Handling', async () => {
    const { breed, dogRow, bitchRow } = await wsShapedShow({ jhRowNamesBreed: true });
    const page = await pageFor([dogRow.id, bitchRow.id]);
    expect(page).toContain('Openzz Dog Class');
    expect(page).toContain('Openzz Bitch Class');
    expect(page).toContain('Veteranzz');
    expect(page).not.toContain('Junior Handlerzz');
    // their breed, not "All breeds"; and the breed's top awards are theirs
    expect(page).toContain(`<td class="label">Breeds</td><td>${breed.name}</td>`);
    expect(page).toContain('<span class="award-badge">');
  });

  it('Winter Spectacular shape: the Junior Handling judge (row names the breed) sees Junior Handling only, no breed awards', async () => {
    const { jhRow } = await wsShapedShow({ jhRowNamesBreed: true });
    const page = await pageFor([jhRow.id]);
    expect(page).toContain('Junior Handlerzz (6-11)');
    expect(page).not.toContain('Veteranzz');
    expect(page).not.toContain('Openzz');
    expect(page).toContain('<td class="label">Breeds</td><td>Junior Handling</td>');
    expect(page).not.toContain('<span class="award-badge">');
  });

  it('regional shape: a Junior Handling judge whose row names no breed sees Junior Handling only', async () => {
    const { jhRow } = await wsShapedShow({ jhRowNamesBreed: false });
    const page = await pageFor([jhRow.id]);
    expect(page).toContain('Junior Handlerzz (6-11)');
    expect(page).not.toContain('Openzz');
    expect(page).not.toContain('Veteranzz');
  });
});

describe('results approval on the real Winter Spectacular fixture', () => {
  it('the Junior Handling judge (XMG) is asked to approve the Junior Handler class only; the breed judge never sees it', async () => {
    const fixture = JSON.parse(
      readFileSync(path.join(__dirname, '..', 'golden', 'fixtures', 'winter-spectacular-2026.json'), 'utf8'),
    ) as ShowFixture;
    const { showId } = await loadShowFixture(testDb, fixture);
    const rows = await testDb.query.judgeAssignments.findMany({
      where: eq(judgeAssignments.showId, showId),
      with: { judge: true },
    });
    const jh = rows.filter((r) => r.kind === 'junior_handling');
    const breed = rows.filter((r) => r.kind === 'breed');
    expect(jh.map((r) => r.judge.name)).toEqual(['XMG']);

    const classHeaders = (page: string) =>
      [...page.matchAll(/<div class="class-header">([^<]*)</g)].map((m) => m[1]!.trim());
    const jhPage = await pageFor(jh.map((r) => r.id));
    const jhHeaders = classHeaders(jhPage);
    expect(jhHeaders.length).toBeGreaterThan(0);
    expect(jhHeaders.every((h) => h.includes('Junior Handler'))).toBe(true);

    const breedPage = await pageFor(breed.map((r) => r.id));
    const breedHeaders = classHeaders(breedPage);
    expect(breedHeaders.length).toBeGreaterThan(0);
    expect(breedHeaders.some((h) => h.includes('Junior Handler'))).toBe(false);
  });
});
