import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findFiles, PROJECT_ROOT } from '../helpers/static-scan';
import { buildFeeContext, discountGroupFees, LATE_ENTRY_EXEMPT, onlineCheckoutLateEntry, type ShowFeeColumns } from '@/lib/fee-calc';

// GUARD (27 Nov 2026): the RKC fee engine's input — the FeeContext — was
// assembled by hand in six places (orders.checkout, manual entry, entry
// class change, the enter-page preview, the class-picker total, and the
// discount-group copy in entry-membership), each copying the same show
// columns across one by one. The National gap check (foundation 4) found it:
// the next fee rule (CC vs non-CC first fee, the late-online surcharge) would
// have had to be added six times, and the one that was missed would price a
// dog differently on the enter page than at checkout. CLAUDE.md, "One owner
// per rule".
//
// ONE owner now: `buildFeeContext` (and `discountGroupFees`,
// `classSelectionFeeContext`) in src/lib/fee-calc.ts. This fails if a
// FeeContext is written down anywhere else.

const OWNER = path.join('src', 'lib', 'fee-calc.ts');

// lib/class-labels.ts DEFINES specialAwardClassFee; only the owner calls it.
const CLASS_LABELS = path.join('src', 'lib', 'class-labels.ts');
const sourceFiles = () =>
  findFiles('src', ['.ts', '.tsx']).filter(
    (f) =>
      !f.includes(`${path.sep}__tests__${path.sep}`) &&
      !/\.test\.tsx?$/.test(f) &&
      !f.endsWith(OWNER) &&
      !f.endsWith(CLASS_LABELS),
  );

const rel = (f: string) => path.relative(PROJECT_ROOT, f);

/** Lines that hand-build a FeeContext (or a piece of one). */
const HAND_BUILT: { what: string; pattern: RegExp }[] = [
  // Keys that exist ONLY on FeeContext — the schedule, PDF and settings code
  // never use them, so an object literal setting one is a hand-built context.
  // (`key: number` is a parameter's type annotation, not a literal.)
  { what: 'a FeeContext key (nfcEntryFeePence)', pattern: /\bnfcEntryFeePence\s*:(?!\s*number\b)/ },
  { what: 'a FeeContext key (subsequentEntryFeePence)', pattern: /\bsubsequentEntryFeePence\s*:(?!\s*number\b)/ },
  // A variable typed as a FeeContext is a literal being built here.
  { what: 'a value typed `: FeeContext`', pattern: /:\s*FeeContext\s*=/ },
  { what: '`as FeeContext` / `satisfies FeeContext`', pattern: /\b(as|satisfies)\s+FeeContext\b/ },
  // Spreading a context to change it is a second assembly.
  { what: 'a spread of a fee context', pattern: /\.\.\.\s*feeCtx\b/ },
  // The engine's discount-group config (exactly these two fields) copied
  // across by hand. The schedule / PDF / settings payloads carry a `label`
  // too, so they never match.
  {
    what: 'a discount group copied by hand',
    pattern: /\{\s*firstEntryFeePence\s*:\s*[\w.?]+\.firstEntryFeePence\s*,\s*multiDogPackagePence\s*:\s*[\w.?]+\.multiDogPackagePence\s*,?\s*\}/,
  },
  { what: 'a `discountGroup: { firstEntryFeePence` literal', pattern: /\bdiscountGroup\s*:\s*\{\s*firstEntryFeePence/ },
  // The engine's per-class pricing (27 Nov 2026, fee bands). ONE builder:
  // classPricingInputs. Before it, five paths each mapped
  // specialAwardClassFee across by hand — a band would have been added five
  // times, and the one missed would price a CC dog differently there.
  { what: 'the retired `specialClassFees` input', pattern: /\bspecialClassFees\b/ },
  { what: 'a per-class pricing slot written by hand (`ownFeePence:`)', pattern: /\bownFeePence\s*:(?!\s*number\b)/ },
  { what: "a per-class band written by hand (`{ band: '…' }`)", pattern: /\{\s*band\s*:\s*['"]/ },
  { what: '`classPricing:` not built by classPricingInputs', pattern: /\bclassPricing\s*:(?!\s*(classPricingInputs\(|ClassPricing\b))/ },
  { what: 'specialAwardClassFee called outside the pricing owner', pattern: /\bspecialAwardClassFee\(/ },
  { what: 'a band price resolved by hand (`firstEntryFeeCc ??` / `firstEntryFeeVariety ??`)', pattern: /\bfirstEntryFee(Cc|Variety)(Pence)?\s*\?\?(?!\s*null\b)/ },
];

/** Multi-line aware: the discount-group copy is usually split over lines. */
function offences(file: string): string[] {
  const src = readFileSync(file, 'utf8');
  const flat = src.replace(/\s+/g, ' ');
  return HAND_BUILT.filter(({ pattern }) => pattern.test(src) || pattern.test(flat)).map(
    ({ what }) => `${rel(file)}: ${what}`,
  );
}

describe('the FeeContext has one owner — buildFeeContext', () => {
  it('nothing outside lib/fee-calc.ts hand-builds a FeeContext', () => {
    expect(sourceFiles().flatMap(offences)).toEqual([]);
  });

  it('every caller of computeOrderFees gets its context from the owner', () => {
    const callers = sourceFiles().filter((f) => readFileSync(f, 'utf8').includes('computeOrderFees('));
    expect(callers.length).toBeGreaterThan(0);
    const without = callers
      .filter((f) => !/\b(buildFeeContext|classSelectionFeeContext)\(/.test(readFileSync(f, 'utf8')))
      .map(rel);
    expect(without).toEqual([]);
  });

  it('every caller of computeOrderFees prices its classes with classPricingInputs', () => {
    // use-entry-cart.ts is handed ClassPricing[] by the enter page, which
    // builds it with classPricingInputs.
    const PASS_THROUGH = path.join('enter', 'use-entry-cart.ts');
    const callers = sourceFiles().filter(
      (f) => readFileSync(f, 'utf8').includes('computeOrderFees(') && !f.endsWith(PASS_THROUGH),
    );
    expect(callers.length).toBeGreaterThanOrEqual(4);
    const without = callers.filter((f) => !readFileSync(f, 'utf8').includes('classPricingInputs(')).map(rel);
    expect(without).toEqual([]);
  });

  it('the owner maps every show fee column, and nothing else builds one', () => {
    const owners = findFiles('src', ['.ts', '.tsx']).filter((f) =>
      /export function buildFeeContext\(/.test(readFileSync(f, 'utf8')),
    );
    expect(owners.map(rel)).toEqual([OWNER]);

    const show: ShowFeeColumns = {
      firstEntryFee: 3100,
      firstEntryFeeCc: 3400,
      firstEntryFeeVariety: 1900,
      subsequentEntryFee: 500,
      nfcEntryFee: 1000,
      juniorHandlerFee: 500,
      multiDogThreshold: 5,
      multiDogPackagePence: 13000,
    };
    const prior = { payingDogCount: 2, firstClassPaidPence: 6200 };
    const group = { firstEntryFeePence: 1900, firstEntryFeeCcPence: 2900, firstEntryFeeVarietyPence: null, multiDogPackagePence: null };
    expect(buildFeeContext({ show, discountGroup: group, prior, lateEntry: LATE_ENTRY_EXEMPT.notABasket })).toEqual({
      firstEntryFeePence: 3100,
      firstEntryFeeCcPence: 3400,
      firstEntryFeeVarietyPence: 1900,
      subsequentEntryFeePence: 500,
      nfcEntryFeePence: 1000,
      juniorHandlerFeePence: 500,
      multiDogThreshold: 5,
      multiDogPackagePence: 13000,
      discountGroup: group,
      prior,
      lateEntry: null,
    });
    // The late-entry surcharge reaches the context ONLY through its channel:
    // an online basket after the date carries it, every exempt path never does.
    const late = { ...show, lateEntrySurchargePence: 200, lateEntrySurchargeFrom: new Date('2027-02-10T00:00:00Z') };
    expect(
      buildFeeContext({ show: late, discountGroup: null, prior: null, lateEntry: onlineCheckoutLateEntry(late, new Date('2027-02-10T00:00:00Z'), ['d1']) }).lateEntry,
    ).toEqual({ surchargePence: 200, alreadyEnteredDogIds: ['d1'] });
    for (const exempt of Object.values(LATE_ENTRY_EXEMPT)) {
      expect(buildFeeContext({ show: late, discountGroup: null, prior: null, lateEntry: exempt }).lateEntry).toBeNull();
    }
    // A discount-group ROW (extra columns) becomes just the two fee fields.
    expect(
      discountGroupFees({ id: 'x', label: 'Members', firstEntryFeePence: 1600, multiDogPackagePence: 4000 } as never),
    ).toEqual({ firstEntryFeePence: 1600, firstEntryFeeCcPence: null, firstEntryFeeVarietyPence: null, multiDogPackagePence: 4000 });
    expect(discountGroupFees(null)).toBeNull();
  });
});
