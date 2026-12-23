import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { PROJECT_ROOT } from './helpers/static-scan';

/**
 * SOURCE GUARD, not a render test (the repo has no DOM renderer). An admin has
 * eleven tabs, which do not fit a 375px phone: the admin bar must scroll
 * sideways with fixed-width tabs, while the exhibitor bar stays exactly as it
 * was (flex-1, no scroll).
 */
const SRC = fs.readFileSync(path.resolve(PROJECT_ROOT, 'src/components/layout/dashboard-shell.tsx'), 'utf-8');
const nav = SRC.slice(SRC.indexOf('Mobile bottom tab bar'));

describe('mobile bottom tab bar (source guard)', () => {
  it('the admin bar scrolls sideways with a hidden scrollbar', () => {
    expect(nav).toMatch(/isAdmin[^\n]*overflow-x-auto[^\n]*scrollbar-hide/);
  });
  it('admin tabs are fixed width, not flex-1, so labels never collide', () => {
    expect(nav).toMatch(/isAdmin\s*\?\s*'[^']*flex-none[^']*w-\[4\.25rem\]/);
  });
  it('the exhibitor branch keeps flex-1 and no overflow handling', () => {
    expect(nav).toMatch(/:\s*'flex flex-1 flex-col/);
    const exhibitorNavClasses = nav.match(/<nav\s+className=\{cn\(\s*'([^']*)'/);
    expect(exhibitorNavClasses?.[1]).not.toMatch(/overflow/);
  });
  it('the active admin tab is scrolled into view', () => {
    expect(SRC).toMatch(/scrollIntoView\(\{[^}]*inline: 'center'/);
  });
  it('Clubs to contact is the third admin item', () => {
    const items = SRC.slice(SRC.indexOf('const adminNavItems'), SRC.indexOf('const adminMobileItems'));
    const hrefs = [...items.matchAll(/href: '([^']+)'/g)].map((m) => m[1]);
    expect(hrefs.slice(0, 3)).toEqual(['/admin', '/admin/shows', '/admin/prospects']);
  });
});
