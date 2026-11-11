import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  prospectClubs, prospectClubBreeds, prospectContacts, prospectContactLog,
} from '@/server/db/schema';
import { importProspectClubs, parseProspectFile } from '@/server/services/prospect-import';
import { createTestCaller } from '../helpers/context';
import { testDb } from '../helpers/db';
import { makeBreed, makeUser } from '../helpers/factories';

const row = (o: Record<string, unknown> = {}) => ({
  name: 'Sheffield German Shepherd Dog Club',
  breeds: ['German Shepherd Dog'],
  clubType: 'breed_club',
  region: 'South Yorkshire',
  country: 'England',
  website: 'https://sheffield.example.org.uk',
  facebookUrl: null,
  entrySystem: 'fossedata',
  entrySystemNote: 'links to Fosse Data',
  isLimitedCompany: null,
  shows: [{ date: '2027-04-11', type: 'championship', note: null }],
  sourceUrl: 'https://sheffield.example.org.uk/shows',
  sourceCheckedOn: '2026-11-11',
  notes: 'Meets monthly',
  ...o,
});
const file = (...clubs: Array<Record<string, unknown>>) =>
  parseProspectFile({ generatedOn: '2026-11-11', clubs, skipped: [{ source: 'https://x', reason: 'terms forbid reuse' }] });

async function breedNamesOf(clubId: string) {
  const { breeds } = await import('@/server/db/schema');
  const rows = await testDb
    .select({ name: breeds.name })
    .from(prospectClubBreeds)
    .innerJoin(breeds, eq(breeds.id, prospectClubBreeds.breedId))
    .where(eq(prospectClubBreeds.clubId, clubId));
  return rows.map((r) => r.name).sort();
}

describe('parseProspectFile', () => {
  it('accepts the agreed shape', () => {
    expect(file(row()).clubs).toHaveLength(1);
  });
  it('rejects a row still carrying the old single `breed` field', () => {
    expect(() => file(row({ breed: 'German Shepherd Dog' }))).toThrow();
  });
  it('rejects people fields of any kind', () => {
    for (const bad of [{ email: 'a@b.org' }, { phone: '0123' }, { contacts: [] }, { people: [{ name: 'Jane' }] }, { secretary: 'Jane Smith' }, { address: '1 High St' }]) {
      expect(() => file(row(bad))).toThrow();
    }
  });
  it('rejects bad enums, dates and a missing name or source', () => {
    expect(() => file(row({ entrySystem: 'carrier_pigeon' }))).toThrow();
    expect(() => file(row({ shows: [{ date: '11/04/2027', type: 'open' }] }))).toThrow();
    expect(() => file(row({ name: ' ' }))).toThrow();
    expect(() => file(row({ sourceUrl: null }))).toThrow();
    expect(() => file(row({ breeds: 'German Shepherd Dog' }))).toThrow();
  });
});

describe('web addresses in the file', () => {
  it('a website, Facebook or source address that is not http(s) rejects the whole file', async () => {
    for (const field of ['website', 'facebookUrl', 'sourceUrl']) {
      for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://x.org', 'not a url at all']) {
        expect(() => file(row({ [field]: bad }))).toThrow();
      }
    }
    expect(() => file(row(), row({ name: 'Second', website: 'javascript:alert(1)' }))).toThrow();
  });
  it('a bare domain is stored exactly as the router would store it', async () => {
    await importProspectClubs(testDb, file(row({ website: 'club.org.uk', facebookUrl: 'facebook.com/x', sourceUrl: ' club.org.uk/shows ' })));
    const [imported] = await testDb.select().from(prospectClubs);
    expect(imported.website).toBe('https://club.org.uk/');
    expect(imported.facebookUrl).toBe('https://facebook.com/x');
    expect(imported.sourceUrl).toBe('https://club.org.uk/shows');
    const admin = await makeUser({ role: 'admin' });
    const viaRouter = await createTestCaller(admin as never).adminProspects.create({ name: 'Router Club', website: 'club.org.uk' });
    expect(viaRouter.website).toBe(imported.website);
  });
  it('null stays null, and the keys must still be present', () => {
    expect(file(row({ website: null })).clubs[0].website).toBeNull();
    const { website: _w, ...noWebsite } = row();
    void _w;
    expect(() => file(noWebsite)).toThrow();
  });
});

describe('importProspectClubs', () => {
  it('inserts clubs, links every named breed, and reports unknown breeds', async () => {
    const gsd = await makeBreed({ name: 'German Shepherd Dog' });
    const long = await makeBreed({ name: 'Chihuahua (Long Coat)' });
    const smooth = await makeBreed({ name: 'Chihuahua (Smooth Coat)' });
    const result = await importProspectClubs(testDb, file(
      row(),
      row({ name: 'The Chihuahua Club', breeds: [long.name, smooth.name, 'Imaginary Hound'], entrySystem: 'unknown', shows: [] }),
      row({ name: 'Regional Group', breeds: [] }),
    ));
    expect(result).toEqual({ inserted: 3, updated: 0, unchanged: 0, unknownBreeds: ['Imaginary Hound'] });
    const [g] = await testDb.select().from(prospectClubs).where(eq(prospectClubs.importKey, 'sheffield german shepherd dog club'));
    expect(g).toMatchObject({ region: 'South Yorkshire', entrySystem: 'fossedata', notes: 'Meets monthly', doNotContact: false, organisationId: null });
    expect(g.knownShows).toEqual([{ date: '2027-04-11', type: 'championship', note: null }]);
    expect(await breedNamesOf(g.id)).toEqual([gsd.name]);
    const [c] = await testDb.select().from(prospectClubs).where(eq(prospectClubs.importKey, 'the chihuahua club'));
    expect(await breedNamesOf(c.id)).toEqual(['Chihuahua (Long Coat)', 'Chihuahua (Smooth Coat)']);
    const [r] = await testDb.select().from(prospectClubs).where(eq(prospectClubs.importKey, 'regional group'));
    expect(await breedNamesOf(r.id)).toEqual([]);
  });

  it('importing the same file twice changes nothing the second time', async () => {
    await makeBreed({ name: 'German Shepherd Dog' });
    const f = file(row(), row({ name: 'Second Club', breeds: ['Nope'] }));
    await importProspectClubs(testDb, f);
    const before = await testDb.select().from(prospectClubs);
    const links = await testDb.select().from(prospectClubBreeds);
    const second = await importProspectClubs(testDb, f);
    expect(second).toEqual({ inserted: 0, updated: 0, unchanged: 2, unknownBreeds: ['Nope'] });
    expect(await testDb.select().from(prospectClubs)).toEqual(before); // even updated_at is untouched
    expect(await testDb.select().from(prospectClubBreeds)).toEqual(links);
  });

  it('a name differing only in case or punctuation is the same club', async () => {
    await importProspectClubs(testDb, file(row({ name: 'Sheffield G.S.D. Club' })));
    const r = await importProspectClubs(testDb, file(row({ name: 'sheffield GSD club' })));
    expect(r.inserted).toBe(0);
    expect(await testDb.select().from(prospectClubs)).toHaveLength(1);
  });

  it('a longer second file adds clubs, fills empty fields, adds breeds and dates, and overwrites nothing', async () => {
    const admin = await makeUser({ role: 'admin' });
    const caller = createTestCaller(admin as never);
    const gsd = await makeBreed({ name: 'German Shepherd Dog' });
    const other = await makeBreed({ name: 'Collie (Rough)' });
    const spare = await makeBreed({ name: 'Collie (Smooth)' });

    // first import: sparse club
    await importProspectClubs(testDb, file(row({
      region: null, country: null, website: null, entrySystem: 'unknown', entrySystemNote: null,
      isLimitedCompany: null, sourceUrl: 'https://old.example', sourceCheckedOn: null, notes: null,
      shows: [{ date: '2027-04-11', type: 'open', note: 'first' }], breeds: [gsd.name],
    })));
    const [club] = await testDb.select().from(prospectClubs);

    // the founders then edit by hand: name, notes, flags, follow-up, link, people, log, a breed
    const { makeOrg } = await import('../helpers/factories');
    const org = await makeOrg();
    await caller.adminProspects.update({ id: club.id, name: 'Hand Edited Name', notes: 'My own note', breedIds: [gsd.id, spare.id] });
    await caller.adminProspects.setFollowUp({ id: club.id, followUpOn: '2026-12-25' });
    await caller.adminProspects.setDoNotContact({ id: club.id, on: true, reason: 'rang and asked' });
    await caller.adminProspects.linkOrganisation({ id: club.id, organisationId: org.id });
    const person = await caller.adminProspects.addContact({ clubId: club.id, name: 'Jane Smith', email: 'jane@example.org' });
    await caller.adminProspects.addLogEntry({ clubId: club.id, contactId: person.id, direction: 'out', channel: 'phone', summary: 'Rang' });
    const hand = (await testDb.select().from(prospectClubs).where(eq(prospectClubs.id, club.id)))[0];

    // second import: longer file, same club with different + fuller facts, plus a new club
    const result = await importProspectClubs(testDb, file(
      row({
        name: 'Sheffield German Shepherd Dog Club', region: 'Yorkshire', country: 'England', website: 'https://new.example',
        entrySystem: 'higham_press', entrySystemNote: 'note', isLimitedCompany: true, sourceUrl: 'https://new.example/s',
        sourceCheckedOn: '2026-11-11', notes: 'Imported note', clubType: 'regional_group',
        shows: [{ date: '2027-04-11', type: 'championship', note: 'second' }, { date: '2027-09-01', type: 'limited', note: null }],
        breeds: [gsd.name, other.name],
      }),
      row({ name: 'Brand New Club', breeds: [] }),
    ));
    expect(result).toMatchObject({ inserted: 1, updated: 1, unchanged: 0, unknownBreeds: [] });

    const after = (await testDb.select().from(prospectClubs).where(eq(prospectClubs.id, club.id)))[0];
    // filled: every empty field
    expect(after).toMatchObject({
      region: 'Yorkshire', country: 'England', website: 'https://new.example/', entrySystem: 'higham_press',
      entrySystemNote: 'note', isLimitedCompany: true, sourceCheckedOn: '2026-11-11',
    });
    // not overwritten: filled fields, name, notes, type, flags, follow-up, link
    expect(after.sourceUrl).toBe('https://old.example/');
    expect(after.name).toBe('Hand Edited Name');
    expect(after.notes).toBe('My own note');
    expect(after.clubType).toBe(hand.clubType);
    expect(after.importKey).toBe(hand.importKey);
    expect(after.doNotContact).toBe(true);
    expect(after.doNotContactReason).toBe('rang and asked');
    expect(after.followUpOn).toBe('2026-12-25');
    expect(after.organisationId).toBe(org.id);
    // shows merged by date, existing wins for a date we already have, none removed
    expect(after.knownShows).toEqual([
      { date: '2027-04-11', type: 'open', note: 'first' },
      { date: '2027-09-01', type: 'limited', note: null },
    ]);
    // breeds added, the hand-added one kept
    expect(await breedNamesOf(club.id)).toEqual(['Collie (Rough)', 'Collie (Smooth)', 'German Shepherd Dog']);
    // people and log untouched
    expect(await testDb.select().from(prospectContacts).where(eq(prospectContacts.clubId, club.id))).toHaveLength(1);
    expect(await testDb.select().from(prospectContactLog).where(eq(prospectContactLog.clubId, club.id))).toHaveLength(1);
    expect(await testDb.select().from(prospectClubs)).toHaveLength(2);
  });

  it('never removes a show date or a breed when the file has fewer', async () => {
    const a = await makeBreed({ name: 'Breed A' });
    const b = await makeBreed({ name: 'Breed B' });
    await importProspectClubs(testDb, file(row({ breeds: [a.name, b.name], shows: [{ date: '2027-01-01', type: 'open' }, { date: '2027-02-01', type: 'open' }] })));
    const r = await importProspectClubs(testDb, file(row({ breeds: [a.name], shows: [{ date: '2027-01-01', type: 'open' }] })));
    expect(r).toMatchObject({ unchanged: 1, updated: 0 });
    const [club] = await testDb.select().from(prospectClubs);
    expect(club.knownShows).toHaveLength(2);
    expect(await breedNamesOf(club.id)).toEqual(['Breed A', 'Breed B']);
  });

  it('two rows for one club in a single file become one club', async () => {
    const r = await importProspectClubs(testDb, file(row({ region: null }), row({ region: 'Kent' })));
    expect(r.inserted).toBe(1);
    const clubs = await testDb.select().from(prospectClubs);
    expect(clubs).toHaveLength(1);
    expect(clubs[0].region).toBe('Kent');
  });
});

describe('import script guard', () => {
  it('refuses without, or with the wrong, --database-name', async () => {
    const { checkImportTarget } = await import('@/server/services/prospect-import-guard');
    const url = 'postgresql://localhost:5432/remi_test_prospects';
    expect(checkImportTarget(url, ['f.json']).ok).toBe(false);
    expect(checkImportTarget(url, ['f.json', '--database-name=remi_demo']).ok).toBe(false);
    expect(checkImportTarget(undefined, ['--database-name=remi_demo']).ok).toBe(false);
    expect(checkImportTarget(url, ['f.json', '--database-name=remi_test_prospects'])).toEqual({ ok: true, name: 'remi_test_prospects' });
  });
});
