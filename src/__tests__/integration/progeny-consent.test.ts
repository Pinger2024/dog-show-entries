/**
 * The Progeny Group tickbox (British Sieger; Shirley and Mandy, 16 Dec 2026).
 * Each dog on a regional entry carries "If my dog's sire or dam has a Progeny
 * Group at this show, I'm happy for my dog to be in it." - unticked by
 * default. Every path that creates an entry stores it through the one owner
 * (progenyGroupConsentToStore), and it is changed afterwards only through
 * services/progeny-groups.ts: by the exhibitor until entries close, by the
 * secretary at any time. Never on an RKC show.
 */
import { describe, it, expect } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { entries, shows } from '@/server/db/schema';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import {
  makeBreed,
  makeDog,
  makeEntry,
  makeSecretaryWithOrg,
  makeShow,
  makeShowClass,
  makeUser,
  svReadyDogFields,
} from '../helpers/factories';

let chip = 981000000100000;
async function svDog(ownerId: string, breedId: string, name: string) {
  chip += 1;
  return makeDog({
    ...svReadyDogFields,
    ownerId,
    breedId,
    registeredName: name,
    kcRegNumber: `SZ${chip}`,
    microchipNumber: String(chip),
  });
}

async function show(ruleset: 'wusv' | 'rkc', status: 'entries_open' | 'entries_closed' = 'entries_open') {
  const { user: secretary, org } = await makeSecretaryWithOrg();
  const breed = await makeBreed({ name: 'German Shepherd Dog' });
  const s = await makeShow({
    organisationId: org.id,
    breedId: breed.id,
    showScope: 'single_breed',
    showRuleset: ruleset,
    status,
    juniorHandlerFee: 0,
    ...(ruleset === 'wusv'
      ? {
          regionalFeeConfig: {
            tiers: [{ standardPence: 2000, memberPence: 1700 }],
            memberships: [],
            firstTimeEnabled: false,
            firstTimeFeePence: 0,
            donationsEnabled: false,
          },
        }
      : {}),
  });
  const cls = await makeShowClass({ showId: s.id, breedId: breed.id, entryFee: ruleset === 'wusv' ? 0 : 1000 });
  return { secretary, org, breed, show: s, cls };
}

async function consentOf(entryId: string) {
  const row = await testDb.query.entries.findFirst({ where: eq(entries.id, entryId), columns: { progenyGroupConsent: true } });
  return row!.progenyGroupConsent;
}

describe('the tickbox is stored by every path that creates an entry', () => {
  it('checkout at a regional show: a ticked dog is stored ticked, an unticked one (and one that sent nothing) unticked', async () => {
    const { breed, show: s, cls } = await show('wusv');
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const yes = await svDog(exhibitor.id, breed.id, 'Yes vom Haus');
    const no = await svDog(exhibitor.id, breed.id, 'No vom Haus');
    const silent = await svDog(exhibitor.id, breed.id, 'Silent vom Haus');
    const res = await createTestCaller(exhibitor).orders.checkout({
      showId: s.id,
      entries: [
        { entryType: 'standard', dogId: yes.id, classIds: [cls.id], isNfc: false, progenyGroupConsent: true },
        { entryType: 'standard', dogId: no.id, classIds: [cls.id], isNfc: false, progenyGroupConsent: false },
        { entryType: 'standard', dogId: silent.id, classIds: [cls.id], isNfc: false },
      ],
    });
    const rows = await testDb.query.entries.findMany({ where: eq(entries.orderId, res.orderId) });
    const byDog = new Map(rows.map((r) => [r.dogId, r.progenyGroupConsent]));
    expect(byDog.get(yes.id)).toBe(true);
    expect(byDog.get(no.id)).toBe(false);
    expect(byDog.get(silent.id)).toBe(false);
  });

  it('checkout at an RKC show never stores it, whatever is sent', async () => {
    const { breed, show: s, cls } = await show('rkc');
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const dog = await makeDog({ ownerId: exhibitor.id, breedId: breed.id });
    const res = await createTestCaller(exhibitor).orders.checkout({
      showId: s.id,
      entries: [{ entryType: 'standard', dogId: dog.id, classIds: [cls.id], isNfc: false, progenyGroupConsent: true }],
    });
    const [row] = await testDb.query.entries.findMany({ where: eq(entries.orderId, res.orderId) });
    expect(row!.progenyGroupConsent).toBe(false);
  });

  it("the secretary's manual entry carries it on a regional show, and not on an RKC show", async () => {
    const regional = await show('wusv');
    const owner = await makeUser({ role: 'exhibitor', email: 'postal-consent@test.local' });
    const dog = await svDog(owner.id, regional.breed.id, 'Postal vom Haus');
    const manual = await createTestCaller(regional.secretary).secretary.createManualEntry({
      showId: regional.show.id, dogId: dog.id, classIds: [regional.cls.id], exhibitorEmail: owner.email,
      progenyGroupConsent: true,
    });
    expect(await consentOf(manual.id)).toBe(true);
    const dog2 = await svDog(owner.id, regional.breed.id, 'Postal Zwei vom Haus');
    const unticked = await createTestCaller(regional.secretary).secretary.createManualEntry({
      showId: regional.show.id, dogId: dog2.id, classIds: [regional.cls.id], exhibitorEmail: owner.email,
    });
    expect(await consentOf(unticked.id)).toBe(false);

    const rkc = await show('rkc');
    const rkcDog = await makeDog({ ownerId: owner.id, breedId: rkc.breed.id });
    const rkcEntry = await createTestCaller(rkc.secretary).secretary.createManualEntry({
      showId: rkc.show.id, dogId: rkcDog.id, classIds: [rkc.cls.id], exhibitorEmail: owner.email,
      progenyGroupConsent: true,
    });
    expect(await consentOf(rkcEntry.id)).toBe(false);
  });

  it('entries.create carries it too', async () => {
    const { breed, show: s, cls } = await show('wusv');
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const dog = await svDog(exhibitor.id, breed.id, 'Create vom Haus');
    const entry = await createTestCaller(exhibitor).entries.create({
      showId: s.id, dogId: dog.id, classIds: [cls.id], progenyGroupConsent: true,
    });
    expect(await consentOf(entry.id)).toBe(true);
  });
});

describe('changing it after entry', () => {
  async function regionalEntry(status: 'entries_open' | 'entries_closed' = 'entries_open') {
    const ctx = await show('wusv', status);
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const dog = await svDog(exhibitor.id, ctx.breed.id, 'Edit vom Haus');
    const entry = await makeEntry({ showId: ctx.show.id, dogId: dog.id, exhibitorId: exhibitor.id, status: 'confirmed' });
    return { ...ctx, exhibitor, dog, entry };
  }

  it('the exhibitor ticks and unticks their own entry while entries are open', async () => {
    const { exhibitor, entry } = await regionalEntry();
    const caller = createTestCaller(exhibitor);
    await expect(caller.entries.setProgenyGroupConsent({ entryId: entry.id, consent: true })).resolves.toEqual({
      entryId: entry.id, progenyGroupConsent: true,
    });
    expect(await consentOf(entry.id)).toBe(true);
    await caller.entries.setProgenyGroupConsent({ entryId: entry.id, consent: false });
    expect(await consentOf(entry.id)).toBe(false);
  });

  it("someone else's entry is 'not found' to them", async () => {
    const { entry } = await regionalEntry();
    const stranger = await makeUser({ role: 'exhibitor' });
    await expect(
      createTestCaller(stranger).entries.setProgenyGroupConsent({ entryId: entry.id, consent: true }),
    ).rejects.toThrow(/Entry not found/);
    expect(await consentOf(entry.id)).toBe(false);
  });

  it('after entries close the exhibitor is refused (even before the status catches up); the secretary can still change it', async () => {
    const { secretary, show: s, exhibitor, entry } = await regionalEntry();
    await testDb.update(shows).set({ entryCloseDate: new Date(Date.now() - 60_000) }).where(eq(shows.id, s.id));
    await expect(
      createTestCaller(exhibitor).entries.setProgenyGroupConsent({ entryId: entry.id, consent: true }),
    ).rejects.toThrow(/only the show secretary can change this now/);
    expect(await consentOf(entry.id)).toBe(false);

    await createTestCaller(secretary).secretary.setEntryProgenyGroupConsent({ showId: s.id, entryId: entry.id, consent: true });
    expect(await consentOf(entry.id)).toBe(true);
  });

  it("another club's secretary, an exhibitor, or an entry from a different show are all refused on the secretary's procedure", async () => {
    const { show: s, exhibitor, entry } = await regionalEntry();
    const { user: otherSecretary } = await makeSecretaryWithOrg();
    await expect(
      createTestCaller(otherSecretary).secretary.setEntryProgenyGroupConsent({ showId: s.id, entryId: entry.id, consent: true }),
    ).rejects.toThrow();
    await expect(
      createTestCaller(exhibitor).secretary.setEntryProgenyGroupConsent({ showId: s.id, entryId: entry.id, consent: true }),
    ).rejects.toThrow();
    // Her own show id, someone else's entry.
    const mine = await show('wusv');
    await expect(
      createTestCaller(mine.secretary).secretary.setEntryProgenyGroupConsent({ showId: mine.show.id, entryId: entry.id, consent: true }),
    ).rejects.toThrow(/Entry not found/);
    expect(await consentOf(entry.id)).toBe(false);
  });

  it('there is no tickbox on an RKC show, for anyone', async () => {
    const ctx = await show('rkc');
    const exhibitor = await makeUser({ role: 'exhibitor' });
    const dog = await makeDog({ ownerId: exhibitor.id, breedId: ctx.breed.id });
    const entry = await makeEntry({ showId: ctx.show.id, dogId: dog.id, exhibitorId: exhibitor.id, status: 'confirmed' });
    await expect(
      createTestCaller(exhibitor).entries.setProgenyGroupConsent({ entryId: entry.id, consent: true }),
    ).rejects.toThrow(/only at regional shows/);
    await expect(
      createTestCaller(ctx.secretary).secretary.setEntryProgenyGroupConsent({ showId: ctx.show.id, entryId: entry.id, consent: true }),
    ).rejects.toThrow(/only at regional shows/);
    const rows = await testDb.query.entries.findMany({ where: inArray(entries.id, [entry.id]) });
    expect(rows[0]!.progenyGroupConsent).toBe(false);
  });
});
