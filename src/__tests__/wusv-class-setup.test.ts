import { describe, it, expect } from 'vitest';
import { buildWusvClassRows } from '@/server/services/wusv-class-setup';
import { looksLikeJuniorHandlingName } from '@/lib/class-labels';

const defs = { ageDefs: [{ id: 'age1' }, { id: 'age2' }], jh6_11: { id: 'jh1' }, jh12_16: { id: 'jh2' } };

describe('buildWusvClassRows', () => {
  it('builds every age class (bitch before dog, Long Coat before Short) then Junior Handling 6-11, 12-16', () => {
    const rows = buildWusvClassRows({ showId: 's', defs, entryFee: 2000, juniorHandlerFee: null, includeJh6_11: true, includeJh12_16: true });
    expect(rows.map((r) => [r.classDefinitionId, r.sex, r.svCoatType])).toEqual([
      ['age1', 'bitch', 'long_stock'], ['age1', 'bitch', 'stock'], ['age1', 'dog', 'long_stock'], ['age1', 'dog', 'stock'],
      ['age2', 'bitch', 'long_stock'], ['age2', 'bitch', 'stock'], ['age2', 'dog', 'long_stock'], ['age2', 'dog', 'stock'],
      ['jh1', null, null], ['jh2', null, null],
    ]);
    expect(rows.map((r) => r.classNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(rows.slice(8).map((r) => r.entryFee)).toEqual([0, 0]);
  });

  it('numbers and sorts after the classes the show keeps, and uses the Junior Handling fee', () => {
    const rows = buildWusvClassRows({ showId: 's', defs: { ...defs, ageDefs: [] }, entryFee: 2000, juniorHandlerFee: 100, includeJh6_11: true, includeJh12_16: false, keptClassCount: 3, keptMaxClassNumber: 7 });
    expect(rows).toEqual([{ showId: 's', classDefinitionId: 'jh1', sex: null, svCoatType: null, entryFee: 100, sortOrder: 3, classNumber: 8 }]);
  });
});

describe('looksLikeJuniorHandlingName', () => {
  it.each(['Junior Handling 6-11yrs', 'Junior Handler (12-16)', 'JUNIOR HANDLING', 'JHA Handling (6-11)', 'YKC Handling (12-17)', 'JH 6-11'])('%s reads as Junior Handling', (n) => {
    expect(looksLikeJuniorHandlingName(n)).toBe(true);
  });
  it.each(['Junior', 'SV Junior', 'Best Junior', 'Handler Award', 'Puppy', '', null])('%s does not', (n) => {
    expect(looksLikeJuniorHandlingName(n)).toBe(false);
  });
});

describe('one owner for regional class rows', () => {
  it('only the shared builder walks the sex x coat combinations', async () => {
    const { readFileSync, readdirSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) { if (f !== '__tests__') walk(p); continue; }
        if (!/\.(ts|tsx)$/.test(f)) continue;
        if (readFileSync(p, 'utf8').includes('SV_CLASS_AUTO_CREATE_COMBOS')) hits.push(p.replace(process.cwd() + '/', ''));
      }
    };
    walk(join(process.cwd(), 'src'));
    expect(hits.sort()).toEqual(['src/lib/class-labels.ts', 'src/server/services/wusv-class-setup.ts']);
  });
});
