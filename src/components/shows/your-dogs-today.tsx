'use client';

import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { ChevronRight, Trophy } from 'lucide-react';
import { SE_H } from '@/components/show-experience/tokens';
import { trpc } from '@/lib/trpc';
import { placementColors } from '@/lib/placements';
import { cn } from '@/lib/utils';

/** The shows this exhibitor has dogs at today. Asks again every minute while there are any. */
export function useYourDogsToday() {
  const { status } = useSession();
  return trpc.dashboard.yourDogsToday.useQuery(undefined, {
    enabled: status === 'authenticated',
    staleTime: 30_000,
    refetchInterval: (query) => (query.state.data?.length ? 60_000 : false),
  });
}

/**
 * Show day on the phone: the exhibitor's own dogs, their numbers, judge, how
 * long until each class, and the result (lib/show-day.ts). Nothing on any
 * other day. On a show's results page `showId` keeps it to that show.
 */
export function YourDogsToday({ showId, className }: { showId?: string; className?: string }) {
  const { data } = useYourDogsToday();
  const shows = (data ?? []).filter((s) => !showId || s.showId === showId);
  if (shows.length === 0) return null;

  return (
    <div className={cn('space-y-4', className)}>
      {shows.map((show) => (
        <section key={show.showId} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
          <div className="border-b bg-primary/5 px-4 py-3">
            <h2 className={cn(SE_H, 'text-lg leading-tight')}>{show.dogs.length === 1 ? 'Your entry today' : 'Your entries today'}</h2>
            {!showId && <p className="mt-0.5 text-sm text-muted-foreground">{show.name}</p>}
          </div>
          <ul className="divide-y">
            {show.dogs.map((dog) => (
              <li key={dog.entryId} className="px-4 py-3.5">
                <div className="flex items-start gap-3">
                  {dog.catalogueNumber && (
                    <span className="flex h-11 min-w-11 shrink-0 items-center justify-center rounded-lg bg-primary px-2 text-lg font-bold tabular-nums text-primary-foreground">
                      <span className="sr-only">Number </span>
                      {dog.catalogueNumber}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-base font-semibold leading-snug">{dog.name}</p>
                    {dog.awards.length > 0 && (
                      <p className="mt-0.5 flex items-start gap-1.5 text-sm font-semibold text-primary">
                        <Trophy className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                        {dog.awards.join(', ')}
                      </p>
                    )}
                    {dog.notForCompetition && <p className="mt-0.5 text-sm text-muted-foreground">Not for competition</p>}
                  </div>
                </div>
                {dog.classes.map((c) => (
                  <div key={c.entryClassId} className="mt-3 flex items-start justify-between gap-3 border-l-2 border-primary/20 pl-3">
                    <div className="min-w-0">
                      <p className="text-[0.95rem] font-medium leading-snug">{c.heading}</p>
                      {c.judge && (
                        <p className="text-sm text-muted-foreground">
                          Judge: {c.judge.name}
                          {c.judge.ring != null && `, Ring ${c.judge.ring}`}
                        </p>
                      )}
                      {c.turn && <p className="mt-0.5 text-sm font-semibold text-primary">{c.turn}</p>}
                      {c.specialAward && <p className="mt-0.5 text-sm font-semibold text-primary">{c.specialAward}</p>}
                    </div>
                    {c.result && (
                      <span
                        className={cn(
                          'shrink-0 rounded-full border px-3 py-1 text-sm font-bold',
                          (c.placement != null && placementColors[c.placement]) || 'bg-muted text-foreground',
                        )}
                      >
                        {c.result}
                      </span>
                    )}
                  </div>
                ))}
              </li>
            ))}
          </ul>
          <div className="border-t bg-muted/40 px-4 py-3">
            <p className="text-sm text-muted-foreground">
              Always listen for your class to be called. Judging can run ahead of what you see here.
            </p>
            {show.catalogueHref && (
              <Link href={show.catalogueHref} className="mt-1 mr-5 inline-flex min-h-11 items-center gap-1 text-base font-semibold text-primary">
                Open the catalogue
                <ChevronRight className="size-5" aria-hidden="true" />
              </Link>
            )}
            {!showId && (
              <Link href={show.resultsHref} className="mt-1 inline-flex min-h-11 items-center gap-1 text-base font-semibold text-primary">
                See all the results
                <ChevronRight className="size-5" aria-hidden="true" />
              </Link>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
