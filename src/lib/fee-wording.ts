/**
 * ONE owner for how a show's FIRST-ENTRY fee is worded wherever it is shown —
 * the schedule PDF (both layouts, and its postal-entry rules line), the public
 * show page, the schedule page, the shows list, the enter page and the
 * search-engine JSON-LD (CLAUDE.md, "One owner per rule").
 *
 * Why (27 Nov 2026, fee bands): group and general shows charge a dog's first
 * entry by band — UK Toydog "First class CC breeds £31; non-CC breeds £19;
 * stakes not entered in breed £19". Every page used to print the one
 * `firstEntryFee`; with bands that one number is wrong for most dogs. The
 * prices come from `firstEntryFeesByBand` (lib/fee-calc.ts), the same
 * resolution checkout charges with.
 *
 * A show with NO band prices (every single-breed show, every live show) gets
 * exactly the wording it had before: "First entry £20", "£20 first entry",
 * "Members (first entry)".
 *
 * Wording when bands are set (decided 27 Nov 2026, flagged for Mandy):
 *  - the CC / other-breed split is printed only when a CC price is set;
 *  - the stakes-only price is ALWAYS printed once any band is set, even when
 *    it equals the normal price — Toydog's own schedule says "£19 stakes
 *    only" next to "£19 other breeds".
 * e.g. "First entry: £31 (breeds with CCs), £19 (other breeds), £19 stakes
 * only; subsequent entries £5"; National Terrier: "First entry: £30, £15
 * stakes only; subsequent entries £5".
 */
import { formatCurrency, formatLondonShortDate } from './date-utils';
import {
  firstEntryFeesByBand,
  showHasFeeBands,
  showLateEntrySurcharge,
  type LateEntrySurchargeColumns,
  type FirstEntryFeesByBand,
  type GroupBandColumns,
  type ShowBandColumns,
} from './fee-calc';

export type FeeWordingGroup = GroupBandColumns & { label: string };

/** One line of a fee table: what it is, and its price in pence. */
export type FirstEntryFeeRow = { label: string; pence: number };

const BAND_TEXT = {
  cc: 'breeds with CCs',
  breed: 'other breeds',
  variety: 'stakes only',
} as const;

/** The band prices to print, or null when there is one first-entry price. */
function bandedPrices(
  show: ShowBandColumns,
  groups: readonly GroupBandColumns[],
  group?: GroupBandColumns | null,
): { prices: FirstEntryFeesByBand; showCc: boolean } | null {
  if (!showHasFeeBands(show, groups)) return null;
  const prices = firstEntryFeesByBand(show, group);
  if (!prices) return null;
  const showCc = show.firstEntryFeeCc != null || groups.some((g) => g.firstEntryFeeCcPence != null);
  return { prices, showCc };
}

/**
 * Fee-table rows for the standard rate (`group` omitted) or for one discount
 * group. No bands: one row, "First entry" / "Members (first entry)" — the old
 * labels. Bands: one row per price, e.g. "First entry, breeds with CCs".
 * Empty when the standard rate is asked for and the show has none.
 */
export function firstEntryFeeRows(
  show: ShowBandColumns,
  groups: readonly FeeWordingGroup[],
  group?: FeeWordingGroup | null,
): FirstEntryFeeRow[] {
  // A group's row prints from the group's own price even when the show has
  // no standard first-entry fee (the schedules always did).
  const base = group ? group.firstEntryFeePence : show.firstEntryFee;
  if (base == null) return [];
  const lead = group ? `${group.label} (first entry` : 'First entry';
  const close = group ? ')' : '';
  const banded = bandedPrices(show, groups, group);
  if (!banded) return [{ label: `${lead}${close}`, pence: base }];
  const { prices, showCc } = banded;
  const rows: FirstEntryFeeRow[] = showCc
    ? [
        { label: `${lead}, ${BAND_TEXT.cc}${close}`, pence: prices.cc },
        { label: `${lead}, ${BAND_TEXT.breed}${close}`, pence: prices.breed },
      ]
    : [{ label: `${lead}${close}`, pence: prices.breed }];
  rows.push({ label: `${lead}, ${BAND_TEXT.variety}${close}`, pence: prices.variety });
  return rows;
}

/**
 * The first-entry price as a phrase inside a sentence, for the standard rate
 * or one group. No bands: "£20 first entry" (the old wording). Bands: "first
 * entry: £31 (breeds with CCs), £19 (other breeds), £19 stakes only". Null
 * when the standard rate is asked for and the show has none.
 */
export function firstEntryFeePhrase(
  show: ShowBandColumns,
  groups: readonly FeeWordingGroup[],
  group?: FeeWordingGroup | null,
): string | null {
  const base = group ? group.firstEntryFeePence : show.firstEntryFee;
  if (base == null) return null;
  const banded = bandedPrices(show, groups, group);
  if (!banded) return `${formatCurrency(base)} first entry`;
  const { prices, showCc } = banded;
  const parts = showCc
    ? [
        `${formatCurrency(prices.cc)} (${BAND_TEXT.cc})`,
        `${formatCurrency(prices.breed)} (${BAND_TEXT.breed})`,
      ]
    : [formatCurrency(prices.breed)];
  parts.push(`${formatCurrency(prices.variety)} ${BAND_TEXT.variety}`);
  return `first entry: ${parts.join(', ')}`;
}

/**
 * The whole first + subsequent fee sentence, e.g. "First entry: £31 (breeds
 * with CCs), £19 (other breeds), £19 stakes only; subsequent entries £5".
 * No bands: "First entry £20; subsequent entries £10".
 */
export function entryFeesSentence(
  show: ShowBandColumns & { subsequentEntryFee: number | null },
  groups: readonly FeeWordingGroup[],
): string | null {
  if (show.firstEntryFee == null) return null;
  const banded = bandedPrices(show, groups);
  const first = banded
    ? capitalise(firstEntryFeePhrase(show, groups)!)
    : `First entry ${formatCurrency(show.firstEntryFee)}`;
  return show.subsequentEntryFee != null
    ? `${first}; subsequent entries ${formatCurrency(show.subsequentEntryFee)}`
    : first;
}

/**
 * The enter page's one-line fee hints. No bands, as before: "First class
 * £20, each extra £10" and, beside a discount group, "£17/first class".
 * Bands: the band sentence, and the group's band phrase.
 */
export function classPickerFeeHint(
  show: ShowBandColumns & { subsequentEntryFee: number | null },
  groups: readonly FeeWordingGroup[],
): string | null {
  if (show.firstEntryFee == null || show.subsequentEntryFee == null) return null;
  if (bandedPrices(show, groups)) return entryFeesSentence(show, groups);
  return `First class ${formatCurrency(show.firstEntryFee)}, each extra ${formatCurrency(show.subsequentEntryFee)}`;
}

export function discountGroupFeeHint(
  show: ShowBandColumns,
  groups: readonly FeeWordingGroup[],
  group: FeeWordingGroup,
): string {
  if (!bandedPrices(show, groups, group)) return `${formatCurrency(group.firstEntryFeePence)}/first class`;
  return firstEntryFeePhrase(show, groups, group) ?? '';
}

/**
 * The helper under a blank band box in the secretary's fee settings — what
 * leaving it blank will charge, from the same resolution checkout uses.
 *  - show: "Leave blank to charge the normal first entry fee (£19.00)";
 *  - group: "Leave blank to charge £31.00, the same as everyone" when blank
 *    falls back to the show's price, else "Leave blank to charge £28.00,
 *    this group's normal first entry fee".
 */
export function bandBlankHelp(
  band: 'cc' | 'variety',
  show: ShowBandColumns,
  group?: GroupBandColumns | null,
): string {
  if (!group) {
    return show.firstEntryFee != null
      ? `Leave blank to charge the normal first entry fee (${formatCurrency(show.firstEntryFee)})`
      : 'Leave blank to charge the normal first entry fee';
  }
  const blank = firstEntryFeesByBand(show, {
    ...group,
    ...(band === 'cc' ? { firstEntryFeeCcPence: null } : { firstEntryFeeVarietyPence: null }),
  });
  const everyone = firstEntryFeesByBand(show);
  if (!blank || !everyone) return 'Leave blank to charge the same as everyone';
  return blank[band] === everyone[band] && (band === 'cc' ? show.firstEntryFeeCc : show.firstEntryFeeVariety) != null
    ? `Leave blank to charge ${formatCurrency(blank[band])}, the same as everyone`
    : `Leave blank to charge ${formatCurrency(blank[band])}, this group's normal first entry fee`;
}

/**
 * The cheapest first entry anyone pays at the standard rate — the "from £X"
 * on the Enter button, the shows list and the JSON-LD offer price. No bands:
 * the first entry fee, as before. Null when the show has no first-entry fee.
 */
export function lowestFirstEntryFee(show: ShowBandColumns): number | null {
  const prices = firstEntryFeesByBand(show);
  if (!prices) return null;
  return Math.min(prices.cc, prices.breed, prices.variety);
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ── Late online entry surcharge (27 Nov 2026) ─────────────────────────────
//
// ONE owner for how the surcharge is worded — the schedule PDF (both
// layouts), the public show page, the schedule page, the enter page and the
// receipts. The amount and the start date come from showLateEntrySurcharge
// (lib/fee-calc.ts), the same rule checkout charges with. A show without the
// setting gets null everywhere, so its wording is exactly as before.

/** What a receipt / price summary calls the surcharge line. */
export const LATE_ENTRY_CHARGE_LABEL = 'Late entry charge';

/**
 * The surcharge as a fee-table row: label "Entries made online from 10
 * February 2027", value "£2.00 extra per dog". The date is the UK calendar
 * day the secretary picked (formatLondonShortDate), never the UTC one.
 */
export function lateEntrySurchargeRow(show: LateEntrySurchargeColumns): { label: string; value: string } | null {
  const s = showLateEntrySurcharge(show);
  if (!s) return null;
  return {
    label: `Entries made online from ${formatLondonShortDate(s.from)}`,
    value: `${formatCurrency(s.pence)} extra per dog`,
  };
}

/** The surcharge in one sentence: "Entries made online from 10 February
 *  2027: £2.00 extra per dog". Null when the show has none. */
export function lateEntrySurchargeSentence(show: LateEntrySurchargeColumns): string | null {
  const row = lateEntrySurchargeRow(show);
  return row ? `${row.label}: ${row.value}` : null;
}

/** The surcharge line on a price summary / receipt: "Late entry charge (2
 *  dogs × £2.00)" when the dog count is known, else "Late entry charge". */
export function lateEntryChargeLine(totalPence: number, dogCount?: number): string {
  if (!dogCount || dogCount <= 0) return LATE_ENTRY_CHARGE_LABEL;
  if (dogCount === 1) return `${LATE_ENTRY_CHARGE_LABEL} (1 dog)`;
  return `${LATE_ENTRY_CHARGE_LABEL} (${dogCount} dogs × ${formatCurrency(Math.round(totalPence / dogCount))})`;
}
