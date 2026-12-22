/**
 * Screens that wait on an answer from Mandy or Michael are on the demo and out
 * of sight on the live site (lib/demo-features.ts). The rest of the suite runs
 * with them ON (.env.test); this file is the live site's view.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { scanFiles } from './helpers/static-scan';

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'someone' } })) }));
vi.mock('@/lib/auth-utils', () => ({ requireRole: vi.fn(async () => ({})) }));
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NOT_FOUND'); },
  usePathname: () => '/admin',
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/app/(dashboard)/admin/prospects/prospects-list', () => ({ ProspectsList: () => 'the list' }));
vi.mock('@/app/(dashboard)/admin/prospects/[id]/club-detail', () => ({ ClubDetail: () => 'a club' }));
vi.mock('@/lib/trpc', () => ({
  trpc: {
    useUtils: () => ({}),
    secretary: { previousClassifications: { useQuery: () => ({ data: [{ id: 's', name: 'Last Year', startDate: '2026-05-01', breeds: 70, classes: 300 }] }) } },
  },
}));
vi.mock('@/components/shows/all-breed-class-setup', () => ({ AllBreedClassSetup: () => 'pick the breeds' }));
vi.mock('@/components/shows/schedule-upload', () => ({ ScheduleUpload: () => 'upload' }));
vi.mock('@/components/shows/classification-editor', () => ({ ClassificationEditor: () => 'editor' }));

import { AllBreedStart } from '@/components/shows/all-breed-start';
import { LateEntrySurchargeSettings } from '@/app/(secretary)/secretary/shows/[id]/_components/late-entry-surcharge';
import ProspectsPage from '@/app/(dashboard)/admin/prospects/page';
import ProspectClubPage from '@/app/(dashboard)/admin/prospects/[id]/page';
import { POST } from '@/app/api/schedule-import/route';

const before = process.env.NEXT_PUBLIC_DEMO_FEATURES;
const set = (v: string | undefined) => {
  if (v === undefined) delete process.env.NEXT_PUBLIC_DEMO_FEATURES;
  else process.env.NEXT_PUBLIC_DEMO_FEATURES = v;
};
beforeEach(() => set(undefined));
afterEach(() => set(before));

const groupShow = { showType: 'championship', showScope: 'group', showRuleset: 'rkc' };
const late = (show: Record<string, unknown> = groupShow) =>
  renderToStaticMarkup(
    <LateEntrySurchargeSettings
      show={show as never}
      firstEntryFeePence={1900}
      value={{ on: false, pounds: '', from: '' }}
      onChange={() => {}}
    />,
  );
const start = () =>
  renderToStaticMarkup(
    <AllBreedStart
      {...({ organisationId: 'o', onScheduleWaiting: () => {}, showType: 'open', value: { selectedBreedIds: [], ccBreedIds: [], classification: null }, onChange: () => {} } as never as React.ComponentProps<typeof AllBreedStart>)}
    />,
  );

describe('what is on the demo but not live', () => {
  it('live: a group show is not offered the late entry charge; the demo is', () => {
    expect(late()).toBe('');
    set('on');
    expect(late()).not.toBe('');
  });

  it('live: a charge already saved can still be seen and cleared', () => {
    expect(late({ ...groupShow, lateEntrySurchargePence: 200 })).not.toBe('');
  });

  it('live: an all-breed show starts straight from its breeds; the demo also offers a schedule or an earlier show', () => {
    expect(start()).toBe('pick the breeds');
    set('on');
    expect(start()).toContain('Start from a previous schedule');
    expect(start()).toContain('Same classes as');
  });

  it('live: reading a schedule and Clubs to contact are not there at all', async () => {
    const res = await POST(new Request('http://localhost/api/schedule-import', { method: 'POST' }) as never);
    expect(res.status).toBe(404);
    await expect(ProspectsPage()).rejects.toThrow('NOT_FOUND');
    await expect(ProspectClubPage({ params: Promise.resolve({ id: 'x' }) })).rejects.toThrow('NOT_FOUND');
    set('on');
    await expect(ProspectsPage()).resolves.toBeTruthy();
  });

  it('the switch is read in one place', () => {
    const readers = scanFiles(['src'], ['.ts', '.tsx'], /NEXT_PUBLIC_DEMO_FEATURES/)
      .map((m) => m.file)
      .filter((f) => !f.includes('__tests__'));
    expect([...new Set(readers)]).toEqual(['src/lib/demo-features.ts']);
  });
});
