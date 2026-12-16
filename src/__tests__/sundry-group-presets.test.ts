import { describe, expect, it } from 'vitest';
import { presetPriceMissing, presetsForShow } from '@/app/(secretary)/secretary/shows/[id]/_components/sundry-item-manager';

// Mandy found the extras quick-pick list had no Kennel / Progeny Group on a
// regional show (demo walk, 16 Dec 2026): the secretary had to know to use
// "Create custom item instead". They are quick picks on regionals only.
describe('extras quick picks', () => {
  it('offers Kennel Group and Progeny Group on a regional show', () => {
    const kinds = presetsForShow('wusv').map((p) => p.kind);
    expect(kinds).toContain('kennel_group');
    expect(kinds).toContain('progeny_group');
  });

  it('never offers them on an RKC show', () => {
    const kinds = presetsForShow('rkc').map((p) => p.kind);
    expect(kinds).not.toContain('kennel_group');
    expect(kinds).not.toContain('progeny_group');
  });

  it('a group may be priced £0 but the price must be typed', () => {
    const kennel = presetsForShow('wusv').find((p) => p.kind === 'kennel_group')!;
    expect(presetPriceMissing(kennel, '0')).toBe(false);
    expect(presetPriceMissing(kennel, '10')).toBe(false);
    expect(presetPriceMissing(kennel, '')).toBe(true);
  });

  it('other quick picks still need a price above £0', () => {
    const catalogue = presetsForShow('wusv').find((p) => p.kind === 'printed_catalogue')!;
    expect(presetPriceMissing(catalogue, '0')).toBe(true);
    expect(presetPriceMissing(catalogue, '3')).toBe(false);
  });
});
