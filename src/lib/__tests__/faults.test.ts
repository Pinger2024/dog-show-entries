import { describe, it, expect } from 'vitest';
import { faultDetail, faultKey, faultPage, faultWords, isFault } from '../faults';

describe('what counts as a fault', () => {
  it('a page left open through a release, a dropped connection and "no such page" do not', () => {
    for (const message of [
      'Loading chunk 412 failed.',
      'Failed to find Server Action "x". This request might be from an older or newer deployment.',
      'Failed to fetch',
      'Load failed',
      faultDetail(Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/login;307;' })),
      faultDetail(Object.assign(new Error('x'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' })),
      faultDetail(Object.assign(new Error('aborted'), { code: 'ECONNRESET' })),
    ]) expect(isFault(message), message).toBe(false);
  });

  it('a real one does', () => {
    for (const message of ["Cannot read properties of undefined (reading 'name')", 'fetch failed', 'A database call failed']) {
      expect(isFault(message), message).toBe(true);
    }
  });
});

it("a failed database call is told without the person's details", () => {
  const error = new Error('Failed query: insert into dogs values ($1)\nparams: Rebecca,AZ0123', {
    cause: new Error('duplicate key value violates unique constraint "dogs_kc_reg_number"'),
  });
  expect(faultDetail(error)).toBe('duplicate key value violates unique constraint "dogs_kc_reg_number"');
  expect(faultDetail(new Error('Failed query: select 1\nparams: Rebecca'))).toBe('A database call failed');
});

it('an address loses its query, which can hold a key', () => {
  expect(faultPage('/api/cron?secret=abc')).toBe('/api/cron');
  expect(faultPage('https://remishowmanager.co.uk/shows/x#top')).toBe('https://remishowmanager.co.uk/shows/x');
});

it('the same fault on another dog is the same fault; another message is not', () => {
  const at = (id: string, detail = 'Boom 12') => faultKey({ kind: 'server', where: `/dog/${id}`, detail });
  expect(at('7fa9462d-b6f0-44b4-abbc-36f0f33fae5e')).toBe(at('07e3287d-a6b9-4ee0-b0e4-2c2d07e2857f', 'Boom 13'));
  expect(at('a')).not.toBe(at('a', 'Other'));
});

it('a payment Remi could not record is not called a broken page', () => {
  expect(faultWords({ kind: 'server', where: '/api/webhooks/stripe' }).subject).toBe("Remi couldn't record a payment");
  expect(faultWords({ kind: 'server', where: '/shows/x' }).subject).toBe('A Remi page broke');
});
