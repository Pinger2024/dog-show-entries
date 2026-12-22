import { describe, expect, it } from 'vitest';
import { TRPCClientError } from '@trpc/client';
import { saveProblem } from '../save-problem';

const refused = (message: string, code: string) =>
  TRPCClientError.from({ error: { message, code: -32600, data: { code } } } as never);

describe('saveProblem — why a save was refused, for the person to read', () => {
  it('gives the reason the server gave', () => {
    const why = "Latest arrival (08:45) can't be before the show opens (09:00).";
    expect(saveProblem(refused(why, 'BAD_REQUEST'))).toBe(why);
  });

  it('says nothing for a crash, a lost connection or a malformed request', () => {
    expect(saveProblem(refused('relation "x" does not exist', 'INTERNAL_SERVER_ERROR'))).toBeNull();
    expect(saveProblem(new TypeError('Failed to fetch'))).toBeNull();
    expect(saveProblem(refused('[ { "code": "invalid_type", "path": ["showId"] } ]', 'BAD_REQUEST'))).toBeNull();
    expect(saveProblem(refused('', 'BAD_REQUEST'))).toBeNull();
  });
});
