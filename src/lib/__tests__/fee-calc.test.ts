import { describe, it, expect } from 'vitest';
import { computeOrderFees, calculatePlatformFee, amountChargedPence, orderAmountChargedPence, type FeeContext, type DogEntryInput, type ClassPricing } from '../fee-calc';

/** Per-class pricing from Special Award Class own fees (null = a normal class). */
const specials = (fees: (number | null)[]): ClassPricing[] =>
  fees.map((f) => (f != null ? { ownFeePence: f } : { band: 'breed' }));

// Locked with Amanda 2026-05-14. The live show her demo user described:
//   non-member single class:  £20
//   member    single class:   £17
//   non-member 3+ dog package: £56
//   member    3+ dog package: £45
//   subsequent class (same dog): £10
//   JH and NFC are flat, never count toward multi-dog.
//
// Pence figures: £1 = 100p.

const STD: FeeContext = {
  firstEntryFeePence: 2000,
  subsequentEntryFeePence: 1000,
  nfcEntryFeePence: 500,
  juniorHandlerFeePence: 300,
  multiDogThreshold: null,
  multiDogPackagePence: null,
  discountGroup: null,
};

const STD_WITH_MULTI: FeeContext = {
  ...STD,
  multiDogThreshold: 3,
  multiDogPackagePence: 5600,
};

const MEMBER_GROUP = {
  firstEntryFeePence: 1700,
  multiDogPackagePence: 4500,
};

function dog(key: string, classCount = 1): DogEntryInput {
  return { key, kind: 'standard', classCount };
}
function jh(key: string): DogEntryInput {
  return { key, kind: 'junior_handler', classCount: 1 };
}
function nfc(key: string, classCount = 1): DogEntryInput {
  return { key, kind: 'nfc', classCount };
}

describe('computeOrderFees — single dog, single class', () => {
  it('charges first entry fee', () => {
    const r = computeOrderFees([dog('a')], STD);
    expect(r.total).toBe(2000);
    expect(r.multiDogApplied).toBe(false);
    expect(r.perEntry[0].perClassFees).toEqual([2000]);
  });

  it('charges member rate when member group declared', () => {
    const r = computeOrderFees([dog('a')], { ...STD, discountGroup: MEMBER_GROUP });
    expect(r.total).toBe(1700);
    expect(r.perEntry[0].perClassFees).toEqual([1700]);
  });
});

describe('computeOrderFees — same dog multiple classes (subsequent rate)', () => {
  it('charges first + subsequent for one dog in 3 classes', () => {
    const r = computeOrderFees([dog('a', 3)], STD);
    expect(r.total).toBe(2000 + 1000 + 1000);
    expect(r.perEntry[0].perClassFees).toEqual([2000, 1000, 1000]);
  });

  it('member rate replaces first-class fee only; subsequent stays standard', () => {
    const r = computeOrderFees([dog('a', 3)], { ...STD, discountGroup: MEMBER_GROUP });
    expect(r.total).toBe(1700 + 1000 + 1000);
    expect(r.perEntry[0].perClassFees).toEqual([1700, 1000, 1000]);
  });
});

describe('computeOrderFees — multi-dog package, below threshold', () => {
  it('2 dogs at threshold=3 → no package, charge per-dog', () => {
    const r = computeOrderFees([dog('a'), dog('b')], STD_WITH_MULTI);
    expect(r.multiDogApplied).toBe(false);
    expect(r.total).toBe(2000 * 2);
  });
});

describe('computeOrderFees — multi-dog package, at threshold', () => {
  it('3 dogs → standard package replaces sum of first-class fees', () => {
    const r = computeOrderFees([dog('a'), dog('b'), dog('c')], STD_WITH_MULTI);
    expect(r.multiDogApplied).toBe(true);
    expect(r.payingDogCount).toBe(3);
    expect(r.total).toBe(5600);
    expect(r.multiDogSavings).toBe(6000 - 5600);
  });

  it('3 dogs with member group → member package applies', () => {
    const r = computeOrderFees(
      [dog('a'), dog('b'), dog('c')],
      { ...STD_WITH_MULTI, discountGroup: MEMBER_GROUP },
    );
    expect(r.multiDogApplied).toBe(true);
    expect(r.total).toBe(4500);
    expect(r.multiDogSavings).toBe(1700 * 3 - 4500);
  });

  it('10 dogs at threshold=3 → still flat package price (Amanda explicit)', () => {
    const entries = Array.from({ length: 10 }, (_, i) => dog(`d${i}`));
    const r = computeOrderFees(entries, STD_WITH_MULTI);
    expect(r.multiDogApplied).toBe(true);
    expect(r.payingDogCount).toBe(10);
    expect(r.total).toBe(5600);
  });

  it('extra-class fees stack on top of the package', () => {
    // 3 dogs, one of them in 3 classes total.
    const r = computeOrderFees(
      [dog('a', 3), dog('b'), dog('c')],
      STD_WITH_MULTI,
    );
    expect(r.multiDogApplied).toBe(true);
    expect(r.total).toBe(5600 + 1000 + 1000);
  });

  it('package splits across paying entries with rounding on the last entry', () => {
    // £56 / 3 = £18.6666 → 1866, 1866, 1868 pence
    const r = computeOrderFees([dog('a'), dog('b'), dog('c')], STD_WITH_MULTI);
    const firstSlots = r.perEntry.map((e) => e.perClassFees[0]);
    expect(firstSlots[0]! + firstSlots[1]! + firstSlots[2]!).toBe(5600);
    expect(firstSlots[2]).toBeGreaterThanOrEqual(firstSlots[0]!);
  });
});

describe('computeOrderFees — JH and NFC excluded from multi-dog', () => {
  it('JH-only dog does not count toward threshold', () => {
    // 2 paying + 1 JH = only 2 paying dogs, below threshold of 3
    const r = computeOrderFees([dog('a'), dog('b'), jh('c')], STD_WITH_MULTI);
    expect(r.multiDogApplied).toBe(false);
    expect(r.payingDogCount).toBe(2);
    // 2 × £20 paying + £3 JH
    expect(r.total).toBe(2000 * 2 + 300);
  });

  it('NFC-only dog does not count toward threshold', () => {
    const r = computeOrderFees([dog('a'), dog('b'), nfc('c')], STD_WITH_MULTI);
    expect(r.multiDogApplied).toBe(false);
    expect(r.payingDogCount).toBe(2);
    expect(r.total).toBe(2000 * 2 + 500);
  });

  it('3 paying dogs + 1 JH → package applies to paying dogs, JH stays flat', () => {
    const r = computeOrderFees(
      [dog('a'), dog('b'), dog('c'), jh('d')],
      STD_WITH_MULTI,
    );
    expect(r.multiDogApplied).toBe(true);
    expect(r.total).toBe(5600 + 300);
  });
});

describe('computeOrderFees — JH and NFC pricing', () => {
  it('JH is flat regardless of class count', () => {
    const r = computeOrderFees([jh('a')], STD);
    expect(r.total).toBe(300);
    expect(r.perEntry[0].perClassFees).toEqual([300]);
  });

  it('NFC charges per class (1 minimum)', () => {
    const r = computeOrderFees([nfc('a', 2)], STD);
    expect(r.total).toBe(500 * 2);
  });

  it('member discount group does not affect JH or NFC fees', () => {
    const r = computeOrderFees([jh('a'), nfc('b')], { ...STD, discountGroup: MEMBER_GROUP });
    expect(r.total).toBe(300 + 500);
  });
});

describe('computeOrderFees — discount group without multi-dog config', () => {
  it('member rate applies even when multi-dog is not configured', () => {
    const r = computeOrderFees([dog('a'), dog('b')], { ...STD, discountGroup: MEMBER_GROUP });
    expect(r.multiDogApplied).toBe(false);
    expect(r.total).toBe(1700 * 2);
  });
});

describe('computeOrderFees — discount group without member package falls back to standard package', () => {
  it('member with no group multi-dog package uses standard package above threshold', () => {
    // 4 members at £17 = £68 → the £56 standard package saves them £12.
    const groupWithoutPackage = { firstEntryFeePence: 1700, multiDogPackagePence: null };
    const r = computeOrderFees(
      [dog('a'), dog('b'), dog('c'), dog('d')],
      { ...STD_WITH_MULTI, discountGroup: groupWithoutPackage },
    );
    expect(r.multiDogApplied).toBe(true);
    expect(r.total).toBe(5600);
  });

  it('…but never when the standard package is dearer than the member firsts (3 × £17 = £51 < £56)', () => {
    // Until 27 Nov 2026 this test pinned £56 with multiDogApplied true — the
    // uncapped-package bug (National gap check, 26 Nov). The cap is in
    // "the package never costs more than the dogs' own first fees" below.
    const groupWithoutPackage = { firstEntryFeePence: 1700, multiDogPackagePence: null };
    const r = computeOrderFees(
      [dog('a'), dog('b'), dog('c')],
      { ...STD_WITH_MULTI, discountGroup: groupWithoutPackage },
    );
    expect(r.multiDogApplied).toBe(false);
    expect(r.total).toBe(5100);
  });
});

describe('computeOrderFees — Amanda live show fixture', () => {
  // Mirrors the secretary spec her demo user described:
  //   £20 single, £17 single member, £56 3+ package, £45 3+ member package.
  // These four cases must all match exactly — they're the user's actual prices.
  it('1 non-member dog 1 class = £20', () => {
    const r = computeOrderFees([dog('a')], STD_WITH_MULTI);
    expect(r.total).toBe(2000);
  });

  it('1 member dog 1 class = £17', () => {
    const r = computeOrderFees([dog('a')], { ...STD_WITH_MULTI, discountGroup: MEMBER_GROUP });
    expect(r.total).toBe(1700);
  });

  it('3 non-member dogs 1 class each = £56 (package)', () => {
    const r = computeOrderFees([dog('a'), dog('b'), dog('c')], STD_WITH_MULTI);
    expect(r.total).toBe(5600);
  });

  it('3 member dogs 1 class each = £45 (member package)', () => {
    const r = computeOrderFees(
      [dog('a'), dog('b'), dog('c')],
      { ...STD_WITH_MULTI, discountGroup: MEMBER_GROUP },
    );
    expect(r.total).toBe(4500);
  });
});

describe('computeOrderFees — Special Award Classes (own fee, outside tier)', () => {
  // Bug: Mandy 2026-07-19 — a Special Award Class (its own £3 fee) was billed
  // the first/subsequent tier. Kathryn Morgan, a member, entered ONLY the £3
  // special class and was charged the £18 members' first-entry fee.
  const SPECIAL = 300; // £3

  it("a dog entered ONLY in a special class pays the class's own fee, not the first fee", () => {
    const r = computeOrderFees(
      [{ key: 'k', kind: 'standard', classCount: 1, classPricing: specials([SPECIAL]) }],
      STD,
    );
    expect(r.total).toBe(SPECIAL);
    expect(r.perEntry[0].perClassFees).toEqual([SPECIAL]);
    expect(r.payingDogCount).toBe(0); // not a paying dog — no normal class
  });

  it('the Kathryn case: member, special class only, £3 not the £18 member first fee', () => {
    const r = computeOrderFees(
      [{ key: 'k', kind: 'standard', classCount: 1, classPricing: specials([SPECIAL]) }],
      { ...STD_WITH_MULTI, discountGroup: MEMBER_GROUP },
    );
    expect(r.total).toBe(SPECIAL);
  });

  it('normal class + special class: first fee for the normal, own fee for the special', () => {
    // Denise/Miss G Davis: 1 normal (£20 first) + 1 special (£3), in that order.
    const r = computeOrderFees(
      [{ key: 'd', kind: 'standard', classCount: 2, classPricing: specials([null, SPECIAL]) }],
      STD,
    );
    expect(r.perEntry[0].perClassFees).toEqual([2000, SPECIAL]);
    expect(r.total).toBe(2300);
    expect(r.payingDogCount).toBe(1);
  });

  it('keeps perClassFees aligned when the special class comes FIRST', () => {
    const r = computeOrderFees(
      [{ key: 'd', kind: 'standard', classCount: 2, classPricing: specials([SPECIAL, null]) }],
      STD,
    );
    // special slot = £3, the normal slot is the dog's first normal class = £20
    expect(r.perEntry[0].perClassFees).toEqual([SPECIAL, 2000]);
    expect(r.total).toBe(2300);
  });

  it('two normal + one special: first + subsequent + own fee', () => {
    const r = computeOrderFees(
      [{ key: 'd', kind: 'standard', classCount: 3, classPricing: specials([null, null, SPECIAL]) }],
      STD,
    );
    expect(r.perEntry[0].perClassFees).toEqual([2000, 1000, SPECIAL]);
    expect(r.total).toBe(3300);
  });

  it('special classes never count toward the multi-dog package', () => {
    // 3 dogs each with a normal class → package £56. A 4th dog entered only in
    // a special class must NOT tip anything or join the package — it adds £3.
    const r = computeOrderFees(
      [
        dog('a'), dog('b'), dog('c'),
        { key: 'x', kind: 'standard', classCount: 1, classPricing: specials([SPECIAL]) },
      ],
      STD_WITH_MULTI,
    );
    expect(r.payingDogCount).toBe(3);
    expect(r.multiDogApplied).toBe(true);
    expect(r.total).toBe(5600 + SPECIAL);
  });

  it('a dog in two special classes pays both own fees, nothing else', () => {
    const r = computeOrderFees(
      [{ key: 'z', kind: 'standard', classCount: 2, classPricing: specials([SPECIAL, 500]) }],
      { ...STD, discountGroup: MEMBER_GROUP },
    );
    expect(r.perEntry[0].perClassFees).toEqual([SPECIAL, 500]);
    expect(r.total).toBe(800);
    expect(r.payingDogCount).toBe(0);
  });
});

// Platform handling fee: £1 + 1%, whole pence. This is the single source of
// truth shared by the server charge (orders router) and the checkout preview;
// if these figures move, the exhibitor's shown total drifts from the charge.
describe('calculatePlatformFee', () => {
  it('£20 order → £1.20 fee (£1 + 1%)', () => {
    expect(calculatePlatformFee(2000)).toBe(120);
  });

  it('£100 order → £2.00 fee', () => {
    expect(calculatePlatformFee(10000)).toBe(200);
  });

  it('rounds to whole pence (£20.50 → 100 + 20.5 → £1.21)', () => {
    expect(calculatePlatformFee(2050)).toBe(121);
  });

  it('grand total = subtotal + fee matches what the server charges', () => {
    const subtotal = 2000;
    expect(subtotal + calculatePlatformFee(subtotal)).toBe(2120);
  });
});

// ── The package is per exhibitor per show, not per basket (Mandy 2026-09-28) ──
//
// North Eastern GSD Club Championship 2026: first class £18 (members £16),
// subsequent £18, package 3+ dogs £45 (members £40). Ann Robinson entered 3
// dogs on the member package (£40), came back a week later for a 4th and was
// charged £18; Claire Starkey had 2 member dogs (£32) and her 3rd would have
// been £16 instead of the £8 the package leaves. Regionals were fixed for this
// on 18 Sept; the RKC package never counted earlier baskets.
describe('computeOrderFees — package counts dogs already entered at the show', () => {
  const NE: FeeContext = {
    firstEntryFeePence: 1800,
    subsequentEntryFeePence: 1800,
    nfcEntryFeePence: 500,
    juniorHandlerFeePence: 300,
    multiDogThreshold: 3,
    multiDogPackagePence: 4500,
    discountGroup: null,
  };
  const NE_MEMBER: FeeContext = {
    ...NE,
    discountGroup: { firstEntryFeePence: 1600, multiDogPackagePence: 4000 },
  };

  it("Claire: 2 member dogs already paid (£32), a 3rd member dog costs the £8 left of the £40 package", () => {
    const r = computeOrderFees([dog('c3')], { ...NE_MEMBER, prior: { payingDogCount: 2, firstClassPaidPence: 3200 } });
    expect(r.total).toBe(800);
    expect(r.multiDogApplied).toBe(true);
    expect(r.multiDogSavings).toBe(800); // £16 − £8
    expect(r.showPayingDogCount).toBe(3);
  });

  it('Ann: 3 dogs already on the £40 member package, a 4th member dog costs nothing', () => {
    const r = computeOrderFees([dog('a4')], { ...NE_MEMBER, prior: { payingDogCount: 3, firstClassPaidPence: 4000 } });
    expect(r.total).toBe(0);
    expect(r.showPayingDogCount).toBe(4);
  });

  it('a later basket without the member tick uses the standard package: £45 − £40 already paid = £5', () => {
    const r = computeOrderFees([dog('a4')], { ...NE, prior: { payingDogCount: 3, firstClassPaidPence: 4000 } });
    expect(r.total).toBe(500);
  });

  it('1 dog already paid (£18), 2 more later make 3: they share the £27 left of the £45 package', () => {
    const r = computeOrderFees([dog('b'), dog('c')], { ...NE, prior: { payingDogCount: 1, firstClassPaidPence: 1800 } });
    expect(r.total).toBe(2700);
    expect(r.perEntry.map((e) => e.fee)).toEqual([1350, 1350]);
  });

  it('below the threshold even with earlier dogs, everyone pays the normal first-class fee', () => {
    const r = computeOrderFees([dog('b')], { ...NE, prior: { payingDogCount: 1, firstClassPaidPence: 1800 } });
    expect(r.total).toBe(1800);
    expect(r.multiDogApplied).toBe(false);
  });

  it('never charges a dog more than its normal first-class fee, whatever was paid before', () => {
    // Two earlier dogs that cost nothing (e.g. comp entries): the package is £45
    // but one more dog must not be charged £45.
    const r = computeOrderFees([dog('c')], { ...NE, prior: { payingDogCount: 2, firstClassPaidPence: 0 } });
    expect(r.total).toBe(1800);
  });

  it('extra classes on the later dog are still charged at the subsequent rate', () => {
    const r = computeOrderFees([dog('c3', 2)], { ...NE_MEMBER, prior: { payingDogCount: 2, firstClassPaidPence: 3200 } });
    expect(r.perEntry[0]!.perClassFees).toEqual([800, 1800]);
    expect(r.total).toBe(2600);
  });

  it('a basket of only a Junior Handler never triggers the package', () => {
    const r = computeOrderFees([jh('j')], { ...NE_MEMBER, prior: { payingDogCount: 3, firstClassPaidPence: 4000 } });
    expect(r.total).toBe(300);
    expect(r.multiDogApplied).toBe(false);
  });

  it('with nothing entered before, behaves exactly as it always has', () => {
    const without = computeOrderFees([dog('a'), dog('b'), dog('c')], NE_MEMBER);
    const withZero = computeOrderFees([dog('a'), dog('b'), dog('c')], { ...NE_MEMBER, prior: { payingDogCount: 0, firstClassPaidPence: 0 } });
    expect(withZero).toEqual(without);
    expect(without.total).toBe(4000);
    expect(without.perEntry.map((e) => e.fee)).toEqual([1333, 1333, 1334]);
  });
});

describe('amountChargedPence — what the card is charged', () => {
  // Live bug to 15 Oct 2026: every Entry Confirmed email said "Total Paid"
  // was the club's money alone — order 570C11A8 was charged £21.20 and its
  // receipt said £20.00. One definition now, used by checkout and receipts.
  it('is the club total plus the booking fee', () => {
    expect(amountChargedPence(2000, 120)).toBe(2120);
    expect(amountChargedPence(2000, calculatePlatformFee(2000))).toBe(2120);
  });

  it('a free order is charged nothing', () => {
    expect(amountChargedPence(0, 0)).toBe(0);
  });

  it('orderAmountChargedPence reads an order row', () => {
    expect(orderAmountChargedPence({ totalAmount: 2000, platformFeePence: 120 })).toBe(2120);
  });
});

// ── The package can never cost more than the dogs' own first fees ───────────
//
// National gap check, 26 Nov 2026: with nothing entered before, the package
// price replaced the paying dogs' first-class fees even when those fees came
// to LESS. UK Toydog 2026: first class £19 for a non-CC breed, "five or more
// dogs for a flat fee of £130 — first entry only" — five non-CC dogs are
// £95, and Remi would have charged £130. Same for a discount group: members
// at £16 with a £50 member package paid £50 for three dogs (£48), and a group
// with no package of its own fell back to the standard one. Checked on prod
// 26 Nov: no one has been overcharged (SW 3 × £18 = £54 > £50) — it is latent.
// The rule: the package price is a CAP, and "package applied" means it saved
// the exhibitor money. The earlier-basket branch already capped the price.
describe("computeOrderFees — the package never costs more than the dogs' own first fees", () => {
  const SAC = 300; // £3 Special Award Class own fee
  const TOYDOG_NON_CC: FeeContext = {
    firstEntryFeePence: 1900,
    subsequentEntryFeePence: 500,
    nfcEntryFeePence: 1000,
    juniorHandlerFeePence: 500,
    multiDogThreshold: 5,
    multiDogPackagePence: 13000,
    discountGroup: null,
  };
  const five = () => ['a', 'b', 'c', 'd', 'e'].map((k) => dog(k));

  it('no earlier basket: 5 non-CC dogs at £19 pay £95, not the £130 package', () => {
    const r = computeOrderFees(five(), TOYDOG_NON_CC);
    expect(r.total).toBe(9500);
    expect(r.perEntry.map((e) => e.fee)).toEqual([1900, 1900, 1900, 1900, 1900]);
    expect(r.multiDogApplied).toBe(false);
    expect(r.multiDogSavings).toBe(0);
  });

  it('no earlier basket: 7 non-CC dogs (£133) do get the £130 package', () => {
    const r = computeOrderFees([...five(), dog('f'), dog('g')], TOYDOG_NON_CC);
    expect(r.total).toBe(13000);
    expect(r.multiDogApplied).toBe(true);
    expect(r.multiDogSavings).toBe(300);
  });

  it('earlier basket: 3 dogs paid £57, 2 more pay their own £38 — and the package is not "applied"', () => {
    const r = computeOrderFees([dog('d'), dog('e')], {
      ...TOYDOG_NON_CC,
      prior: { payingDogCount: 3, firstClassPaidPence: 5700 },
    });
    expect(r.total).toBe(3800);
    expect(r.showPayingDogCount).toBe(5);
    expect(r.multiDogApplied).toBe(false);
    expect(r.multiDogSavings).toBe(0);
  });

  it('earlier basket: 2 dogs that cost nothing, a 3rd pays its own £20 and nothing is "applied"', () => {
    const r = computeOrderFees([dog('c')], { ...STD_WITH_MULTI, prior: { payingDogCount: 2, firstClassPaidPence: 0 } });
    expect(r.total).toBe(2000);
    expect(r.multiDogApplied).toBe(false);
    expect(r.multiDogSavings).toBe(0);
  });

  it('discount group with its own package: 3 members at £16 pay £48, not the £50 member package', () => {
    const r = computeOrderFees([dog('a'), dog('b'), dog('c')], {
      ...STD_WITH_MULTI,
      discountGroup: { firstEntryFeePence: 1600, multiDogPackagePence: 5000 },
    });
    expect(r.total).toBe(4800);
    expect(r.multiDogApplied).toBe(false);
    expect(r.multiDogSavings).toBe(0);
  });

  it('discount group with no package of its own: 3 members at £17 pay £51, not the £56 standard package', () => {
    const r = computeOrderFees([dog('a'), dog('b'), dog('c')], {
      ...STD_WITH_MULTI,
      discountGroup: { firstEntryFeePence: 1700, multiDogPackagePence: null },
    });
    expect(r.total).toBe(5100);
    expect(r.multiDogApplied).toBe(false);
    expect(r.multiDogSavings).toBe(0);
  });

  it('Special Award Classes stay outside the comparison: own firsts £48 + specials, not £50 + specials', () => {
    const withSpecial = (k: string): DogEntryInput => ({ key: k, kind: 'standard', classCount: 2, classPricing: specials([null, SAC]) });
    const specialOnly: DogEntryInput = { key: 'x', kind: 'standard', classCount: 1, classPricing: specials([SAC]) };
    const r = computeOrderFees([withSpecial('a'), withSpecial('b'), withSpecial('c'), specialOnly], {
      ...STD_WITH_MULTI,
      discountGroup: { firstEntryFeePence: 1600, multiDogPackagePence: 5000 },
    });
    expect(r.payingDogCount).toBe(3);
    expect(r.total).toBe(4800 + 4 * SAC);
    expect(r.perEntry.map((e) => e.perClassFees)).toEqual([[1600, SAC], [1600, SAC], [1600, SAC], [SAC]]);
    expect(r.multiDogApplied).toBe(false);
  });

  it('JH and NFC entries stay outside the comparison: 5 non-CC dogs £95 + JH £5 + NFC £10', () => {
    const r = computeOrderFees([...five(), jh('j'), nfc('n')], TOYDOG_NON_CC);
    expect(r.payingDogCount).toBe(5);
    expect(r.total).toBe(9500 + 500 + 1000);
    expect(r.multiDogApplied).toBe(false);
  });

  it('when the package is cheaper it still applies exactly as before (Amanda: 3 × £20 → £56)', () => {
    const r = computeOrderFees([dog('a'), dog('b'), dog('c')], STD_WITH_MULTI);
    expect(r.total).toBe(5600);
    expect(r.multiDogApplied).toBe(true);
    expect(r.multiDogSavings).toBe(400);
  });
});
