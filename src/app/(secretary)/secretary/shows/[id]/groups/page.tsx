'use client';

/**
 * Kennel & Progeny Groups (regional shows) - the one place a secretary sees
 * both. Progeny Groups come first because they need her: Remi finds them and
 * she confirms them. Kennel Groups are booked and paid for by the breeder, or
 * added by the secretary from a paper form.
 */
import { Loader2 } from 'lucide-react';
import { trpc } from '@/lib/trpc';
import { Card, CardContent } from '@/components/ui/card';
import { useShowId } from '../_lib/show-context';
import { GroupBookingsReport } from '../_components/group-bookings-report';
import { ProgenyGroupsReport } from '../_components/progeny-groups-report';

export default function GroupsPage() {
  const showId = useShowId();
  const { data: show } = trpc.shows.getById.useQuery({ id: showId });
  const isRegional = show?.showRuleset === 'wusv';
  const { data: extras } = trpc.secretary.getExtrasSummary.useQuery({ showId }, { enabled: isRegional });

  if (!show) return null;
  if (!isRegional) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          Kennel Groups and Progeny Groups are only at regional shows.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <ProgenyGroupsReport showId={showId} />
      {extras ? (
        <GroupBookingsReport showId={showId} showStatus={show.status} groups={extras.groupBookings} />
      ) : (
        <Card>
          <CardContent className="flex items-center justify-center py-12">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
