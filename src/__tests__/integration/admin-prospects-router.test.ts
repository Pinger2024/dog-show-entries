import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { prospectContactLog, prospectContacts, prospectClubs, prospectClubBreeds, breeds } from '@/server/db/schema';
import { PROSPECT_STAGES } from '@/lib/prospect-stage';
import { createTestCaller } from '../helpers/context';
import { testDb } from '../helpers/db';
import { makeUser, makeOrg, makeBreed, makeShow, dateStr } from '../helpers/factories';

async function admin() {
  const user = await makeUser({ role: 'admin' });
  return { user, caller: createTestCaller(user as never) };
}

async function names(caller: ReturnType<typeof createTestCaller>, input: Parameters<ReturnType<typeof createTestCaller>['adminProspects']['list']>[0] = {}) {
  const r = await caller.adminProspects.list(input);
  return r.clubs.map((c) => c.name);
}

describe('adminProspects: admin only', () => {
  it('every procedure is FORBIDDEN to a secretary and UNAUTHORIZED to nobody', async () => {
    const secretary = await makeUser({ role: 'secretary' });
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const id = '00000000-0000-4000-8000-000000000001';
    const calls = (c: ReturnType<typeof createTestCaller>) => [
      () => c.adminProspects.list({}),
      () => c.adminProspects.get({ id }),
      () => c.adminProspects.create({ name: 'X Club' }),
      () => c.adminProspects.update({ id, name: 'Y' }),
      () => c.adminProspects.setFollowUp({ id, followUpOn: null }),
      () => c.adminProspects.setDoNotContact({ id, on: true }),
      () => c.adminProspects.linkOrganisation({ id, organisationId: null }),
      () => c.adminProspects.setKnownShows({ id, shows: [] }),
      () => c.adminProspects.addContact({ clubId: id, name: 'P' }),
      () => c.adminProspects.updateContact({ id, name: 'P' }),
      () => c.adminProspects.deleteContact({ id }),
      () => c.adminProspects.addLogEntry({ clubId: id, direction: 'out', channel: 'phone', summary: 's' }),
      () => c.adminProspects.deleteLogEntry({ id }),
      () => c.adminProspects.deleteClub({ id }),
      () => c.adminProspects.organisationOptions(),
    ];
    for (const who of [createTestCaller(secretary as never), createTestCaller(exhibitor as never)]) {
      for (const call of calls(who)) await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
    for (const call of calls(createTestCaller(null))) {
      await expect(call()).rejects.toMatchObject({ code: expect.stringMatching(/UNAUTHORIZED|FORBIDDEN/) });
    }
  });
});

describe('adminProspects: clubs and people', () => {
  it('creates a club with an import key, and refuses a second with the same name', async () => {
    const { caller } = await admin();
    const breed = await makeBreed({ name: 'German Shepherd Dog' });
    const club = await caller.adminProspects.create({
      name: ' Sheffield G.S.D. Club ', breedIds: [breed.id], region: 'South Yorkshire', website: 'sheffieldgsd.org.uk',
    });
    expect(club.name).toBe('Sheffield G.S.D. Club');
    expect(club.importKey).toBe('sheffield gsd club');
    expect(club.clubType).toBe('breed_club');
    expect(club.website).toBe('https://sheffieldgsd.org.uk/');
    await expect(caller.adminProspects.create({ name: 'sheffield gsd CLUB' })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(caller.adminProspects.create({ name: '  ' })).rejects.toThrow();
    await expect(caller.adminProspects.create({ name: 'Bad', website: 'javascript:alert(1)' })).rejects.toThrow();
  });

  it('"The X Club" and "X Club" are one club: the friendly duplicate message', async () => {
    const { caller } = await admin();
    await caller.adminProspects.create({ name: 'Newfoundland Club' });
    await expect(caller.adminProspects.create({ name: 'The Newfoundland Club' })).rejects.toMatchObject({
      code: 'CONFLICT', message: expect.stringContaining('already on the list'),
    });
    await caller.adminProspects.create({ name: 'Theydon Bois Club' }); // not a leading "The "
  });

  it('update changes details but never the import key', async () => {
    const { caller } = await admin();
    const club = await caller.adminProspects.create({ name: 'Old Name Club' });
    const updated = await caller.adminProspects.update({
      id: club.id, name: 'New Name Club', region: '  Kent ', entrySystem: 'fossedata', notes: 'Rang once',
      isLimitedCompany: true, sourceCheckedOn: '2026-11-11',
    });
    expect(updated.name).toBe('New Name Club');
    expect(updated.importKey).toBe('old name club');
    expect(updated.region).toBe('Kent');
    expect(updated.entrySystem).toBe('fossedata');
    expect(updated.isLimitedCompany).toBe(true);
    // a later update naming one field leaves every other field alone
    const again = await caller.adminProspects.update({ id: club.id, country: 'Wales' });
    expect(again).toMatchObject({ name: 'New Name Club', region: 'Kent', entrySystem: 'fossedata', notes: 'Rang once', isLimitedCompany: true, sourceCheckedOn: '2026-11-11', country: 'Wales' });
    // null or blank clears
    expect((await caller.adminProspects.update({ id: club.id, notes: '  ', isLimitedCompany: null })).notes).toBeNull();
  });

  it('adds, edits and deletes a person; deleting keeps their log entries', async () => {
    const { caller } = await admin();
    const club = await caller.adminProspects.create({ name: 'Peoples Club' });
    const person = await caller.adminProspects.addContact({
      clubId: club.id, name: ' Jane Smith ', role: 'Secretary', phone: '01234 567890', email: 'jane@example.org', source: 'club website',
    });
    expect(person.name).toBe('Jane Smith');
    const edited = await caller.adminProspects.updateContact({ id: person.id, name: 'Jane Smith', role: 'Show secretary' });
    expect(edited.role).toBe('Show secretary');
    await caller.adminProspects.addLogEntry({
      clubId: club.id, contactId: person.id, direction: 'out', channel: 'phone', summary: 'Rang, left a message',
    });
    let detail = await caller.adminProspects.get({ id: club.id });
    expect(detail.log[0].contactName).toBe('Jane Smith');
    await caller.adminProspects.deleteContact({ id: person.id });
    detail = await caller.adminProspects.get({ id: club.id });
    expect(detail.contacts).toEqual([]);
    expect(detail.log).toHaveLength(1);
    expect(detail.log[0].contactId).toBeNull();
    expect(detail.log[0].contactName).toBeNull();
  });

  it('a log entry may only name a person from the same club', async () => {
    const { caller } = await admin();
    const a = await caller.adminProspects.create({ name: 'Club A' });
    const b = await caller.adminProspects.create({ name: 'Club B' });
    const person = await caller.adminProspects.addContact({ clubId: a.id, name: 'Someone' });
    await expect(
      caller.adminProspects.addLogEntry({ clubId: b.id, contactId: person.id, direction: 'out', channel: 'letter', summary: 'x' }),
    ).rejects.toThrow();
  });
});

describe('adminProspects: deleteClub', () => {
  it('removes the club with its breeds, people and log entries, and nothing else', async () => {
    const { caller } = await admin();
    const breed = await makeBreed({ name: 'Keep Breed' });
    const org = await makeOrg();
    const gone = await caller.adminProspects.create({ name: 'Mistake Club', breedIds: [breed.id] });
    const kept = await caller.adminProspects.create({ name: 'Other Club', breedIds: [breed.id] });
    await caller.adminProspects.linkOrganisation({ id: gone.id, organisationId: org.id });
    for (const club of [gone, kept]) {
      const p = await caller.adminProspects.addContact({ clubId: club.id, name: `P of ${club.name}` });
      await caller.adminProspects.addLogEntry({ clubId: club.id, contactId: p.id, direction: 'out', channel: 'phone', summary: 's' });
    }
    await caller.adminProspects.deleteClub({ id: gone.id });
    expect(await testDb.select().from(prospectClubs).where(eq(prospectClubs.id, gone.id))).toEqual([]);
    expect(await testDb.select().from(prospectClubBreeds).where(eq(prospectClubBreeds.clubId, gone.id))).toEqual([]);
    expect(await testDb.select().from(prospectContacts).where(eq(prospectContacts.clubId, gone.id))).toEqual([]);
    expect(await testDb.select().from(prospectContactLog).where(eq(prospectContactLog.clubId, gone.id))).toEqual([]);
    // the other club, its breed link, person and entry, the breed itself and the linked organisation survive
    expect((await caller.adminProspects.get({ id: kept.id })).breeds).toHaveLength(1);
    expect((await caller.adminProspects.get({ id: kept.id })).contacts).toHaveLength(1);
    expect((await caller.adminProspects.get({ id: kept.id })).log).toHaveLength(1);
    expect(await testDb.select().from(breeds).where(eq(breeds.id, breed.id))).toHaveLength(1);
    await expect(caller.adminProspects.get({ id: gone.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(caller.adminProspects.deleteClub({ id: gone.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('adminProspects: contact log and stage', () => {
  it('logs a contact: today by default, who logged it, summary required', async () => {
    const { caller, user } = await admin();
    const club = await caller.adminProspects.create({ name: 'Log Club' });
    await expect(
      caller.adminProspects.addLogEntry({ clubId: club.id, direction: 'out', channel: 'phone', summary: '   ' }),
    ).rejects.toThrow();
    const entry = await caller.adminProspects.addLogEntry({
      clubId: club.id, direction: 'out', channel: 'letter', summary: '  Posted the letter ',
    });
    expect(entry.summary).toBe('Posted the letter');
    expect(entry.loggedById).toBe(user.id);
    expect(entry.happenedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const detail = await caller.adminProspects.get({ id: club.id });
    expect(detail.log[0].loggedByName).toBe(user.name);
    expect(detail.stage).toBe('contacted');
  });

  it('log is newest first', async () => {
    const { caller } = await admin();
    const club = await caller.adminProspects.create({ name: 'Order Club' });
    await caller.adminProspects.addLogEntry({ clubId: club.id, happenedOn: '2026-10-01', direction: 'out', channel: 'phone', summary: 'first' });
    await caller.adminProspects.addLogEntry({ clubId: club.id, happenedOn: '2026-11-01', direction: 'in', channel: 'email', summary: 'third' });
    await caller.adminProspects.addLogEntry({ clubId: club.id, happenedOn: '2026-10-15', direction: 'out', channel: 'phone', summary: 'second' });
    const detail = await caller.adminProspects.get({ id: club.id });
    expect(detail.log.map((l) => l.summary)).toEqual(['third', 'second', 'first']);
  });

  it('followUpOn on a log entry sets the club follow-up date in the same go', async () => {
    const { caller } = await admin();
    const club = await caller.adminProspects.create({ name: 'Follow Club' });
    await caller.adminProspects.addLogEntry({
      clubId: club.id, direction: 'out', channel: 'phone', summary: 'Call back in a month', followUpOn: '2026-12-10',
    });
    expect((await caller.adminProspects.get({ id: club.id })).club.followUpOn).toBe('2026-12-10');
    await caller.adminProspects.addLogEntry({ clubId: club.id, direction: 'out', channel: 'phone', summary: 'no date' });
    expect((await caller.adminProspects.get({ id: club.id })).club.followUpOn).toBe('2026-12-10');
    await caller.adminProspects.setFollowUp({ id: club.id, followUpOn: null });
    expect((await caller.adminProspects.get({ id: club.id })).club.followUpOn).toBeNull();
  });

  it('a failed log entry leaves the follow-up date alone', async () => {
    const { caller } = await admin();
    const club = await caller.adminProspects.create({ name: 'Atomic Club' });
    await caller.adminProspects.setFollowUp({ id: club.id, followUpOn: '2026-12-01' });
    await expect(
      caller.adminProspects.addLogEntry({ clubId: club.id, direction: 'out', channel: 'phone', summary: ' ', followUpOn: '2027-01-01' }),
    ).rejects.toThrow();
    expect((await caller.adminProspects.get({ id: club.id })).club.followUpOn).toBe('2026-12-01');
  });

  it('deleteLogEntry removes a mistaken entry and the stage follows', async () => {
    const { caller } = await admin();
    const club = await caller.adminProspects.create({ name: 'Mistake Club' });
    const e = await caller.adminProspects.addLogEntry({ clubId: club.id, direction: 'out', channel: 'phone', summary: 'oops', outcome: 'not_interested' });
    expect((await caller.adminProspects.get({ id: club.id })).stage).toBe('not_interested');
    await caller.adminProspects.deleteLogEntry({ id: e.id });
    expect((await caller.adminProspects.get({ id: club.id })).stage).toBe('not_contacted');
  });

  it('do not contact: stage, reason and time; switching off clears them', async () => {
    const { caller } = await admin();
    const club = await caller.adminProspects.create({ name: 'Quiet Club' });
    await caller.adminProspects.addLogEntry({ clubId: club.id, direction: 'out', channel: 'phone', summary: 'x', outcome: 'interested' });
    const on = await caller.adminProspects.setDoNotContact({ id: club.id, on: true, reason: ' They asked us not to ring ' });
    expect(on.doNotContact).toBe(true);
    expect(on.doNotContactReason).toBe('They asked us not to ring');
    expect(on.doNotContactAt).toBeInstanceOf(Date);
    expect((await caller.adminProspects.get({ id: club.id })).stage).toBe('do_not_contact');
    const off = await caller.adminProspects.setDoNotContact({ id: club.id, on: false });
    expect(off.doNotContact).toBe(false);
    expect(off.doNotContactReason).toBeNull();
    expect(off.doNotContactAt).toBeNull();
    expect((await caller.adminProspects.get({ id: club.id })).stage).toBe('interested');
  });

  it('linking an organisation makes the club on_remi; unlinking restores the stage', async () => {
    const { caller } = await admin();
    const org = await makeOrg({ name: 'Real Club' });
    const club = await caller.adminProspects.create({ name: 'Link Club' });
    await caller.adminProspects.addLogEntry({ clubId: club.id, direction: 'out', channel: 'phone', summary: 'x' });
    await caller.adminProspects.linkOrganisation({ id: club.id, organisationId: org.id });
    const detail = await caller.adminProspects.get({ id: club.id });
    expect(detail.stage).toBe('on_remi');
    expect(detail.organisation).toEqual({ id: org.id, name: 'Real Club' });
    await caller.adminProspects.linkOrganisation({ id: club.id, organisationId: null });
    expect((await caller.adminProspects.get({ id: club.id })).stage).toBe('contacted');
    await expect(
      caller.adminProspects.linkOrganisation({ id: club.id, organisationId: '00000000-0000-4000-8000-000000000009' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('deleting the linked organisation leaves the club, unlinked', async () => {
    const { caller } = await admin();
    const org = await makeOrg();
    const club = await caller.adminProspects.create({ name: 'Orphan Club' });
    await caller.adminProspects.linkOrganisation({ id: club.id, organisationId: org.id });
    const { organisations } = await import('@/server/db/schema');
    await testDb.delete(organisations).where(eq(organisations.id, org.id));
    expect((await caller.adminProspects.get({ id: club.id })).club.organisationId).toBeNull();
  });

  it('organisationOptions gives id, name and show count so duplicate names can be told apart', async () => {
    const { caller } = await admin();
    const a = await makeOrg({ name: 'Twin Club' });
    const b = await makeOrg({ name: 'Twin Club' });
    await makeShow({ organisationId: a.id });
    await makeShow({ organisationId: a.id });
    const opts = await caller.adminProspects.organisationOptions();
    const byId = new Map(opts.map((o) => [o.id, o]));
    expect(byId.get(a.id)).toMatchObject({ name: 'Twin Club', showCount: 2 });
    expect(byId.get(b.id)).toMatchObject({ name: 'Twin Club', showCount: 0 });
  });

  it('known shows: kept one per date, earliest first, bad dates refused', async () => {
    const { caller } = await admin();
    const club = await caller.adminProspects.create({ name: 'Shows Club' });
    const r = await caller.adminProspects.setKnownShows({
      id: club.id,
      shows: [
        { date: '2027-04-11', type: 'championship' },
        { date: '2026-12-01', type: 'open', note: 'Hall' },
        { date: '2027-04-11', type: 'open' },
      ],
    });
    expect(r.knownShows).toEqual([
      { date: '2026-12-01', type: 'open', note: 'Hall' },
      { date: '2027-04-11', type: 'championship', note: null },
    ]);
    await expect(caller.adminProspects.setKnownShows({ id: club.id, shows: [{ date: '2027-02-30', type: 'open' }] })).rejects.toThrow();
  });
});

describe('adminProspects: several breeds', () => {
  it('create and update replace the club\'s set of breeds; get returns them sorted by name', async () => {
    const { caller } = await admin();
    const long = await makeBreed({ name: 'Chihuahua (Long Coat)' });
    const smooth = await makeBreed({ name: 'Chihuahua (Smooth Coat)' });
    const other = await makeBreed({ name: 'Afghan Hound' });
    const club = await caller.adminProspects.create({ name: 'Chihuahua Club', breedIds: [smooth.id, long.id, smooth.id] });
    expect((await caller.adminProspects.get({ id: club.id })).breeds.map((b) => b.name)).toEqual([
      'Chihuahua (Long Coat)', 'Chihuahua (Smooth Coat)',
    ]);
    await caller.adminProspects.update({ id: club.id, breedIds: [other.id] });
    expect((await caller.adminProspects.get({ id: club.id })).breeds.map((b) => b.name)).toEqual(['Afghan Hound']);
    await caller.adminProspects.update({ id: club.id, region: 'Kent' }); // no breedIds: untouched
    expect((await caller.adminProspects.get({ id: club.id })).breeds).toHaveLength(1);
    await caller.adminProspects.update({ id: club.id, breedIds: [] });
    expect((await caller.adminProspects.get({ id: club.id })).breeds).toEqual([]);
    await expect(
      caller.adminProspects.update({ id: club.id, breedIds: ['00000000-0000-4000-8000-000000000007'] }),
    ).rejects.toThrow();
  });

  it('filtering by either breed finds a two-breed club, and stageCounts counts it once', async () => {
    const { caller } = await admin();
    const long = await makeBreed({ name: 'Chihuahua (Long Coat)' });
    const smooth = await makeBreed({ name: 'Chihuahua (Smooth Coat)' });
    const club = await caller.adminProspects.create({ name: 'Chihuahua Club', breedIds: [long.id, smooth.id] });
    await caller.adminProspects.create({ name: 'Unrelated Club' });
    for (const b of [long, smooth]) {
      const r = await caller.adminProspects.list({ breedId: b.id });
      expect(r.clubs.map((c) => c.id)).toEqual([club.id]);
      expect(r.clubs[0].breedNames).toEqual(['Chihuahua (Long Coat)', 'Chihuahua (Smooth Coat)']);
      expect(r.stageCounts.not_contacted).toBe(1);
      expect(r.total).toBe(1);
    }
    const all = await caller.adminProspects.list({});
    expect(all.clubs).toHaveLength(2);
    expect(all.stageCounts.not_contacted).toBe(2);
  });
});

describe('adminProspects: list', () => {
  async function seed() {
    const { caller } = await admin();
    const gsd = await makeBreed({ name: 'German Shepherd Dog' });
    const lab = await makeBreed({ name: 'Labrador' });
    const mk = (name: string, extra: Record<string, unknown> = {}) => caller.adminProspects.create({ name, ...extra } as never);
    const none = await mk('Alpha GSD Club', { breedIds: [gsd.id], region: 'Kent' });
    const contacted = await mk('Bravo GSD Club', { breedIds: [gsd.id] });
    const replied = await mk('Charlie Lab Club', { breedIds: [lab.id] });
    const interested = await mk('Delta Lab Club', { breedIds: [lab.id] });
    const notNow = await mk('Echo Club');
    const notInt = await mk('Foxtrot Club');
    const dnc = await mk('Golf Club');
    const onRemi = await mk('Hotel Club');
    const log = (clubId: string, direction: 'out' | 'in', outcome?: 'interested' | 'not_now' | 'not_interested') =>
      caller.adminProspects.addLogEntry({ clubId, direction, channel: 'phone', summary: 's', outcome });
    await log(contacted.id, 'out');
    await log(replied.id, 'out'); await log(replied.id, 'in');
    await log(interested.id, 'out', 'interested');
    await log(notNow.id, 'out', 'not_now');
    await log(notInt.id, 'in', 'not_interested');
    await caller.adminProspects.setDoNotContact({ id: dnc.id, on: true });
    await caller.adminProspects.linkOrganisation({ id: onRemi.id, organisationId: (await makeOrg()).id });
    return { caller, gsd, lab, ids: { none, contacted, replied, interested, notNow, notInt, dnc, onRemi } };
  }

  it('stageCounts cover every stage; filtering by each stage returns exactly that club', async () => {
    const { caller, ids } = await seed();
    const all = await caller.adminProspects.list({});
    expect(all.clubs).toHaveLength(8);
    expect(all.stageCounts).toEqual({
      not_contacted: 1, contacted: 1, replied: 1, interested: 1, not_now: 1, not_interested: 1, on_remi: 1, do_not_contact: 1,
    });
    const expected: Record<string, string> = {
      not_contacted: ids.none.id, contacted: ids.contacted.id, replied: ids.replied.id, interested: ids.interested.id,
      not_now: ids.notNow.id, not_interested: ids.notInt.id, on_remi: ids.onRemi.id, do_not_contact: ids.dnc.id,
    };
    for (const stage of PROSPECT_STAGES) {
      const r = await caller.adminProspects.list({ stage });
      expect(r.clubs.map((c) => c.id)).toEqual([expected[stage]]);
      expect(r.clubs[0].stage).toBe(stage);
      // counts ignore the stage filter
      expect(r.stageCounts).toEqual(all.stageCounts);
    }
  });

  it('filters by breed, search and follow-up due; counts follow the other filters', async () => {
    const { caller, gsd, ids } = await seed();
    expect(await names(caller, { breedId: gsd.id })).toEqual(['Alpha GSD Club', 'Bravo GSD Club']);
    const byBreed = await caller.adminProspects.list({ breedId: gsd.id });
    expect(byBreed.stageCounts.not_contacted).toBe(1);
    expect(byBreed.stageCounts.contacted).toBe(1);
    expect(byBreed.stageCounts.replied).toBe(0);
    expect(await names(caller, { search: 'lab' })).toEqual(['Charlie Lab Club', 'Delta Lab Club']);
    expect(await names(caller, { search: '  ECHO ' })).toEqual(['Echo Club']);
    expect(await names(caller, { search: 'zzz' })).toEqual([]);

    await caller.adminProspects.setFollowUp({ id: ids.contacted.id, followUpOn: dateStr(-2) });
    await caller.adminProspects.setFollowUp({ id: ids.none.id, followUpOn: dateStr(30) });
    await caller.adminProspects.setFollowUp({ id: ids.replied.id, followUpOn: dateStr(0) });
    const due = await caller.adminProspects.list({ followUpDue: true });
    expect(due.clubs.map((c) => c.name).sort()).toEqual(['Bravo GSD Club', 'Charlie Lab Club']);
    expect(due.clubs.every((c) => c.followUpDue)).toBe(true);
    expect(due.stageCounts.contacted).toBe(1);
    expect(due.stageCounts.not_contacted).toBe(0);
  });

  it('sorts follow-up due first, then by name; and describes each club', async () => {
    const { caller, ids } = await seed();
    await caller.adminProspects.setFollowUp({ id: ids.onRemi.id, followUpOn: dateStr(-1) });
    await caller.adminProspects.setFollowUp({ id: ids.dnc.id, followUpOn: dateStr(-5) });
    await caller.adminProspects.setFollowUp({ id: ids.none.id, followUpOn: dateStr(10) });
    const r = await caller.adminProspects.list({});
    expect(r.clubs.slice(0, 2).map((c) => c.name)).toEqual(['Golf Club', 'Hotel Club']);
    expect(r.clubs.slice(2).map((c) => c.name)).toEqual([
      'Alpha GSD Club', 'Bravo GSD Club', 'Charlie Lab Club', 'Delta Lab Club', 'Echo Club', 'Foxtrot Club',
    ]);
    const alpha = r.clubs.find((c) => c.name === 'Alpha GSD Club')!;
    expect(alpha).toMatchObject({ breedNames: ['German Shepherd Dog'], region: 'Kent', lastContact: null, followUpDue: false, nextShow: null });
    const bravo = r.clubs.find((c) => c.name === 'Bravo GSD Club')!;
    expect(bravo.lastContact).toMatchObject({ channel: 'phone' });
    expect(bravo.lastContact!.happenedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('shows the next show date, ignoring ones already past', async () => {
    const { caller } = await admin();
    const club = await caller.adminProspects.create({ name: 'Next Show Club' });
    await caller.adminProspects.setKnownShows({
      id: club.id,
      shows: [{ date: dateStr(-30), type: 'open' }, { date: dateStr(60), type: 'championship' }, { date: dateStr(20), type: 'limited' }],
    });
    const [c] = (await caller.adminProspects.list({})).clubs;
    expect(c.nextShow).toMatchObject({ date: dateStr(20), type: 'limited' });
  });

  it('does not touch the log table when a club is merely listed (no writes on read)', async () => {
    const { caller } = await admin();
    await caller.adminProspects.create({ name: 'Read Only Club' });
    await caller.adminProspects.list({});
    expect(await testDb.select().from(prospectContactLog)).toEqual([]);
    expect(await testDb.select().from(prospectContacts)).toEqual([]);
    expect(await testDb.select().from(prospectClubs)).toHaveLength(1);
  });
});
