'use client';

/**
 * The exhibitor's own Kennel / Progeny Groups on one order, with a Change
 * button while entries are open (Mandy, Dec 2026: the person who booked the
 * group can change its dogs, coat and kennel or parent name until entries
 * close; after that, the secretary). Used on My Entries (extras-only order
 * card) and on an entry's own page. Reads orders.myGroupBookings - names
 * only, nothing about anyone else's entries.
 */
import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc/client';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { GROUP_TYPE_LABELS, type GroupBookingDetails } from '@/lib/group-bookings';
import type { RouterOutputs } from '@/server/trpc/router';
import { GroupBookingDialog, GroupBookingSummary, groupFormFromDetails } from './group-booking-form';

type MyGroup = RouterOutputs['orders']['myGroupBookings'][number];

function toDetails(g: MyGroup): GroupBookingDetails {
  return g.groupType === 'kennel'
    ? { groupType: 'kennel', kennelName: g.kennelName ?? '', coat: g.coat ?? 'stock', dogs: g.dogs }
    : { groupType: 'progeny', parentRole: g.parentRole ?? 'sire', parentName: g.parentName ?? '', dogs: g.dogs };
}

export function MyGroupBookings({ orderId, className }: { orderId: string; className?: string }) {
  const utils = trpc.useUtils();
  const { data } = trpc.orders.myGroupBookings.useQuery();
  const [editing, setEditing] = useState<MyGroup | null>(null);
  const update = trpc.orders.updateMyGroupBooking.useMutation({
    onSuccess: () => {
      toast.success('Group updated');
      utils.orders.myGroupBookings.invalidate();
      setEditing(null);
    },
    onError: (err) => toast.error(err.message),
  });

  const groups = (data ?? []).filter((g) => g.orderId === orderId);
  if (groups.length === 0) return null;

  return (
    <div className={cn('space-y-3', className)}>
      {groups.map((g) => (
        <div key={g.id} className="flex items-start justify-between gap-3">
          <GroupBookingSummary details={g} className="flex-1" />
          {g.canEdit && (
            <Button variant="outline" size="sm" className="min-h-[2.75rem] shrink-0" onClick={() => setEditing(g)}>
              <Pencil className="size-3.5" />
              Change
            </Button>
          )}
        </div>
      ))}
      {groups.some((g) => !g.canEdit) && (
        <p className="text-sm text-muted-foreground">
          Entries have closed, so to change a group please contact the show secretary.
        </p>
      )}

      {editing && (
        <GroupBookingDialog
          key={editing.id}
          open
          onOpenChange={(o) => {
            if (!o) setEditing(null);
          }}
          groupType={editing.groupType}
          initial={groupFormFromDetails(toDetails(editing))}
          title={`Change this ${GROUP_TYPE_LABELS[editing.groupType]}`}
          description="You can change the names and details until entries close."
          submitLabel="Save changes"
          pending={update.isPending}
          onSubmit={(details) => update.mutate({ id: editing.id, details })}
        />
      )}
    </div>
  );
}
