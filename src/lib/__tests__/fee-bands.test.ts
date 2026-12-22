/**
 * First-entry fee BANDS (27 Nov 2026) — group and general shows charge a
 * dog's first class by what kind of class it is:
 *
 *   UK Toydog Ch 2026: "First class CC breeds £31; non-CC breeds £19; stakes
 *   not entered in breed £19 (£5 if entered in breed); subsequent £5; five or
 *   more dogs £130 — first entry only".
 *   National Terrier Ch: "First entry £28 members / £30 non-members; stakes
 *   £15 as a first entry; subsequent £5".
 *
 * The rule (decided): every normal class is in one band — `cc` (a breed with
 * CCs at this show), `breed` (any other breed class) or `variety` (no breed:
 * AV, AVNSC, stakes). A dog's first-entry fee is the HIGHEST band fee among
 * its normal classes; every other normal class is the subsequent fee. Band
 * price for a declared group: group band ?? show band ?? group base ?? show
 * base.
 */
import { describe, it, expect } from 'vitest';
import {
  buildFeeContext,
  LATE_ENTRY_EXEMPT,
  computeOrderFees,
  firstEntryFeeForBand,
  classFeeBand,
  classPricingInputs,
  type ClassPricing,
  type DogEntryInput,
  type FeeBand,
  type ShowFeeColumns,
} from '../fee-calc';

const TOYDOG: ShowFeeColumns = {
  firstEntryFee: 1900,
  firstEntryFeeCc: 3100,
  firstEntryFeeVariety: null,
  subsequentEntryFee: 500,
  nfcEntryFee: 1000,
  juniorHandlerFee: 500,
  multiDogThreshold: 5,
  multiDogPackagePence: 13000,
};

const NTC: ShowFeeColumns = {
  firstEntryFee: 3000,
  firstEntryFeeCc: null,
  firstEntryFeeVariety: 1500,
  subsequentEntryFee: 500,
  nfcEntryFee: null,
  juniorHandlerFee: null,
  multiDogThreshold: null,
  multiDogPackagePence: null,
};
const NTC_MEMBERS = {
  firstEntryFeePence: 2800,
  firstEntryFeeCcPence: null,
  firstEntryFeeVarietyPence: null,
  multiDogPackagePence: null,
};

const band = (b: FeeBand): ClassPricing => ({ band: b });
const dog = (key: string, ...bands: FeeBand[]): DogEntryInput => ({
  key,
  kind: 'standard',
  classCount: bands.length,
  classPricing: bands.map(band),
});

describe('firstEntryFeeForBand — the ONE resolution: group band ?? show band ?? group base ?? show base', () => {
  it('show only: a blank band is the normal first entry fee', () => {
    const ctx = buildFeeContext({ lateEntry: LATE_ENTRY_EXEMPT.notABasket, show: TOYDOG });
    expect(firstEntryFeeForBand(ctx, 'cc')).toBe(3100);
    expect(firstEntryFeeForBand(ctx, 'breed')).toBe(1900);
    expect(firstEntryFeeForBand(ctx, 'variety')).toBe(1900);
  });

  it("NTC members: a group's blank stakes box falls back to the SHOW's stakes price, not the member base", () => {
    const ctx = buildFeeContext({ lateEntry: LATE_ENTRY_EXEMPT.notABasket, show: NTC, discountGroup: NTC_MEMBERS });
    expect(firstEntryFeeForBand(ctx, 'breed')).toBe(2800);
    expect(firstEntryFeeForBand(ctx, 'variety')).toBe(1500);
    expect(firstEntryFeeForBand(ctx, 'cc')).toBe(2800);
  });

  it("a group's CC box left blank on a show with a CC price charges the show's CC price", () => {
    const ctx = buildFeeContext({ lateEntry: LATE_ENTRY_EXEMPT.notABasket,
      show: TOYDOG,
      discountGroup: { firstEntryFeePence: 1700, firstEntryFeeCcPence: null, firstEntryFeeVarietyPence: null, multiDogPackagePence: null },
    });
    expect(firstEntryFeeForBand(ctx, 'cc')).toBe(3100);
    expect(firstEntryFeeForBand(ctx, 'breed')).toBe(1700);
    expect(firstEntryFeeForBand(ctx, 'variety')).toBe(1700);
  });

  it("a group's own band prices win", () => {
    const ctx = buildFeeContext({ lateEntry: LATE_ENTRY_EXEMPT.notABasket,
      show: TOYDOG,
      discountGroup: { firstEntryFeePence: 1700, firstEntryFeeCcPence: 2900, firstEntryFeeVarietyPence: 1200, multiDogPackagePence: null },
    });
    expect(firstEntryFeeForBand(ctx, 'cc')).toBe(2900);
    expect(firstEntryFeeForBand(ctx, 'breed')).toBe(1700);
    expect(firstEntryFeeForBand(ctx, 'variety')).toBe(1200);
  });
});

describe('computeOrderFees — Toydog bands', () => {
  const ctx = buildFeeContext({ lateEntry: LATE_ENTRY_EXEMPT.notABasket, show: TOYDOG });

  it('a CC dog in a breed class + stakes pays £31 + £5', () => {
    const r = computeOrderFees([dog('a', 'cc', 'variety')], ctx);
    expect(r.total).toBe(3600);
    expect(r.perEntry[0]!.perClassFees).toEqual([3100, 500]);
  });

  it('the first-entry fee sits on the class that earned it, whatever order the classes come in', () => {
    const r = computeOrderFees([dog('a', 'variety', 'cc', 'cc')], ctx);
    expect(r.total).toBe(3100 + 500 + 500);
    expect(r.perEntry[0]!.perClassFees).toEqual([500, 3100, 500]);
  });

  it('a non-CC dog in a breed class + stakes pays £19 + £5', () => {
    const r = computeOrderFees([dog('a', 'breed', 'variety')], ctx);
    expect(r.total).toBe(2400);
  });

  it('a dog only in stakes pays £19', () => {
    expect(computeOrderFees([dog('a', 'variety')], ctx).total).toBe(1900);
    expect(computeOrderFees([dog('a', 'variety', 'variety')], ctx).total).toBe(2400);
  });

  it('5 CC dogs pay the £130 package (5 × £31 = £155)', () => {
    const r = computeOrderFees(['a', 'b', 'c', 'd', 'e'].map((k) => dog(k, 'cc')), ctx);
    expect(r.total).toBe(13000);
    expect(r.multiDogApplied).toBe(true);
    expect(r.multiDogSavings).toBe(2500);
    expect(r.perEntry.map((e) => e.fee)).toEqual([2600, 2600, 2600, 2600, 2600]);
  });

  it('5 non-CC dogs pay their own £95, never the £130 package', () => {
    const r = computeOrderFees(['a', 'b', 'c', 'd', 'e'].map((k) => dog(k, 'breed')), ctx);
    expect(r.total).toBe(9500);
    expect(r.multiDogApplied).toBe(false);
  });

  it('mixed basket: 4 CC + 1 non-CC (£143 own) are capped at £130, and no dog is attributed more than its own first fee', () => {
    const entries = [dog('a', 'cc', 'variety'), dog('b', 'cc'), dog('c', 'cc'), dog('d', 'cc'), dog('e', 'breed')];
    const r = computeOrderFees(entries, ctx);
    expect(r.total).toBe(13000 + 500);
    expect(r.multiDogApplied).toBe(true);
    expect(r.multiDogSavings).toBe(14300 - 13000);
    expect(r.perEntry.reduce((s, e) => s + e.fee, 0)).toBe(r.total);
    const firsts = r.perEntry.map((e) => Math.max(...e.perClassFees));
    expect(firsts.slice(0, 4).every((f) => f <= 3100)).toBe(true);
    expect(firsts[4]!).toBeLessThanOrEqual(1900);
  });

  it('mixed basket: 3 CC + 2 non-CC (£131 own) are capped at £130', () => {
    const r = computeOrderFees([dog('a', 'cc'), dog('b', 'breed'), dog('c', 'cc'), dog('d', 'breed'), dog('e', 'cc')], ctx);
    expect(r.total).toBe(13000);
    expect(r.multiDogSavings).toBe(100);
  });

  it('earlier basket: 2 CC dogs paid £62, 3 more CC dogs pay what is left of the package (£68)', () => {
    const r = computeOrderFees([dog('c', 'cc'), dog('d', 'cc'), dog('e', 'cc')], {
      ...ctx,
      prior: { payingDogCount: 2, firstClassPaidPence: 6200 },
    });
    expect(r.total).toBe(6800);
    expect(r.multiDogApplied).toBe(true);
  });
});

describe('computeOrderFees — NTC members and stakes', () => {
  it('member breed dog £28, member stakes-only £15, non-member £30, non-member stakes-only £15', () => {
    const members = buildFeeContext({ lateEntry: LATE_ENTRY_EXEMPT.notABasket, show: NTC, discountGroup: NTC_MEMBERS });
    const everyone = buildFeeContext({ lateEntry: LATE_ENTRY_EXEMPT.notABasket, show: NTC });
    expect(computeOrderFees([dog('a', 'breed', 'variety')], members).total).toBe(2800 + 500);
    expect(computeOrderFees([dog('a', 'variety')], members).total).toBe(1500);
    expect(computeOrderFees([dog('a', 'breed')], everyone).total).toBe(3000);
    expect(computeOrderFees([dog('a', 'variety')], everyone).total).toBe(1500);
  });
});

describe('classFeeBand — which band a class is in', () => {
  const multi = { showScope: 'group', showType: 'championship', showRuleset: 'rkc', ccBreedIds: ['cav'] };

  it('multi-breed show: CC breed → cc, other breed → breed, no breed → variety', () => {
    expect(classFeeBand({ breedId: 'cav' }, multi)).toBe('cc');
    expect(classFeeBand({ breedId: 'russian-toy' }, multi)).toBe('breed');
    expect(classFeeBand({ breedId: null }, multi)).toBe('variety');
  });

  // Coordinator, 27 Nov: on a single-breed show most classes carry NO
  // breed_id — the breed is implicit. They are breed classes of the show's
  // breed, never "variety".
  it('single-breed show: a breed-less class is a class of the show’s breed, never variety', () => {
    const openShow = { showScope: 'single_breed', showType: 'open', showRuleset: 'rkc', ccBreedIds: [] };
    const champShow = { showScope: 'single_breed', showType: 'championship', showRuleset: 'rkc', ccBreedIds: [] };
    expect(classFeeBand({ breedId: null }, openShow)).toBe('breed');
    expect(classFeeBand({ breedId: 'gsd' }, openShow)).toBe('breed');
    expect(classFeeBand({ breedId: null }, champShow)).toBe('cc');
  });

  it('single-breed show with a stakes price set: its breed-less classes are NOT charged the stakes price', () => {
    const show: ShowFeeColumns = { ...NTC, firstEntryFee: 2000, firstEntryFeeVariety: 1000 };
    const scope = { showScope: 'single_breed', showType: 'open', showRuleset: 'rkc', ccBreedIds: [] };
    const cls = { breedId: null, entryFee: 2000, classDefinition: { type: 'age', name: 'Puppy' } };
    const r = computeOrderFees(
      [{ key: 'a', kind: 'standard', classCount: 1, classPricing: classPricingInputs([cls], scope) }],
      buildFeeContext({ lateEntry: LATE_ENTRY_EXEMPT.notABasket, show }),
    );
    expect(r.total).toBe(2000);
  });

  it('a Special Award Class keeps its own fee, outside the bands', () => {
    const scope = { showScope: 'group', showType: 'championship', showRuleset: 'rkc', ccBreedIds: ['cav'] };
    expect(
      classPricingInputs(
        [
          { breedId: 'cav', entryFee: 3100, classDefinition: { type: 'age', name: 'Puppy' } },
          { breedId: null, entryFee: 300, classDefinition: { type: 'special', name: 'Special Award Class Puppy' } },
          { breedId: null, entryFee: 3100, classDefinition: { type: 'special', name: 'Puppy Stakes' } },
          null,
        ],
        scope,
      ),
    ).toEqual([{ band: 'cc' }, { ownFeePence: 300 }, { band: 'variety' }, { band: 'breed' }]);
  });
});
