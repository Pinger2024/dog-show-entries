import { describe, it, expect } from 'vitest';
import { cartReducer, initialState, type CartState } from '@/app/(shows)/shows/[id]/enter/use-entry-cart';

/**
 * The Progeny Group tickbox in the entry basket (regional shows; Mandy,
 * 16 Dec 2026): per dog, unticked unless ticked, set on the review screen by
 * cart row, and a tick never carries over to a different dog.
 */
function withDog(dogId = 'dog-1'): CartState {
  let s = cartReducer(initialState, { type: 'START_NEW_ENTRY', skipToStep: 'select_dog', entryType: 'standard' });
  s = cartReducer(s, { type: 'SET_DOG', dogId, dogName: 'Arko', breedName: 'German Shepherd Dog' });
  return cartReducer(s, { type: 'SET_CLASSES', classIds: ['c1'], classNames: ['Open Dog'], totalFee: 2000, isNfc: false });
}

describe('entry cart - Progeny Group tickbox', () => {
  it('starts unticked', () => {
    expect(withDog().entries[0]!.progenyGroupConsent ?? false).toBe(false);
  });

  it('ticks and unticks one row only', () => {
    let s = withDog('dog-1');
    s = cartReducer(s, { type: 'START_NEW_ENTRY', skipToStep: 'select_dog', entryType: 'standard' });
    s = cartReducer(s, { type: 'SET_DOG', dogId: 'dog-2', dogName: 'Bella', breedName: 'German Shepherd Dog' });
    const [a, b] = s.entries;
    s = cartReducer(s, { type: 'SET_PROGENY_CONSENT', entryId: a!.id, consent: true });
    expect(s.entries.find((e) => e.id === a!.id)!.progenyGroupConsent).toBe(true);
    expect(s.entries.find((e) => e.id === b!.id)!.progenyGroupConsent ?? false).toBe(false);
    s = cartReducer(s, { type: 'SET_PROGENY_CONSENT', entryId: a!.id, consent: false });
    expect(s.entries.find((e) => e.id === a!.id)!.progenyGroupConsent).toBe(false);
  });

  it('editing the classes keeps the tick; choosing a different dog clears it', () => {
    let s = withDog('dog-1');
    const id = s.entries[0]!.id;
    s = cartReducer(s, { type: 'SET_PROGENY_CONSENT', entryId: id, consent: true });
    s = cartReducer(s, { type: 'EDIT_ENTRY', entryId: id });
    s = cartReducer(s, { type: 'SET_CLASSES', classIds: ['c2'], classNames: ['Working Dog'], totalFee: 2000, isNfc: false });
    expect(s.entries[0]!.progenyGroupConsent).toBe(true);
    s = cartReducer(s, { type: 'EDIT_ENTRY', entryId: id });
    s = cartReducer(s, { type: 'SET_DOG', dogId: 'dog-1', dogName: 'Arko', breedName: 'German Shepherd Dog' });
    expect(s.entries[0]!.progenyGroupConsent).toBe(true);
    s = cartReducer(s, { type: 'SET_DOG', dogId: 'dog-9', dogName: 'Zorro', breedName: 'German Shepherd Dog' });
    expect(s.entries[0]!.progenyGroupConsent).toBe(false);
  });
});
