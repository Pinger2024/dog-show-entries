import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import { idFromLink } from '@/lib/slugify';
import { findFiles, PROJECT_ROOT } from '../helpers/static-scan';

/**
 * A half-copied link is "not found", not a crash: every API route that takes an
 * id from its address reads it through idFromLink (or tests it with isUuid).
 */
describe('ids from links', () => {
  it('a cut-off id is looked up as nobody\'s', () => {
    const id = '07e3287d-a6b9-4ee0-b0e4-2c2d07e2857f';
    expect(idFromLink(id)).toBe(id);
    expect(idFromLink(id.slice(0, 20))).toBe('00000000-0000-0000-0000-000000000000');
  });

  it('every route with an id in its address', () => {
    const unsafe = findFiles('src/app/api', ['.ts', '.tsx'])
      .map((abs) => path.relative(PROJECT_ROOT, abs))
      .filter((f) => /\]\/.*route\.tsx?$/.test(f))
      .filter((f) => {
        const text = fs.readFileSync(path.join(PROJECT_ROOT, f), 'utf8');
        return text.includes('await params') && !/idFromLink\(|isUuid\(/.test(text);
      });
    expect(unsafe, 'read the id through idFromLink (src/lib/slugify.ts)').toEqual([]);
  });
});
