'use client';

/**
 * "1 Progeny Group is ready to confirm" - shown where a secretary would
 * otherwise go past it: the show's front page, and every page she prints or
 * orders the catalogue from. An unconfirmed group doesn't print, so without
 * this a group could be missed out of the catalogue with nobody told
 * (Mandy, 22 Dec 2026). Only before the show; says nothing when there is
 * nothing to confirm.
 */
import Link from 'next/link';
import { ChevronRight, PawPrint } from 'lucide-react';
import { trpc } from '@/lib/trpc';
import { progenyGroupLists } from '@/lib/progeny-groups';
import { Button } from '@/components/ui/button';
import { derivePhase } from '../_lib/phase-utils';
import { groupsHref } from '../_lib/groups-section';

/** How many Progeny Groups are waiting for the secretary to confirm them.
 *  0 on an RKC show, once the show has started, and while loading. */
export function useProgenyGroupsToConfirm(showId: string): number {
  const { data: show } = trpc.shows.getById.useQuery({ id: showId });
  const phase = show ? derivePhase(show.status) : null;
  const applies = show?.showRuleset === 'wusv' && (phase === 'entries_open' || phase === 'pre_show');
  const { data: groups } = trpc.secretary.getProgenyGroups.useQuery(
    { showId },
    { enabled: applies, staleTime: 60_000 },
  );
  return applies && groups ? progenyGroupLists(groups).ready.length : 0;
}

export function ProgenyReadyNote({ showId, count }: { showId: string; count: number }) {
  if (count <= 0) return null;
  const one = count === 1;
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-se-honey-line bg-se-honey-soft p-4 text-sm text-se-honey-ink sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <PawPrint className="mt-0.5 size-5 shrink-0" />
        <div className="space-y-0.5">
          <p className="font-medium">
            {one ? '1 Progeny Group is ready to confirm' : `${count} Progeny Groups are ready to confirm`}
          </p>
          <p className="text-se-honey-ink/80">
            {one
              ? "It won't print in the catalogue until you confirm it."
              : "They won't print in the catalogue until you confirm them."}
          </p>
        </div>
      </div>
      <Button asChild className="min-h-[2.75rem] w-full shrink-0 sm:w-auto">
        <Link href={groupsHref(showId)}>
          {one ? 'Look at the group' : 'Look at the groups'}
          <ChevronRight className="size-4" />
        </Link>
      </Button>
    </div>
  );
}

export function ProgenyReadyReminder({ showId }: { showId: string }) {
  return <ProgenyReadyNote showId={showId} count={useProgenyGroupsToConfirm(showId)} />;
}
