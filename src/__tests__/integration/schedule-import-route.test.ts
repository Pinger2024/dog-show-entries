/**
 * Who may have a schedule read. '/api/schedule' is a public prefix in
 * middleware.ts, so the route itself is the only door.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeUser } from '../helpers/factories';

const session = vi.hoisted(() => ({ user: null as { id: string; role?: string } | null }));
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => (session.user ? { user: session.user } : null)) }));

import { POST } from '@/app/api/schedule-import/route';

const send = (content: string) => {
  const form = new FormData();
  form.append('file', new File([content], 'schedule.pdf'));
  return POST(new Request('http://localhost/api/schedule-import', { method: 'POST', body: form }) as never);
};

describe('reading an uploaded schedule', () => {
  beforeEach(() => { session.user = null; });

  it('needs someone signed in', async () => {
    expect((await send('%PDF')).status).toBe(401);
  });

  it('is for secretaries, by the role in the database', async () => {
    const exhibitor = await makeUser({ role: 'exhibitor' });
    session.user = { id: exhibitor.id, role: 'secretary' };
    expect((await send('%PDF')).status).toBe(403);
  });

  it('tells a secretary in plain words when the file is not a schedule', async () => {
    const secretary = await makeUser({ role: 'secretary' });
    session.user = { id: secretary.id };
    const res = await send('hello');
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/PDF or a Word document/);
  });
});
