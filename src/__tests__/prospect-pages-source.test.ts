import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { PROJECT_ROOT } from './helpers/static-scan';

/**
 * SOURCE GUARDS, not render tests: the repo has no DOM renderer (only
 * renderToStaticMarkup), so a stale-useState bug cannot be reproduced in a test.
 * These only pin the fixes in the source so they cannot be quietly undone.
 */
const read = (p: string) => fs.readFileSync(path.resolve(PROJECT_ROOT, p), 'utf-8');
const DETAIL = 'src/app/(dashboard)/admin/prospects/[id]/club-detail.tsx';

describe('Clubs to contact pages (source guards)', () => {
  it('FollowUpCard is keyed on the club follow-up date, so its input follows a change made elsewhere', () => {
    expect(read(DETAIL)).toMatch(/<FollowUpCard key=\{club\.followUpOn/);
  });
  it('the do-not-contact date is a London date, not the UTC day', () => {
    const src = read(DETAIL);
    expect(src).not.toMatch(/toISOString\(\)\.slice/);
    expect(src).toMatch(/londonCalendarDateStr\(club\.doNotContactAt\)/);
  });
});
