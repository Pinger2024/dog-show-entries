import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { findFiles } from './helpers/static-scan';
import { progenyGroupLists } from '@/lib/progeny-groups';

/**
 * Mandy, 22 Dec 2026: "Loving the Progeny group, but we need a way to make it
 * really clear that's where the secretary finds this". It was on Reports, in
 * the fifth tab, below the extras totals. So: its own page in the show menu
 * (regional shows only) with a number when a group is waiting, a reminder on
 * the show's front page, and the same reminder on every page the catalogue is
 * printed or ordered from - an unconfirmed group doesn't print.
 */
const state = vi.hoisted(() => ({
  show: { id: 's1', showRuleset: 'wusv', status: 'entries_closed' } as { id: string; showRuleset: string; status: string } | undefined,
  groups: [] as Array<{ confirmedIds: string[]; status: string }>,
  asked: [] as boolean[],
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/secretary/shows/s1',
  useRouter: () => ({ push: () => {} }),
}));
vi.mock('@/lib/trpc', () => ({
  trpc: {
    shows: { getById: { useQuery: () => ({ data: state.show }) } },
    secretary: {
      getProgenyGroups: {
        useQuery: (_input: unknown, opts?: { enabled?: boolean }) => {
          state.asked.push(opts?.enabled !== false);
          return { data: opts?.enabled === false ? undefined : state.groups };
        },
      },
      getChecklistJudgeSummary: { useQuery: () => ({ data: undefined }) },
      getShowPhaseContext: { useQuery: () => ({ data: undefined }) },
    },
  },
}));

import { ShowSectionNav } from '@/app/(secretary)/secretary/shows/[id]/_components/show-section-nav';
import { ProgenyReadyReminder } from '@/app/(secretary)/secretary/shows/[id]/_components/progeny-ready-reminder';

const html = (el: React.ReactElement) =>
  renderToStaticMarkup(el).replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&');
const ready = { confirmedIds: [], status: 'ready' };
const potential = { confirmedIds: [], status: 'potential' };
const confirmed = { confirmedIds: ['g1'], status: 'ready' };

beforeEach(() => {
  state.show = { id: 's1', showRuleset: 'wusv', status: 'entries_closed' };
  state.groups = [];
  state.asked = [];
});

describe('the secretary can find the Kennel & Progeny Groups', () => {
  it('has its own entry in the show menu at a regional show, straight after Entries', () => {
    const out = html(<ShowSectionNav showId="s1" isWusv />);
    expect(out).toContain('href="/secretary/shows/s1/groups"');
    expect(out).toContain('Kennel & Progeny Groups');
    const at = (p: string) => out.indexOf(`href="/secretary/shows/s1${p}"`);
    expect(at('/entries')).toBeGreaterThan(-1);
    expect(at('/groups')).toBeGreaterThan(at('/entries'));
    expect(at('/results')).toBeGreaterThan(at('/groups'));
  });

  it('is not in the menu of an RKC show, and that show never asks for progeny groups', () => {
    state.show = { id: 's1', showRuleset: 'rkc', status: 'entries_closed' };
    state.groups = [ready];
    const out = html(<ShowSectionNav showId="s1" />);
    expect(out).not.toContain('/groups');
    expect(out).not.toContain('Progeny');
    expect(html(<ProgenyReadyReminder showId="s1" />)).toBe('');
    expect(state.asked).not.toContain(true);
  });

  it('the menu shows how many are waiting - ready ones only, not confirmed or could-be groups', () => {
    state.groups = [ready, ready, confirmed, potential];
    const out = html(<ShowSectionNav showId="s1" isWusv />);
    const link = out.slice(out.indexOf('href="/secretary/shows/s1/groups"'));
    expect(link.slice(0, link.indexOf('</a>'))).toMatch(/>2<\/span>$/);
    state.groups = [confirmed, potential];
    const quiet = html(<ShowSectionNav showId="s1" isWusv />);
    const quietLink = quiet.slice(quiet.indexOf('href="/secretary/shows/s1/groups"'));
    expect(quietLink.slice(0, quietLink.indexOf('</a>'))).not.toMatch(/>\d+<\/span>/);
  });

  it('the reminder says what is waiting and why it matters, with a button to the page', () => {
    state.groups = [ready];
    const one = html(<ProgenyReadyReminder showId="s1" />);
    expect(one).toContain('1 Progeny Group is ready to confirm');
    expect(one).toContain("It won't print in the catalogue until you confirm it.");
    expect(one).toContain('href="/secretary/shows/s1/groups"');
    state.groups = [ready, ready, ready];
    expect(html(<ProgenyReadyReminder showId="s1" />)).toContain('3 Progeny Groups are ready to confirm');
  });

  it('the reminder stays quiet when nothing is waiting, and once the show has started', () => {
    state.groups = [confirmed, potential];
    expect(html(<ProgenyReadyReminder showId="s1" />)).toBe('');
    state.groups = [ready];
    for (const status of ['draft', 'in_progress', 'completed', 'cancelled']) {
      state.show = { id: 's1', showRuleset: 'wusv', status };
      expect(html(<ProgenyReadyReminder showId="s1" />), status).toBe('');
    }
    state.show = { id: 's1', showRuleset: 'wusv', status: 'entries_open' };
    expect(html(<ProgenyReadyReminder showId="s1" />)).not.toBe('');
  });

  it('progenyGroupLists: every group is in one list; a short group only when confirmed', () => {
    const short = { confirmedIds: ['g2'], status: 'short' as const };
    const list = [
      { confirmedIds: [], status: 'ready' as const },
      { confirmedIds: ['g1'], status: 'ready' as const },
      { confirmedIds: [], status: 'potential' as const },
      short,
    ];
    const { confirmed: c, ready: r, potential: p } = progenyGroupLists(list);
    expect([c.length, r.length, p.length]).toEqual([2, 1, 1]);
    expect(c).toContain(short);
  });
});

describe('guard: one definition of "waiting to be confirmed", and no way past the reminder', () => {
  const SHOW_DIR = path.join('src', 'app', '(secretary)', 'secretary', 'shows', '[id]');
  const page = (p: string) => readFileSync(path.join(SHOW_DIR, p, 'page.tsx'), 'utf8');

  it('the front page and every page the catalogue is printed or ordered from carry the reminder', () => {
    for (const p of ['', 'catalogue', 'documents', 'print-shop']) {
      expect(page(p), p || 'front page').toContain('<ProgenyReadyReminder showId={showId} />');
    }
  });

  it('nothing outside lib/progeny-groups.ts works out which groups are unconfirmed', () => {
    const hits = findFiles('src', ['.ts', '.tsx'])
      .filter((f) => !f.includes('__tests__') && !f.endsWith(path.join('lib', 'progeny-groups.ts')))
      .filter((f) => /confirmedIds\.length\s*===\s*0/.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});
