import { describe, it, expect } from 'vitest';
import { lateEntrySurchargeOffered } from '@/lib/fee-calc';
import {
  lateEntrySurchargeFormFromShow,
  lateEntrySurchargeToSave,
} from '@/app/(secretary)/secretary/shows/[id]/_components/late-entry-surcharge';

// The secretary's "Charge extra for late online entries?" setting (Mandy,
// 27 Nov 2026) — what the boxes show, what Save sends, and where it appears.

describe('where the setting is offered', () => {
  it('group and general RKC shows only — single-breed and SV regionals are unchanged', () => {
    expect(lateEntrySurchargeOffered({ showScope: 'group', showRuleset: 'rkc' })).toBe(true);
    expect(lateEntrySurchargeOffered({ showScope: 'general', showRuleset: null })).toBe(true);
    expect(lateEntrySurchargeOffered({ showScope: 'single_breed', showRuleset: 'rkc' })).toBe(false);
    expect(lateEntrySurchargeOffered({ showScope: 'general', showRuleset: 'wusv' })).toBe(false);
    expect(lateEntrySurchargeOffered({ showScope: null })).toBe(false);
  });
});

describe('the boxes, filled from the show', () => {
  it('a show with no surcharge: question closed, boxes empty', () => {
    expect(lateEntrySurchargeFormFromShow({ lateEntrySurchargePence: null, lateEntrySurchargeFrom: null })).toEqual({
      on: false,
      pounds: '',
      from: '',
    });
  });

  it('a saved surcharge shows the UK calendar day — including in British Summer Time', () => {
    // 00:00 UK on 1 July 2027 is 23:00 UTC on 30 June.
    expect(
      lateEntrySurchargeFormFromShow({ lateEntrySurchargePence: 200, lateEntrySurchargeFrom: new Date('2027-06-30T23:00:00Z') }),
    ).toEqual({ on: true, pounds: '2.00', from: '2027-07-01' });
    expect(
      lateEntrySurchargeFormFromShow({ lateEntrySurchargePence: 250, lateEntrySurchargeFrom: '2027-02-10T00:00:00.000Z' }),
    ).toEqual({ on: true, pounds: '2.50', from: '2027-02-10' });
  });
});

describe('what Save sends', () => {
  it('question closed: both cleared, whatever is in the boxes', () => {
    expect(lateEntrySurchargeToSave({ on: false, pounds: '2', from: '2027-02-10' })).toEqual({
      ok: true,
      lateEntrySurchargePence: null,
      lateEntrySurchargeFrom: null,
    });
  });

  it('both boxes filled: pence and the picked day', () => {
    expect(lateEntrySurchargeToSave({ on: true, pounds: '2', from: '2027-02-10' })).toEqual({
      ok: true,
      lateEntrySurchargePence: 200,
      lateEntrySurchargeFrom: '2027-02-10',
    });
  });

  it('half filled, £0 or a nonsense date: refused in plain words, never saved silently', () => {
    for (const form of [
      { on: true, pounds: '', from: '2027-02-10' },
      { on: true, pounds: '2', from: '' },
      { on: true, pounds: '0', from: '2027-02-10' },
      { on: true, pounds: '2', from: '2027-02-31' },
    ]) {
      const r = lateEntrySurchargeToSave(form);
      expect(r.ok, JSON.stringify(form)).toBe(false);
      if (!r.ok) expect(r.message).toMatch(/fill in both/);
    }
  });
});
