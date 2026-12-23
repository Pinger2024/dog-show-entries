'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { ASK_BEFORE_LEAVING, leaveNow } from '@/lib/leave-remi';
import { waitingOnPhone } from '@/lib/steward-outbox';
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

const LeftoverSaves = dynamic(() => import('./steward-outbox').then((m) => m.LeftoverSaves), { ssr: false });

/**
 * On every page: looks for a steward's results this phone still holds. The
 * steward's own pages send them, but the last class is often recorded with no
 * signal and Remi next opened somewhere else. Loads nothing when there are none.
 */
export function PhoneGuard() {
  const pathname = usePathname() ?? '';
  const [people, setPeople] = useState<string[]>([]);
  const [asking, setAsking] = useState<number | null>(null);
  const onStewardPage = pathname === '/steward' || pathname.startsWith('/steward/');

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

  useEffect(() => {
    const ask = (e: Event) => setAsking((e as CustomEvent<number>).detail);
    window.addEventListener(ASK_BEFORE_LEAVING, ask);
    return () => window.removeEventListener(ASK_BEFORE_LEAVING, ask);
  }, []);

  const one = asking === 1;
  return (
    <>
      {people.map((id) => (
        <LeftoverSaves key={id} userId={id} />
      ))}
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
