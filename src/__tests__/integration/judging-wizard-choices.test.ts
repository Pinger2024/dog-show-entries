/**
 * The Add Judge wizard's boxes come from wizardChoices
 * (src/lib/judging/wizard-choices.ts, slice 2, 27 Nov 2026).
 *
 * 1. Every single-breed golden fixture: the boxes, which are taken, and
 *    which a coverage "Add" pre-ticks are EXACTLY what the old in-component
 *    builder gave (legacy-judge-oracle.ts, verbatim) — single-breed shows
 *    look as they did. The one difference allowed is the one the dashboard
 *    now says out loud: a Junior Handling line's "Add" pre-ticks Junior
 *    Handling (it pre-ticked a breed box, or nothing).
 * 2. A Toydog-shaped show: a referee box for each breed judged by sex and a
 *    box per stakes class, behind "More roles".
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { judgeAssignments, showClasses, shows } from '@/server/db/schema';
import { wizardChoices, wizardTakenBy, isPrefilledChoice } from '@/lib/judging/wizard-choices';
import { isMultiBreedShow } from '@/lib/class-order';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import { loadShowFixture } from '../helpers/show-fixture';
import type { ShowFixture } from '../../../scripts/lib/export-show-fixture-core';
import { legacyWizardBoxes } from '../helpers/legacy-judge-oracle';
import { makeToydogShapedShow } from '../fixtures/multibreed-show';

const FIXTURES_DIR = path.join(__dirname, '..', 'golden', 'fixtures');
const files = readdirSync(FIXTURES_DIR).filter((f) => f.endsWith('.json')).sort();

async function load(showId: string) {
  const show = (await testDb.query.shows.findFirst({ where: eq(shows.id, showId) }))!;
  const classes = await testDb.query.showClasses.findMany({
    where: eq(showClasses.showId, showId),
    with: { breed: true, classDefinition: true },
  });
  const rows = await testDb.query.judgeAssignments.findMany({
    where: eq(judgeAssignments.showId, showId),
    with: { judge: true },
  });
  return { show, classes, rows };
}

function newBoxes(
  show: Parameters<typeof wizardChoices>[0],
  classes: Parameters<typeof wizardChoices>[1],
  rows: Parameters<typeof wizardTakenBy>[0],
  prefill: Parameters<typeof isPrefilledChoice>[2],
) {
  const taken = wizardTakenBy(rows);
  return wizardChoices(show, classes).map((c) => ({
    kind: c.kind,
    breedId: c.breedId,
    breedName: c.breedName,
    sex: c.sex,
    isJuniorHandling: c.isJuniorHandling,
    isSpecialAwardsClasses: c.isSpecialAwardsClasses,
    selected: isPrefilledChoice(c, taken, prefill),
    alreadyAssigned: taken.get(c.key),
    more: c.more,
    label: c.label,
  }));
}

describe('Add Judge wizard boxes: single-breed shows are unchanged', () => {
  it.each(files)('%s', async (file) => {
    const fixture = JSON.parse(readFileSync(path.join(FIXTURES_DIR, file), 'utf8')) as ShowFixture;
    const { showId } = await loadShowFixture(testDb, fixture);
    const { show, classes, rows } = await load(showId);
    expect(isMultiBreedShow(show)).toBe(false);

    // Every prefill the dashboard can send for a breed or SAC line, plus none.
    const prefills: { breedId?: string | null; sex?: string | null; specialAwards?: boolean }[] = [
      {},
      { specialAwards: true },
      ...[...new Set(classes.map((c) => `${c.breed?.id ?? ''}|${c.sex ?? ''}`))].map((k) => {
        const [b, s] = k.split('|');
        return { breedId: b || null, sex: s || null };
      }),
    ];
    // With today's rows, and with nobody assigned yet.
    for (const existing of [rows, []]) {
      for (const prefill of prefills) {
        const legacy = legacyWizardBoxes(classes, existing, prefill);
        const now = newBoxes(show, classes, existing, { ...prefill, need: prefill.specialAwards ? 'special_awards_classes' : 'breed' });
        expect(now.map(({ more, label, ...rest }) => {
          expect(more).toBe(false);
          expect(label).toBeNull();
          return rest;
        })).toEqual(legacy);
      }
    }
  });
});

describe('Add Judge wizard boxes: a multi-breed show', () => {
  it('Toydog shape: breed boxes first; a referee per breed judged by sex and a box per stakes class under More roles', async () => {
    const fx = await makeToydogShapedShow();
    const { show, classes } = await load(fx.show.id);
    const choices = wizardChoices(show, classes);
    const first = choices.filter((c) => !c.more).map((c) => `${c.label ?? c.breedName}${c.sex ? ` ${c.sex}` : ''}`);
    const more = choices.filter((c) => c.more).map((c) => c.label);
    for (const breed of ['Cavalier King Charles Spaniel', 'Pomeranian', 'Pug', 'Russian Toy']) {
      expect(first).toContain(`${breed} dog`);
      expect(first).toContain(`${breed} bitch`);
      expect(more).toContain(`${breed} — Referee`);
    }
    expect(first).toContain('Junior Handling');
    expect(more).toEqual(expect.arrayContaining(['Puppy Stakes', 'Champion Stakes']));
    // No "All Breeds" box: a breed-less class is a class judge's.
    expect(choices.some((c) => c.kind === 'breed' && c.breedId === null)).toBe(false);

    // The stakes line's "Add" pre-ticks that stakes box only.
    const puppyStakes = fx.stakes.find((c) => c.className === 'Puppy Stakes')!;
    const ticked = choices.filter((c) => isPrefilledChoice(c, new Map(), { need: 'class', showClassId: puppyStakes.id }));
    expect(ticked.map((c) => c.label)).toEqual(['Puppy Stakes']);
  });

  it('the wizard saves a referee and a stakes judge; the boxes then show as taken; a class from another show is refused', async () => {
    const fx = await makeToydogShapedShow();
    const caller = createTestCaller(fx.secretary);
    const pug = fx.breeds['Pug']!.breed.id;
    const puppyStakes = fx.stakes.find((c) => c.className === 'Puppy Stakes')!;
    await caller.secretary.addAndAssignJudge({
      showId: fx.show.id,
      name: 'Rea Referee',
      contactEmail: 'rea@test.local',
      assignments: [
        { kind: 'referee', breedId: pug, sex: null },
        { kind: 'class', breedId: null, sex: null, showClassId: puppyStakes.id },
      ],
    });
    const rows = await testDb.query.judgeAssignments.findMany({ where: eq(judgeAssignments.showId, fx.show.id), with: { judge: true } });
    expect(rows.map((r) => [r.kind, r.breedId, r.showClassId]).sort()).toEqual(
      [['class', null, puppyStakes.id], ['referee', pug, null]].sort(),
    );

    const { show, classes } = await load(fx.show.id);
    const taken = wizardTakenBy(rows);
    const held = wizardChoices(show, classes).filter((c) => taken.has(c.key)).map((c) => c.label);
    expect(held.sort()).toEqual(['Pug — Referee', 'Puppy Stakes']);

    const other = await makeToydogShapedShow();
    await expect(caller.secretary.addAndAssignJudge({
      showId: fx.show.id,
      name: 'Stray Judge',
      contactEmail: 'stray@test.local',
      assignments: [{ kind: 'class', breedId: null, sex: null, showClassId: other.stakes[0]!.id }],
    })).rejects.toThrow(/not on this show/);
  });
});
