import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findFiles, PROJECT_ROOT } from '../helpers/static-scan';

// GUARD (27 Nov 2026, first-entry fee bands): a group show charges a dog's
// first entry by band — UK Toydog £31 CC breeds / £19 other breeds / £19
// stakes only. Every page used to print the one `firstEntryFee` itself
// (schedule PDF ×2, its rules line, the public show page ×4, the schedule
// page, the shows list, the enter page, the JSON-LD) — with bands, each copy
// would have printed a price most dogs don't pay. ONE owner now:
// lib/fee-wording.ts (prices from lib/fee-calc firstEntryFeesByBand, the same
// resolution checkout charges with). CLAUDE.md, "One owner per rule".

const OWNER = path.join('src', 'lib', 'fee-wording.ts');
const rel = (f: string) => path.relative(PROJECT_ROOT, f);

const sourceFiles = () =>
  findFiles('src', ['.ts', '.tsx']).filter(
    (f) => !f.includes(`${path.sep}__tests__${path.sep}`) && !/\.test\.tsx?$/.test(f) && !f.endsWith(OWNER),
  );

describe('first-entry fee wording has one owner — lib/fee-wording.ts', () => {
  it('nothing else prints a first-entry fee with formatCurrency', () => {
    const offences = sourceFiles().filter((f) =>
      /formatCurrency\(\s*[\w?.!]*\.firstEntryFee(Pence)?\b/.test(readFileSync(f, 'utf8')),
    );
    expect(offences.map(rel)).toEqual([]);
  });

  it('both schedule payload builders hand the band prices to the renderers', () => {
    for (const f of [path.join('src', 'app', 'api', 'schedule', '[showId]', 'route.ts'), path.join('src', 'server', 'services', 'pdf-generation.ts')]) {
      const src = readFileSync(path.join(PROJECT_ROOT, f), 'utf8');
      expect(src, f).toMatch(/firstEntryFeeCc:/);
      expect(src, f).toMatch(/firstEntryFeeVariety:/);
      expect(src, f).toMatch(/firstEntryFeeCcPence:/);
      expect(src, f).toMatch(/firstEntryFeeVarietyPence:/);
    }
  });
});
