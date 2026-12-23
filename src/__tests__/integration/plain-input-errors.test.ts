/**
 * A form sent with something missing must be answered in words a person can
 * act on. The raw answer is a block of JSON: a club that skipped the venue was
 * shown [ { "expected": "string", "code": "invalid_type", "path": [ "venueId" ] …
 * (found walking a new club's first show, 22 Dec 2026).
 */
import { readFileSync } from 'node:fs';
import { fetchRequestHandler } from '@trpc/server/adapters/fetch';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { plainInputError } from '@/lib/input-error';
import { appRouter } from '@/server/trpc/router';
import { testDb } from '../helpers/db';
import { makeSecretaryWithOrg } from '../helpers/factories';

const issuesOf = (schema: z.ZodType, value: unknown) => {
  const r = schema.safeParse(value);
  if (r.success) throw new Error('expected a failure');
  return r.error.issues;
};

describe('plainInputError', () => {
  it("uses the words we wrote, once each, and never the library's own", () => {
    const schema = z.object({ venueId: z.string({ error: 'Please choose the venue' }).uuid('Please choose the venue'), fee: z.number(), name: z.string().min(1, 'Name is required') });
    expect(plainInputError(issuesOf(schema, { name: '' }))).toBe('Please choose the venue. Name is required.');
  });

  it('names the answer when there are no words of ours', () => {
    const schema = z.object({ firstEntryFee: z.number().min(0), secretaryEmail: z.string().email(), classes: z.array(z.object({ sortOrder: z.number() })) });
    const said = plainInputError(issuesOf(schema, { firstEntryFee: -1, secretaryEmail: 'x', classes: [{}] }));
    expect(said).toBe('Please check: first entry fee, secretary email, sort order.');
    expect(plainInputError(issuesOf(z.string(), 3))).toMatch(/^Something on this page/);
  });
});

describe('what the browser is told', () => {
  it('a show created without a venue', async () => {
    const { user, org } = await makeSecretaryWithOrg();
    const input = { name: 'Spring Show', showType: 'open', showScope: 'single_breed', organisationId: org.id, startDate: '2031-05-11', endDate: '2031-05-11' };
    const res = await fetchRequestHandler({
      endpoint: '/api/trpc',
      req: new Request('http://localhost/api/trpc/shows.create', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ json: input }),
      }),
      router: appRouter,
      createContext: () => ({ db: testDb, session: { user, expires: '2099-01-01' }, impersonating: null, callerIsAdmin: false, clientIp: null }) as never,
    });
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.error.json.message).toBe('Please choose the venue or add a new one.');
  });

  it('the wizard stops at the venue, not at the end', () => {
    const page = readFileSync('src/app/(secretary)/secretary/shows/new/page.tsx', 'utf8');
    const missing = page.slice(page.indexOf('function getMissingFields'), page.indexOf('function getMissingFields') + 900);
    expect(missing).toMatch(/step === 1[^\n]*watchedVenueId/);
    expect(page).not.toContain('function canProceed');
  });
});
