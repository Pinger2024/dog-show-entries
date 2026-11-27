/**
 * Compute the total order fee + per-entry attribution for a set of dog
 * entries at one show, with optional discount group and multi-dog package.
 *
 * Rules locked with Amanda 2026-05-14:
 *  - "First entry fee" is per dog for its first class.
 *  - "Subsequent entry fee" is the same dog in additional classes.
 *  - JH and NFC are flat per-entry fees and never count toward multi-dog,
 *    and the multi-dog package never replaces their fees.
 *  - Discount group (e.g. "Members") replaces the first-class fee only.
 *    Extra-class fees stay on the show-wide subsequent rate.
 *  - Multi-dog package: when N distinct paying dogs are entered (N >= threshold),
 *    the sum of their first-class fees is replaced by a flat package price.
 *    Package is flat for any count >= threshold — 10 dogs pay the same package
 *    price as 3 dogs. It is a CAP: it never costs more than the dogs' own
 *    first-class fees would (5 non-CC dogs at £19 = £95 pay £95, not a £130
 *    package), and it only counts as applied when it saves money.
 *  - Discount group + multi-dog stack: a declared member gets the member package.
 *  - The package is per exhibitor per SHOW, not per basket (Mandy 2026-09-28 —
 *    the regional rule of 2026-09-16 applied to RKC packages). Dogs already
 *    entered in earlier paid baskets count toward the threshold, and what was
 *    already paid for their first classes comes off the package, so a 3rd dog
 *    entered a week later pays only what is left of it. See `prior`.
 *  - First-entry fee BANDS (group / general shows, 27 Nov 2026): every normal
 *    class is in one band — `cc` (a breed with CCs at this show), `breed` (any
 *    other breed class) or `variety` (no breed: AV, AVNSC, stakes). A dog's
 *    first-entry fee is the HIGHEST band fee among its normal classes, charged
 *    on the class that earned it; every other normal class is the subsequent
 *    fee. A band with no price of its own is the normal first entry fee, so a
 *    show that sets none prices exactly as before. UK Toydog: CC breed £31,
 *    other breeds £19, stakes only £19 (stakes £5 when the dog is also in its
 *    breed). See `classFeeBand`, `classPricingInputs`, `firstEntryFeeForBand`.
 */
import { specialAwardClassFee, type ClassFeeInput } from './class-labels';
import { isCcShow } from './effective-achievement-type';
import { isMultiBreedShow } from './class-order';

/**
 * Platform handling fee the exhibitor pays on top of the club-collected
 * subtotal (entries + sundry + donation): £1 + 1%, in whole pence.
 *
 * SINGLE SOURCE OF TRUTH. The server charges exactly this at checkout
 * (`orders` router → Stripe) and the checkout preview shows exactly this,
 * so the figure the exhibitor sees before paying matches the charge to the
 * penny. `src/server/services/stripe.ts` re-exports this — do not fork it.
 * Michael is sensitive about fee accuracy; keep the two in lockstep.
 */
export function calculatePlatformFee(subtotalPence: number): number {
  return 100 + Math.round(subtotalPence * 0.01);
}

/**
 * What the exhibitor's card is charged: the club's money (entries + extras +
 * donation) plus Remi's booking fee on top.
 *
 * SINGLE SOURCE OF TRUTH — checkout, the top-ups, the checkout preview, the
 * secretary's refund card and every receipt's "Total Paid" ask this, so a
 * receipt can never state a different figure from what Stripe took. Live bug
 * to 15 Oct 2026: each did its own sum and the Entry Confirmed email left the
 * fee out (order 570C11A8: charged £21.20, "Total Paid £20.00").
 * Guarded by src/__tests__/guards/money-emails-catalogue-one-owner.test.ts.
 */
export function amountChargedPence(clubPence: number, platformFeePence: number): number {
  return clubPence + platformFeePence;
}

/** amountChargedPence for an order row (totalAmount is the club's money). */
export function orderAmountChargedPence(order: { totalAmount: number; platformFeePence: number }): number {
  return amountChargedPence(order.totalAmount, order.platformFeePence);
}

/** Which first-entry price a normal class takes — see `classFeeBand`. */
export type FeeBand = 'cc' | 'breed' | 'variety';

/**
 * How the engine prices ONE of a dog's classes:
 *  - `{ ownFeePence }` → a Special Award Class: its own flat fee, OUTSIDE the
 *    first/subsequent tier and the multi-dog package (Mandy 2026-07-19);
 *  - `{ band }` → a normal class in that first-entry band.
 * Never written by hand outside this file — `classPricingInputs` builds it
 * from the dog's show classes (guard: fee-context-one-owner.test.ts).
 */
export type ClassPricing = { ownFeePence: number } | { band: FeeBand };

export type DogEntryInput = {
  /** Stable id used as the key in the per-entry breakdown (typically entry.id). */
  key: string;
  /** Pricing kind. JH and NFC bypass the multi-dog and discount-group rules. */
  kind: 'standard' | 'junior_handler' | 'nfc';
  /** Number of classes entered for this dog. */
  classCount: number;
  /**
   * Per-class pricing, aligned to the same order the caller lists this dog's
   * classes (so `perClassFees[i]` still lines up with the caller's
   * `classIds[i]`) — build it with `classPricingInputs`. When omitted, or for
   * a missing slot, the class is a normal class in the `breed` band (the
   * normal first entry fee). A dog whose classes are ALL Special Award
   * Classes isn't a "paying dog" — it pays only their own fees, never a
   * first-entry fee (Mandy 2026-07-19).
   */
  classPricing?: (ClassPricing | null | undefined)[];
};

export type DiscountGroupConfig = {
  firstEntryFeePence: number;
  /** This group's CC-band / variety-band first fee. Null/absent = the show's
   *  band price, then this group's firstEntryFeePence (`firstEntryFeeForBand`). */
  firstEntryFeeCcPence?: number | null;
  firstEntryFeeVarietyPence?: number | null;
  /** Package price for this group when multi-dog threshold is met. Null = use standard package. */
  multiDogPackagePence: number | null;
};

export type FeeContext = {
  firstEntryFeePence: number | null;
  /** The show's CC-band / variety-band first fee. Null/absent = firstEntryFeePence. */
  firstEntryFeeCcPence?: number | null;
  firstEntryFeeVarietyPence?: number | null;
  subsequentEntryFeePence: number | null;
  nfcEntryFeePence: number | null;
  juniorHandlerFeePence: number | null;
  multiDogThreshold: number | null;
  multiDogPackagePence: number | null;
  /** The discount group the exhibitor declared at checkout, or null. */
  discountGroup?: DiscountGroupConfig | null;
  /**
   * This exhibitor's dogs ALREADY entered at this show in earlier paid
   * baskets: how many paying dogs, and what their first classes cost in
   * total. The package is per exhibitor per show (Mandy 2026-09-28), so these
   * count toward the threshold and come off the package price. Get it from
   * `priorPackageStanding` in server/services/package-pricing.ts — never
   * hand-roll the query. Null/undefined → nothing entered before.
   */
  prior?: PriorPackageStanding | null;
};

/** Dogs an exhibitor already has at a show, for the multi-dog package. */
export type PriorPackageStanding = {
  /** Paying dogs (a normal class, not JH / NFC / Special-Award-only). */
  payingDogCount: number;
  /** What those dogs' FIRST normal classes cost in total, in pence. */
  firstClassPaidPence: number;
};

export type EntryFeeBreakdown = {
  key: string;
  /** Total fee charged for this entry (sum of perClassFees). */
  fee: number;
  /** Fee attributed to each class index, used for the entry_classes row breakdown. */
  perClassFees: number[];
};

export type OrderFeeResult = {
  total: number;
  /** True if the multi-dog package was applied to this order. */
  multiDogApplied: boolean;
  /** Number of distinct paying dogs in THIS basket. */
  payingDogCount: number;
  /** Paying dogs at the show once this basket is added — earlier baskets'
   *  dogs plus this one's. What the threshold is tested against, and what the
   *  "you've entered N dogs" message should say. */
  showPayingDogCount: number;
  /** Pence saved vs. paying each paying dog's first-class fee individually. 0 if not applied. */
  multiDogSavings: number;
  perEntry: EntryFeeBreakdown[];
};

/**
 * A show's own fee columns, exactly as every RKC pricing path reads them off
 * the `shows` row (server) or the `shows.getById` payload (enter page).
 * Structural — no server import — so the client builds the SAME context. Every
 * key is required: a query that forgets to select a column fails tsc instead
 * of quietly pricing without the package or the NFC fee.
 */
export type ShowFeeColumns = {
  firstEntryFee: number | null;
  /** shows.first_entry_fee_cc / first_entry_fee_variety — null = firstEntryFee. */
  firstEntryFeeCc: number | null;
  firstEntryFeeVariety: number | null;
  subsequentEntryFee: number | null;
  nfcEntryFee: number | null;
  juniorHandlerFee: number | null;
  multiDogThreshold: number | null;
  multiDogPackagePence: number | null;
};

/** A show discount group's fee columns — a `show_discount_groups` row, or the
 *  same fields from `shows.getDiscountGroups`. */
export type DiscountGroupFeeColumns = {
  firstEntryFeePence: number;
  firstEntryFeeCcPence: number | null;
  firstEntryFeeVarietyPence: number | null;
  multiDogPackagePence: number | null;
};

/**
 * What a declared discount group means to the engine. ONE owner, so the
 * membership resolver, the entry-change re-pricer and the enter page never
 * copy the two fields across by hand.
 */
export function discountGroupFees(
  group: DiscountGroupFeeColumns | DiscountGroupConfig | null | undefined,
): DiscountGroupConfig | null {
  if (!group) return null;
  return {
    firstEntryFeePence: group.firstEntryFeePence,
    firstEntryFeeCcPence: group.firstEntryFeeCcPence ?? null,
    firstEntryFeeVarietyPence: group.firstEntryFeeVarietyPence ?? null,
    multiDogPackagePence: group.multiDogPackagePence,
  };
}

/**
 * THE FeeContext builder — ONE owner for turning a show's fee columns, the
 * exhibitor's declared discount group and their earlier dogs into what
 * `computeOrderFees` prices with. Every path that prices an RKC entry calls
 * it: orders.checkout, the secretary's manual entry, entries.update (class
 * change), the enter-page preview, and `priorPackageStanding`. Before 27 Nov
 * 2026 each of them copied the same seven fields across by hand (National
 * gap check, foundation 4) — the next fee rule (CC vs non-CC first fee, the
 * late-online surcharge) would have had to be added six times.
 *
 * Guarded by src/__tests__/guards/fee-context-one-owner.test.ts.
 */
export function buildFeeContext(params: {
  show: ShowFeeColumns;
  /** The discount group the exhibitor declared, or null for the standard rate. */
  discountGroup?: DiscountGroupFeeColumns | DiscountGroupConfig | null;
  /** The exhibitor's dogs already at this show — `priorPackageStanding`. */
  prior?: PriorPackageStanding | null;
}): FeeContext {
  const { show } = params;
  return {
    firstEntryFeePence: show.firstEntryFee,
    firstEntryFeeCcPence: show.firstEntryFeeCc,
    firstEntryFeeVarietyPence: show.firstEntryFeeVariety,
    subsequentEntryFeePence: show.subsequentEntryFee,
    nfcEntryFeePence: show.nfcEntryFee,
    juniorHandlerFeePence: show.juniorHandlerFee,
    multiDogThreshold: show.multiDogThreshold,
    multiDogPackagePence: show.multiDogPackagePence,
    discountGroup: discountGroupFees(params.discountGroup),
    prior: params.prior ?? null,
  };
}

/**
 * The context for the class-picker's running total for ONE dog: the show's
 * first/subsequent rates and nothing else. Deliberately no multi-dog package
 * and no discount group — the exhibitor hasn't declared one yet and the
 * package depends on the whole basket; the cart-review preview prices those
 * (see `computeClassSelectionTotal`). Built here so "no package" is a named
 * rule, not a set of fields someone left out.
 */
export function classSelectionFeeContext(
  show: Pick<ShowFeeColumns, 'firstEntryFee' | 'firstEntryFeeCc' | 'firstEntryFeeVariety' | 'subsequentEntryFee'>,
): FeeContext {
  return buildFeeContext({
    show: {
      firstEntryFee: show.firstEntryFee,
      firstEntryFeeCc: show.firstEntryFeeCc,
      firstEntryFeeVariety: show.firstEntryFeeVariety,
      subsequentEntryFee: show.subsequentEntryFee,
      nfcEntryFee: null,
      juniorHandlerFee: null,
      multiDogThreshold: null,
      multiDogPackagePence: null,
    },
  });
}

/** The fee for a dog's second and later normal classes — the show-wide
 *  subsequent rate, falling back to the first-entry fee. Discount groups never
 *  change it (rules above). ONE owner: the engine and `priorPackageStanding`
 *  both read it from here. */
export function subsequentClassFee(
  ctx: Pick<FeeContext, 'subsequentEntryFeePence' | 'firstEntryFeePence'>,
): number {
  return ctx.subsequentEntryFeePence ?? ctx.firstEntryFeePence ?? 0;
}

/**
 * What a dog's first-entry fee is when its dearest normal class is in `band`
 * — THE resolution, exactly: the declared group's own band price, else the
 * show's band price, else the group's normal first fee, else the show's.
 * (`breed` has no column of its own: it IS the normal first fee.) So NTC
 * members (£28, stakes box blank) on a show with £15 stakes pay £15 for a
 * stakes-only dog, and a group's blank CC box on a show with a CC price
 * charges the show's CC price.
 *
 * ONE owner: the engine prices with it, and the fee wording
 * (lib/fee-wording.ts) prints from it.
 */
export function firstEntryFeeForBand(
  ctx: Pick<FeeContext, 'firstEntryFeePence' | 'firstEntryFeeCcPence' | 'firstEntryFeeVarietyPence' | 'discountGroup'>,
  band: FeeBand,
): number {
  const group = ctx.discountGroup ?? null;
  const groupBand =
    band === 'cc' ? group?.firstEntryFeeCcPence : band === 'variety' ? group?.firstEntryFeeVarietyPence : null;
  const showBand =
    band === 'cc' ? ctx.firstEntryFeeCcPence : band === 'variety' ? ctx.firstEntryFeeVarietyPence : null;
  return groupBand ?? showBand ?? group?.firstEntryFeePence ?? ctx.firstEntryFeePence ?? 0;
}

/** A dog's first-entry price in each band. */
export type FirstEntryFeesByBand = Record<FeeBand, number>;

/** The first-entry columns the fee bands read (show side). The band columns
 *  are optional here because display payloads (the schedule's golden
 *  fixtures, older snapshots) may not carry them — absent = not set. The
 *  money paths use ShowFeeColumns, where they are required. */
export type ShowBandColumns = {
  firstEntryFee: number | null;
  firstEntryFeeCc?: number | null;
  firstEntryFeeVariety?: number | null;
};
/** The first-entry columns the fee bands read (discount-group side). */
export type GroupBandColumns = {
  firstEntryFeePence: number;
  firstEntryFeeCcPence?: number | null;
  firstEntryFeeVarietyPence?: number | null;
};

/**
 * What a dog's first entry costs in each band, for the show's standard rate
 * or for one discount group — resolved by `firstEntryFeeForBand`, the same
 * function the engine charges with, so what a schedule or page PRINTS can
 * never differ from what checkout charges. Null when the show has no
 * show-level first entry fee (legacy per-class pricing).
 */
export function firstEntryFeesByBand(
  show: ShowBandColumns,
  group?: GroupBandColumns | null,
): FirstEntryFeesByBand | null {
  if (show.firstEntryFee == null) return null;
  const ctx = buildFeeContext({
    show: {
      firstEntryFee: show.firstEntryFee,
      firstEntryFeeCc: show.firstEntryFeeCc ?? null,
      firstEntryFeeVariety: show.firstEntryFeeVariety ?? null,
      subsequentEntryFee: null,
      nfcEntryFee: null,
      juniorHandlerFee: null,
      multiDogThreshold: null,
      multiDogPackagePence: null,
    },
    discountGroup: group ? discountGroupFees({ ...group, multiDogPackagePence: null }) : null,
  });
  return {
    cc: firstEntryFeeForBand(ctx, 'cc'),
    breed: firstEntryFeeForBand(ctx, 'breed'),
    variety: firstEntryFeeForBand(ctx, 'variety'),
  };
}

/** Does this show charge different first-entry prices by band — any band
 *  price set on the show or on any of its discount groups? When false every
 *  first entry is the one normal price, and every page words fees as before. */
export function showHasFeeBands(show: ShowBandColumns, groups: readonly GroupBandColumns[] = []): boolean {
  return (
    show.firstEntryFeeCc != null ||
    show.firstEntryFeeVariety != null ||
    groups.some((g) => g.firstEntryFeeCcPence != null || g.firstEntryFeeVarietyPence != null)
  );
}

/** The show as the band rule needs it. */
export type FeeBandShow = {
  showScope: string | null | undefined;
  showType: string | null | undefined;
  showRuleset?: string | null | undefined;
  /** Breeds with CCs at THIS show (show_breeds.cc_offered). Server:
   *  `ccBreedIdsAtShow` (server/services/show-cc-breeds.ts); enter page: the
   *  `ccBreedIds` that shows.getById returns, which that same loader fills. */
  ccBreedIds: readonly string[];
};

/**
 * Which first-entry band a NORMAL class is in (Special Award Classes, JH and
 * NFC keep their own rules and never reach this):
 *  - single-breed show: every class is a class of the show's one breed,
 *    whatever its breed_id says (most rows carry none — `isMultiBreedShow` is false),
 *    so never `variety`; it is `cc` when the show awards CCs for that breed
 *    (`isCcShow`: an RKC single-breed championship show), else `breed`;
 *  - group / general show: a class with a breed is `cc` when that breed has
 *    CCs at this show, else `breed`; a class with no breed (AV, AVNSC, AV
 *    Imported Register, stakes, variety classes) is `variety`.
 */
export function classFeeBand(cls: { breedId?: string | null }, show: FeeBandShow): FeeBand {
  if (!isMultiBreedShow(show)) {
    return isCcShow({ showType: show.showType, showScope: show.showScope, showRuleset: show.showRuleset ?? null }) ? 'cc' : 'breed';
  }
  if (!cls.breedId) return 'variety';
  return show.ccBreedIds.includes(cls.breedId) ? 'cc' : 'breed';
}

/**
 * Which first-entry band prices a secretary is OFFERED at this show — the
 * ONE visibility rule for the show's fee settings, the setup wizard and the
 * discount-group dialog:
 *  - none on a single-breed show (every class is the show's breed — a
 *    "stakes / Any Variety" price could never charge, and one breed needs
 *    no CC price of its own) and none on an SV regional (own fee scale);
 *  - the stakes / Any Variety price on any group or general show;
 *  - the CC price only on a championship group / general show with more
 *    than one breed, or a breed without CCs.
 * `breeds`: the show's scheduled breeds with their CC allocation
 * (secretary.getShowBreedCcSettings).
 */
export function firstEntryBandBoxes(
  show: { showType: string | null | undefined; showScope: string | null | undefined; showRuleset?: string | null },
  breeds: readonly { ccOffered: boolean }[],
): { cc: boolean; variety: boolean } {
  if (show.showRuleset === 'wusv' || !isMultiBreedShow(show)) return { cc: false, variety: false };
  const cc = show.showType === 'championship' && (breeds.length > 1 || breeds.some((b) => !b.ccOffered));
  return { cc, variety: true };
}

/** A show class as `classPricingInputs` needs it. */
export type ClassForPricing = ClassFeeInput & { breedId?: string | null };

/**
 * THE builder of the engine's per-class pricing for one dog: its show
 * classes, in the order the caller stores them, to `ClassPricing[]`. A
 * Special Award Class keeps its own fee (`specialAwardClassFee`); every other
 * class gets its band (`classFeeBand`); a class that could not be found is a
 * normal `breed`-band class (the normal first fee).
 *
 * Every pricing path calls it: orders.checkout, the enter-page preview and
 * class-picker total, the secretary's manual entry and entry class changes.
 * Before 27 Nov 2026 each of those mapped `specialAwardClassFee` across by
 * hand (five copies) — the band would have had to be added five times.
 * Guarded by src/__tests__/guards/fee-context-one-owner.test.ts.
 */
export function classPricingInputs(
  classes: readonly (ClassForPricing | null | undefined)[],
  show: FeeBandShow,
): ClassPricing[] {
  return classes.map((cls) => {
    if (!cls) return { band: 'breed' };
    const own = specialAwardClassFee(cls);
    if (own != null) return { ownFeePence: own };
    return { band: classFeeBand(cls, show) };
  });
}

function paidPackagePence(ctx: FeeContext): number | null {
  if (ctx.multiDogThreshold == null) return null;
  if (ctx.discountGroup?.multiDogPackagePence != null) {
    return ctx.discountGroup.multiDogPackagePence;
  }
  return ctx.multiDogPackagePence;
}

export function computeOrderFees(
  entries: DogEntryInput[],
  ctx: FeeContext,
): OrderFeeResult {
  const subsequent = subsequentClassFee(ctx);
  const packagePence = paidPackagePence(ctx);

  // Slot i of a dog: a Special Award Class's own fee, or the band of a normal
  // class (missing → `breed`, the normal first fee).
  const ownFeeAt = (e: DogEntryInput, i: number): number | null => {
    const p = e.classPricing?.[i];
    return p != null && 'ownFeePence' in p ? p.ownFeePence : null;
  };
  const bandAt = (e: DogEntryInput, i: number): FeeBand => {
    const p = e.classPricing?.[i];
    return p != null && 'band' in p ? p.band : 'breed';
  };

  // A dog counts as a "paying dog" (toward the multi-dog package + the first/
  // subsequent tier) only if it has at least one NORMAL (non-special) class.
  // A dog entered only in Special Award Classes pays just those flat fees.
  // Its first-entry fee is the dearest band among its normal classes, charged
  // on the first class in that band (`firstSlotIndex`).
  type DogFirst = { index: number; fee: number };
  const dogFirst = (e: DogEntryInput): DogFirst | null => {
    let best: DogFirst | null = null;
    for (let i = 0; i < e.classCount; i++) {
      if (ownFeeAt(e, i) != null) continue;
      const fee = firstEntryFeeForBand(ctx, bandAt(e, i));
      if (best == null || fee > best.fee) best = { index: i, fee };
    }
    return best;
  };
  const firstByEntry = entries.map((e) => (e.kind === 'standard' ? dogFirst(e) : null));
  const payingFirsts = firstByEntry.filter((f): f is DogFirst => f != null);
  const payingDogCount = payingFirsts.length;
  // Dogs from earlier paid baskets count toward the threshold (per exhibitor
  // per show), and what their first classes already cost comes off the
  // package.
  const priorDogs = Math.max(0, ctx.prior?.payingDogCount ?? 0);
  const priorPaid = Math.max(0, ctx.prior?.firstClassPaidPence ?? 0);
  const showPayingDogCount = priorDogs + payingDogCount;
  const thresholdMet =
    packagePence != null &&
    ctx.multiDogThreshold != null &&
    payingDogCount > 0 &&
    showPayingDogCount >= ctx.multiDogThreshold;

  // What this basket's dogs' first classes would cost on their own — each
  // dog's own band first fee.
  const ownFirstFees = payingFirsts.reduce((sum, f) => sum + f.fee, 0);
  // What they cost between them under the package: whatever is left of it
  // after the earlier baskets (nothing earlier → the package price itself),
  // and NEVER more than their own first-class fees. The package is a cap,
  // not a price: 5 non-CC Toydog dogs at £19 are £95, not the £130 package,
  // and 3 members at £17 are £51, not the £56 standard package their group
  // falls back to (National gap check, 26 Nov 2026 — until then the
  // nothing-earlier branch charged the package uncapped).
  const firstClassBudget =
    thresholdMet && packagePence != null
      ? Math.min(ownFirstFees, Math.max(0, packagePence - (priorDogs > 0 ? priorPaid : 0)))
      : ownFirstFees;
  // "Package applied" means it saved this basket money — the exhibitor is
  // never told a package was applied when every dog paid its own fee.
  const multiDogApplied = thresholdMet && firstClassBudget < ownFirstFees;

  // Split it across the paying entries' first-class slot so the
  // entry_classes breakdown lines up: each dog's share is in proportion to
  // its own first fee (so a £19 dog in a £130 package with four £31 dogs is
  // never shown paying more than its own £19). When every dog's first fee is
  // the same — every show before fee bands — this is exactly the old even
  // split. Rounding remainder lands on the last paying entry so the
  // per-entry sum exactly equals the budget.
  const packageSplits: number[] = [];
  if (multiDogApplied && payingDogCount > 0) {
    let allotted = 0;
    for (let i = 0; i < payingDogCount; i++) {
      if (i === payingDogCount - 1) {
        packageSplits.push(firstClassBudget - allotted);
      } else {
        const share = Math.floor((firstClassBudget * payingFirsts[i]!.fee) / ownFirstFees);
        packageSplits.push(share);
        allotted += share;
      }
    }
  }

  let payingIdx = 0;
  const perEntry: EntryFeeBreakdown[] = entries.map((entry, entryIdx) => {
    if (entry.kind === 'junior_handler') {
      const jh = ctx.juniorHandlerFeePence ?? 0;
      // JH is a flat per-entry fee — attribute to the first class slot,
      // zeroes for the rest. classCount is usually 1 in practice.
      const perClassFees = entry.classCount > 0
        ? [jh, ...Array(entry.classCount - 1).fill(0)]
        : [jh];
      return { key: entry.key, fee: jh, perClassFees };
    }

    if (entry.kind === 'nfc') {
      const nfc = ctx.nfcEntryFeePence ?? 0;
      const slots = Math.max(entry.classCount, 1);
      const perClassFees = Array(slots).fill(nfc);
      const fee = nfc * slots;
      // If classCount was 0 we still attribute one class slot's worth of
      // fee — orders.ts has historically charged this way. Callers
      // creating entry_classes rows should skip the insert when
      // classCount === 0 (zero classes means no row to attribute to).
      return { key: entry.key, fee, perClassFees: entry.classCount === 0 ? [] : perClassFees };
    }

    // Standard entry. Special Award Classes are charged their own fee and sit
    // OUTSIDE the tier + package; the dog's first-entry fee goes on the class
    // that earned it, every other normal class is subsequent. A dog with no
    // normal classes never pays a first fee.
    const first = firstByEntry[entryIdx] ?? null;
    const firstSlotFee = first == null ? 0 : multiDogApplied ? packageSplits[payingIdx]! : first.fee;
    if (first != null) payingIdx++;
    const perClassFees: number[] = [];
    for (let i = 0; i < entry.classCount; i++) {
      const specialFee = ownFeeAt(entry, i);
      if (specialFee != null) {
        perClassFees.push(specialFee); // Special Award Class — its own fee
      } else if (first != null && i === first.index) {
        perClassFees.push(firstSlotFee); // the class that earned the first fee
      } else {
        perClassFees.push(subsequent); // subsequent normal class
      }
    }
    const fee = perClassFees.reduce((sum, f) => sum + f, 0);
    return { key: entry.key, fee, perClassFees };
  });

  const total = perEntry.reduce((sum, e) => sum + e.fee, 0);
  const multiDogSavings = multiDogApplied ? ownFirstFees - firstClassBudget : 0;

  return {
    total,
    multiDogApplied,
    payingDogCount,
    showPayingDogCount,
    multiDogSavings,
    perEntry,
  };
}
