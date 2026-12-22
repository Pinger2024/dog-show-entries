/**
 * A breed club for a breed that is not the German Shepherd. Every show on Remi
 * had been one, so other clubs were offered Special Long Coat classes, German
 * Shepherd class sets and Long Coat awards, and their results were headed "Any
 * Breed" (audit, 2 Dec 2026).
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { showClasses, venues } from '@/server/db/schema';
import { bestAwardsPickerOptions } from '@/lib/best-awards';
import { classNameAllowedAtShow, classNotAllowedReason } from '@/lib/class-allowed';
import { getRelevantTemplates } from '@/lib/class-templates';
import { classBreedHeading } from '@/lib/show-class-breed';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import { findFiles } from '../helpers/static-scan';
import { makeBreed, makeClassDef, makeSecretaryWithOrg, makeShow, makeShowClass } from '../helpers/factories';

const GSD = 'German Shepherd Dog';
const LONG = 'Special Long Coat Open';

describe('what a breed club is offered', () => {
  const names = (breed?: string | null) =>
    ['championship', 'open'].flatMap((type) => getRelevantTemplates(type, 'single_breed', 'rkc', breed)).flatMap((t) => [t.id, ...t.classNames]);

  it('German Shepherd sets and Long Coat classes for German Shepherds only', () => {
    expect(names(GSD)).toEqual(expect.arrayContaining(['gsd_championship_single_breed', 'gsd_open_single_breed', LONG]));
    expect(names('Beagle').filter((n) => /gsd|long coat/i.test(n))).toEqual([]);
    expect(names('Beagle')).toEqual(expect.arrayContaining(['championship_standard', 'open_standard', 'Open', 'Baby Puppy']));
  });

  it('Long Coat awards likewise, and never at an all-breed show', () => {
    const longCoat = (breed: string | null) => bestAwardsPickerOptions('championship', 'rkc', breed).more.filter((a) => /long coat/i.test(a));
    expect(longCoat(GSD)).toHaveLength(5);
    expect(longCoat('Beagle')).toEqual([]);
    expect(longCoat(null)).toEqual([]);
    expect(bestAwardsPickerOptions('championship', 'rkc', 'Beagle').more).toContain('Best Opposite Sex');
  });

  it('the rule says why, and lets an all-breed show and an unknown breed be', () => {
    const club = { showScope: 'single_breed', showRuleset: 'rkc' };
    expect(classNotAllowedReason(['Open', LONG], { ...club, breedName: 'Beagle' })).toMatch(/only for German Shepherd Dogs/);
    expect(classNameAllowedAtShow(LONG, { ...club, breedName: GSD })).toBe(true);
    expect(classNameAllowedAtShow(LONG, club)).toBe(true);
    expect(classNameAllowedAtShow(LONG, { showScope: 'general', showRuleset: 'rkc', breedName: 'Beagle' })).toBe(true);
  });
});

describe('what a breed club can save', () => {
  it('no path adds a Long Coat class to a Beagle show', async () => {
    const { user, org } = await makeSecretaryWithOrg();
    const [beagle, gsd, open, long] = [
      await makeBreed({ name: 'Beagle' }), await makeBreed({ name: GSD }), await makeClassDef({ name: 'Open' }), await makeClassDef({ name: LONG }),
    ];
    const caller = createTestCaller(user);
    const refused = /only for German Shepherd Dogs/;
    const show = await makeShow({ organisationId: org.id, breedId: beagle.id, showScope: 'single_breed' });
    await expect(caller.secretary.addShowClass({ showId: show.id, classDefinitionId: long.id, entryFee: 1000 })).rejects.toThrow(refused);
    await expect(
      caller.secretary.bulkCreateClasses({ showId: show.id, breedIds: [beagle.id], classDefinitionIds: [open.id, long.id], entryFee: 1000 }),
    ).rejects.toThrow(refused);
    const [venue] = await testDb.insert(venues).values({ name: 'Village Hall' }).returning();
    const fresh = {
      name: 'Beagle Club Open Show', showType: 'open' as const, showScope: 'single_breed' as const, organisationId: org.id, venueId: venue!.id,
      startDate: '2031-05-11', endDate: '2031-05-11', secretaryEmail: 'jo@club.example.com', classDefinitionIds: [open.id, long.id],
    };
    await expect(caller.shows.create({ ...fresh, breedId: beagle.id })).rejects.toThrow(refused);
    expect(await testDb.query.showClasses.findMany({ where: eq(showClasses.showId, show.id) })).toEqual([]);
    await expect(caller.shows.create({ ...fresh, breedId: gsd.id })).resolves.toMatchObject({ name: fresh.name });
  });
});

describe("a breed club's results are under its breed", () => {
  it('one heading, whichever classes were saved with the breed', async () => {
    const { user, org } = await makeSecretaryWithOrg();
    const beagle = await makeBreed({ name: 'Beagle' });
    const show = await makeShow({ organisationId: org.id, breedId: beagle.id, showScope: 'single_breed', status: 'in_progress' });
    const [veteran, open] = [await makeClassDef({ name: 'Veteran' }), await makeClassDef({ name: 'Open' })];
    await makeShowClass({ showId: show.id, classDefinitionId: veteran.id, breedId: beagle.id, sortOrder: 0 });
    await makeShowClass({ showId: show.id, classDefinitionId: open.id, sex: 'dog', sortOrder: 1 });
    const results = await createTestCaller(user).steward.getLiveResults({ showId: show.id });
    expect(results.breedGroups.map((g) => g.breedName)).toEqual(['Beagle']);
  });

  it('at an all-breed show a class keeps its own', () => {
    expect(classBreedHeading({ showScope: 'general', breed: { name: 'Labrador Retriever' } }, { breed: { name: 'Pug' } })).toBe('Pug');
    expect(classBreedHeading({ showScope: 'general' }, { breed: null })).toBe('Any Breed');
  });

  it('nothing else decides the heading', () => {
    const copies = findFiles('src', ['.ts', '.tsx']).filter(
      (f) => !f.includes('__tests__') && !f.endsWith('lib/show-class-breed.ts') && /\?\?\s*['"`]Any Breed['"`]/.test(readFileSync(f, 'utf8')),
    );
    expect(copies, 'use classBreedHeading (src/lib/show-class-breed.ts)').toEqual([]);
  });
});
