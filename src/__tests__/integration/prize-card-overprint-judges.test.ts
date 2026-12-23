/**
 * The Mixam prize-card overprint carries one variant per BREED judge, said by
 * the row's kind (slice 2, 27 Nov 2026). The old shape rule — "names the
 * show's breed, or names a sex" — printed the Winter Spectacular Junior
 * Handling judge (row names the breed) and dropped a both-sexes breed judge
 * whose row names neither.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@react-pdf/renderer', () => ({
  renderToBuffer: vi.fn(async () => Buffer.from('%PDF-1.4 stub')),
  Document: ({ children }: { children?: unknown }) => children,
  Page: ({ children }: { children?: unknown }) => children,
  View: ({ children }: { children?: unknown }) => children,
  Text: ({ children }: { children?: unknown }) => children,
  Image: () => null,
  StyleSheet: { create: <T>(s: T) => s },
  Font: { register: vi.fn(), registerHyphenationCallback: vi.fn(), registerEmojiSource: vi.fn() },
}));
vi.mock('@/lib/pdf-pad', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/pdf-pad')>();
  return { ...actual, setSimplexViewerPreference: vi.fn(async (buf: Buffer) => buf) };
});
vi.mock('@/lib/impersonation', () => ({ getImpersonatedUserId: vi.fn(async () => null) }));

import { renderToBuffer } from '@react-pdf/renderer';
import { NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { GET as overprintGET } from '@/app/api/prize-card-overprint/[showId]/route';
import { judgeAssignments } from '@/server/db/schema';
import { assignmentValues } from '@/lib/judging/assignment-values';
import { testDb } from '../helpers/db';
import { makeOrg, makeBreed, makeShow, makeShowClass, makeClassDef, makeJudge, makeJudgeAssignment, makeUser } from '../helpers/factories';

beforeEach(() => vi.mocked(renderToBuffer).mockClear());

async function overprintJudges(showId: string): Promise<string[]> {
  const admin = await makeUser({ role: 'admin' });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(auth).mockResolvedValue({ user: { id: admin.id, email: admin.email, name: admin.name, role: 'admin' } } as any);
  const res = await overprintGET(new NextRequest(`http://localhost/api/prize-card-overprint/${showId}`), {
    params: Promise.resolve({ showId }),
  });
  expect(res.status).toBe(200);
  const element = vi.mocked(renderToBuffer).mock.calls[0]![0] as unknown as { props: { show: { judges: { name: string }[] } } };
  return element.props.show.judges.map((j) => j.name).sort();
}

describe('prize-card overprint: the breed judges, by kind', () => {
  it('Winter Spectacular shape: the breed judge, never the Junior Handling judge whose row names the breed', async () => {
    const [org, breed] = await Promise.all([makeOrg(), makeBreed()]);
    const show = await makeShow({ organisationId: org.id, breedId: breed.id, showScope: 'single_breed' });
    await makeShowClass({ showId: show.id, breedId: breed.id, classDefinitionId: (await makeClassDef({ type: 'junior_handler' })).id });
    const [breedJudge, jhJudge] = await Promise.all([makeJudge({ name: 'Bree Judge' }), makeJudge({ name: 'Jay Handler' })]);
    await makeJudgeAssignment({ showId: show.id, judgeId: breedJudge.id, kind: 'breed', sex: 'dog' });
    await makeJudgeAssignment({ showId: show.id, judgeId: breedJudge.id, kind: 'breed', sex: 'bitch' });
    await testDb.insert(judgeAssignments).values(
      assignmentValues({ showId: show.id, judgeId: jhJudge.id, kind: 'junior_handling', breedId: breed.id }, { keepLegacyColumns: true }),
    );
    expect(await overprintJudges(show.id)).toEqual(['Bree Judge']);
  });

  it('a breed judge doing both sexes on a row naming no breed and no sex is on the overprint', async () => {
    const [org, breed] = await Promise.all([makeOrg(), makeBreed()]);
    const show = await makeShow({ organisationId: org.id, breedId: breed.id, showScope: 'single_breed' });
    await makeShowClass({ showId: show.id, sex: 'dog' });
    const solo = await makeJudge({ name: 'Solo Judge' });
    await makeJudgeAssignment({ showId: show.id, judgeId: solo.id, kind: 'breed' });
    expect(await overprintJudges(show.id)).toEqual(['Solo Judge']);
  });
});
