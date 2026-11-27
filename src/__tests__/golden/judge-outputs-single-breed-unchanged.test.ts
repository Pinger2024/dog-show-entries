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
 *
 * KIND_CORRECTIONS below names, value by value, the only differences the kind
 * column makes: places where a reader used to GUESS a row's role from its
 * shape and guessed wrong. Each one is checked both ways — the baseline still
 * holds the old value and the code now gives the new one — and the rest of
 * the fixture must still be byte-identical. Nothing else may move.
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

type JudgeOutputs = Awaited<ReturnType<typeof judgeOutputs>>;

/** One value the kind column corrects: where it lives, what the baseline
 *  printed, what the code prints now, and why. */
interface KindCorrection {
  what: string;
  why: string;
  get: (o: JudgeOutputs) => unknown;
  set: (o: JudgeOutputs, v: unknown) => void;
  before: unknown;
  after: unknown;
}

// Winter Spectacular's Junior Handling judge (fixture judge "XMG") is saved
// WITH the show's breed and no sex — the same shape as a both-sexes breed
// judge. The backfill reads the show's classes and makes the row
// junior_handling; every reader that guessed from the shape had them as a
// German Shepherd Dog breed judge. These are those guesses, corrected.
// TO CONFIRM with Michael/Mandy: the offer line, the critique link and the
// "may not exhibit" rule change for this judge.
const XMG = (o: JudgeOutputs) => o.offers.find((x) => x.judge === 'XMG')!;
const XMG_CONFLICT = (o: JudgeOutputs) => o.conflicts.find((x) => x.judge === 'XMG')!;
const JH_CLASS = (o: JudgeOutputs) => o.classJudges.findIndex((l) => l.startsWith('- Junior Handler (6-11) mixed'));

const KIND_CORRECTIONS: Record<string, KindCorrection[]> = {
  'winter-spectacular-2026': [
    {
      what: "XMG's offer classification line",
      why: 'the offer read a breed-set, sex-null row as a both-sexes breed judge',
      get: (o) => XMG(o).classificationLine,
      set: (o, v) => { XMG(o).classificationLine = v as string; },
      before: 'German Shepherd Dog Dogs & Bitches classes',
      after: 'Junior Handling',
    },
    {
      what: 'the judge of the Junior Handler class (judges\' book, prize cards)',
      why: 'judge-resolution only knew "no breed AND no sex" as the Junior Handling judge, so the class was TBC',
      get: (o) => o.classJudges[JH_CLASS(o)],
      set: (o, v) => { o.classJudges[JH_CLASS(o)] = v as string; },
      before: '- Junior Handler (6-11) mixed => TBC',
      after: '- Junior Handler (6-11) mixed => XMG',
    },
    {
      what: 'who is sent a critique link',
      why: 'a Junior Handling judge writes no breed critique; the shape test sent XMG one',
      get: (o) => o.critique,
      set: (o, v) => { o.critique = v as string[]; },
      before: ['XMG', 'Yzzo Hrygkrjbm'],
      after: ['Yzzo Hrygkrjbm'],
    },
    {
      what: 'whether XMG may not exhibit',
      why: 'a Junior Handling judge may exhibit (Amanda 2026-06-01); the shape test barred XMG',
      get: (o) => XMG_CONFLICT(o).conflict,
      set: (o, v) => { XMG_CONFLICT(o).conflict = v as boolean; },
      before: true,
      after: false,
    },
    {
      what: 'the results sheet judge lists',
      why: 'XMG was listed as a breed judge, not under Junior Handling',
      get: (o) => o.resultsSheet,
      set: (o, v) => { o.resultsSheet = v as JudgeOutputs['resultsSheet']; },
      before: { judges: ['Yzzo Hrygkrjbm', 'XMG'], jhJudges: [] },
      after: { judges: ['Yzzo Hrygkrjbm'], jhJudges: ['XMG'] },
    },
    {
      what: 'the SV results judge names',
      why: 'as the results sheet',
      get: (o) => o.svResults,
      set: (o, v) => { o.svResults = v as JudgeOutputs['svResults']; },
      before: { breed: ['Yzzo Hrygkrjbm', 'XMG'], jh: [] },
      after: { breed: ['Yzzo Hrygkrjbm'], jh: ['XMG'] },
    },
  ],
};

describe('golden: single-breed judge outputs are unchanged', () => {
  it('finds the fixtures', () => {
    expect(files.length).toBeGreaterThanOrEqual(13);
  });

  it.each(files)('%s', async (file) => {
    const fixture = JSON.parse(readFileSync(path.join(FIXTURES_DIR, file), 'utf8')) as ShowFixture;
    const { showId, slug } = await loadShowFixture(testDb, fixture);
    const out = await judgeOutputs(showId);
    const baselineFile = path.join(BASELINE_DIR, `${slug}.json`);
    // Each named correction: the code gives the new value, the baseline still
    // holds the old one; put the old one back so everything else is compared.
    for (const c of KIND_CORRECTIONS[slug] ?? []) {
      expect(c.get(out), `${slug}: ${c.what} — ${c.why}`).toEqual(c.after);
      const baseline = JSON.parse(readFileSync(baselineFile, 'utf8')) as JudgeOutputs;
      expect(c.get(baseline), `${slug} baseline: ${c.what}`).toEqual(c.before);
      c.set(out, c.before);
    }
    await expect(JSON.stringify(out, null, 2) + '\n').toMatchFileSnapshot(baselineFile);
  }, 60_000);
});
