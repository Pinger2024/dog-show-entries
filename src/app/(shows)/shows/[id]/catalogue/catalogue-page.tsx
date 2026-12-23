'use client';

import Link from 'next/link';
import { format, parseISO } from 'date-fns';
import {
  CalendarDays,
  Eye,
  Loader2,
  Lock,
  ShoppingCart,
} from 'lucide-react';
import { trpc } from '@/lib/trpc/client';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
} from '@/components/ui/card';
import { SE_H } from '@/components/show-experience/tokens';
import { cn } from '@/lib/utils';
import { CatalogueSignIn } from './catalogue-sign-in';
import { CatalogueJobButton } from '@/components/catalogue/catalogue-job-button';
import { StewardWorker } from '@/components/pwa/steward-worker';
import { PhoneCatalogue } from '@/components/shows/phone-catalogue';
import { isShowOn } from '@/lib/steward-kept';
import { usePhoneOnline } from '@/lib/use-signal';
import { useKeptCatalogue } from './keep-on-phone';

export function CataloguePage({ idOrSlug, userId }: { idOrSlug: string; userId: string | null }) {
  const { data, isLoading, error, refetch } = trpc.shows.getCatalogueAccess.useQuery(
    { showId: idOrSlug },
    { enabled: !!userId },
  );
  const signal = usePhoneOnline();
  const canRead = !!data && (data.asClub || (data.hasPurchased && data.isAvailable));
  const isOn = !!data && isShowOn(data.startDate);
  useKeptCatalogue(userId, canRead && isOn);

  if (isLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!userId || (!data && error?.message === 'UNAUTHORIZED')) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <CatalogueSignIn idOrSlug={idOrSlug} />
      </div>
    );
  }

  if (!data && error?.data?.code !== 'NOT_FOUND') {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <p className="text-base">{signal ? 'The catalogue could not be opened.' : 'No signal, so the catalogue can’t be opened yet.'}</p>
        <Button onClick={() => void refetch()} className="mt-4 min-h-[2.75rem]">
          Try again
        </Button>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <p className="text-muted-foreground">Show not found.</p>
        <Button asChild className="mt-4 min-h-[2.75rem]">
          <Link href="/browse">Browse Shows</Link>
        </Button>
      </div>
    );
  }

  const { showId, showName, hasPurchased, isAvailable, startDate, canEnter } = data;

  if (canRead) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-6 sm:py-10">
        {isOn && <StewardWorker />}
        <header className="mb-5">
          <p className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Catalogue</p>
          <h1 className={cn(SE_H, 'text-2xl leading-tight')}>{showName}</h1>
          <p className="mt-1 text-base text-muted-foreground">{format(parseISO(startDate), 'EEEE d MMMM yyyy')}</p>
          {!isAvailable && (
            <p className="mt-3 rounded-xl border border-se-honey-line bg-se-honey-soft px-3 py-2.5 text-sm text-se-honey-ink">
              Only your club can see this for now. Exhibitors who bought a catalogue can open it from the morning of the show.
              {canEnter && ' The numbers can still change until entries close.'}
            </p>
          )}
        </header>
        <PhoneCatalogue showId={showId} live={isOn} />
        <section className="mt-8 rounded-xl border bg-card p-4">
          <h2 className={cn(SE_H, 'text-base')}>The printed version</h2>
          <p className="mb-3 mt-1 text-sm text-muted-foreground">
            The same catalogue laid out as it is on paper, to save or print. It can take a minute to get ready.
          </p>
          <CatalogueJobButton
            icon={<Eye className="mr-2 size-4" />}
            label="Get the PDF"
            readyLabel="Ready. Open the PDF"
            showId={showId}
            format="standard"
            className="w-full"
          />
        </section>
        <div className="mt-4 text-center">
          <Button asChild variant="ghost" className="min-h-[2.75rem] text-sm">
            <Link href="/entries">Back to My Entries</Link>
          </Button>
        </div>
      </div>
    );
  }

  // Not purchased
  if (!hasPurchased) {
    return (
      <div className="mx-auto max-w-md px-4 py-12">
        <Card>
          <CardContent className="space-y-4 py-8 text-center">
            <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-muted">
              <Lock className="size-7 text-muted-foreground" />
            </div>
            <div>
              <h1 className={cn(SE_H, 'text-xl')}>{showName}</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                The online catalogue is available to exhibitors who purchased it when entering.
              </p>
            </div>
            <Button asChild className="min-h-[2.75rem] w-full">
              {canEnter ? (
                <Link href={`/shows/${idOrSlug}/enter`}>
                  <ShoppingCart className="mr-2 size-4" />
                  Enter This Show
                </Link>
              ) : (
                <Link href={`/shows/${idOrSlug}`}>Go to the show’s page</Link>
              )}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Purchased but not yet available
  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <Card>
        <CardContent className="space-y-4 py-8 text-center">
          <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-se-honey-soft">
            <CalendarDays className="size-7 text-se-honey-deep" />
          </div>
          <div>
            <h1 className={cn(SE_H, 'text-xl')}>{showName}</h1>
            <h2 className="mt-1 text-base font-semibold text-muted-foreground">
              Catalogue Coming Soon
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Your online catalogue unlocks on the morning of the show,{' '}
              <span className="font-medium text-foreground">
                {format(parseISO(startDate), 'EEEE d MMMM yyyy')}
              </span>.
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              We&apos;ll email you a link first thing that morning so it&apos;s ready before judging starts.
            </p>
          </div>
          <Button asChild variant="outline" className="min-h-[2.75rem]">
            <Link href="/entries">Back to My Entries</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
