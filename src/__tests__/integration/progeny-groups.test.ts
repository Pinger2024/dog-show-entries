/**
 * Progeny Groups at a regional show (British Sieger; Shirley and Mandy,
 * 16 Dec 2026). Free and never booked: the organisers find them from the
 * entries. The secretary's card lists the confirmed groups, the ones ready to
 * confirm, and the ones that could be groups if more owners tick the box -
 * with the sire's or dam's owner when that dog is entered too. A confirmed
 * group prints in the catalogue with the offspring whose owners ticked the
 * box, worked out from the entries each time the catalogue is built.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { dogOwners, entries, showProgenyGroups } from '@/server/db/schema';
import {
  buildCatalogueSnapshot,
  computeSnapshotHash,
  renderCatalogueFromSnapshot,
} from '@/server/services/catalogue-snapshot';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import { makeBreed, makeDog, makeEntry, makeSecretaryWithOrg, makeShow, makeUser } from '../helpers/factories';

const FUTURE = new Date(Date.now() + 14 * 24 * 3600 * 1000);

function pdfText(pdf: Buffer): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'progeny-groups-'));
  try {
    const file = path.join(dir, 'doc.pdf');
    writeFileSync(file, pdf);
    return execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function setup(opts: { ruleset?: 'wusv' | 'rkc' } = {}) {
  const { user: secretary, org } = await makeSecretaryWithOrg();
  const breed = await makeBreed({ name: 'German Shepherd Dog' });
  const show = await makeShow({
    organisationId: org.id,
    breedId: breed.id,
    showScope: 'single_breed',
    showRuleset: opts.ruleset ?? 'wusv',
    status: 'entries_open',
    entryCloseDate: FUTURE,
    // Locked, so the numbers set here hold (catalogue-numbering.ts).
    catalogueNumbersLockedAt: new Date(),
  });

  let next = 100;
  const enter = async (p: {
    name: string;
    sex?: 'dog' | 'bitch';
    reg?: string | null;
    sire?: string | null;
    sireReg?: string | null;
    dam?: string | null;
    consent?: boolean;
    exhibitor?: Awaited<ReturnType<typeof makeUser>>;
    catalogueNumber?: string;
  }) => {
    const exhibitor = p.exhibitor ?? (await makeUser({ role: 'exhibitor', name: `Owner of ${p.name}` }));
    const dog = await makeDog({
      ownerId: exhibitor.id,
      breedId: breed.id,
      registeredName: p.name,
      sex: p.sex ?? 'dog',
      kcRegNumber: p.reg ?? null,
      sireName: p.sire ?? null,
      sireRegistrationNumber: p.sireReg ?? null,
      damName: p.dam ?? null,
    });
    const entry = await makeEntry({ showId: show.id, dogId: dog.id, exhibitorId: exhibitor.id, status: 'confirmed' });
    next += 1;
    await testDb
      .update(entries)
      .set({ catalogueNumber: p.catalogueNumber ?? String(next), progenyGroupConsent: p.consent ?? false })
      .where(eq(entries.id, entry!.id));
    return { dog, entry: entry!, exhibitor };
  };

  // The sire, entered by Sam; the owner on the dog's record is "Samantha Sire".
  const sam = await makeUser({ role: 'exhibitor', name: 'Sam Account' });
  const arko = await enter({ name: 'Arko vom Haus', reg: 'AT00843504', exhibitor: sam, catalogueNumber: '1' });
  await testDb.insert(dogOwners).values({
    dogId: arko.dog.id,
    ownerName: 'Samantha Sire',
    ownerAddress: '1 Kennel Lane',
    ownerEmail: 'samantha.sire@test.local',
    sortOrder: 0,
    isPrimary: true,
  });

  // Arko's offspring: 5 ticked from 3 dams (typed several ways) + 1 unticked.
  const kids = [
    await enter({ name: 'Kid One', sire: 'ARKO V HAUS', dam: 'Ada', consent: true, catalogueNumber: '15' }),
    await enter({ name: 'Kid Two', sire: 'Arko vom Haus', sireReg: 'at 00843504', dam: 'Bea', consent: true, catalogueNumber: '12' }),
    await enter({ name: 'Kid Three', sex: 'bitch', sire: 'Arko von Haus', dam: 'Cia', consent: true, catalogueNumber: '13' }),
    await enter({ name: 'Kid Four', sex: 'bitch', sire: 'Arko vom Haus', dam: 'Ada', consent: true, catalogueNumber: '14' }),
    await enter({ name: 'Kid Five', sire: 'Arko vom Haus (IMP DEU)', dam: 'Bea', consent: true, catalogueNumber: '11' }),
  ];
  const unticked = await enter({ name: 'Kid Unticked', sire: 'Arko vom Haus', dam: 'Cia', consent: false, catalogueNumber: '16' });

  // Zara (not entered): 5 offspring from 2 sires but only 3 ticked -> potential.
  const zaraKids = [
    await enter({ name: 'Zed One', sire: 'Xan', dam: 'Zara vom Tal', consent: true }),
    await enter({ name: 'Zed Two', sire: 'Xan', dam: 'Zara vom Tal', consent: true }),
    await enter({ name: 'Zed Three', sire: 'Yul', dam: 'Zara vom Tal', consent: true }),
    await enter({ name: 'Zed Four', sire: 'Yul', dam: 'Zara vom Tal', consent: false }),
    await enter({ name: 'Zed Five', sire: 'Xan', dam: 'Zara vom Tal', consent: false }),
  ];

  // Lone: 2 offspring - nowhere near.
  await enter({ name: 'Lone One', sire: 'Lonely Sire', dam: 'Ada', consent: true });
  await enter({ name: 'Lone Two', sire: 'Lonely Sire', dam: 'Bea', consent: true });

  return { secretary, org, breed, show, enter, arko, kids, unticked, zaraKids };
}

async function snapshotOf(showId: string) {
  const snap = await buildCatalogueSnapshot(testDb, showId);
  return { groups: snap.showInfoBase.progenyGroups, hash: computeSnapshotHash(snap), snap };
}

describe("the secretary's list", () => {
  it('lists the ready sire group (with its owner to contact) and the potential dam group; not the lone sire', async () => {
    const { secretary, show, arko, unticked } = await setup();
    const list = await createTestCaller(secretary).secretary.getProgenyGroups({ showId: show.id });
    expect(list.map((c) => [c.role, c.parentName, c.status])).toEqual([
      ['sire', 'Arko vom Haus', 'ready'],
      ['dam', 'Zara vom Tal', 'potential'],
    ]);
    const [arkoGroup, zara] = list;
    expect(arkoGroup).toMatchObject({
      consentedCount: 5,
      totalCount: 6,
      consentedOtherParents: 3,
      confirmedIds: [],
      parentEntered: {
        entryId: arko.entry.id,
        registeredName: 'Arko vom Haus',
        catalogueNumber: '1',
        ownerName: 'Samantha Sire',
        ownerEmail: 'samantha.sire@test.local',
      },
    });
    // Ticked first by catalogue number, then the unticked one, flagged.
    expect(arkoGroup!.offspring.map((o) => [o.catalogueNumber, o.consented])).toEqual([
      ['11', true], ['12', true], ['13', true], ['14', true], ['15', true], ['16', false],
    ]);
    expect(arkoGroup!.offspring.at(-1)).toMatchObject({ entryId: unticked.entry.id, ownerName: 'Owner of Kid Unticked' });
    expect(zara).toMatchObject({ consentedCount: 3, totalCount: 5, totalOtherParents: 2, parentEntered: null });
  });

  it('a withdrawn offspring is not counted (only the entries the catalogue prints)', async () => {
    const { secretary, show, kids } = await setup();
    await testDb.update(entries).set({ status: 'withdrawn' }).where(eq(entries.id, kids[0]!.entry.id));
    const list = await createTestCaller(secretary).secretary.getProgenyGroups({ showId: show.id });
    expect(list.find((c) => c.role === 'sire')).toMatchObject({ status: 'potential', consentedCount: 4, totalCount: 5 });
  });

  it('an RKC show has no Progeny Groups', async () => {
    const { secretary, show } = await setup({ ruleset: 'rkc' });
    await expect(createTestCaller(secretary).secretary.getProgenyGroups({ showId: show.id })).resolves.toEqual([]);
  });
});

describe('confirming, and the catalogue', () => {
  it('confirm puts the group in the catalogue with its ticked offspring and their numbers; confirming twice changes nothing', async () => {
    const { secretary, show } = await setup();
    const before = await snapshotOf(show.id);
    expect(before.groups).toBeUndefined();
    expect('progenyGroups' in before.snap.showInfoBase).toBe(false);

    const caller = createTestCaller(secretary);
    const [arkoGroup] = await caller.secretary.getProgenyGroups({ showId: show.id });
    const first = await caller.secretary.confirmProgenyGroup({ showId: show.id, candidateKey: arkoGroup!.key });
    expect(first.alreadyConfirmed).toBe(false);
    const again = await caller.secretary.confirmProgenyGroup({ showId: show.id, candidateKey: arkoGroup!.key });
    expect(again).toEqual({ groupId: first.groupId, alreadyConfirmed: true });
    const rows = await testDb.query.showProgenyGroups.findMany({ where: eq(showProgenyGroups.showId, show.id) });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      parentRole: 'sire', parentName: 'Arko vom Haus', parentRegistrationNumber: expect.stringMatching(/00843504/),
      parentKey: 'reg:AT00843504', confirmedByUserId: secretary.id,
    });

    const after = await snapshotOf(show.id);
    expect(after.groups).toEqual([
      {
        role: 'sire',
        parentName: 'Arko vom Haus',
        dogs: [
          { name: 'Kid Five', catalogueNumber: '11' },
          { name: 'Kid Two', catalogueNumber: '12' },
          { name: 'Kid Three', catalogueNumber: '13' },
          { name: 'Kid Four', catalogueNumber: '14' },
          { name: 'Kid One', catalogueNumber: '15' },
        ],
      },
    ]);
    expect(after.hash).not.toBe(before.hash);

    const list = await caller.secretary.getProgenyGroups({ showId: show.id });
    expect(list[0]).toMatchObject({ key: arkoGroup!.key, confirmedIds: [first.groupId], status: 'ready' });
  });

  it('a group that is only "potential" cannot be confirmed; nor a key that is not a group', async () => {
    const { secretary, show } = await setup();
    const caller = createTestCaller(secretary);
    const list = await caller.secretary.getProgenyGroups({ showId: show.id });
    const zara = list.find((c) => c.role === 'dam')!;
    await expect(caller.secretary.confirmProgenyGroup({ showId: show.id, candidateKey: zara.key })).rejects.toThrow(
      /hasn't enough owners who've ticked the box/,
    );
    await expect(
      caller.secretary.confirmProgenyGroup({ showId: show.id, candidateKey: 'sire:name:lonely sire' }),
    ).rejects.toThrow(/isn't there any more/);
    expect(await testDb.query.showProgenyGroups.findMany()).toHaveLength(0);
  });

  it('a late offspring who ticks the box joins the printed group; a changed number changes the catalogue', async () => {
    const { secretary, show, enter, kids } = await setup();
    const caller = createTestCaller(secretary);
    const [arkoGroup] = await caller.secretary.getProgenyGroups({ showId: show.id });
    await caller.secretary.confirmProgenyGroup({ showId: show.id, candidateKey: arkoGroup!.key });
    const confirmed = await snapshotOf(show.id);

    // Typed so only the registration number says it is Arko.
    await enter({ name: 'Kid Late', sire: 'Arco v.d. Hauser', sireReg: 'AT-00843504', dam: 'Dora', consent: true, catalogueNumber: '17' });
    const late = await snapshotOf(show.id);
    expect(late.groups![0]!.dogs.map((d) => d.name)).toContain('Kid Late');
    expect(late.groups![0]!.dogs.at(-1)).toEqual({ name: 'Kid Late', catalogueNumber: '17' });
    expect(late.hash).not.toBe(confirmed.hash);

    await testDb.update(entries).set({ catalogueNumber: '99' }).where(eq(entries.id, kids[0]!.entry.id));
    const renumbered = await snapshotOf(show.id);
    expect(renumbered.groups![0]!.dogs.at(-1)).toEqual({ name: 'Kid One', catalogueNumber: '99' });
    expect(renumbered.hash).not.toBe(late.hash);
  });

  it('an owner who unticks the box leaves the printed group (and the group stays, with a short count, for the secretary)', async () => {
    const { secretary, show, kids } = await setup();
    const caller = createTestCaller(secretary);
    const [arkoGroup] = await caller.secretary.getProgenyGroups({ showId: show.id });
    await caller.secretary.confirmProgenyGroup({ showId: show.id, candidateKey: arkoGroup!.key });
    const confirmed = await snapshotOf(show.id);

    await createTestCaller(kids[1]!.exhibitor).entries.setProgenyGroupConsent({ entryId: kids[1]!.entry.id, consent: false });
    const after = await snapshotOf(show.id);
    expect(after.groups![0]!.dogs.map((d) => d.name)).toEqual(['Kid Five', 'Kid Three', 'Kid Four', 'Kid One']);
    expect(after.hash).not.toBe(confirmed.hash);

    const list = await caller.secretary.getProgenyGroups({ showId: show.id });
    expect(list[0]).toMatchObject({ confirmedIds: [expect.any(String)], status: 'potential', consentedCount: 4 });
  });

  it('remove drops the group from the list and the catalogue (the snapshot is as it was before)', async () => {
    const { secretary, show } = await setup();
    const caller = createTestCaller(secretary);
    const before = await snapshotOf(show.id);
    const [arkoGroup] = await caller.secretary.getProgenyGroups({ showId: show.id });
    const { groupId } = await caller.secretary.confirmProgenyGroup({ showId: show.id, candidateKey: arkoGroup!.key });

    await expect(caller.secretary.removeProgenyGroup({ showId: show.id, groupId })).resolves.toEqual({ removed: 1 });
    expect(await testDb.query.showProgenyGroups.findMany()).toHaveLength(0);
    const after = await snapshotOf(show.id);
    expect('progenyGroups' in after.snap.showInfoBase).toBe(false);
    expect(after.hash).toBe(before.hash);
    const list = await caller.secretary.getProgenyGroups({ showId: show.id });
    expect(list[0]).toMatchObject({ confirmedIds: [], status: 'ready' });
    await expect(caller.secretary.removeProgenyGroup({ showId: show.id, groupId })).rejects.toThrow(/nothing to remove/);
  });

  it('the regional catalogue prints the Progeny Groups page: "Sire group: NAME", not placed by the judge', async () => {
    const { secretary, show } = await setup();
    const caller = createTestCaller(secretary);
    const [arkoGroup] = await caller.secretary.getProgenyGroups({ showId: show.id });
    await caller.secretary.confirmProgenyGroup({ showId: show.id, candidateKey: arkoGroup!.key });
    const flat = pdfText(await renderCatalogueFromSnapshot(await buildCatalogueSnapshot(testDb, show.id), 'by-class')).replace(/\s+/g, ' ');
    expect(flat).toMatch(/Progeny Groups/);
    expect(flat).toMatch(/Progeny Groups are not placed by the judge\./);
    expect(flat).toMatch(/Sire group: ARKO VOM HAUS 1\. 11 KID FIVE 2\. 12 KID TWO/);
    expect(flat).not.toMatch(/KID UNTICKED/);
    expect(flat).not.toMatch(/Dam group/);
  }, 60_000);
});

describe('only the show secretary', () => {
  it("an exhibitor, or another club's secretary, is refused on all three procedures", async () => {
    const { show, kids } = await setup();
    const { user: otherSecretary } = await makeSecretaryWithOrg();
    for (const user of [kids[0]!.exhibitor, otherSecretary]) {
      const caller = createTestCaller(user);
      await expect(caller.secretary.getProgenyGroups({ showId: show.id })).rejects.toThrow();
      await expect(caller.secretary.confirmProgenyGroup({ showId: show.id, candidateKey: 'sire:reg:AT00843504' })).rejects.toThrow();
      await expect(
        caller.secretary.removeProgenyGroup({ showId: show.id, groupId: '00000000-0000-4000-8000-000000000000' }),
      ).rejects.toThrow();
    }
    expect(await testDb.query.showProgenyGroups.findMany()).toHaveLength(0);
  });

  it("a secretary can't remove another show's group through her own show", async () => {
    const theirs = await setup();
    const caller = createTestCaller(theirs.secretary);
    const [arkoGroup] = await caller.secretary.getProgenyGroups({ showId: theirs.show.id });
    const { groupId } = await caller.secretary.confirmProgenyGroup({ showId: theirs.show.id, candidateKey: arkoGroup!.key });

    const { user: mySecretary, org: myOrg } = await makeSecretaryWithOrg();
    const myShow = await makeShow({ organisationId: myOrg.id, breedId: theirs.breed.id, showRuleset: 'wusv', status: 'entries_open' });
    await expect(
      createTestCaller(mySecretary).secretary.removeProgenyGroup({ showId: myShow.id, groupId }),
    ).rejects.toThrow(/nothing to remove/);
    expect(await testDb.query.showProgenyGroups.findMany()).toHaveLength(1);
  });
});
