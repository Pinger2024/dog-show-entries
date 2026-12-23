import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  cartReducer,
  checkoutExtras,
  initialState,
  loadSavedState,
  type CartState,
} from '@/app/(shows)/shows/[id]/enter/use-entry-cart';
import { groupBookingInputSchema, type GroupBookingDetails } from '@/lib/group-bookings';

/**
 * Kennel Groups in the entry basket (British Sieger, Dec 2026).
 * Each group is its own basket line with its dogs; checkout sends one sundry
 * line per group ITEM (quantity = how many groups) plus each group's details,
 * which the server matches up (services/group-bookings.ts).
 */
const KG = '11111111-1111-4111-8111-111111111111';
const KG2 = '22222222-2222-4222-8222-222222222222';
const CAT = '33333333-3333-4333-8333-333333333333';

const kennel = (name: string): GroupBookingDetails => ({
  kennelName: name,
  coat: 'long_stock',
  dogs: [{ name: 'Arko' }, { name: 'Bella' }, { name: 'Cara' }],
});
// A second Kennel Group item (say a club with a cheaper "members' group").
const shortCoat: GroupBookingDetails = {
  kennelName: 'Zorro',
  coat: 'stock',
  dogs: [{ name: 'One' }],
};

function withGroups(): CartState {
  let s = cartReducer(initialState, {
    type: 'ADD_GROUP_BOOKING',
    group: { sundryItemId: KG, name: 'Kennel Group', unitPrice: 1000, details: kennel('vom Haus') },
  });
  s = cartReducer(s, {
    type: 'ADD_GROUP_BOOKING',
    group: { sundryItemId: KG, name: 'Kennel Group', unitPrice: 1000, details: kennel('von Hof') },
  });
  s = cartReducer(s, {
    type: 'ADD_GROUP_BOOKING',
    group: { sundryItemId: KG2, name: 'Kennel Group (members)', unitPrice: 0, details: shortCoat },
  });
  return s;
}

describe('entry cart — Kennel Groups', () => {
  it('adds each group as its own line with its own id', () => {
    const s = withGroups();
    expect(s.groupBookings).toHaveLength(3);
    expect(new Set(s.groupBookings!.map((g) => g.id)).size).toBe(3);
  });

  it('a basket restored from a save made before groups existed has none, and can take one', () => {
    const old = { ...initialState } as CartState;
    delete old.groupBookings;
    expect(checkoutExtras(old)).toEqual({ sundryItems: [], groupBookings: [] });
    const s = cartReducer(old, {
      type: 'ADD_GROUP_BOOKING',
      group: { sundryItemId: KG, name: 'Kennel Group', unitPrice: 1000, details: kennel('vom Haus') },
    });
    expect(s.groupBookings).toHaveLength(1);
  });

  it('never hands out an id twice after a removal', () => {
    let s = withGroups();
    s = cartReducer(s, { type: 'REMOVE_GROUP_BOOKING', id: s.groupBookings![0].id });
    s = cartReducer(s, {
      type: 'ADD_GROUP_BOOKING',
      group: { sundryItemId: KG, name: 'Kennel Group', unitPrice: 1000, details: kennel('Third') },
    });
    expect(new Set(s.groupBookings!.map((g) => g.id)).size).toBe(3);
  });

  it('changes and removes only the group asked for', () => {
    let s = withGroups();
    const [first, second] = s.groupBookings!;
    s = cartReducer(s, { type: 'UPDATE_GROUP_BOOKING', id: second.id, patch: { details: kennel('Renamed') } });
    expect(s.groupBookings![0].details).toEqual(first.details);
    expect(s.groupBookings![1].details).toMatchObject({ kennelName: 'Renamed' });
    s = cartReducer(s, { type: 'REMOVE_GROUP_BOOKING', id: first.id });
    expect(s.groupBookings!.map((g) => g.id)).toEqual([second.id, s.groupBookings![1].id]);
    expect(s.groupBookings).toHaveLength(2);
  });

  it('checkout sends one line per group item (quantity = groups) and every group, valid for the server', () => {
    const s = cartReducer(withGroups(), {
      type: 'SET_SUNDRY_ITEM',
      item: { sundryItemId: CAT, name: 'Catalogue', quantity: 2, unitPrice: 500, maxPerOrder: null },
    });
    const out = checkoutExtras(s);
    expect(out.sundryItems).toEqual([
      { sundryItemId: CAT, quantity: 2 },
      { sundryItemId: KG, quantity: 2 },
      { sundryItemId: KG2, quantity: 1 },
    ]);
    expect(out.groupBookings).toHaveLength(3);
    for (const g of out.groupBookings) expect(groupBookingInputSchema.safeParse(g).success).toBe(true);
    expect(out.groupBookings.filter((g) => g.sundryItemId === KG)).toHaveLength(2);
  });

  it('reset empties the groups', () => {
    const s = cartReducer(withGroups(), { type: 'RESET' });
    expect(s.groupBookings ?? []).toHaveLength(0);
  });
});

/**
 * A reload, or the bank's 3-D Secure page sending them back, restores the
 * basket from localStorage. A basket with ONLY groups in it is a real order -
 * it must come back, groups and all, or the exhibitor loses them mid-checkout
 * and the confirmation screen has nothing to show.
 */
describe('entry cart — a basket of groups survives a reload and a 3-D Secure return', () => {
  const SHOW = 'show-groups-restore';
  function stubBrowser(search: string, saved: CartState) {
    const store = new Map<string, string>([[`remi-entry-cart-${SHOW}`, JSON.stringify(saved)]]);
    vi.stubGlobal('window', { location: { search } });
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  }
  afterEach(() => vi.unstubAllGlobals());

  it('reload at review: the groups come back', () => {
    stubBrowser('', { ...withGroups(), step: 'cart_review' });
    const restored = loadSavedState(SHOW);
    expect(restored.step).toBe('cart_review');
    expect(restored.groupBookings).toHaveLength(3);
    expect(checkoutExtras(restored).groupBookings).toHaveLength(3);
  });

  it('3-D Secure success: the confirmation still has the groups', () => {
    stubBrowser('?payment_intent_client_secret=pi_x_secret_y&redirect_status=succeeded', {
      ...withGroups(),
      step: 'payment',
    });
    const restored = loadSavedState(SHOW);
    expect(restored.step).toBe('confirmation');
    expect(restored.groupBookings?.map((g) => g.details)).toEqual(withGroups().groupBookings!.map((g) => g.details));
  });
});
