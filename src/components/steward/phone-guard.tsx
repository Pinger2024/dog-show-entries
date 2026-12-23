'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { ASK_BEFORE_LEAVING, leaveNow } from '@/lib/leave-remi';
import { passPhoneTo } from '@/lib/steward-kept';
import { waitingOnPhone } from '@/lib/steward-outbox';
import type { LeftoverSaves as LeftoverSavesType } from '@/components/steward/steward-outbox';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

type LeftoverSaves = typeof LeftoverSavesType;

/**
 * On every page: looks for a steward's results this phone still holds. The
 * steward's own pages send them, but the last class is often recorded with no
 * signal and Remi next opened somewhere else. Loads nothing when there are none.
 * And clears what the phone kept for one person once another signs in.
 */
export function PhoneGuard() {
  const pathname = usePathname() ?? '';
  const [people, setPeople] = useState<string[]>([]);
  const [asking, setAsking] = useState<number | null>(null);
  const [Leftover, setLeftover] = useState<LeftoverSaves | null>(null);
  const onStewardPage = pathname === '/steward' || pathname.startsWith('/steward/');

  const me = useSession().data?.user?.id;
  useEffect(() => {
    if (!me) return;
    try {
      void passPhoneTo(window.localStorage, me).catch(() => {});
    } catch {
      // Private browsing: nothing is kept.
    }
  }, [me]);

  useEffect(() => {
    if (onStewardPage) {
      setPeople([]);
      return;
    }
    try {
      setPeople(waitingOnPhone(window.localStorage).map((w) => w.userId));
    } catch {
      // Private browsing: nothing is kept.
    }
  }, [onStewardPage, pathname]);

  // Fetched only when there is something to send. On a weak signal that can fail:
  // the results are safe on the phone, so say nothing and try again later. This
  // sits above every error screen, so letting it throw would take the page down.
  const needed = people.length > 0 && !Leftover;
  useEffect(() => {
    if (!needed) return;
    let gone = false;
    const get = () =>
      import('@/components/steward/steward-outbox').then(
        (m) => !gone && setLeftover(() => m.LeftoverSaves),
        () => {},
      );
    void get();
    window.addEventListener('online', get);
    return () => {
      gone = true;
      window.removeEventListener('online', get);
    };
  }, [needed, pathname]);

  useEffect(() => {
    const ask = (e: Event) => setAsking((e as CustomEvent<number>).detail);
    window.addEventListener(ASK_BEFORE_LEAVING, ask);
    return () => window.removeEventListener(ASK_BEFORE_LEAVING, ask);
  }, []);

  const one = asking === 1;
  return (
    <>
      {Leftover && people.map((id) => <Leftover key={id} userId={id} />)}
      <AlertDialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Some results haven&apos;t been sent yet</AlertDialogTitle>
            <AlertDialogDescription>
              {one ? '1 change is' : `${asking} changes are`} still waiting on this phone. If you sign out now,{' '}
              {one ? 'it' : 'they'} will only be sent when the steward who recorded {one ? 'it' : 'them'} signs in here again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction variant="outline" className="min-h-11" onClick={() => void leaveNow()}>
              Sign out anyway
            </AlertDialogAction>
            <AlertDialogCancel variant="default" className="min-h-11">
              Stay signed in
            </AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
