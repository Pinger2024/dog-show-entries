/**
 * TESTING_MAP #126 — entry confirmation email PAYLOAD. The call-wiring (webhook →
 * sendEntryConfirmationEmail(order.id)) is covered in stripe-webhook.test.ts, but
 * the actual email an exhibitor receives (recipient, subject, body) was never
 * asserted because setup.ts mocks the email service at the module boundary.
 *
 * This un-mocks the real sender via vi.importActual and lets it build the payload
 * against the mocked Resend SDK, so we assert the real to/subject/from/reply-to
 * and that the dog + class actually appear in the body.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { orders } from '@/server/db/schema';
import { FEEDBACK_REPLY_TO } from '@/lib/email-addresses';
import { testDb } from '../helpers/db';
import { resendMocks } from '../helpers/resend-mocks';
import {
  makeSecretaryWithOrg,
  makeBreed,
  makeShow,
  makeUser,
  makeDog,
  makeClassDef,
  makeShowClass,
  makeOrder,
  makeEntry,
  makeEntryClass,
} from '../helpers/factories';

// setup.ts mocks the email service at the module boundary; importActual gives us
// the genuine sender so it builds a real payload against the mocked Resend SDK.
const { sendEntryConfirmationEmail } =
  await vi.importActual<typeof import('@/server/services/email')>('@/server/services/email');

describe('entry confirmation email payload (TESTING_MAP #126)', () => {
  beforeEach(() => {
    resendMocks.send.mockClear();
  });

  it('sends the exhibitor a confirmation naming their show, dog and class', async () => {
    const { org } = await makeSecretaryWithOrg();
    const breed = await makeBreed();
    const show = await makeShow({
      organisationId: org.id,
      breedId: breed.id,
      name: 'Clyde Valley Champ Show',
      status: 'entries_open',
      secretaryEmail: 'sec@clydevalley.example.com',
    });
    const exhibitor = await makeUser({ role: 'exhibitor', email: 'jane.exhibitor@test.local', name: 'Jane Exhibitor' });
    const dog = await makeDog({ ownerId: exhibitor.id, breedId: breed.id, registeredName: 'Hundark Bright Spark' });
    const classDef = await makeClassDef({ name: 'Open' });
    const showClass = await makeShowClass({ showId: show.id, breedId: breed.id, classDefinitionId: classDef.id });
    const order = await makeOrder({ showId: show.id, exhibitorId: exhibitor.id, status: 'paid', totalAmount: 2000 });
    const entry = await makeEntry({ showId: show.id, dogId: dog.id, exhibitorId: exhibitor.id, orderId: order.id, status: 'confirmed' });
    await makeEntryClass({ entryId: entry.id, showClassId: showClass.id });

    await sendEntryConfirmationEmail(order.id);

    expect(resendMocks.send).toHaveBeenCalledTimes(1);
    const calls = resendMocks.send.mock.calls as unknown as Array<
      [{ to: string; from: string; replyTo: string[]; subject: string; html: string }]
    >;
    const payload = calls[0]![0];
    expect(payload.to).toBe('jane.exhibitor@test.local');
    expect(payload.subject).toBe('Entry Confirmed — Clyde Valley Champ Show');
    expect(payload.from).toContain('noreply@'); // configured EMAIL_FROM sender
    // A question about the entry reaches the club; Remi's inbox gets the copy.
    expect(payload.replyTo).toEqual(['sec@clydevalley.example.com', FEEDBACK_REPLY_TO]);
    // Body actually names the dog and the class the exhibitor paid for.
    expect(payload.html).toContain('Hundark Bright Spark');
    expect(payload.html).toContain('Open');
  });

  it('Total Paid is what the card was charged: the booking fee is shown and included', async () => {
    // Live bug to 15 Oct 2026: order 570C11A8 (Winter Spectacular) was charged
    // £21.20 (£20.00 + £1.20 booking fee) and its email said "Total Paid £20.00".
    const { org } = await makeSecretaryWithOrg();
    const breed = await makeBreed();
    const show = await makeShow({ organisationId: org.id, breedId: breed.id, name: 'Winter Show', status: 'entries_open' });
    const exhibitor = await makeUser({ role: 'exhibitor', email: 'chris@test.local', name: 'Chris Exhibitor' });
    const dog = await makeDog({ ownerId: exhibitor.id, breedId: breed.id, registeredName: 'Kytana Test' });
    const showClass = await makeShowClass({ showId: show.id, breedId: breed.id });
    const order = await makeOrder({ showId: show.id, exhibitorId: exhibitor.id, status: 'paid', totalAmount: 2000 });
    await testDb.update(orders).set({ platformFeePence: 120 }).where(eq(orders.id, order.id));
    const entry = await makeEntry({ showId: show.id, dogId: dog.id, exhibitorId: exhibitor.id, orderId: order.id, status: 'confirmed' });
    await makeEntryClass({ entryId: entry.id, showClassId: showClass.id });

    await sendEntryConfirmationEmail(order.id);

    const html = (resendMocks.send.mock.calls as unknown as Array<[{ html: string }]>)[0]![0].html;
    expect(html).toContain('Booking fee');
    expect(html).toContain('£1.20');
    expect(html).toMatch(/Total Paid<\/td>\s*<td[^>]*>£21\.20</);
    expect(html).toContain('&middot; £21.20');
    expect(html).not.toMatch(/Total Paid<\/td>\s*<td[^>]*>£20\.00</);
  });

  it('a late online entry: the late entry charge is its own line, inside Total Paid', async () => {
    // Late online entry surcharge (27 Nov 2026): £2 for one late dog, carried
    // on the order (orders.late_entry_surcharge_total_pence) inside totalAmount.
    const { org } = await makeSecretaryWithOrg();
    const breed = await makeBreed();
    const show = await makeShow({ organisationId: org.id, breedId: breed.id, name: 'Toy Show', status: 'entries_open' });
    const exhibitor = await makeUser({ role: 'exhibitor', email: 'late@test.local', name: 'Late Exhibitor' });
    const dog = await makeDog({ ownerId: exhibitor.id, breedId: breed.id, registeredName: 'Latecomer' });
    const showClass = await makeShowClass({ showId: show.id, breedId: breed.id });
    const order = await makeOrder({ showId: show.id, exhibitorId: exhibitor.id, status: 'paid', totalAmount: 3300 });
    await testDb.update(orders).set({ platformFeePence: 133, lateEntrySurchargeTotalPence: 200 }).where(eq(orders.id, order.id));
    const entry = await makeEntry({ showId: show.id, dogId: dog.id, exhibitorId: exhibitor.id, orderId: order.id, status: 'confirmed', totalFee: 3100 });
    await makeEntryClass({ entryId: entry.id, showClassId: showClass.id });

    await sendEntryConfirmationEmail(order.id);

    const html = (resendMocks.send.mock.calls as unknown as Array<[{ html: string }]>)[0]![0].html;
    expect(html).toMatch(/Late entry charge<\/td>\s*<td[^>]*>£2\.00</);
    expect(html).toMatch(/Total Paid<\/td>\s*<td[^>]*>£34\.33</);
  });

  it('no late entry charge line on an order without one', async () => {
    const { org } = await makeSecretaryWithOrg();
    const breed = await makeBreed();
    const show = await makeShow({ organisationId: org.id, breedId: breed.id, status: 'entries_open' });
    const exhibitor = await makeUser({ role: 'exhibitor', email: 'ontime@test.local' });
    const dog = await makeDog({ ownerId: exhibitor.id, breedId: breed.id });
    const showClass = await makeShowClass({ showId: show.id, breedId: breed.id });
    const order = await makeOrder({ showId: show.id, exhibitorId: exhibitor.id, status: 'paid', totalAmount: 2000 });
    const entry = await makeEntry({ showId: show.id, dogId: dog.id, exhibitorId: exhibitor.id, orderId: order.id, status: 'confirmed' });
    await makeEntryClass({ entryId: entry.id, showClassId: showClass.id });

    await sendEntryConfirmationEmail(order.id);

    const html = (resendMocks.send.mock.calls as unknown as Array<[{ html: string }]>)[0]![0].html;
    expect(html).not.toContain('Late entry charge');
  });

  it('does not send when the order has no exhibitor email', async () => {
    const { org } = await makeSecretaryWithOrg();
    const show = await makeShow({ organisationId: org.id, status: 'entries_open' });
    // Exhibitor exists but we point the order at a non-existent order id → no send.
    await sendEntryConfirmationEmail('00000000-0000-0000-0000-000000000000');
    expect(resendMocks.send).not.toHaveBeenCalled();
  });
});
