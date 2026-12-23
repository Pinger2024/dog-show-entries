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
  return readable(error.message);
}

/** A field that failed its type check arrives as a JSON list: not for reading. */
function readable(message: string | undefined): string | null {
  return message && !/^\s*[[{]/.test(message) ? message : null;
}

export type SaveTrouble = {
  /** unreachable: never got an answer, so try again. signed-out: try again once
   *  signed in. broken: Remi fell over. refused: Remi answered no, with a reason. */
  kind: 'unreachable' | 'signed-out' | 'broken' | 'refused';
  message: string;
};

/**
 * What stopped a save, in words a steward at the ringside can act on. Tells "no
 * signal" from "Remi said no": the steward's list of waiting saves
 * (lib/steward-outbox.ts) keeps the first and hands back the second, and the
 * awards and publish buttons show the same words.
 */
export function saveTrouble(error: unknown): SaveTrouble {
  const e = error as { data?: { code?: string } | null; message?: string } | null;
  const code = e?.data?.code;
  // No code means no answer from Remi itself: no signal, a request that timed
  // out, or the page a server shows while it is being restarted.
  if (!code || code === 'TIMEOUT' || code === 'TOO_MANY_REQUESTS' || code === 'CLIENT_CLOSED_REQUEST') {
    return { kind: 'unreachable', message: "No signal, so that wasn't saved. Try again when it comes back." };
  }
  if (code === 'UNAUTHORIZED') {
    return { kind: 'signed-out', message: "You've been signed out. Sign in again to save this." };
  }
  const message = readable(e?.message);
  if (code === 'INTERNAL_SERVER_ERROR' || !message) {
    return { kind: code === 'INTERNAL_SERVER_ERROR' ? 'broken' : 'refused', message: "Remi couldn't save that. Please try again." };
  }
  return { kind: 'refused', message };
}
