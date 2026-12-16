import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { GroupExtrasPanel } from '@/components/group-bookings/group-extras-panel';
import { GroupBookingForm, emptyGroupForm } from '@/components/group-bookings/group-booking-form';
import { ExtrasOnlyConfirmation } from '@/app/(shows)/shows/[id]/enter/extras-only-confirmation';
import type { GroupBookingDetails } from '@/lib/group-bookings';

/**
 * The Kennel / Progeny Group screens, rendered: the words an exhibitor sees,
 * the starting number of dog boxes, the soft reminders (never a block), the
 * club's per-order limit, and the groups on the confirmation.
 */
const noop = () => {};
const html = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/&#x27;|&#39;/g, "'");
const kennelItem = { id: 'k1', name: 'Kennel Group', priceInPence: 1000, kind: 'kennel_group' as const, maxPerOrder: null };
const vomHaus: GroupBookingDetails = {
  groupType: 'kennel',
  kennelName: 'vom Haus',
  coat: 'long_stock',
  dogs: [{ name: 'Arko vom Haus' }, { name: 'Bella vom Haus' }],
};

describe('group booking screens', () => {
  it('an empty Kennel Group panel offers "Add a Kennel Group" and shows the price per group', () => {
    const out = html(<GroupExtrasPanel item={kennelItem} groups={[]} onAdd={noop} onUpdate={noop} onRemove={noop} />);
    expect(out).toContain('Add a Kennel Group');
    expect(out).toContain('£10.00 each group');
  });

  it('a free group says Free', () => {
    const out = html(
      <GroupExtrasPanel item={{ ...kennelItem, priceInPence: 0 }} groups={[]} onAdd={noop} onUpdate={noop} onRemove={noop} />,
    );
    expect(out).toContain('Free');
  });

  it('a group in the basket shows its title and dogs, with Change and Remove', () => {
    const out = html(
      <GroupExtrasPanel item={kennelItem} groups={[{ id: 'g1', details: vomHaus }]} onAdd={noop} onUpdate={noop} onRemove={noop} />,
    );
    expect(out).toContain('Kennel Group: vom Haus (Long Coat)');
    expect(out).toContain('Arko vom Haus');
    expect(out).toContain('Change');
    expect(out).toContain('Remove');
    expect(out).toContain('Add another Kennel Group');
  });

  it("at the club's per-order limit (counting groups already bought) it stops offering another", () => {
    const out = html(
      <GroupExtrasPanel
        item={{ ...kennelItem, maxPerOrder: 2 }}
        groups={[{ id: 'g1', details: vomHaus }]}
        alreadyOnOrder={1}
        onAdd={noop}
        onUpdate={noop}
        onRemove={noop}
      />,
    );
    expect(out).not.toContain('Add another Kennel Group');
    expect(out).toContain('The club allows up to 2 Kennel Groups per order.');
    expect(out).toContain('You have already booked 1 Kennel Group on this order.');
  });

  it('the Kennel Group form starts with 3 dog boxes, Long Coat / Short Coat, and the rules', () => {
    const out = html(
      <GroupBookingForm groupType="kennel" value={emptyGroupForm('kennel')} onChange={noop} idPrefix="t" />,
    );
    expect(out.match(/id="t-dog-\d+"/g)).toHaveLength(3);
    expect(out).toContain('Long Coat');
    expect(out).toContain('Short Coat');
    expect(out).not.toContain('Standard Coat');
    expect(out).toContain('Add another dog');
  });

  it('the Progeny Group form starts with 5 dog boxes and asks sire or dam', () => {
    const out = html(
      <GroupBookingForm groupType="progeny" value={emptyGroupForm('progeny')} onChange={noop} idPrefix="t" />,
    );
    expect(out.match(/id="t-dog-\d+"/g)).toHaveLength(5);
    expect(out).toContain('Sire (the father)');
    expect(out).toContain('Dam (the mother)');
  });

  it('too few dogs is a gentle reminder that says they can still book', () => {
    const out = html(
      <GroupBookingForm
        groupType="kennel"
        value={{ ...emptyGroupForm('kennel'), kennelName: 'vom Haus', coat: 'stock', dogs: ['Arko', '', ''] }}
        onChange={noop}
        idPrefix="t"
      />,
    );
    expect(out).toContain('A Kennel Group is usually 3 to 5 dogs. You have named 1.');
    expect(out).toContain('You can still book');
  });

  it('the no-dog confirmation lists each group with its dogs', () => {
    const out = html(
      <ExtrasOnlyConfirmation
        showName="British Sieger"
        showSlugOrId="sieger"
        startDate="2027-09-01"
        orderId="abcdef12-0000-0000-0000-000000000000"
        paymentAmount={1000}
        items={[]}
        groups={[{ id: 'g1', name: 'Kennel Group', unitPrice: 1000, details: vomHaus }]}
        catalogueNote={null as never}
        hasParking={false}
      />,
    );
    expect(out).toContain('Kennel Group: vom Haus (Long Coat)');
    expect(out).toContain('Bella vom Haus');
  });
});
