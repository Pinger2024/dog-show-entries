/**
 * Kennel Groups, second round (Mandy, Dec 2026):
 *
 *  A) The person who booked a group can change it themselves until entries
 *     close (entryWindowOpen); after that only the secretary. Same writer.
 *  B) Each group dog prints with its catalogue number when it is matched to
 *     its entry - by name (namesMatch), or by the secretary's pick. Unmatched
 *     dogs print the name only. Exhibitors never see anyone else's entries:
 *     no picker, no list, no hint whether a typed name matched.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { entries, orderGroupBookings, shows, sundryItems as sundryItemsTable } from '@/server/db/schema';
import {
  buildCatalogueSnapshot,
  computeSnapshotHash,
  renderCatalogueFromSnapshot,
} from '@/server/services/catalogue-snapshot';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import { createCaller } from '@/server/trpc/router';
import { resetGuestCheckoutLimits } from '@/server/services/rate-limit';
import { users } from '@/server/db/schema';
import {
  makeBreed,
  makeDog,
  makeEntry,
  makeOrder,
  makeSecretaryWithOrg,
  makeShow,
  makeUser,
} from '../helpers/factories';

const PAST = new Date(Date.now() - 24 * 3600 * 1000);
const FUTURE = new Date(Date.now() + 14 * 24 * 3600 * 1000);

async function setup() {
  const { user: secretary, org } = await makeSecretaryWithOrg();
  const breed = await makeBreed();
  const show = await makeShow({
    organisationId: org.id,
    breedId: breed.id,
    status: 'entries_open',
    entryCloseDate: FUTURE,
    showRuleset: 'wusv',
    // Locked, so the numbers set below hold (an unlocked show re-sorts them
    // on every confirm - catalogue-numbering.ts - which is right, but makes
    // for forgettable numbers to look for).
    catalogueNumbersLockedAt: new Date(),
  });
  const [kennel] = await testDb
    .insert(sundryItemsTable)
    .values({ showId: show.id, name: 'Kennel Group', kind: 'kennel_group', priceInPence: 0, enabled: true })
    .returning();

  // Other exhibitors' entered dogs - the booker must never learn of these.
  const other = await makeUser({ role: 'exhibitor', name: 'Olive Other' });
  const entered = async (registeredName: string, catalogueNumber: string) => {
    const dog = await makeDog({ ownerId: other.id, breedId: breed.id, registeredName });
    const entry = await makeEntry({ showId: show.id, dogId: dog.id, exhibitorId: other.id, status: 'confirmed' });
    await testDb.update(entries).set({ catalogueNumber }).where(eq(entries.id, entry!.id));
    return entry!;
  };
  const arko = await entered('Arko vom Haus (IMP DEU)', '4711');
  const bella = await entered("Bella's Pride", '4712');
  const cara1 = await entered('Cara vom Haus', '4713');
  const cara2 = await entered('Cara vom Haus', '4714');

  // The booker: a £0 group, booked through the real checkout.
  const booker = await makeUser({ role: 'exhibitor', name: 'Bea Breeder' });
  const res = await createTestCaller(booker).orders.checkout({
    showId: show.id,
    entries: [],
    sundryItems: [{ sundryItemId: kennel!.id, quantity: 1 }],
    groupBookings: [
      {
        sundryItemId: kennel!.id,
        kennelName: 'vom Haus',
        coat: 'long_stock',
        // Typed differently from the registered names; one nobody entered;
        // one name two entries share. The entryId is an exhibitor trying to
        // point a dog at an entry - it must be thrown away.
        dogs: [
          { name: '  ARKO  v. Haus ', entryId: cara1.id } as { name: string },
          { name: 'BELLAS PRIDE' },
          { name: 'Nobody Entered' },
          { name: 'cara vom haus' },
        ],
      },
    ],
  });
  const group = (await testDb.query.orderGroupBookings.findMany({ where: eq(orderGroupBookings.orderId, res.orderId) }))[0]!;
  return { secretary, show, kennel: kennel!, other, booker, group, orderId: res.orderId, arko, bella, cara1, cara2 };
}

const kennelDetails = (names: string[], coat: 'long_stock' | 'stock' = 'long_stock') => ({
  kennelName: 'vom Haus',
  coat,
  dogs: names.map((name) => ({ name })),
});

async function catalogueDogs(showId: string) {
  const snap = await buildCatalogueSnapshot(testDb, showId);
  return { dogs: snap.showInfoBase.kennelGroups![0]!.dogs, hash: computeSnapshotHash(snap) };
}

describe('A) the booker changes their own group until entries close', () => {
  it('the booker can change it while entries are open; it shows as changeable', async () => {
    const { booker, group, show } = await setup();
    const mine = await createTestCaller(booker).orders.myGroupBookings();
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: group.id, showId: show.id, canEdit: true });

    const out = await createTestCaller(booker).orders.updateMyGroupBooking({
      id: group.id,
      details: kennelDetails(['Arko v Haus', 'Bellas Pride', 'Dino vom Haus'], 'stock'),
    });
    expect(out.coat).toBe('stock');
    const row = await testDb.query.orderGroupBookings.findFirst({ where: eq(orderGroupBookings.id, group.id) });
    expect(row!.coat).toBe('stock');
    expect(row!.dogs.map((d) => d.name)).toEqual(['Arko v Haus', 'Bellas Pride', 'Dino vom Haus']);
  });

  it("someone else can't change it, or even see it", async () => {
    const { group } = await setup();
    const stranger = await makeUser({ role: 'exhibitor' });
    await expect(
      createTestCaller(stranger).orders.updateMyGroupBooking({ id: group.id, details: kennelDetails(['Mine Now']) }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await createTestCaller(stranger).orders.myGroupBookings()).toEqual([]);
    const row = await testDb.query.orderGroupBookings.findFirst({ where: eq(orderGroupBookings.id, group.id) });
    expect(row!.dogs.map((d) => d.name)).not.toContain('Mine Now');
  });

  it('after the closing date the booker is refused (even before the status catches up); the secretary can still change it', async () => {
    const { booker, secretary, group, show } = await setup();
    await testDb.update(shows).set({ entryCloseDate: PAST }).where(eq(shows.id, show.id));
    await expect(
      createTestCaller(booker).orders.updateMyGroupBooking({ id: group.id, details: kennelDetails(['Too Late']) }),
    ).rejects.toThrow(/Entries have closed.*show secretary/);
    expect((await createTestCaller(booker).orders.myGroupBookings())[0]!.canEdit).toBe(false);

    await testDb.update(shows).set({ status: 'entries_closed' }).where(eq(shows.id, show.id));
    await expect(
      createTestCaller(booker).orders.updateMyGroupBooking({ id: group.id, details: kennelDetails(['Too Late']) }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await createTestCaller(secretary).secretary.updateGroupBooking({
      showId: show.id,
      id: group.id,
      details: kennelDetails(['Secretary Fixed']),
    });
    const row = await testDb.query.orderGroupBookings.findFirst({ where: eq(orderGroupBookings.id, group.id) });
    expect(row!.dogs.map((d) => d.name)).toEqual(['Secretary Fixed']);
  });
});

describe('A) guest-bought groups', () => {
  it('a group bought without signing in can be changed by whoever signs in to that email (the order is filed under them), and by no one else', async () => {
    resetGuestCheckoutLimits();
    const { show, kennel } = await setup();
    const guest = createCaller({ db: testDb, session: null, impersonating: null, callerIsAdmin: false, clientIp: '203.0.113.10' });
    const res = await guest.orders.guestCheckout({
      showId: show.id,
      sundryItems: [{ sundryItemId: kennel.id, quantity: 1 }],
      groupBookings: [{ sundryItemId: kennel.id, ...kennelDetails(['Guest Dog']) }],
      buyer: { name: 'Gail Guest', email: 'gail@test.local' },
    });
    const holder = await testDb.query.users.findFirst({ where: eq(users.email, 'gail@test.local') });
    const mine = await createTestCaller(holder!).orders.myGroupBookings();
    expect(mine.map((g) => g.orderId)).toEqual([res.orderId]);
    await createTestCaller(holder!).orders.updateMyGroupBooking({ id: mine[0]!.id, details: kennelDetails(['Guest Dog Fixed']) });
    const row = await testDb.query.orderGroupBookings.findFirst({ where: eq(orderGroupBookings.id, mine[0]!.id) });
    expect(row!.dogs.map((d) => d.name)).toEqual(['Guest Dog Fixed']);
  });
});

describe('B) catalogue numbers beside the group dogs', () => {
  it("another club's secretary can neither list this show's entries nor link a dog", async () => {
    const { show, group } = await setup();
    const { user: otherSecretary } = await makeSecretaryWithOrg();
    await expect(createTestCaller(otherSecretary).secretary.groupDogCandidates({ showId: show.id })).rejects.toBeTruthy();
    await expect(
      createTestCaller(otherSecretary).secretary.linkGroupDog({ showId: show.id, id: group.id, dogIndex: 0, dogName: 'ARKO v. Haus', entryId: null }),
    ).rejects.toBeTruthy();
  });

  it("a pick made on a stale page (the booker has since changed the dogs) is refused, not put on the wrong dog", async () => {
    const { secretary, booker, show, group, cara2 } = await setup();
    await createTestCaller(booker).orders.updateMyGroupBooking({ id: group.id, details: kennelDetails(['A', 'B', 'C', 'Someone Else']) });
    await expect(
      createTestCaller(secretary).secretary.linkGroupDog({ showId: show.id, id: group.id, dogIndex: 3, dogName: 'cara vom haus', entryId: cara2.id }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    const row = await testDb.query.orderGroupBookings.findFirst({ where: eq(orderGroupBookings.id, group.id) });
    expect(row!.dogs[3]).toEqual({ name: 'Someone Else' });
  });

  it('an exhibitor cannot point a dog at an entry: the entryId they sent is thrown away', async () => {
    const { group } = await setup();
    expect(group.dogs.every((d) => d.entryId === undefined)).toBe(true);
  });

  it('matches by name (case, spaces, punctuation, "v." for "vom", import tags) to print the number; unmatched and ambiguous print the name only', async () => {
    const { show } = await setup();
    const { dogs } = await catalogueDogs(show.id);
    expect(dogs).toEqual([
      { name: 'ARKO v. Haus', catalogueNumber: '4711' },
      { name: 'BELLAS PRIDE', catalogueNumber: '4712' },
      { name: 'Nobody Entered', catalogueNumber: null },
      { name: 'cara vom haus', catalogueNumber: null }, // two entries share the name - never guessed
    ]);
  });

  it("the secretary sees each dog's match, picks the entry for the ambiguous one, and the catalogue (and its hash) follow", async () => {
    const { secretary, show, group, cara2 } = await setup();
    const summary = await createTestCaller(secretary).secretary.getExtrasSummary({ showId: show.id });
    expect(summary.groupBookings[0]!.resolvedDogs.map((d) => d.match)).toEqual(['name', 'name', 'none', 'ambiguous']);
    const before = await catalogueDogs(show.id);

    const candidates = await createTestCaller(secretary).secretary.groupDogCandidates({ showId: show.id });
    expect(candidates.map((c) => c.catalogueNumber)).toEqual(['4711', '4712', '4713', '4714']);
    await createTestCaller(secretary).secretary.linkGroupDog({ showId: show.id, id: group.id, dogIndex: 3, dogName: 'cara vom haus', entryId: cara2.id });

    const after = await catalogueDogs(show.id);
    expect(after.dogs[3]).toEqual({ name: 'cara vom haus', catalogueNumber: '4714' });
    expect(after.hash).not.toBe(before.hash);

    // A number that changes (re-sort, lock) changes the snapshot too.
    await testDb.update(entries).set({ catalogueNumber: '5000' }).where(eq(entries.id, cara2.id));
    const renumbered = await catalogueDogs(show.id);
    expect(renumbered.dogs[3]!.catalogueNumber).toBe('5000');
    expect(renumbered.hash).not.toBe(after.hash);
  });

  it("the secretary's pick stays when the booker edits other names, and goes when that dog is renamed", async () => {
    const { secretary, booker, show, group, cara2 } = await setup();
    await createTestCaller(secretary).secretary.linkGroupDog({ showId: show.id, id: group.id, dogIndex: 3, dogName: 'cara vom haus', entryId: cara2.id });

    await createTestCaller(booker).orders.updateMyGroupBooking({
      id: group.id,
      details: kennelDetails(['Cara vom Haus', 'Arko vom Haus']),
    });
    let row = await testDb.query.orderGroupBookings.findFirst({ where: eq(orderGroupBookings.id, group.id) });
    expect(row!.dogs).toEqual([{ name: 'Cara vom Haus', entryId: cara2.id }, { name: 'Arko vom Haus' }]);

    await createTestCaller(booker).orders.updateMyGroupBooking({
      id: group.id,
      details: kennelDetails(['Carla vom Haus', 'Arko vom Haus']),
    });
    row = await testDb.query.orderGroupBookings.findFirst({ where: eq(orderGroupBookings.id, group.id) });
    expect(row!.dogs).toEqual([{ name: 'Carla vom Haus' }, { name: 'Arko vom Haus' }]);
  });

  it('the printed catalogue shows the number beside a matched dog and the name alone for an unmatched one', async () => {
    const { show } = await setup();
    const pdf = await renderCatalogueFromSnapshot(await buildCatalogueSnapshot(testDb, show.id), 'by-class');
    const dir = mkdtempSync(path.join(tmpdir(), 'group-numbers-'));
    try {
      const file = path.join(dir, 'doc.pdf');
      writeFileSync(file, pdf);
      const text = execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' }).replace(/[ \t]+/g, ' ');
      expect(text).toMatch(/1\. 4711 ARKO V\. HAUS/);
      expect(text).toMatch(/2\. 4712 BELLAS PRIDE/);
      expect(text).toMatch(/3\. NOBODY ENTERED/);
      expect(text).toMatch(/4\. CARA VOM HAUS/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the secretary can only pick a confirmed entry at this show; exhibitors cannot use the picker at all', async () => {
    const { secretary, booker, show, group } = await setup();
    const elsewhere = await makeShow({ organisationId: show.organisationId, breedId: show.breedId!, showRuleset: 'wusv' });
    const d = await makeDog({ ownerId: booker.id, registeredName: 'Far Away' });
    const farEntry = await makeEntry({ showId: elsewhere.id, dogId: d.id, exhibitorId: booker.id });
    await expect(
      createTestCaller(secretary).secretary.linkGroupDog({ showId: show.id, id: group.id, dogIndex: 0, dogName: 'ARKO v. Haus', entryId: farEntry!.id }),
    ).rejects.toThrow(/not a confirmed entry at this show/);

    await expect(createTestCaller(booker).secretary.groupDogCandidates({ showId: show.id })).rejects.toBeTruthy();
    await expect(
      createTestCaller(booker).secretary.linkGroupDog({ showId: show.id, id: group.id, dogIndex: 0, dogName: 'ARKO v. Haus', entryId: null }),
    ).rejects.toBeTruthy();
    await expect(createTestCaller(booker).secretary.getExtrasSummary({ showId: show.id })).rejects.toBeTruthy();
  });

  it("no exhibitor-facing answer carries anyone else's entry: not its id, its registered name or its number", async () => {
    const { secretary, booker, show, group, orderId, arko, bella, cara1, cara2 } = await setup();
    await createTestCaller(secretary).secretary.linkGroupDog({ showId: show.id, id: group.id, dogIndex: 3, dogName: 'cara vom haus', entryId: cara2.id });
    // The booker has an entry of their own too, so their entry page is reachable.
    const own = await makeDog({ ownerId: booker.id, registeredName: 'Own Dog' });
    const ownOrder = await makeOrder({ showId: show.id, exhibitorId: booker.id, status: 'paid', totalAmount: 0 });
    const ownEntry = await makeEntry({ showId: show.id, dogId: own.id, exhibitorId: booker.id, orderId: ownOrder.id });

    const caller = createTestCaller(booker);
    const answers = JSON.stringify([
      await caller.orders.myGroupBookings(),
      await caller.orders.myExtrasOnlyOrders(),
      await caller.entries.getById({ id: ownEntry!.id }),
      await caller.orders.updateMyGroupBooking({ id: group.id, details: kennelDetails(['cara vom haus', 'BELLAS PRIDE']) }),
    ]);
    expect(answers).toContain(orderId);
    for (const e of [arko, bella, cara1, cara2]) expect(answers).not.toContain(e.id);
    // Looked for outside the ids: a random id can hold "4711" by chance, which
    // failed this test on 22 Dec 2026 with nothing leaked.
    const withoutIds = answers.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'id').replace(/-[0-9a-f]{8}@/g, '@');
    for (const n of ['4711', '4712', '4713', '4714']) expect(withoutIds).not.toContain(n);
    expect(answers).not.toContain('Arko vom Haus (IMP DEU)');
    expect(answers).not.toContain("Bella's Pride");
    expect(answers).not.toContain('entryId');
  });
});
