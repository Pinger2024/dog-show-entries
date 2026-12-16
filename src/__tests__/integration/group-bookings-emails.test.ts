/**
 * Kennel / Progeny Groups in the emails (British Sieger, Dec 2026): the
 * exhibitor's receipt, the secretary's notice and the add-extras receipt
 * list each group under its line - the kennel or parent, the coat and the
 * dogs - so the exhibitor can check what they booked and the secretary
 * sees it without opening Remi. Names are typed by exhibitors, so they are
 * escaped.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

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

function sentHtml(i = 0): string {
  return ((resendMocks.send.mock.calls as unknown as unknown[][])[i]?.[0] as { html: string }).html;
}

async function groupOrder() {
  const exhibitor = await makeUser({ role: 'exhibitor', email: 'bea@example.test', name: 'Bea Breeder' });
  const org = await makeOrg({ name: 'GSDL BRG', contactEmail: 'sec@example.test' });
  const breed = await makeBreed();
  const show = await makeShow({
    organisationId: org.id,
    breedId: breed.id,
    name: 'British Sieger',
    secretaryEmail: 'sec@example.test',
    showRuleset: 'wusv',
  });
  const kennel = await makeSundryItem({ showId: show.id, name: 'Kennel Group', priceInPence: 1000, kind: 'kennel_group' });
  const progeny = await makeSundryItem({ showId: show.id, name: 'Progeny Group', priceInPence: 0, kind: 'progeny_group' });
  const order = await makeOrder({ showId: show.id, exhibitorId: exhibitor.id, status: 'paid', totalAmount: 1000 });
  const { orderSundryItemIds } = await writeOrderSundryLines(testDb, {
    orderId: order.id,
    lines: [
      { sundryItemId: kennel.id, quantity: 1, unitPrice: 1000 },
      { sundryItemId: progeny.id, quantity: 1, unitPrice: 0 },
    ],
    groupBookings: [
      {
        sundryItemId: kennel.id,
        groupType: 'kennel',
        kennelName: 'vom <b>Haus</b>',
        coat: 'long_stock',
        dogs: [{ name: 'Arko vom Haus' }, { name: 'Bella vom Haus' }, { name: 'Cara vom Haus' }],
      },
      {
        sundryItemId: progeny.id,
        groupType: 'progeny',
        parentRole: 'dam',
        parentName: 'Zara vom Haus',
        dogs: [{ name: 'Pup One' }, { name: 'Pup Two' }],
      },
    ],
  });
  return { order, kennel, progeny, orderSundryItemIds };
}

function expectGroups(html: string) {
  expect(html).toContain('Kennel Group: vom &lt;b&gt;Haus&lt;/b&gt; (Long Coat)');
  expect(html).not.toContain('<b>Haus</b>');
  expect(html).toContain('Arko vom Haus');
  expect(html).toContain('Cara vom Haus');
  expect(html).toContain('Progeny Group: Dam group - Zara vom Haus');
  expect(html).toContain('Pup Two');
}

describe('Kennel / Progeny Groups in the emails', () => {
  it("the exhibitor's receipt lists each group with its dogs (escaped)", async () => {
    const { order } = await groupOrder();
    await sendEntryConfirmationEmail(order.id);
    expect(resendMocks.send).toHaveBeenCalledTimes(1);
    expectGroups(sentHtml());
  });

  it("the secretary's notice lists each group with its dogs", async () => {
    const { order } = await groupOrder();
    await sendSecretaryNotificationEmail(order.id);
    expect(resendMocks.send).toHaveBeenCalledTimes(1);
    expectGroups(sentHtml());
  });

  it('the add-extras receipt lists the groups bought with those lines', async () => {
    const { order, kennel, progeny, orderSundryItemIds } = await groupOrder();
    await sendExtrasAddedEmail(
      order.id,
      undefined,
      [
        { sundryItemId: kennel.id, quantity: 1, unitPrice: 1000 },
        { sundryItemId: progeny.id, quantity: 1, unitPrice: 0 },
      ],
      0,
      orderSundryItemIds,
    );
    expect(resendMocks.send).toHaveBeenCalledTimes(1);
    expectGroups(sentHtml());
  });
});
