'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Loader2, Search, Building2, CalendarClock } from 'lucide-react';
import { trpc } from '@/lib/trpc/client';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader, PageTitle, PageDescription } from '@/components/ui/page-header';
import { EmptyState } from '@/components/ui/empty-state';
import {
  PROSPECT_CHANNEL_LABELS,
  PROSPECT_STAGES,
  PROSPECT_STAGE_LABELS,
  formatProspectDate,
  type ProspectStage,
} from '@/lib/prospect-stage';
import { PROSPECT_SHOW_TYPE_LABELS, type ProspectShowType } from '@/lib/prospect-options';
import { AddClubDialog } from '@/components/admin/prospects/add-club-dialog';
import { BreedPicker } from '@/components/admin/prospects/breed-picker';
import { BreedsLine, StageBadge, visibleStages } from '@/components/admin/prospects/prospect-bits';

const PAGE_SIZE = 50;

export function ProspectsList() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  // The filters live in the address, so Back works and a filtered view can be bookmarked.
  const stageParam = params.get('stage');
  const stage = PROSPECT_STAGES.find((s) => s === stageParam);
  const breedId = params.get('breed') ?? undefined;
  const search = params.get('q') ?? '';
  const followUpDue = params.get('due') === '1';

  function setParam(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  // The search box keeps what is typed; the address follows a moment later.
  const [typed, setTyped] = useState(search);
  useEffect(() => setTyped(search), [search]);
  useEffect(() => {
    if (typed === search) return;
    const t = setTimeout(() => setParam({ q: typed.trim() || null }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed]);

  const { data, isLoading, error } = trpc.adminProspects.list.useQuery(
    { breedId, stage, search: search || undefined, followUpDue: followUpDue || undefined },
    { placeholderData: (prev) => prev },
  );

  // Show 50 at a time; changing any filter starts again at 50.
  const [shown, setShown] = useState(PAGE_SIZE);
  const filterKey = `${stage ?? ''}|${breedId ?? ''}|${search}|${followUpDue}`;
  useEffect(() => setShown(PAGE_SIZE), [filterKey]);

  const hasFilters = Boolean(stage || breedId || search || followUpDue);

  return (
    <div className="space-y-5 pb-16 md:pb-0">
      <PageHeader>
        <div>
          <PageTitle>Clubs to contact</PageTitle>
          <PageDescription>Every club we might ask to run its shows on Remi, and what has been said. Nothing here sends anything.</PageDescription>
        </div>
        <AddClubDialog />
      </PageHeader>

      {/* Stage chips with counts */}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Show clubs at this stage">
        <Chip active={!stage} onClick={() => setParam({ stage: null })}>All{data ? ` (${data.total})` : ''}</Chip>
        {visibleStages(data?.stageCounts, stage).map((s: ProspectStage) => (
          <Chip key={s} active={stage === s} onClick={() => setParam({ stage: s })}>
            {PROSPECT_STAGE_LABELS[s]}{data ? ` (${data.stageCounts[s]})` : ''}
          </Chip>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-11 pl-9"
            placeholder="Search by club name"
            aria-label="Search by club name"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        </div>
        <BreedPicker value={breedId ? [breedId] : []} onChange={(ids) => setParam({ breed: ids[0] ?? null })} />
      </div>

      <div className="flex min-h-11 items-center gap-3">
        <Switch id="due" checked={followUpDue} onCheckedChange={(on) => setParam({ due: on ? '1' : null })} />
        <Label htmlFor="due" className="text-base">Follow-up due</Label>
        {hasFilters && (
          <button type="button" className="ml-auto min-h-11 px-2 text-sm font-medium text-primary underline" onClick={() => router.replace(pathname, { scroll: false })}>
            Clear all filters
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12"><Loader2 className="size-6 animate-spin text-muted-foreground" /></div>
      ) : error ? (
        <p className="py-8 text-center text-muted-foreground">Something went wrong loading the list. Please try again.</p>
      ) : data && data.clubs.length === 0 ? (
        <EmptyState
          icon={Building2}
          variant="card"
          title={data.total === 0 && !hasFilters ? 'No clubs yet' : 'No clubs match'}
          description={
            data.total === 0 && !hasFilters
              ? 'Tap "Add a club" to start the list.'
              : 'Try a different stage, or clear the filters to see every club.'
          }
        />
      ) : (
        <>
        <p className="text-sm text-muted-foreground">Showing {Math.min(shown, data?.clubs.length ?? 0)} of {data?.clubs.length ?? 0}</p>
        <ul className="grid gap-3 md:grid-cols-2">
          {data?.clubs.slice(0, shown).map((c) => (
            <li key={c.id}>
              <Link href={`/admin/prospects/${c.id}`} className="block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2">
                <Card className="gap-0 py-0 transition-colors hover:bg-muted/40">
                  <CardContent className="space-y-1.5 p-3 sm:p-4">
                    <div className="flex items-start justify-between gap-3">
                      <h2 className="min-w-0 text-base font-semibold leading-snug">{c.name}</h2>
                      <StageBadge stage={c.stage} />
                    </div>
                    {(c.breedNames.length > 0 || c.region) && (
                      <p className="text-sm text-muted-foreground">
                        <BreedsLine names={c.breedNames} />
                        {c.breedNames.length > 0 && c.region ? ' · ' : ''}
                        {c.region}
                      </p>
                    )}
                    <p className="text-sm">
                      {c.lastContact
                        ? `Last contact ${formatProspectDate(c.lastContact.happenedOn)} · ${PROSPECT_CHANNEL_LABELS[c.lastContact.channel]}`
                        : 'Nothing logged yet'}
                    </p>
                    {c.followUpOn && (
                      <p className={cn('inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm', c.followUpDue ? 'bg-se-honey-soft font-semibold text-se-honey-ink' : 'text-muted-foreground')}>
                        <CalendarClock className="size-4" />
                        {c.followUpDue ? 'Follow up now' : 'Follow up'} · {formatProspectDate(c.followUpOn)}
                      </p>
                    )}
                    {c.nextShow && (
                      <p className="text-sm text-muted-foreground">
                        Next show {formatProspectDate(c.nextShow.date)}
                        {c.nextShow.type !== 'unknown' ? ` · ${PROSPECT_SHOW_TYPE_LABELS[c.nextShow.type as ProspectShowType]}` : ''}
                      </p>
                    )}
                  </CardContent>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
        {data && data.clubs.length > shown && (
          <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => setShown(shown + PAGE_SIZE)}>
            Show {Math.min(PAGE_SIZE, data.clubs.length - shown)} more
          </Button>
        )}
        </>
      )}
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'min-h-11 rounded-full border px-4 text-sm font-medium transition-colors',
        active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background hover:bg-muted',
      )}
    >
      {children}
    </button>
  );
}
