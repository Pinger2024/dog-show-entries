/**
 * The secretary's first-entry fee band boxes (27 Nov 2026). ONE component
 * (FirstEntryFeeBands) on the three screens that set fees — the show's fee
 * settings, the setup wizard and the discount-group dialog — and ONE rule for
 * when it shows (firstEntryBandBoxes in lib/fee-calc.ts).
 *
 * A single-breed show (every live GSD show) must look exactly as before: the
 * component draws nothing at all.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { FirstEntryFeeBands } from '@/app/(secretary)/secretary/shows/[id]/_components/first-entry-fee-bands';
import { firstEntryBandBoxes } from '@/lib/fee-calc';
import { bandBlankHelp } from '@/lib/fee-wording';

const read = (rel: string) => readFileSync(join(process.cwd(), 'src', rel), 'utf8');

const render = (boxes: { cc: boolean; variety: boolean }, cc = '', variety = '') =>
  renderToStaticMarkup(
    <FirstEntryFeeBands
      idPrefix="t"
      boxes={boxes}
      cc={cc}
      variety={variety}
      onCcChange={() => {}}
      onVarietyChange={() => {}}
      ccHelp="cc help"
      varietyHelp="variety help"
    />,
  );

describe('firstEntryBandBoxes — when a secretary is offered the band prices', () => {
  const breeds = (...cc: boolean[]) => cc.map((ccOffered) => ({ ccOffered }));
  it('single-breed show: none, championship or not', () => {
    expect(firstEntryBandBoxes({ showType: 'championship', showScope: 'single_breed', showRuleset: 'rkc' }, breeds(true))).toEqual({ cc: false, variety: false });
    expect(firstEntryBandBoxes({ showType: 'open', showScope: 'single_breed', showRuleset: 'rkc' }, [])).toEqual({ cc: false, variety: false });
  });
  it('SV regional: none', () => {
    expect(firstEntryBandBoxes({ showType: 'championship', showScope: 'general', showRuleset: 'wusv' }, breeds(true, true))).toEqual({ cc: false, variety: false });
  });
  it('group open show: stakes price only', () => {
    expect(firstEntryBandBoxes({ showType: 'open', showScope: 'general', showRuleset: 'rkc' }, breeds(false, false))).toEqual({ cc: false, variety: true });
  });
  it('group championship show: CC price when more than one breed or any breed without CCs', () => {
    expect(firstEntryBandBoxes({ showType: 'championship', showScope: 'group', showRuleset: 'rkc' }, breeds(true, true))).toEqual({ cc: true, variety: true });
    expect(firstEntryBandBoxes({ showType: 'championship', showScope: 'group', showRuleset: 'rkc' }, breeds(false))).toEqual({ cc: true, variety: true });
    expect(firstEntryBandBoxes({ showType: 'championship', showScope: 'group', showRuleset: 'rkc' }, breeds(true))).toEqual({ cc: false, variety: true });
  });
});

describe('FirstEntryFeeBands', () => {
  it('single-breed (no boxes, nothing saved): draws nothing', () => {
    expect(render({ cc: false, variety: false })).toBe('');
  });

  it('closed by default behind one plain question, a 44px tap target', () => {
    const out = render({ cc: true, variety: true });
    expect(out).toContain('Different first entry price for breeds with CCs, or for stakes?');
    expect(out).toContain('min-h-[2.75rem]');
    expect(out).toContain('aria-expanded="false"');
    expect(out).not.toContain('First entry for breeds with CCs');
  });

  it('open when a price is already saved, with the plain labels and helper text tied to each box', () => {
    const out = render({ cc: true, variety: true }, '31.00', '');
    expect(out).toContain('First entry for breeds with CCs');
    expect(out).toContain('First entry if a dog is only entered in stakes or Any Variety classes');
    expect(out).toContain('aria-describedby="t-cc-help"');
    expect(out).toContain('cc help');
  });

  it('a stakes-only show asks only about stakes', () => {
    const out = render({ cc: false, variety: true }, '', '15.00');
    expect(out).toContain('Different first entry price for stakes or Any Variety classes?');
    expect(out).not.toContain('First entry for breeds with CCs');
  });

  it('is the one component on all three fee screens', () => {
    for (const rel of [
      'app/(secretary)/secretary/shows/[id]/page.tsx',
      'app/(secretary)/secretary/shows/[id]/_components/setup-wizard.tsx',
      'app/(secretary)/secretary/shows/[id]/_components/discounts-section.tsx',
    ]) {
      expect(read(rel), rel).toContain('<FirstEntryFeeBands');
    }
  });
});

describe('the discount-group dialog', () => {
  it('mounts afresh on every opening, so Edit starts from that group and never saves a stale blank over a band price', () => {
    const src = read('app/(secretary)/secretary/shows/[id]/_components/discounts-section.tsx');
    expect(src).toMatch(/<DiscountGroupDialog\s+key=\{dialogSeq\}/);
    expect(src).not.toMatch(/setEditingGroup\([^)]*\);\s*setGroupDialogOpen\(true\)/);
  });
});

describe('bandBlankHelp — what leaving a box blank charges', () => {
  it('show box', () => {
    expect(bandBlankHelp('cc', { firstEntryFee: 1900 })).toBe('Leave blank to charge the normal first entry fee (£19.00)');
  });
  it("group box on a show with that band price: the show's price, the same as everyone", () => {
    const show = { firstEntryFee: 1900, firstEntryFeeCc: 3100, firstEntryFeeVariety: null };
    expect(bandBlankHelp('cc', show, { firstEntryFeePence: 1700 })).toBe('Leave blank to charge £31.00, the same as everyone');
  });
  it("group box on a show without that band price: the group's own first entry fee", () => {
    const show = { firstEntryFee: 3000, firstEntryFeeCc: null, firstEntryFeeVariety: 1500 };
    expect(bandBlankHelp('cc', show, { firstEntryFeePence: 2800 })).toBe("Leave blank to charge £28.00, this group's normal first entry fee");
    expect(bandBlankHelp('variety', show, { firstEntryFeePence: 2800 })).toBe('Leave blank to charge £15.00, the same as everyone');
  });
});
