import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import {
  entries,
  entryClasses,
  showClasses,
  classDefinitions,
  orders,
  orderSundryItems,
  payments,
  sundryItems,
} from '@/server/db/schema';
import type { Database } from '@/server/db';
import { isDonationKind, type SundryKind } from '@/lib/sundry-kind';
import type { SettlementLine, SettlementSection, SettlementSnapshot } from '@/server/db/schema/invoices';

/**
 * Builds the full club SETTLEMENT statement for a show — the itemised
 * breakdown behind `admin-invoices.issue`. Lives beside `show-metrics.ts`
 * on purpose: show-metrics answers "how much has this show made", this
 * answers "what does the SETTLEMENT DOCUMENT say" — a different, much more
 * itemised question (per price-point entry lines, sundry-by-name lines,
 * order-level discount reconciliation, refund lines) that show-metrics'
 * headline totals don't carry.
 *
 * Reference layout: the hand-built South Western GSD settlement,
 * INV-SWGSD-0004 — SETTLEMENT header, "Money collected by Remi (online card
 * payments)" / "Paid direct to the club (postal / manual entries)" /
 * "Entries taken free of charge" + a total-entries line / "Less Remi
 * costs" / "Net to credit the club".
 */

export type SettlementDiscountInput = {
  mode: 'perTransaction' | 'percent' | 'fixed';
  /** perTransaction: pence per fee-bearing card payment. percent: whole-number percent off the card fee total. fixed: flat pence, once. */
  value: number;
  label: string;
};

export type SettlementItemisation = SettlementSnapshot & {
  cardFeeTotalPence: number;
  feeBearingChargeCount: number;
  captureGapCount: number;
  discountMode: SettlementDiscountInput['mode'];
  discountValue: number;
  discountLabel: string;
  /** Positive pence — the amount actually deducted off the card fee in the costs section. */
  discountAmountPence: number;
  netToClubPence: number;
};

function money(pence: number): string {
  const sign = pence < 0 ? '-' : '';
  const abs = Math.abs(pence);
  return `${sign}£${(abs / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

type ChannelKey = 'viaRemi' | 'direct';

type OrderRow = {
  id: string;
  totalAmount: number;
  donationPence: number;
  /** orders.late_entry_surcharge_total_pence — club money, inside totalAmount. */
  lateEntrySurchargeTotalPence: number;
  channel: ChannelKey;
};

type ConfirmedEntryRow = {
  id: string;
  orderId: string | null;
  totalFee: number;
  isNfc: boolean;
  entryType: 'standard' | 'junior_handler';
};

/**
 * A withdrawn entry on a paid order. Per the entries.status enum + how
 * secretary.issueRefund transitions it (see below), status='withdrawn' in
 * the DB *always* means the fee is still with the club — a withdrawn
 * exhibitor keeps no refund by default, and the moment a secretary actually
 * refunds a withdrawn entry's fee, the entry flips to status='cancelled'
 * (secretary.ts issueRefund, `withdrawnFullyRefunded`), which is a
 * different bucket (see cancelledFeeRows below) and never reaches here.
 * Mandy 2026-08-18: this money was showing nowhere on the settlement —
 * Clyde Valley's £10 withdrawn fee vanished between "not confirmed" (so it
 * dropped out of Entries) and "not refunded" (so no refund line covered
 * it either). It stays with the club, so it must show as club money.
 */
type WithdrawnEntryRow = {
  id: string;
  orderId: string | null;
  totalFee: number;
};

type SundryRow = {
  orderId: string;
  itemName: string;
  kind: SundryKind;
  quantity: number;
  unitPrice: number;
};

/**
 * Confirmed entry, tagged with:
 *  - jhOrSacOnly: ALL of its classes are JH/special-award classes — drives
 *    which line (regular vs. combined JH/SAC) it lands on.
 *  - hasJhClass: it has ANY junior_handler-type class, paid or free — the
 *    "including N junior handlers" descriptor counts this, not
 *    `entryType` (which only flags a JH-person entry with no dog attached,
 *    and misses a dog entered into a Special/JH class by a junior handler).
 *  Note isNfc and hasJhClass are independent flags — a dog can be both
 *  (NFC and shown in a junior handling class), and is counted once under
 *  each descriptor in the total-entries line.
 */
type TaggedEntry = ConfirmedEntryRow & { jhOrSacOnly: boolean; hasJhClass: boolean; hasClasses: boolean };

/**
 * Group fee-bearing rows by price into settlement lines: ≤3 distinct
 * prices get one line each ("N @ £X"), more than that collapse to a single
 * "N entries @ £min–£max" range line. Shared by the confirmed "Entries"
 * line and the "Withdrawn — fee kept" line — a withdrawn dog's fee is
 * priced exactly like a confirmed one, it just landed in a different
 * status bucket, so it groups the same way (Mandy 2026-08-18).
 */
function buildPriceGroupedLines(feeBearing: { totalFee: number }[], label: string): SettlementLine[] {
  if (feeBearing.length === 0) return [];
  const byPrice = new Map<number, number>(); // price -> count
  for (const e of feeBearing) byPrice.set(e.totalFee, (byPrice.get(e.totalFee) ?? 0) + 1);
  const distinctPrices = [...byPrice.keys()].sort((a, b) => a - b);
  const total = feeBearing.reduce((sum, e) => sum + e.totalFee, 0);
  const count = feeBearing.length;

  if (distinctPrices.length <= 3) {
    return distinctPrices.map((price) => {
      const n = byPrice.get(price)!;
      return { label, sub: `${n} @ ${money(price)}`, amountPence: n * price };
    });
  }
  const min = distinctPrices[0]!;
  const max = distinctPrices[distinctPrices.length - 1]!;
  return [{ label, sub: `${count} entries @ ${money(min)}–${money(max)}`, amountPence: total }];
}

function buildEntryLines(entriesInChannel: TaggedEntry[]): SettlementLine[] {
  const lines: SettlementLine[] = [];

  const regular = entriesInChannel.filter((e) => !e.jhOrSacOnly && e.totalFee > 0);
  const jhOrSac = entriesInChannel.filter((e) => e.jhOrSacOnly && e.totalFee > 0);

  lines.push(...buildPriceGroupedLines(regular, 'Entries'));

  if (jhOrSac.length > 0) {
    const byPrice = new Map<number, number>();
    for (const e of jhOrSac) byPrice.set(e.totalFee, (byPrice.get(e.totalFee) ?? 0) + 1);
    const distinctPrices = [...byPrice.keys()];
    const total = jhOrSac.reduce((sum, e) => sum + e.totalFee, 0);
    const sub =
      distinctPrices.length === 1
        ? `${jhOrSac.length} @ ${money(distinctPrices[0]!)}`
        : `${jhOrSac.length} @ ${money(Math.min(...distinctPrices))}–${money(Math.max(...distinctPrices))}`;
    lines.push({ label: 'Junior handling & special award classes', sub, amountPence: total });
  }

  return lines;
}

/** Group sundry lines by item name; donation-named items are pulled out separately by the caller. */
function buildSundryLines(sundries: SundryRow[]): SettlementLine[] {
  const byName = new Map<string, { qty: number; total: number; unitPrice: number }>();
  for (const s of sundries) {
    const existing = byName.get(s.itemName) ?? { qty: 0, total: 0, unitPrice: s.unitPrice };
    existing.qty += s.quantity;
    existing.total += s.quantity * s.unitPrice;
    byName.set(s.itemName, existing);
  }
  const lines: SettlementLine[] = [];
  for (const [name, g] of byName) {
    lines.push({ label: name, sub: `${g.qty} @ ${money(g.unitPrice)}`, amountPence: g.total });
  }
  return lines;
}

export async function computeSettlementItemisation(
  db: Database,
  showId: string,
  opts: {
    packageFeePence: number;
    packageFeeDescription: string;
    discount: SettlementDiscountInput;
  },
): Promise<SettlementItemisation> {
  const paidOrderRows = await db
    .select({
      id: orders.id,
      totalAmount: orders.totalAmount,
      donationPence: orders.donationPence,
      lateEntrySurchargeTotalPence: orders.lateEntrySurchargeTotalPence,
      stripePaymentIntentId: orders.stripePaymentIntentId,
    })
    .from(orders)
    .where(and(eq(orders.showId, showId), eq(orders.status, 'paid')));

  const orderRows: OrderRow[] = paidOrderRows.map((o) => ({
    id: o.id,
    totalAmount: o.totalAmount,
    donationPence: o.donationPence,
    lateEntrySurchargeTotalPence: o.lateEntrySurchargeTotalPence,
    channel: o.stripePaymentIntentId ? 'viaRemi' : 'direct',
  }));
  const orderById = new Map(orderRows.map((o) => [o.id, o]));
  const paidOrderIds = orderRows.map((o) => o.id);
  // drizzle's inArray(col, []) generates an always-false `IN ()` that some
  // drivers choke on — the existing placeholder-UUID guard, reused below.
  const paidOrderIdsOrPlaceholder = paidOrderIds.length
    ? paidOrderIds
    : ['00000000-0000-0000-0000-000000000000'];

  // Confirmed entries — both those on a paid order AND fully orderless
  // (NFC dogs / manual additions never linked to a Remi order at all).
  const confirmedRows = await db
    .select({
      id: entries.id,
      orderId: entries.orderId,
      totalFee: entries.totalFee,
      isNfc: entries.isNfc,
      entryType: entries.entryType,
    })
    .from(entries)
    .where(
      and(
        eq(entries.showId, showId),
        eq(entries.status, 'confirmed'),
        isNull(entries.deletedAt),
        or(isNull(entries.orderId), inArray(entries.orderId, paidOrderIdsOrPlaceholder)),
      ),
    );

  // Withdrawn entries on a paid order — see WithdrawnEntryRow doc. Unlike
  // confirmed, orderless withdrawn/cancelled entries are excluded rather
  // than treated as a free-standing bucket: show-metrics.ts does the same
  // (an entry can only reach "withdrawn" via money moving through an order
  // first, so an orderless one is defensive dead code there, not a real
  // case) — settlement-itemisation must agree with that filter exactly.
  const withdrawnRows: WithdrawnEntryRow[] = await db
    .select({
      id: entries.id,
      orderId: entries.orderId,
      totalFee: entries.totalFee,
    })
    .from(entries)
    .where(
      and(
        eq(entries.showId, showId),
        eq(entries.status, 'withdrawn'),
        isNull(entries.deletedAt),
        inArray(entries.orderId, paidOrderIdsOrPlaceholder),
      ),
    );

  // Cancelled entries on a paid order — a per-entry fee that WAS refunded
  // (see WithdrawnEntryRow doc: a refunded withdrawal becomes 'cancelled',
  // never stays 'withdrawn'). Never shown as a settlement line — the
  // refund already nets out of the channel via the "Refunds to exhibitors"
  // line below — but its fee is still part of orders.total_amount (refunds
  // don't rewrite that column), so it must still count in the order-level
  // discount-gap check just below, or a cancelled entry inside a
  // multi-entry order would look like an undetected multi-dog discount.
  const cancelledFeeRows: { orderId: string | null; totalFee: number }[] = await db
    .select({
      orderId: entries.orderId,
      totalFee: entries.totalFee,
    })
    .from(entries)
    .where(
      and(
        eq(entries.showId, showId),
        eq(entries.status, 'cancelled'),
        isNull(entries.deletedAt),
        inArray(entries.orderId, paidOrderIdsOrPlaceholder),
      ),
    );

  const entryIds = confirmedRows.map((e) => e.id);
  const classTypeRows =
    entryIds.length === 0
      ? []
      : await db
          .select({ entryId: entryClasses.entryId, classType: classDefinitions.type })
          .from(entryClasses)
          .leftJoin(showClasses, eq(showClasses.id, entryClasses.showClassId))
          .leftJoin(classDefinitions, eq(classDefinitions.id, showClasses.classDefinitionId))
          .where(inArray(entryClasses.entryId, entryIds));

  const classTypesByEntry = new Map<string, string[]>();
  for (const r of classTypeRows) {
    const list = classTypesByEntry.get(r.entryId) ?? [];
    list.push(r.classType ?? '');
    classTypesByEntry.set(r.entryId, list);
  }

  const taggedEntries: TaggedEntry[] = confirmedRows.map((e) => {
    const types = classTypesByEntry.get(e.id) ?? [];
    const jhOrSacOnly = types.length > 0 && types.every((t) => t === 'junior_handler' || t === 'special');
    const hasJhClass = types.includes('junior_handler');
    return { ...e, jhOrSacOnly, hasJhClass, hasClasses: types.length > 0 };
  });

  // Per-order fee total across EVERY status that was ever actually charged
  // (confirmed + withdrawn + cancelled) — used only for the order-level
  // discount-gap check in buildChannel. orders.total_amount is the original
  // Stripe charge and never gets rewritten by a later withdrawal or refund,
  // so the gap check must compare against the full original fee component,
  // not just the confirmed subset, or a withdrawn/cancelled entry sharing
  // an order with other confirmed entries reads as a phantom "multi-dog
  // package discount" for exactly its fee (Mandy 2026-08-18).
  const orderFeeComponentPence = new Map<string, number>();
  const addOrderFee = (orderId: string | null, fee: number) => {
    if (!orderId) return;
    orderFeeComponentPence.set(orderId, (orderFeeComponentPence.get(orderId) ?? 0) + fee);
  };
  for (const e of taggedEntries) addOrderFee(e.orderId, e.totalFee);
  for (const e of withdrawnRows) addOrderFee(e.orderId, e.totalFee);
  for (const e of cancelledFeeRows) addOrderFee(e.orderId, e.totalFee);

  const sundryRows =
    paidOrderIds.length === 0
      ? []
      : await db
          .select({
            orderId: orderSundryItems.orderId,
            itemName: sundryItems.name,
            kind: sundryItems.kind,
            quantity: orderSundryItems.quantity,
            unitPrice: orderSundryItems.unitPrice,
          })
          .from(orderSundryItems)
          .innerJoin(sundryItems, eq(orderSundryItems.sundryItemId, sundryItems.id))
          .where(inArray(orderSundryItems.orderId, paidOrderIds));

  // ── Real Stripe card fees (same reconciliation query as before). ──
  const [feeRow] = paidOrderIds.length
    ? await db
        .select({
          feeTotal: sql<number>`COALESCE(SUM(${payments.feePence}), 0)::int`,
          feeCount: sql<number>`COUNT(*) FILTER (WHERE ${payments.feePence} IS NOT NULL)::int`,
          // A payment with no Stripe reference never has a fee to capture —
          // it's an offline/manual payment (postal entry, recorded by the
          // secretary), not a gap. Counting it kept Clyde Valley's warning
          // stuck at "1 payment missing" forever (Mandy 2026-08-18): the
          // self-heal has nothing to fetch for a payment Stripe never saw.
          captureGap: sql<number>`COUNT(*) FILTER (WHERE ${payments.feePence} IS NULL AND ${payments.stripePaymentId} IS NOT NULL AND ${payments.status} IN ('succeeded', 'partially_refunded'))::int`,
        })
        .from(payments)
        .innerJoin(orders, eq(payments.orderId, orders.id))
        .where(and(eq(orders.showId, showId), sql`${payments.status} != 'refunded'`))
    : [{ feeTotal: 0, feeCount: 0, captureGap: 0 }];

  const cardFeeTotalPence = feeRow?.feeTotal ?? 0;
  const feeBearingChargeCount = feeRow?.feeCount ?? 0;
  const captureGapCount = feeRow?.captureGap ?? 0;

  // ── Refund rows — explicit type='refund' payment rows, NOT the running
  // refundAmount column on the original charge (see stripe-refunds.ts).
  //
  // Scoped to avoid double-counting refunded money that's already excluded
  // from the settlement some other way (Mandy/Michael 2026-09-04, GSD Club
  // of Scotland: the club was under-settled £52.51 because this line
  // credited a refund the entry-status filters had already excluded):
  //
  //  - `inArray(payments.orderId, paidOrderIdsOrPlaceholder)` drops refund
  //    rows on a FULLY refunded order (status='refunded', not 'paid') —
  //    that order's entries already show NOWHERE on the statement (the
  //    confirmed/withdrawn/cancelled queries above all scope to paid
  //    orders), so crediting its refund on top double-subtracted it. This
  //    also means a whole-order refund (secretary.refundOrder, entryId
  //    NULL) — which always fully drains the payment — never reaches this
  //    line at all, which is exactly right: it would otherwise carry
  //    Remi's platform-fee share too (refundOrder refunds the FULL Stripe
  //    charge, platform fee included — never club money).
  //  - `or(isNull(payments.entryId), ne(entries.status, 'cancelled'))` drops
  //    a per-entry refund (secretary.issueRefund) once it has cancelled
  //    that entry (a withdrawn entry refunded in full) — that entry is
  //    already excluded from every entry line by its status, so crediting
  //    its refund again double-subtracted it a second time.
  //  - A refund that DOESN'T cancel its entry (a partial refund on an
  //    entry that stays 'confirmed' or 'withdrawn') still shows the
  //    entry's full original totalFee in the Entries/Withdrawn lines, so
  //    THIS is the genuine case the line still exists for — the money that
  //    actually went back must still be credited or the club statement
  //    overstates what it collected.
  const [refundRow] = paidOrderIds.length
    ? await db
        .select({ total: sql<number>`COALESCE(SUM(${payments.amount}), 0)::int` })
        .from(payments)
        .leftJoin(entries, eq(payments.entryId, entries.id))
        .where(
          and(
            inArray(payments.orderId, paidOrderIdsOrPlaceholder),
            eq(payments.type, 'refund'),
            or(isNull(payments.entryId), ne(entries.status, 'cancelled')),
          ),
        )
    : [{ total: 0 }];
  const refundTotalPence = refundRow?.total ?? 0;

  // ── Per-channel assembly ──
  function buildChannel(channel: ChannelKey, title: string, totalLabel: string): SettlementSection {
    const channelOrderIds = new Set(orderRows.filter((o) => o.channel === channel).map((o) => o.id));
    const channelEntries = taggedEntries.filter((e) => e.orderId && channelOrderIds.has(e.orderId));
    const channelWithdrawn = withdrawnRows.filter((e) => e.orderId && channelOrderIds.has(e.orderId));
    const channelSundries = sundryRows.filter((s) => channelOrderIds.has(s.orderId));

    const lines: SettlementLine[] = [...buildEntryLines(channelEntries)];

    // Withdrawn entries kept their fee — house rule is no refund unless one
    // is actually issued (WithdrawnEntryRow doc). Own line, directly under
    // Entries, deliberately NOT folded into the "Entries N @ £X" count:
    // that count also drives the total-entries/catalogue footer below, and
    // a withdrawn dog isn't in the catalogue. Wording matches the existing
    // "Withdrawn — fee kept" convention on the Financial page and dashboard
    // (financial/page.tsx, entries/page.tsx) — same fact, same words
    // (Mandy 2026-08-18).
    lines.push(...buildPriceGroupedLines(channelWithdrawn.filter((e) => e.totalFee > 0), 'Withdrawn — fee kept'));

    const donationSundries = channelSundries.filter((s) => isDonationKind(s.kind));
    const otherSundries = channelSundries.filter((s) => !isDonationKind(s.kind));
    lines.push(...buildSundryLines(otherSundries));

    const donationSundryTotal = donationSundries.reduce((s, r) => s + r.quantity * r.unitPrice, 0);
    const donationSundryCount = donationSundries.reduce((s, r) => s + r.quantity, 0);
    let donationOrderCount = 0;
    let donationOrderTotal = 0;
    for (const id of channelOrderIds) {
      const o = orderById.get(id);
      if (o && o.donationPence > 0) {
        donationOrderCount += 1;
        donationOrderTotal += o.donationPence;
      }
    }
    // Late online entry surcharge — its own line, club money like the
    // entries (27 Nov 2026). On the ORDER, so it stays whole when one dog's
    // fee is refunded (a per-dog refund is the entry fee only) and leaves
    // with the order when the whole order is refunded (a refunded order is
    // never in orderRows).
    let lateSurchargeTotal = 0;
    let lateSurchargeOrderCount = 0;
    for (const id of channelOrderIds) {
      const o = orderById.get(id);
      if (o && o.lateEntrySurchargeTotalPence > 0) {
        lateSurchargeOrderCount += 1;
        lateSurchargeTotal += o.lateEntrySurchargeTotalPence;
      }
    }
    if (lateSurchargeTotal > 0) {
      lines.push({
        label: 'Late entry surcharge',
        sub: `on ${lateSurchargeOrderCount} online order${lateSurchargeOrderCount === 1 ? '' : 's'}`,
        amountPence: lateSurchargeTotal,
      });
    }

    const donationTotal = donationSundryTotal + donationOrderTotal;
    const donationCount = donationSundryCount + donationOrderCount;
    if (donationTotal > 0) {
      lines.push({
        label: 'Donations',
        sub: `${donationCount} donation${donationCount === 1 ? '' : 's'}`,
        amountPence: donationTotal,
      });
    }

    // Order-level discount — the gap between what the components sum to
    // and what the order actually charged (multi-dog package discounts,
    // member-rate reductions applied at checkout). entryComponent reads
    // orderFeeComponentPence (confirmed + withdrawn + cancelled), NOT just
    // taggedEntries, because orders.total_amount is the original charge and
    // still includes a withdrawn/cancelled entry's fee — summing confirmed
    // entries alone would under-count and misread that fee as a phantom
    // discount (Mandy 2026-08-18).
    let discountTotal = 0;
    for (const id of channelOrderIds) {
      const order = orderById.get(id);
      if (!order) continue;
      const entryComponent = orderFeeComponentPence.get(id) ?? 0;
      const sundryComponent = channelSundries.filter((s) => s.orderId === id).reduce((s, r) => s + r.quantity * r.unitPrice, 0);
      const componentSum = entryComponent + sundryComponent + order.donationPence + order.lateEntrySurchargeTotalPence;
      const gap = componentSum - order.totalAmount;
      if (gap > 0) discountTotal += gap;
    }
    if (discountTotal > 0) {
      lines.push({ label: 'Multi-dog package discount', amountPence: -discountTotal, isCredit: true });
    }

    let refundLine = 0;
    if (channel === 'viaRemi' && refundTotalPence > 0) {
      refundLine = refundTotalPence;
      lines.push({ label: 'Refunds to exhibitors', amountPence: -refundLine, isCredit: true });
    }

    const totalPence = lines.reduce((s, l) => s + l.amountPence, 0);
    return { title, lines, totalLabel, totalPence };
  }

  const viaRemi = buildChannel('viaRemi', 'Money collected by Remi (online card payments)', 'Total collected via Remi');
  const direct = buildChannel('direct', 'Paid direct to the club (postal / manual entries)', 'Total paid direct to club');

  // ── Free entries — confirmed, total_fee = 0, split NFC vs free JH. ──
  const freeEntries = taggedEntries.filter((e) => e.totalFee === 0);
  const freeNfc = freeEntries.filter((e) => e.isNfc);
  const freeJh = freeEntries.filter((e) => !e.isNfc && e.entryType === 'junior_handler');
  const freeLines: SettlementLine[] = [];
  if (freeNfc.length > 0) {
    freeLines.push({ label: 'Not for competition', sub: `${freeNfc.length} @ £0.00`, amountPence: 0 });
  }
  if (freeJh.length > 0) {
    freeLines.push({ label: 'Junior handling (free entry)', sub: `${freeJh.length} @ £0.00`, amountPence: 0 });
  }
  const free: SettlementSection = {
    title: 'Entries taken free of charge',
    lines: freeLines,
    totalLabel: 'Free entries',
    totalPence: 0,
  };

  // ── Total-entries line — ALL confirmed entries (fee-bearing AND free)
  // per channel, not just the fee-bearing ones the sections above itemise.
  // Orderless entries (no order at all — a dog never linked to a Remi
  // checkout) have no channel to attribute to and fall outside both
  // buckets; they still count once towards captureGap-style totals but not
  // towards "via Remi"/"direct" specifically. ──
  const viaRemiEntryCount = taggedEntries.filter((e) => e.orderId && orderById.get(e.orderId)?.channel === 'viaRemi').length;
  const directEntryCount = taggedEntries.filter((e) => e.orderId && orderById.get(e.orderId)?.channel === 'direct').length;
  const totalConfirmed = viaRemiEntryCount + directEntryCount;
  // JH = any entry with a junior_handler-type class, paid or free — NOT
  // `entryType`, which only flags a JH-person entry with no dog and misses
  // a dog shown in a JH class. NFC = is_nfc, paid or free. The two are
  // independent and can overlap (see TaggedEntry.hasJhClass doc).
  const jhCount = taggedEntries.filter((e) => e.hasJhClass).length;
  const nfcCount = taggedEntries.filter((e) => e.isNfc).length;
  const totalEntriesLine = `${viaRemiEntryCount} via Remi + ${directEntryCount} direct = ${totalConfirmed} (including ${jhCount} junior handler${jhCount === 1 ? '' : 's'} and ${nfcCount} not-for-competition)`;

  // ── Costs section ──
  let discountAmount: number;
  if (opts.discount.mode === 'percent') {
    discountAmount = Math.round((cardFeeTotalPence * opts.discount.value) / 100);
  } else if (opts.discount.mode === 'fixed') {
    discountAmount = opts.discount.value;
  } else {
    discountAmount = opts.discount.value * feeBearingChargeCount;
  }
  discountAmount = Math.max(0, Math.min(discountAmount, cardFeeTotalPence));

  const costsLines: SettlementLine[] = [
    { label: opts.packageFeeDescription, amountPence: opts.packageFeePence },
    {
      label: 'Card processing (merchant) fee',
      sub: `Actual fees charged by Stripe on ${feeBearingChargeCount} card payment${feeBearingChargeCount === 1 ? '' : 's'}, already collected by Stripe`,
      amountPence: cardFeeTotalPence,
    },
  ];
  if (discountAmount > 0) {
    costsLines.push({ label: opts.discount.label, sub: 'off card processing fees', amountPence: -discountAmount, isCredit: true });
  }
  const costsTotalPence = opts.packageFeePence + cardFeeTotalPence - discountAmount;
  const costs: SettlementSection = {
    title: 'Less Remi costs',
    lines: costsLines,
    totalLabel: 'Total costs',
    totalPence: costsTotalPence,
  };

  const netToClubPence = viaRemi.totalPence - costsTotalPence;

  return {
    viaRemi,
    direct,
    free,
    totalEntriesLine,
    costs,
    cardFeeTotalPence,
    feeBearingChargeCount,
    captureGapCount,
    discountMode: opts.discount.mode,
    discountValue: opts.discount.value,
    discountLabel: opts.discount.label,
    discountAmountPence: discountAmount,
    netToClubPence,
  };
}
