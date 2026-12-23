import { signOut } from 'next-auth/react';
import { toast } from 'sonner';
import { waitingOnPhone } from '@/lib/steward-outbox';
import { forgetStewardPhone } from '@/lib/steward-kept';

/** Asks first: components/steward/phone-guard.tsx listens for this. */
export const ASK_BEFORE_LEAVING = 'remi-ask-before-leaving';

/** THE way to sign out, from every menu. A steward's phone may be holding results
 *  Remi hasn't got, and pages of the show that mustn't be left for the next person. */
export function leaveRemi() {
  let waiting = 0;
  try {
    waiting = waitingOnPhone(window.localStorage).reduce((n, w) => n + w.count, 0);
  } catch {
    // Private browsing: nothing is kept.
  }
  if (waiting > 0) window.dispatchEvent(new CustomEvent(ASK_BEFORE_LEAVING, { detail: waiting }));
  else void leaveNow();
}

export async function leaveNow() {
  try {
    await signOut({ redirect: false });
  } catch {
    // Still signed in, so the steward's pages stay too.
    toast.error('No signal, so you are still signed in. Try again when it comes back.');
    return;
  }
  await forgetStewardPhone();
  window.location.href = '/';
}
