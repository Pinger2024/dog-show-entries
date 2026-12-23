/**
 * Remi tells its admin when something breaks (22 Dec 2026). Until now a broken
 * page went to a log nobody read, and a founder heard about it from Mandy.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { documentRenderJobs } from '@/server/db/schema';
import { testDb } from '../helpers/db';
import { resendMocks } from '../helpers/resend-mocks';
import { injectStripeEvent, buildStripeWebhookRequest } from '../helpers/stripe-event';
import { makeOrder, makeSecretaryWithOrg, makeShow, makeUser } from '../helpers/factories';
import { POST as stripeWebhook } from '@/app/api/webhooks/stripe/route';
import { POST as clientError } from '@/app/api/client-error/route';
import { GET as trpcGET } from '@/app/api/trpc/[trpc]/route';
import { onRequestError } from '@/instrumentation';
import { forgetFaults, reportFault } from '@/server/services/fault-alerts';
import { claimNextJob, processJob } from '@/server/workers/document-render-worker';

vi.mock('@/server/services/email', async () => vi.importActual('@/server/services/email'));
const session = vi.hoisted(() => ({ user: null as null | { id: string; name: string; email: string } }));
vi.mock('@/lib/auth', () => ({ auth: async () => (session.user ? { user: session.user } : null) }));

type Sent = { to: string[]; replyTo: string[]; subject: string; html: string };
const sent = () => (resendMocks.send.mock.calls as unknown as [Sent][]).map((c) => c[0]);
/** The alert is not awaited by the request it belongs to. */
const settled = async (n: number) => {
  await vi.waitFor(() => expect(sent().length).toBeGreaterThanOrEqual(n));
  await new Promise((r) => setTimeout(r, 20));
  expect(sent()).toHaveLength(n);
};

const FAULT = { kind: 'page', detail: 'Boom', where: 'https://remishowmanager.co.uk/dogs' } as const;

beforeEach(() => {
  vi.stubEnv('RENDER', 'true');
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  resendMocks.send.mockClear();
  forgetFaults();
  session.user = null;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('how often', () => {
  it('writes to nobody from the demo or a developer\'s copy', async () => {
    vi.stubEnv('RENDER', '');
    await reportFault(FAULT);
    expect(sent()).toEqual([]);
  });

  it('once a day about the same fault, and says how often it came back', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T10:00:00Z') });
    for (let i = 0; i < 3; i++) await reportFault(FAULT);
    expect(sent()).toHaveLength(1);
    vi.setSystemTime(new Date('2026-12-24T10:01:00Z'));
    await reportFault(FAULT);
    expect(sent()).toHaveLength(2);
    expect(sent()[1]!.html).toContain('It happened 2 more times');
  });

  it('ten an hour at most, and the tenth says so', async () => {
    for (let i = 0; i < 15; i++) await reportFault({ ...FAULT, detail: `Fault ${'abcdefghijklmno'[i]}` });
    expect(sent()).toHaveLength(10);
    expect(sent()[9]!.html).toContain('ten of these in an hour');
    expect(sent()[8]!.html).not.toContain('ten of these in an hour');
  });

  it('a failure to send never reaches the person using Remi', async () => {
    resendMocks.send.mockRejectedValueOnce(new Error('Resend is down'));
    await expect(reportFault(FAULT)).resolves.toBeUndefined();
  });
});

describe('where a fault can surface', () => {
  const report = (body: object) =>
    clientError(new Request('http://localhost/api/client-error', { method: 'POST', body: JSON.stringify(body) }));

  it('a broken page, naming who saw it', async () => {
    session.user = { id: 'x', name: 'Jane <b>Smith</b>', email: 'jane@example.com' };
    await report({ boundary: 'secretary/error.tsx', message: 'Boom', url: 'https://remishowmanager.co.uk/secretary/shows/x?token=1' });
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ subject: 'A Remi page broke: Jane <b>Smith</b>', to: ['michael@prometheus-it.com'] });
    expect(sent()[0]!.html).toContain('jane@example.com');
    expect(sent()[0]!.html).not.toContain('<b>Smith');
    expect(sent()[0]!.html).not.toContain('token=1');
  });

  it('not twice when the server has already told, and not for a failed screenshot', async () => {
    await report({ boundary: 'error.tsx', message: 'An error occurred in the Server Components render', digest: '123' });
    await report({ boundary: 'report-problem-widget:screenshot', message: 'Boom' });
    expect(sent()).toEqual([]);
  });

  it('anyone may report one, but no single address can flood the inbox', async () => {
    const from = (ip: string, message: string) =>
      clientError(new Request('http://localhost/api/client-error', {
        method: 'POST', headers: { 'cf-connecting-ip': ip }, body: JSON.stringify({ boundary: 'error.tsx', message, url: 'https://remishowmanager.co.uk/shows' }),
      }));
    for (const word of ['one', 'two', 'three', 'four', 'five']) await from('203.0.113.7', word);
    expect(sent()).toHaveLength(3);
    await from('203.0.113.8', 'six');
    expect(sent()).toHaveLength(4);
  });

  it('an error on the server', async () => {
    const context = { routerKind: 'App Router', routePath: '/shows/[id]', routeType: 'render', revalidateReason: undefined } as const;
    await onRequestError(new Error('Boom'), { path: '/shows/x?secret=1', method: 'GET', headers: {} }, context);
    await onRequestError(Object.assign(new Error('x'), { digest: 'NEXT_REDIRECT;replace;/;307;' }), { path: '/', method: 'GET', headers: {} }, context);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]!.html).toContain('/shows/x');
    expect(sent()[0]!.html).not.toContain('secret');
  });

  it('a call that failed, but not one Remi refused on purpose', async () => {
    const call = (path: string, input: unknown) =>
      trpcGET(new Request(`http://localhost/api/trpc/${path}?input=${encodeURIComponent(JSON.stringify({ json: input }))}`));
    await call('shows.getById', { id: 'no-such-show' });
    expect(sent()).toEqual([]);

    const { db } = await import('@/server/db');
    const spy = vi.spyOn(db!.query.shows, 'findFirst').mockRejectedValueOnce(new Error('connection refused'));
    await call('shows.getById', { id: 'no-such-show' });
    spy.mockRestore();
    await settled(1);
    expect(sent()[0]!.subject).toBe("Something didn't load in Remi");
    expect(sent()[0]!.html).toContain('shows.getById');
  });

  it('a declined card, once however many times they try, and never after it is paid', async () => {
    const { org } = await makeSecretaryWithOrg();
    const show = await makeShow({ organisationId: org.id, name: 'Spring Show' });
    const jane = await makeUser({ role: 'exhibitor', name: 'Jane', email: 'jane@example.com' });
    const decline = async (status: 'pending_payment' | 'paid') => {
      const order = await makeOrder({ showId: show.id, exhibitorId: jane.id, status, totalAmount: 4500 });
      injectStripeEvent({
        type: 'payment_intent.payment_failed',
        data: { object: { id: `pi_${order.id}`, amount: 4500, metadata: { orderId: order.id }, last_payment_error: { message: 'Your card has insufficient funds.' } } },
      });
      expect((await stripeWebhook(buildStripeWebhookRequest() as never)).status).toBe(200);
    };
    await decline('paid');
    await decline('pending_payment');
    await decline('pending_payment');
    await settled(1);
    expect(sent()[0]!.subject).toBe("A card payment didn't go through: Jane");
    for (const words of ['Spring Show', '£45.00', 'insufficient funds']) expect(sent()[0]!.html).toContain(words);
  });

  it('a document Remi gave up on', async () => {
    const { org } = await makeSecretaryWithOrg();
    const show = await makeShow({ organisationId: org.id, name: 'Spring Show' });
    const [job] = await testDb
      .insert(documentRenderJobs)
      .values({ showId: show.id, documentType: 'bogus', format: 'standard', maxAttempts: 2, snapshot: {} as never, snapshotHash: 'h' })
      .returning();
    await processJob(testDb, (await claimNextJob(testDb))!);
    expect(sent()).toEqual([]);
    await processJob(testDb, (await claimNextJob(testDb))!);
    const after = await testDb.query.documentRenderJobs.findFirst({ where: eq(documentRenderJobs.id, job!.id) });
    expect(after?.status).toBe('failed');
    expect(sent()).toHaveLength(1);
    expect(sent()[0]!.html).toContain('Spring Show');
  });
});
