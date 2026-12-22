import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findFiles, PROJECT_ROOT } from '../helpers/static-scan';

// GUARD (27 Nov 2026): the late online entry surcharge — "Add £__ per dog for
// entries made after __" (Mandy). Who pays it, how much and from when is ONE
// rule, in lib/fee-calc.ts: `showLateEntrySurcharge` reads the setting,
// `lateEntrySurchargeDueAt` decides "late", `computeOrderFees` charges it per
// paying dog, and the `LateEntryChannel` says which path is asking (an online
// basket, or a NAMED exemption: postal manual entry, class change). The
// database half — "which dogs are already at the show" — is
// server/services/late-entry-surcharge.ts, shared by checkout and the enter
// page's preview. The order carries the result in ONE column,
// orders.late_entry_surcharge_total_pence, which only checkout writes and the
// two money readers (show metrics, settlement) must both read.
//
// A second copy of any of these would charge a dog on one screen and not on
// another, or leave the club's statement a few pounds out. CLAUDE.md, "One
// owner per rule".

const OWNER = path.join('src', 'lib', 'fee-calc.ts');
const rel = (f: string) => path.relative(PROJECT_ROOT, f);
const p = (...parts: string[]) => path.join(...parts);
const read = (f: string) => readFileSync(path.join(PROJECT_ROOT, f), 'utf8');

const sourceFiles = () =>
  findFiles('src', ['.ts', '.tsx']).filter(
    (f) => !f.includes(`${path.sep}__tests__${path.sep}`) && !/\.test\.tsx?$/.test(f),
  );

const ORDERS_ROUTER = p('src', 'server', 'trpc', 'routers', 'orders.ts');
const MANUAL = p('src', 'server', 'services', 'manual-entry-pricing.ts');
const CHANGE = p('src', 'server', 'services', 'entry-change-pricing.ts');
const ENTER_PAGE = p('src', 'app', '(shows)', 'shows', '[id]', 'enter', 'page.tsx');
const SERVICE = p('src', 'server', 'services', 'late-entry-surcharge.ts');

describe('the late-entry surcharge has one owner — lib/fee-calc.ts', () => {
  it('nothing outside the owner decides "late" or works the surcharge out', () => {
    const HAND_ROLLED: { what: string; pattern: RegExp }[] = [
      // The date compared, or turned into a timestamp to compare.
      { what: 'the surcharge date compared by hand', pattern: /lateEntrySurchargeFrom\)?\s*(<=?|>=?)|(<=?|>=?)\s*[\w.?!()]*lateEntrySurchargeFrom\b/ },
      { what: 'the surcharge date as a timestamp', pattern: /lateEntrySurchargeFrom\)?[?!]?\.(getTime|valueOf)\(|new Date\(\s*[\w.?!]*lateEntrySurchargeFrom\b/ },
      // The surcharge multiplied / added up by hand (the order column has its
      // own name, lateEntrySurchargeTotalPence, and is summed in the money owners).
      { what: 'the surcharge pence in arithmetic', pattern: /\blateEntrySurchargePence\b\s*[*+-](?!\s*[-+])|[*+]\s*[\w.?!()]*\blateEntrySurchargePence\b/ },
      // A late-entry channel written out instead of using the owner's helpers.
      { what: "a LateEntryChannel literal (kind: 'online_checkout' / 'exempt')", pattern: /kind\s*:\s*['"](online_checkout|exempt)['"]/ },
      { what: 'a FeeContext lateEntry written by hand', pattern: /lateEntry\s*:\s*\{/ },
      { what: 'the order subtotal added up by hand', pattern: /\.total\s*\+\s*[\w.?!]*lateEntrySurcharge/ },
    ];
    const offences = sourceFiles()
      .filter((f) => !f.endsWith(OWNER))
      .flatMap((f) => {
        const src = readFileSync(f, 'utf8');
        return HAND_ROLLED.filter(({ pattern }) => pattern.test(src)).map(({ what }) => `${rel(f)}: ${what}`);
      });
    expect(offences).toEqual([]);
  });

  it('each pricing path names its late-entry channel', () => {
    // Online checkout: charged, decided on the SERVER's clock.
    expect(read(ORDERS_ROUTER)).toMatch(/lateEntry\s*:\s*await\s+onlineCheckoutLateEntryNow\(/);
    // The enter page previews the same rule (the server re-prices).
    expect(read(ENTER_PAGE)).toMatch(/lateEntry\s*:\s*onlineCheckoutLateEntry\(/);
    // Postal manual entries and class changes are exempt — by name.
    expect(read(MANUAL)).toMatch(/lateEntry\s*:\s*LATE_ENTRY_EXEMPT\.postalManualEntry\b/);
    expect(read(CHANGE)).toMatch(/lateEntry\s*:\s*LATE_ENTRY_EXEMPT\.classChange\b/);
  });

  it('the exemptions are used only where they belong', () => {
    const where = (pattern: RegExp) =>
      sourceFiles()
        .filter((f) => !f.endsWith(OWNER) && pattern.test(readFileSync(f, 'utf8')))
        .map(rel)
        .sort();
    expect(where(/LATE_ENTRY_EXEMPT\.postalManualEntry\b/)).toEqual([MANUAL]);
    expect(where(/LATE_ENTRY_EXEMPT\.classChange\b/)).toEqual([CHANGE]);
    // Checkout must never be exempt.
    expect(read(ORDERS_ROUTER)).not.toMatch(/LATE_ENTRY_EXEMPT/);
    // An online channel is built only by the service (checkout) and the enter page.
    expect(where(/\bonlineCheckoutLateEntry\(/)).toEqual([ENTER_PAGE, SERVICE].sort());
    // "Which dogs are already at the show" has one owner, shared by checkout
    // (via onlineCheckoutLateEntryNow) and the enter page (entries.lateEntryStanding).
    expect(where(/export (async )?function dogsAlreadyEnteredAtShow\(/)).toEqual([SERVICE]);
    expect(where(/\bdogsAlreadyEnteredAtShow\(/)).toEqual(
      [SERVICE, p('src', 'server', 'trpc', 'routers', 'entries.ts')].sort(),
    );
  });

  it("only checkout writes the order's surcharge, and both money owners read it", () => {
    const writers = sourceFiles()
      .filter((f) => {
        const src = readFileSync(f, 'utf8');
        return /(insert\(orders\)\s*\.values|update\(orders\)\s*\.set)\(\s*\{[^}]*lateEntrySurchargeTotalPence/.test(src);
      })
      .map(rel);
    expect(writers).toEqual([ORDERS_ROUTER]);
    // The club's money: show metrics and the settlement both carry it.
    for (const f of [p('src', 'server', 'services', 'show-metrics.ts'), p('src', 'server', 'services', 'settlement-itemisation.ts')]) {
      expect(read(f), f).toMatch(/orders\.lateEntrySurchargeTotalPence/);
    }
    // Checkout adds it to the club's subtotal through the one sum.
    expect(read(ORDERS_ROUTER)).toMatch(/entriesSubtotalPence\(feeResult\)/);
    expect(read(ENTER_PAGE)).toMatch(/entriesSubtotalPence\(feePreview\)/);
  });
});
