/**
 * Who a reply reaches, email by email (src/lib/email-reply-to.ts owns the
 * rule). A judge replied to a regional's offer asking "Only long coat?????"
 * (15 Dec 2026) and it reached Remi's inbox, never the club.
 *
 * The real senders run here against the mocked Resend SDK: setup.ts stubs the
 * email service at the module boundary, so importActual brings it back.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { judgeAssignments, shows } from '@/server/db/schema';
import { FEEDBACK_REPLY_TO } from '@/lib/email-addresses';
import { testDb } from '../helpers/db';
import { createTestCaller } from '../helpers/context';
import { resendMocks } from '../helpers/resend-mocks';
import {
  makeSecretaryWithOrgAndBreed,
  makeShow,
  makeShowClass,
  makeUser,
  makeDog,
  makeOrder,
  makeEntry,
  makeEntryClass,
  makeJudge,
  makeJudgeAssignment,
} from '../helpers/factories';
import { POST as judgeContractPOST } from '@/app/api/judge-contract/[token]/route';
import { POST as resultsApprovalPOST } from '@/app/api/results-approval/[token]/route';

vi.mock('@/server/services/judge-contract-pdf', () => ({
  generateJudgeContractPdf: vi.fn(async () => ({ status: 'generated' })),
}));

const email = await vi.importActual<typeof import('@/server/services/email')>('@/server/services/email');

const CLUB = 'secretary@longcoat.example.com';
const JUDGE = 'judge@example.com';
const EXHIBITOR = 'jane@example.com';

type Sent = { to: string | string[]; replyTo: string[]; subject: string; html: string };
const sent = () => (resendMocks.send.mock.calls as unknown as [Sent][]).map((c) => c[0]);
const last = () => sent().at(-1)!;

async function regional() {
  const { user, org, breed } = await makeSecretaryWithOrgAndBreed();
  const show = await makeShow({
    organisationId: org.id,
    breedId: breed.id,
    name: 'National Longcoat GSD Regional Show',
    showRuleset: 'wusv',
    secretaryEmail: CLUB,
    status: 'entries_open',
  });
  const [long] = await Promise.all([
    makeShowClass({ showId: show.id, breedId: breed.id, sex: 'dog', svCoatType: 'long_stock' }),
    makeShowClass({ showId: show.id, breedId: breed.id, sex: 'dog', svCoatType: 'stock' }),
  ]);
  const judge = await makeJudge({ contactEmail: JUDGE });
  await makeJudgeAssignment({ showId: show.id, judgeId: judge.id, breedId: breed.id, sex: 'dog', kind: 'breed' });
  return { caller: createTestCaller(user), show, judge, breed, long: long!, user };
}

async function paidOrder(r: Awaited<ReturnType<typeof regional>>) {
  const exhibitor = await makeUser({ role: 'exhibitor', email: EXHIBITOR, name: 'Jane' });
  const dog = await makeDog({ ownerId: exhibitor.id, breedId: r.breed.id });
  const order = await makeOrder({ showId: r.show.id, exhibitorId: exhibitor.id, status: 'paid', totalAmount: 2000 });
  const entry = await makeEntry({ showId: r.show.id, dogId: dog.id, exhibitorId: exhibitor.id, orderId: order.id, status: 'confirmed' });
  await makeEntryClass({ entryId: entry.id, showClassId: r.long.id });
  return order;
}

const form = (path: string, fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return new NextRequest(`http://localhost${path}`, { method: 'POST', body: fd });
};
const params = (token: string) => ({ params: Promise.resolve({ token }) });

beforeEach(() => {
  resendMocks.send.mockClear();
});

describe('replies to a club\'s emails go to the club, with a copy to Remi', () => {
  const toClub = [CLUB, FEEDBACK_REPLY_TO];

  it("a judge's offer, and it names the coats", async () => {
    const { caller, show, judge } = await regional();
    const contract = await caller.secretary.sendJudgeOffer({ showId: show.id, judgeId: judge.id, judgeEmail: JUDGE });
    expect(last().replyTo).toEqual(toClub);
    expect(last().html).toContain('Long Coat and Short Coat');

    await caller.secretary.resendJudgeOffer({ contractId: contract.id });
    expect(sent()).toHaveLength(2);
    expect(last().replyTo).toEqual(toClub);
  });

  it('the entry confirmation, extras, catalogue and critique link', async () => {
    const r = await regional();
    const order = await paidOrder(r);
    await email.sendEntryConfirmationEmail(order.id);
    await email.sendExtrasAddedEmail(order.id, undefined, [], 0);
    await email.sendCatalogueReadyEmail(order.id);
    const show = (await testDb.query.shows.findFirst({ where: eq(shows.id, r.show.id), with: { organisation: true } }))!;
    const critique = { judgeName: 'J', email: JUDGE, showName: show.name, showDate: show.startDate, link: 'https://x.example', show };
    await email.sendCritiqueInviteEmail(critique);
    await email.sendCritiqueReminderEmail(critique);
    expect(sent().map((s) => [s.subject.split(' — ')[0], s.replyTo])).toEqual([
      ['Entry Confirmed', toClub],
      ['Extras Added', toClub],
      ['Your catalogue is ready', toClub],
      ['Your Critiques', toClub],
      ['A reminder about your critiques', toClub],
    ]);
  });
});

describe('replies to a notice about somebody go to that person, with a copy to Remi', () => {
  it('a new entry: the exhibitor', async () => {
    const order = await paidOrder(await regional());
    await email.sendSecretaryNotificationEmail(order.id);
    expect(last().to).toBe(CLUB);
    expect(last().replyTo).toEqual([EXHIBITOR, FEEDBACK_REPLY_TO]);
  });

  it.each([
    ['accept', 'Judge Accepted'],
    ['decline', 'Judge Declined'],
  ])('an offer answered (%s): the judge', async (action, subject) => {
    const { caller, show, judge } = await regional();
    const contract = await caller.secretary.sendJudgeOffer({ showId: show.id, judgeId: judge.id, judgeEmail: JUDGE });
    resendMocks.send.mockClear();
    const token = contract.offerToken!;
    await judgeContractPOST(form(`/api/judge-contract/${token}`, { action }), params(token));
    expect(last().subject).toContain(subject);
    expect(last().replyTo).toEqual([JUDGE, FEEDBACK_REPLY_TO]);
  });

  it.each([
    ['approve', 'Results Approved'],
    ['query', 'Results Query'],
  ])('results answered (%s): the judge', async (action, subject) => {
    const { show } = await regional();
    const token = crypto.randomUUID();
    await testDb.update(judgeAssignments).set({ approvalToken: token, approvalStatus: 'pending' }).where(eq(judgeAssignments.showId, show.id));
    await resultsApprovalPOST(form(`/api/results-approval/${token}`, { action, note: 'Please check class 4' }), params(token));
    expect(last().subject).toContain(subject);
    expect(last().replyTo).toEqual([JUDGE, FEEDBACK_REPLY_TO]);
  });

  it('a support request: whoever asked', async () => {
    const asker = await makeUser({ role: 'exhibitor', email: EXHIBITOR, name: 'Jane' });
    await createTestCaller(asker).feedback.submit({
      subject: 'Help', body: 'I cannot find my entry', feedbackType: 'general', pageUrl: 'https://x.example/entries',
    } as never);
    expect(last().replyTo).toEqual([EXHIBITOR, FEEDBACK_REPLY_TO]);
  });
});
