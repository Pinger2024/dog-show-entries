import { describe, it, expect } from 'vitest';
import { entryFeesSentence, firstEntryFeePhrase, firstEntryFeeRows, lowestFirstEntryFee } from '../fee-wording';

const SINGLE = { firstEntryFee: 2000, firstEntryFeeCc: null, firstEntryFeeVariety: null, subsequentEntryFee: 1000 };
const TOYDOG = { firstEntryFee: 1900, firstEntryFeeCc: 3100, firstEntryFeeVariety: null, subsequentEntryFee: 500 };
const NTC = { firstEntryFee: 3000, firstEntryFeeCc: null, firstEntryFeeVariety: 1500, subsequentEntryFee: 500 };
const MEMBERS = { label: 'Members', firstEntryFeePence: 2800, firstEntryFeeCcPence: null, firstEntryFeeVarietyPence: null };

describe('fee wording — a show with no band prices words fees exactly as before', () => {
  it('rows, phrase, sentence, lowest', () => {
    const groups = [{ ...MEMBERS, firstEntryFeePence: 1700 }];
    expect(firstEntryFeeRows(SINGLE, groups)).toEqual([{ label: 'First entry', pence: 2000 }]);
    expect(firstEntryFeeRows(SINGLE, groups, groups[0])).toEqual([{ label: 'Members (first entry)', pence: 1700 }]);
    expect(firstEntryFeePhrase(SINGLE, groups)).toBe('£20.00 first entry');
    expect(firstEntryFeePhrase(SINGLE, groups, groups[0])).toBe('£17.00 first entry');
    expect(entryFeesSentence(SINGLE, groups)).toBe('First entry £20.00; subsequent entries £10.00');
    expect(lowestFirstEntryFee(SINGLE)).toBe(2000);
  });

  it('no first entry fee → nothing', () => {
    const none = { ...SINGLE, firstEntryFee: null };
    expect(firstEntryFeeRows(none, [])).toEqual([]);
    expect(firstEntryFeePhrase(none, [])).toBeNull();
    expect(lowestFirstEntryFee(none)).toBeNull();
  });
});

describe('fee wording — bands', () => {
  it('Toydog: CC / other breeds / stakes only', () => {
    expect(entryFeesSentence(TOYDOG, [])).toBe(
      'First entry: £31.00 (breeds with CCs), £19.00 (other breeds), £19.00 stakes only; subsequent entries £5.00',
    );
    expect(firstEntryFeeRows(TOYDOG, [])).toEqual([
      { label: 'First entry, breeds with CCs', pence: 3100 },
      { label: 'First entry, other breeds', pence: 1900 },
      { label: 'First entry, stakes only', pence: 1900 },
    ]);
    expect(lowestFirstEntryFee(TOYDOG)).toBe(1900);
  });

  it('National Terrier: no CC price, stakes £15; members inherit the show stakes price', () => {
    expect(entryFeesSentence(NTC, [MEMBERS])).toBe('First entry: £30.00, £15.00 stakes only; subsequent entries £5.00');
    expect(firstEntryFeePhrase(NTC, [MEMBERS], MEMBERS)).toBe('first entry: £28.00, £15.00 stakes only');
    expect(firstEntryFeeRows(NTC, [MEMBERS], MEMBERS)).toEqual([
      { label: 'Members (first entry)', pence: 2800 },
      { label: 'Members (first entry, stakes only)', pence: 1500 },
    ]);
    expect(lowestFirstEntryFee(NTC)).toBe(1500);
  });

  it('a band set only on a discount group still words the show by band', () => {
    const group = { ...MEMBERS, firstEntryFeePence: 1700, firstEntryFeeVarietyPence: 1000 };
    expect(firstEntryFeePhrase(SINGLE, [group])).toBe('first entry: £20.00, £20.00 stakes only');
    expect(firstEntryFeePhrase(SINGLE, [group], group)).toBe('first entry: £17.00, £10.00 stakes only');
  });

  it("a group's price is still worded when the show has no standard first-entry fee (as the schedules always did)", () => {
    const show = { firstEntryFee: null, firstEntryFeeCc: null, firstEntryFeeVariety: null };
    const members = { label: 'Members', firstEntryFeePence: 400, firstEntryFeeCcPence: null, firstEntryFeeVarietyPence: null };
    expect(firstEntryFeePhrase(show, [members], members)).toBe('£4.00 first entry');
    expect(firstEntryFeeRows(show, [members], members)).toEqual([{ label: 'Members (first entry)', pence: 400 }]);
    expect(firstEntryFeePhrase(show, [members])).toBeNull();
    expect(firstEntryFeeRows(show, [members])).toEqual([]);
  });
});
