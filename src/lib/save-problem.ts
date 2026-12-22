import { TRPCClientError } from '@trpc/client';

/**
 * Why a save was refused, in the server's own words, or null when there is
 * nothing a person can act on (no connection, a crash, a malformed request).
 *
 * Found 22 Dec 2026: South Western's schedule page said only "Couldn't save"
 * while the server was answering "Latest arrival (11:30) must be before judging
 * starts (09:30)".
 */
export function saveProblem(error: unknown): string | null {
  if (!(error instanceof TRPCClientError) || error.data?.code !== 'BAD_REQUEST') return null;
  // A field that failed its type check arrives as a JSON list: not for reading.
  return error.message && !/^\s*[[{]/.test(error.message) ? error.message : null;
}
