/**
 * Mandy, 22 Dec 2026 (photo of a Kennel Group receipt): the extras lines read
 * "Kennel Group£10.00". They were laid out with display:flex, which her mail
 * app ignores, so the price ran straight on from the name. Emails use a table
 * for a name-and-price line, as the totals always have.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

vi.mock('@/server/services/email', async () => {
  return await vi.importActual<typeof import('@/server/services/email')>('@/server/services/email');
});

import { resendMocks } from '../helpers/resend-mocks';
import {
  sendEntryConfirmationEmail,
  sendExtrasAddedEmail,
  sendSecretaryNotificationEmail,
} from '@/server/services/email';
import { makeUser, makeOrg, makeBreed, makeShow, makeOrder, makeSundryItem } from '../helpers/factories';
import { testDb } from '../helpers/db';
import { writeOrderSundryLines } from '@/server/services/group-bookings';

beforeEach(() => resendMocks.send.mockClear());

const sentHtml = () =>
  ((resendMocks.send.mock.calls as unknown as unknown[][])[0]?.[0] as { html: string }).html;

/** The name in one table cell, the price in the next. */
function expectPriceInItsOwnCell(html: string) {
  expect(html).toMatch(/<td[^>]*>Printed catalogue x2<\/td>\s*<td[^>]*text-align: right[^>]*>£10\.00<\/td>/);
}

async function catalogueOrder() {
  const exhibitor = await makeUser({ role: 'exhibitor', email: 'bea@example.test', name: 'Bea Breeder' });
  const org = await makeOrg({ name: 'A Club', contactEmail: 'sec@example.test' });
  const breed = await makeBreed();
  const show = await makeShow({ organisationId: org.id, breedId: breed.id, name: 'A Show', secretaryEmail: 'sec@example.test' });
  const item = await makeSundryItem({ showId: show.id, name: 'Printed catalogue', priceInPence: 500 });
  const order = await makeOrder({ showId: show.id, exhibitorId: exhibitor.id, status: 'paid', totalAmount: 1000 });
  const lines = [{ sundryItemId: item.id, quantity: 2, unitPrice: 500 }];
  const { orderSundryItemIds } = await writeOrderSundryLines(testDb, { orderId: order.id, lines });
  return { order, lines, orderSundryItemIds };
}

describe('a name-and-price line in an email', () => {
  it("the buyer's receipt", async () => {
    const { order } = await catalogueOrder();
    await sendEntryConfirmationEmail(order.id);
    expectPriceInItsOwnCell(sentHtml());
  });

  it("the secretary's notice", async () => {
    const { order } = await catalogueOrder();
    await sendSecretaryNotificationEmail(order.id);
    expectPriceInItsOwnCell(sentHtml());
  });

  it('the extras-added receipt', async () => {
    const { order, lines, orderSundryItemIds } = await catalogueOrder();
    await sendExtrasAddedEmail(order.id, undefined, lines, 0, orderSundryItemIds);
    expectPriceInItsOwnCell(sentHtml());
  });

  it('no email is laid out with flex, which some mail apps drop', () => {
    const src = readFileSync(path.join('src', 'server', 'services', 'email.ts'), 'utf8');
    expect(src).not.toMatch(/display: ?flex/);
  });
});
