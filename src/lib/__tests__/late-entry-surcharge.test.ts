/**
 * Late online entry surcharge (Mandy, 27 Nov 2026): ONE simple setting,
 * "Add £__ per dog for entries made after __ (date)".
 *
 *   UK Toydog: "Dogs entered online after the closing date of postal entries
 *   will incur a £2 surcharge".
 *   National Terrier: "£2.00 for each first entry made online after midnight
 *   on Tuesday 10th February".
 *
 * The rule (decided with Mandy): charged once per PAYING dog (a dog with at
 * least one normal class — the multi-dog package's definition; never a
 * JH-only, NFC-only or Special-Award-only dog), in a basket checked out online
 * at or after 00:00 UK time on the chosen date; once per dog per show; never
 * part of, or counted toward, the multi-dog package. Postal (manual) entries
 * and class changes are exempt.
 */
import { describe, it, expect } from 'vitest';
import {
  buildFeeContext,
  computeOrderFees,
  entriesSubtotalPence,
  lateEntrySurchargeDueAt,
  onlineCheckoutLateEntry,
  showLateEntrySurcharge,
  LATE_ENTRY_EXEMPT,
  type ClassPricing,
  type DogEntryInput,
  type LateEntryChannel,
  type ShowFeeColumns,
} from '../fee-calc';
import { fromLondonDateTimeInput } from '../date-utils';
import { lateEntrySurchargeRow, lateEntrySurchargeSentence, lateEntryChargeLine } from '../fee-wording';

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

// £2 from 10 February 2027 — 00:00 UK time (GMT) that day.
const FROM = fromLondonDateTimeInput('2027-02-10');
const SURCHARGE = { firstEntryFee: 3100, lateEntrySurchargePence: 200, lateEntrySurchargeFrom: FROM };
const BEFORE = new Date('2027-02-09T23:59:59Z');
const AFTER = new Date('2027-02-10T00:00:00Z');

const cc: ClassPricing = { band: 'cc' };
const sac: ClassPricing = { ownFeePence: 300 };
const dog = (key: string, dogId: string | null, ...classes: ClassPricing[]): DogEntryInput => ({
  key,
  kind: 'standard',
  classCount: classes.length,
  classPricing: classes,
  dogId,
});

function price(entries: DogEntryInput[], lateEntry: LateEntryChannel) {
  return computeOrderFees(entries, buildFeeContext({ show: TOYDOG, lateEntry }));
}

describe('late-entry surcharge — when it is due', () => {
  it('a basket checked out before the date pays nothing extra', () => {
    const r = price([dog('a', 'd1', cc), dog('b', 'd2', cc)], onlineCheckoutLateEntry(SURCHARGE, BEFORE, []));
    expect(r.lateEntrySurchargePence).toBe(0);
    expect(r.total).toBe(6200);
    expect(entriesSubtotalPence(r)).toBe(6200);
  });

  it('a basket checked out from the date pays £2 × paying dogs, beside (not inside) the entry fees', () => {
    const r = price([dog('a', 'd1', cc, cc), dog('b', 'd2', cc)], onlineCheckoutLateEntry(SURCHARGE, AFTER, []));
    expect(r.total).toBe(3100 + 500 + 3100);
    expect(r.lateEntrySurchargePence).toBe(400);
    expect(r.lateEntrySurchargeDogCount).toBe(2);
    expect(entriesSubtotalPence(r)).toBe(6700 + 400);
    // per dog, and never in the class fees
    expect(r.perEntry.map((e) => e.lateEntrySurchargePence)).toEqual([200, 200]);
    expect(r.perEntry[0]!.perClassFees).toEqual([3100, 500]);
    expect(r.perEntry[0]!.fee).toBe(3600);
  });

  it('JH-only, NFC-only and Special-Award-only dogs are not charged', () => {
    const r = price(
      [
        { key: 'jh', kind: 'junior_handler', classCount: 1 },
        { key: 'nfc', kind: 'nfc', classCount: 0, dogId: 'd-nfc' },
        dog('sac', 'd-sac', sac),
        dog('paying', 'd-pay', sac, cc),
      ],
      onlineCheckoutLateEntry(SURCHARGE, AFTER, []),
    );
    expect(r.perEntry.map((e) => e.lateEntrySurchargePence)).toEqual([0, 0, 0, 200]);
    expect(r.lateEntrySurchargePence).toBe(200);
  });

  it('a dog already holding a place at the show is not charged again; a new dog is', () => {
    const r = price([dog('old', 'd-old', cc), dog('new', 'd-new', cc)], onlineCheckoutLateEntry(SURCHARGE, AFTER, ['d-old']));
    expect(r.perEntry.map((e) => e.lateEntrySurchargePence)).toEqual([0, 200]);
  });

  it('the same dog twice in one basket pays it once', () => {
    const r = price([dog('a', 'd1', cc), dog('b', 'd1', cc)], onlineCheckoutLateEntry(SURCHARGE, AFTER, []));
    expect(r.lateEntrySurchargePence).toBe(200);
  });

  it('every exempt path pays nothing, whatever the time', () => {
    for (const exempt of Object.values(LATE_ENTRY_EXEMPT)) {
      const r = price([dog('a', 'd1', cc)], exempt);
      expect(r.lateEntrySurchargePence).toBe(0);
    }
  });

  it('a show without the setting, with only one box filled, at £0 or on a regional charges nothing', () => {
    const shows = [
      { firstEntryFee: 3100, lateEntrySurchargePence: null, lateEntrySurchargeFrom: null },
      { firstEntryFee: 3100, lateEntrySurchargePence: 200, lateEntrySurchargeFrom: null },
      { firstEntryFee: 3100, lateEntrySurchargePence: null, lateEntrySurchargeFrom: FROM },
      { firstEntryFee: 3100, lateEntrySurchargePence: 0, lateEntrySurchargeFrom: FROM },
      { ...SURCHARGE, showRuleset: 'wusv' },
      // No first-entry fee: checkout prices it by the legacy per-class
      // fallback, which never charges the surcharge — so it is never worded.
      { ...SURCHARGE, firstEntryFee: null },
    ];
    for (const s of shows) {
      expect(showLateEntrySurcharge(s)).toBeNull();
      expect(price([dog('a', 'd1', cc)], onlineCheckoutLateEntry(s, AFTER, [])).lateEntrySurchargePence).toBe(0);
    }
  });
});

describe('late-entry surcharge — the multi-dog package is unaffected', () => {
  it('5 CC dogs after the date: package £130 exactly as before, plus 5 × £2 outside it', () => {
    const dogs = ['1', '2', '3', '4', '5'].map((n) => dog(n, `d${n}`, cc));
    const before = price(dogs, onlineCheckoutLateEntry(SURCHARGE, BEFORE, []));
    const after = price(dogs, onlineCheckoutLateEntry(SURCHARGE, AFTER, []));
    expect(before.total).toBe(13000);
    expect(after.total).toBe(13000);
    expect(after.multiDogApplied).toBe(true);
    expect(after.multiDogSavings).toBe(before.multiDogSavings);
    expect(after.perEntry.map((e) => e.fee)).toEqual(before.perEntry.map((e) => e.fee));
    expect(after.lateEntrySurchargePence).toBe(1000);
    expect(entriesSubtotalPence(after)).toBe(14000);
  });

  it('the surcharge never pushes a basket over the threshold — only paying dogs count, as before', () => {
    const four = ['1', '2', '3', '4'].map((n) => dog(n, `d${n}`, cc));
    const r = price(four, onlineCheckoutLateEntry(SURCHARGE, AFTER, []));
    expect(r.multiDogApplied).toBe(false);
    expect(r.total).toBe(4 * 3100);
    expect(r.lateEntrySurchargePence).toBe(800);
  });
});

describe('late-entry surcharge — the date means 00:00 UK time', () => {
  it('GMT: from 10 February is 00:00Z', () => {
    const s = showLateEntrySurcharge(SURCHARGE)!;
    expect(s.from.toISOString()).toBe('2027-02-10T00:00:00.000Z');
    expect(lateEntrySurchargeDueAt(s, new Date('2027-02-09T23:59:59.999Z'))).toBe(false);
    expect(lateEntrySurchargeDueAt(s, new Date('2027-02-10T00:00:00.000Z'))).toBe(true);
  });

  it('BST: from 1 July is 23:00Z the day before — an entry at 23:30 on 30 June (UTC) is 00:30 UK time and late', () => {
    const s = showLateEntrySurcharge({ firstEntryFee: 3100, lateEntrySurchargePence: 200, lateEntrySurchargeFrom: fromLondonDateTimeInput('2027-07-01') })!;
    expect(s.from.toISOString()).toBe('2027-06-30T23:00:00.000Z');
    expect(lateEntrySurchargeDueAt(s, new Date('2027-06-30T22:59:59.999Z'))).toBe(false);
    expect(lateEntrySurchargeDueAt(s, new Date('2027-06-30T23:30:00.000Z'))).toBe(true);
  });

  it('a stored ISO string (a schedule payload) reads the same as a Date', () => {
    expect(showLateEntrySurcharge({ firstEntryFee: 3100, lateEntrySurchargePence: 200, lateEntrySurchargeFrom: FROM })).toEqual(
      showLateEntrySurcharge({ firstEntryFee: 3100, lateEntrySurchargePence: 200, lateEntrySurchargeFrom: new Date(FROM) }),
    );
  });
});

describe('late-entry surcharge — wording (lib/fee-wording.ts)', () => {
  it('National Terrier / Toydog shape: "Entries made online from 10 February 2027: £2.00 extra per dog"', () => {
    expect(lateEntrySurchargeSentence(SURCHARGE)).toBe('Entries made online from 10 February 2027: £2.00 extra per dog');
    expect(lateEntrySurchargeRow(SURCHARGE)).toEqual({
      label: 'Entries made online from 10 February 2027',
      value: '£2.00 extra per dog',
    });
  });

  it('the UK date of a BST start, never the UTC one', () => {
    const july = { firstEntryFee: 3100, lateEntrySurchargePence: 250, lateEntrySurchargeFrom: fromLondonDateTimeInput('2027-07-01') };
    expect(lateEntrySurchargeSentence(july)).toBe('Entries made online from 1 July 2027: £2.50 extra per dog');
  });

  it('a show without the setting says nothing', () => {
    expect(lateEntrySurchargeSentence({ firstEntryFee: 3100, lateEntrySurchargePence: null, lateEntrySurchargeFrom: null })).toBeNull();
    expect(lateEntrySurchargeSentence({ ...SURCHARGE, firstEntryFee: null })).toBeNull();
    expect(lateEntrySurchargeRow({ firstEntryFee: 3100, lateEntrySurchargePence: 200, lateEntrySurchargeFrom: null })).toBeNull();
  });

  it('the receipt line', () => {
    expect(lateEntryChargeLine(400, 2)).toBe('Late entry charge (2 dogs × £2.00)');
    expect(lateEntryChargeLine(200, 1)).toBe('Late entry charge (1 dog)');
    expect(lateEntryChargeLine(400)).toBe('Late entry charge');
  });
});
