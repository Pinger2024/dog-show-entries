/**
 * Golden judge outputs for every single-breed fixture (judge-assignment
 * redesign, slice 1: the `kind` column, 27 Nov 2026).
 *
 * Captured on the base commit BEFORE any judge code changed, so the files
 * under baseline-judges/ are what single-breed shows print and decide today.
 * After the change every value here must be byte-identical: the offer's breed
 * and classification lines, the schedule/catalogue judge list (and the
 * catalogue snapshot hash, which is the identity of a stored catalogue), the
 * judge each class resolves to (judges' book, prize cards), the coverage
 * dashboard, who gets a critique link, who may not exhibit, which judge a top
 * award is credited to, and the SV/results-sheet judge names.
 *
 * The printed documents themselves (judges' book, prize cards, schedule,
 * catalogues) are held by documents.golden.test.ts against baseline/.
 *
 * A difference fails naming the fixture; vitest prints the diff. Update only
 * after a reviewed, intended change: `npx vitest run <this file> -u`.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { asc, eq } from 'drizzle-orm';
import { testDb } from '../helpers/db';
import { loadShowFixture } from '../helpers/show-fixture';
import * as schema from '@/server/db/schema';
import { judgeOfferDetails, judgeOfferShowWith } from '@/server/services/judge-offer-email';
import { buildCatalogueSnapshot, computeSnapshotHash } from '@/server/services/catalogue-snapshot';
import { resolveJudgeForClass } from '@/lib/judge-resolution';
import { computeJudgeCoverage } from '@/server/services/judge-coverage';
import { critiqueJudgesForShow } from '@/server/services/critique-invites';
import { hasJudgingConflict } from '@/lib/judge-exhibitor-conflict';
import { deriveTopAwardJudge } from '@/server/services/derive-award-judge';
import { loadResultsSheetData } from '@/server/services/results-sheet-data';
import { loadSvResultsData } from '@/server/services/sv-results-data';
import { judgeNames } from '@/lib/sv-results';
import { aggregateJudgeAssignments, buildScheduleJudges } from '@/lib/schedule-judges';
import type { AchievementType } from '@/lib/placements';
import type { ShowFixture } from '../../../scripts/lib/export-show-fixture-core';

const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const BASELINE_DIR = path.join(__dirname, 'baseline-judges');

const files = readdirSync(FIXTURES_DIR).filter((f) => f.endsWith('.json')).sort();

const TOP_AWARDS: AchievementType[] = [
  'best_dog', 'reserve_best_dog', 'best_bitch', 'reserve_best_bitch', 'dog_cc', 'bitch_cc',
  'best_of_breed', 'best_puppy_in_breed', 'best_veteran_in_breed',
] as AchievementType[];

async function judgeOutputs(showId: string) {
  const db = testDb;
  const show = await db.query.shows.findFirst({ where: eq(schema.shows.id, showId), with: judgeOfferShowWith });
  const rows = await db.query.judgeAssignments.findMany({
    where: eq(schema.judgeAssignments.showId, showId),
    with: { judge: true, breed: true, ring: true },
  });
  const judgeIds = [...new Set(rows.map((r) => r.judgeId))].sort();
  const judgeName = (id: string | null) => rows.find((r) => r.judgeId === id)?.judge?.name ?? id;

  // Offer email + offer preview lines, one judge at a time (secretary.sendJudgeOffer).
  const offers = judgeIds.map((id) => {
    const mine = rows.filter((r) => r.judgeId === id);
    const { breedLine, classificationLine, terms } = judgeOfferDetails(show!, mine, { livesOverseas: false });
    return { judge: judgeName(id), breedLine, classificationLine, terms };
  });

  // Catalogue snapshot: the judge fields, and the hash of the whole snapshot.
  const snapshot = await buildCatalogueSnapshot(db, showId);
  const info = snapshot.showInfoBase as unknown as Record<string, unknown>;
  const catalogue = {
    snapshotHash: computeSnapshotHash(snapshot),
    judgeDisplayList: info.judgeDisplayList ?? null,
    judgeList: info.judgeList ?? null,
    judgesByBreedName: info.judgesByBreedName ?? null,
    judgeRingNumbers: info.judgeRingNumbers ?? null,
  };

  // Per class: the judge the judges' book and prize cards print.
  const classes = await db.query.showClasses.findMany({
    where: eq(schema.showClasses.showId, showId),
    with: { classDefinition: true },
    orderBy: [asc(schema.showClasses.sortOrder), asc(schema.showClasses.classNumber)],
  });
  // The raw ScheduleJudge list, built exactly as the catalogue snapshot builds
  // it (catalogue-snapshot.ts) — breeds, sex and role included, which the
  // display lists above do not show.
  const { entries: aggEntries, specialAwardsJudges } = aggregateJudgeAssignments(rows);
  const scheduleJudges = buildScheduleJudges(aggEntries.values(), specialAwardsJudges, {
    hasJuniorHandlerClasses: classes.some((sc) => sc.classDefinition?.type === 'junior_handler'),
    juniorClassBreedIds: new Set(
      classes.filter((sc) => sc.breedId && sc.classDefinition?.type === 'junior_handler').map((sc) => sc.breedId!),
    ),
    breedClassBreedIds: new Set(
      classes.filter((sc) => sc.breedId && sc.classDefinition?.type !== 'junior_handler').map((sc) => sc.breedId!),
    ),
  });

  const judgeForClass = resolveJudgeForClass(rows);
  const classJudges = classes.map((sc) => {
    const j = judgeForClass(sc);
    return `${sc.classNumber ?? '-'} ${sc.classDefinition?.name ?? '?'} ${sc.sex ?? 'mixed'} => ${j?.name ?? 'TBC'}`;
  });

  const coverage = await computeJudgeCoverage(db, showId);
  const critique = (await critiqueJudgesForShow(db, showId)).map((j) => j.name).sort();
  const conflicts = judgeIds.map((id) => ({ judge: judgeName(id), conflict: hasJudgingConflict(rows, judgeName(id)) }));
  const awards: Record<string, string | null> = {};
  for (const t of TOP_AWARDS) {
    const id = await deriveTopAwardJudge(db, showId, t);
    awards[t] = id ? String(judgeName(id)) : null;
  }
  const sheet = await loadResultsSheetData(db, showId);
  const sv = await loadSvResultsData(db, showId);

  return {
    offers,
    catalogue,
    scheduleJudges,
    classJudges,
    coverage: {
      coveredCount: coverage.coveredCount,
      totalCount: coverage.totalCount,
      allCovered: coverage.allCovered,
      items: coverage.coverage.map((c) => ({
        label: c.label, sex: c.sex, isSpecialAwards: c.isSpecialAwards, classCount: c.classCount,
        judges: c.judges.map((j) => j.judgeName),
      })),
    },
    critique,
    conflicts,
    awards,
    resultsSheet: sheet ? { judges: sheet.judges, jhJudges: sheet.jhJudges } : null,
    svResults: sv ? judgeNames(sv.reportInput.judges) : null,
  };
}

describe('golden: single-breed judge outputs are unchanged', () => {
  it('finds the fixtures', () => {
    expect(files.length).toBeGreaterThanOrEqual(13);
  });

  it.each(files)('%s', async (file) => {
    const fixture = JSON.parse(readFileSync(path.join(FIXTURES_DIR, file), 'utf8')) as ShowFixture;
    const { showId, slug } = await loadShowFixture(testDb, fixture);
    const out = await judgeOutputs(showId);
    await expect(JSON.stringify(out, null, 2) + '\n').toMatchFileSnapshot(path.join(BASELINE_DIR, `${slug}.json`));
  }, 60_000);
});
