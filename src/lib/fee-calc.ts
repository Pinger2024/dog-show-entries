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
 */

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

export type DogEntryInput = {
  /** Stable id used as the key in the per-entry breakdown (typically entry.id). */
  key: string;
  /** Pricing kind. JH and NFC bypass the multi-dog and discount-group rules. */
  kind: 'standard' | 'junior_handler' | 'nfc';
  /** Number of classes entered for this dog. */
  classCount: number;
  /**
   * Optional per-class override for Special Award Classes, aligned to the same
   * order the caller lists this dog's classes (so `perClassFees[i]` still lines
   * up with the caller's `classIds[i]`). Each slot is either:
   *   - a number → this class is a Special Award Class, charged this own fee,
   *     OUTSIDE the first/subsequent tier and the multi-dog package; or
   *   - null/undefined → a normal tier-priced class.
   * When omitted entirely, every class is tier-priced (unchanged behaviour).
   * A dog whose classes are ALL special isn't a "paying dog" — it pays only its
   * special fees, never a first-entry fee (Mandy 2026-07-19).
   */
  specialClassFees?: (number | null)[];
};

export type DiscountGroupConfig = {
  firstEntryFeePence: number;
  /** Package price for this group when multi-dog threshold is met. Null = use standard package. */
  multiDogPackagePence: number | null;
};

export type FeeContext = {
  firstEntryFeePence: number | null;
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
  multiDogPackagePence: number | null;
};

/**
 * What a declared discount group means to the engine. ONE owner, so the
 * membership resolver, the entry-change re-pricer and the enter page never
 * copy the two fields across by hand.
 */
export function discountGroupFees(
  group: DiscountGroupFeeColumns | null | undefined,
): DiscountGroupConfig | null {
  if (!group) return null;
  return {
    firstEntryFeePence: group.firstEntryFeePence,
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
  discountGroup?: DiscountGroupFeeColumns | null;
  /** The exhibitor's dogs already at this show — `priorPackageStanding`. */
  prior?: PriorPackageStanding | null;
}): FeeContext {
  const { show } = params;
  return {
    firstEntryFeePence: show.firstEntryFee,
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
  show: Pick<ShowFeeColumns, 'firstEntryFee' | 'subsequentEntryFee'>,
): FeeContext {
  return buildFeeContext({
    show: {
      firstEntryFee: show.firstEntryFee,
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

function payingFirstClassFee(ctx: FeeContext): number {
  if (ctx.discountGroup) return ctx.discountGroup.firstEntryFeePence;
  return ctx.firstEntryFeePence ?? 0;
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
  const firstFee = payingFirstClassFee(ctx);
  const packagePence = paidPackagePence(ctx);

  // A dog counts as a "paying dog" (toward the multi-dog package + the first/
  // subsequent tier) only if it has at least one NORMAL (non-special) class.
  // A dog entered only in Special Award Classes pays just those flat fees.
  const regularClassCount = (e: DogEntryInput): number => {
    if (e.specialClassFees == null) return e.classCount;
    let n = 0;
    for (let i = 0; i < e.classCount; i++) if (e.specialClassFees[i] == null) n++;
    return n;
  };
  const payingEntries = entries.filter(
    (e) => e.kind === 'standard' && regularClassCount(e) > 0,
  );
  const payingDogCount = payingEntries.length;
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

  // What this basket's dogs' first classes would cost on their own.
  const ownFirstFees = firstFee * payingDogCount;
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
  // entry_classes breakdown lines up. Rounding remainder lands on the last
  // paying entry so the per-entry sum exactly equals the budget.
  const packageSplits: number[] = [];
  if (multiDogApplied && payingDogCount > 0) {
    const perDog = Math.floor(firstClassBudget / payingDogCount);
    const remainder = firstClassBudget - perDog * payingDogCount;
    for (let i = 0; i < payingDogCount; i++) {
      packageSplits.push(i === payingDogCount - 1 ? perDog + remainder : perDog);
    }
  }

  let payingIdx = 0;
  const perEntry: EntryFeeBreakdown[] = entries.map((entry) => {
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
    // OUTSIDE the tier + package; the dog's normal classes are priced first /
    // subsequent as usual. A dog with no normal classes never pays a first fee.
    const hasRegular = regularClassCount(entry) > 0;
    const firstSlot = multiDogApplied && hasRegular ? packageSplits[payingIdx]! : firstFee;
    if (hasRegular) payingIdx++;
    let seenRegular = false;
    const perClassFees: number[] = [];
    for (let i = 0; i < entry.classCount; i++) {
      const specialFee = entry.specialClassFees?.[i];
      if (specialFee != null) {
        perClassFees.push(specialFee); // Special Award Class — its own fee
      } else if (!seenRegular) {
        seenRegular = true;
        perClassFees.push(firstSlot); // first normal class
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
