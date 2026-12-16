'use client';

/**
 * Kennel Groups and Progeny Groups booked at the show - on the secretary's
 * Reports page, with who booked each one and its dogs. The secretary can
 * correct a group's details (names, coat, kennel or parent); it goes through
 * the one writer (secretary.updateGroupBooking -> services/group-bookings.ts)
 * and the catalogue picks the change up. The list is the same "booked" the
 * catalogue prints: paid orders only.
 */
import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  GroupBookingDialog,
  GroupBookingSummary,
  groupFormFromDetails,
} from '@/components/group-bookings/group-booking-form';
import {
  GROUP_TYPE_LABELS,
  groupBookingWarnings,
  sortGroupsForCatalogue,
  type GroupBookingDetails,
  type GroupBookingRecord,
  type GroupType,
} from '@/lib/group-bookings';

export type ReportGroup = GroupBookingRecord & {
  id: string;
  itemName: string;
  booker: { name: string | null; email: string | null; phone: string | null };
};

function toDetails(g: ReportGroup): GroupBookingDetails {
  return g.groupType === 'kennel'
    ? { groupType: 'kennel', kennelName: g.kennelName ?? '', coat: g.coat ?? 'stock', dogs: g.dogs }
    : { groupType: 'progeny', parentRole: g.parentRole ?? 'sire', parentName: g.parentName ?? '', dogs: g.dogs };
}

export function GroupBookingsReport({ showId, groups }: { showId: string; groups: ReportGroup[] }) {
  const utils = trpc.useUtils();
  const [editing, setEditing] = useState<ReportGroup | null>(null);
  const update = trpc.secretary.updateGroupBooking.useMutation({
    onSuccess: () => {
      toast.success('Group updated');
      utils.secretary.getExtrasSummary.invalidate({ showId });
      setEditing(null);
    },
    onError: (err) => toast.error(err.message),
  });

  if (groups.length === 0) return null;
  const ordered = sortGroupsForCatalogue(groups);

  return (
    <>
      {(['kennel', 'progeny'] as GroupType[]).map((type) => {
        const list = ordered.filter((g) => g.groupType === type);
        if (list.length === 0) return null;
        return (
          <Card key={type}>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">{GROUP_TYPE_LABELS[type]}s</CardTitle>
                <Badge variant="secondary">{list.length} booked</Badge>
              </div>
              <CardDescription>
                As they will print in the catalogue. Tap Change to correct a name or the coat.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 pt-0">
              {list.map((g) => {
                const warnings = groupBookingWarnings(g);
                return (
                  <div key={g.id} className="rounded-lg border p-3">
                    <div className="flex items-start justify-between gap-3">
                      <GroupBookingSummary details={g} className="flex-1" />
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-[2.75rem] shrink-0"
                        onClick={() => setEditing(g)}
                      >
                        <Pencil className="size-3.5" />
                        Change
                      </Button>
                    </div>
                    <p className="mt-2 text-sm text-muted-foreground">
                      Booked by {g.booker.name ?? 'unknown'}
                      {g.booker.email ? ` · ${g.booker.email}` : ''}
                      {g.booker.phone ? ` · ${g.booker.phone}` : ''}
                    </p>
                    {warnings.length > 0 && (
                      <p className="mt-1 text-sm text-se-honey-deep">{warnings.join(' ')}</p>
                    )}
                  </div>
                );
              })}
            </CardContent>
          </Card>
        );
      })}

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
          description={`Booked by ${editing.booker.name ?? 'unknown'}. The price and payment don't change.`}
          submitLabel="Save changes"
          pending={update.isPending}
          onSubmit={(details) => update.mutate({ showId, id: editing.id, details })}
        />
      )}
    </>
  );
}
