'use client';

/**
 * Kennel Groups booked at the show - on the secretary's Kennel & Progeny Groups page, with
 * who booked each one and its dogs. The secretary can correct a group's
 * details (names, coat, kennel); it goes through
 * the one writer (secretary.updateGroupBooking -> services/group-bookings.ts)
 * and the catalogue picks the change up. The list is the same "booked" the
 * catalogue prints: paid orders only.
 */
import { useMemo, useState } from 'react';
import { Link2, Loader2, Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { namesMatch } from '@/lib/critique-match';
import { trpc } from '@/lib/trpc';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  GroupBookingDialog,
  groupFormFromDetails,
} from '@/components/group-bookings/group-booking-form';
import {
  KENNEL_GROUP_LABEL,
  groupBookingTitle,
  groupBookingWarnings,
  sortGroupsForCatalogue,
  type ResolvedGroupDog,
  type GroupBookingDetails,
  type GroupBookingRecord,
} from '@/lib/group-bookings';
import { manualPaymentPhrase, type ManualPaymentMethod } from '@/lib/manual-payment-method';
import { AddPaperKennelGroup } from './add-paper-kennel-group';

export type ReportGroup = GroupBookingRecord & {
  id: string;
  /** Each dog with the entry it is (resolveGroupDogs) - secretary only. */
  resolvedDogs: ResolvedGroupDog[];
  itemName: string;
  booker: { name: string | null; email: string | null; phone: string | null };
  /** Set when the secretary added it from a paper form. */
  paper: { paymentMethod: ManualPaymentMethod | null } | null;
};

function toDetails(g: ReportGroup): GroupBookingDetails {
  return { kennelName: g.kennelName, coat: g.coat, dogs: g.dogs };
}

/** "Booked by ..." or, for a paper form, who sent it and how they paid. */
export function groupBookedByText(g: Pick<ReportGroup, 'booker' | 'paper'>): string {
  const contact = [g.booker.name ?? 'unknown', g.booker.email, g.booker.phone].filter(Boolean).join(' · ');
  if (!g.paper) return `Booked by ${contact}`;
  return `Paper form from ${contact}${g.paper.paymentMethod ? `. ${manualPaymentPhrase(g.paper.paymentMethod)}` : ''}`;
}

export function GroupBookingsReport({
  showId,
  showStatus,
  groups,
}: {
  showId: string;
  showStatus: string;
  groups: ReportGroup[];
}) {
  const utils = trpc.useUtils();
  const [editing, setEditing] = useState<ReportGroup | null>(null);
  const [linking, setLinking] = useState<{ group: ReportGroup; dogIndex: number } | null>(null);
  const update = trpc.secretary.updateGroupBooking.useMutation({
    onSuccess: () => {
      toast.success('Group updated');
      utils.secretary.getExtrasSummary.invalidate({ showId });
      setEditing(null);
    },
    onError: (err) => toast.error(err.message),
  });
  const [removing, setRemoving] = useState<ReportGroup | null>(null);
  const remove = trpc.secretary.removePaperKennelGroup.useMutation({
    onSuccess: () => {
      toast.success('Group removed');
      utils.secretary.getExtrasSummary.invalidate({ showId });
      utils.secretary.getShowStats.invalidate({ showId });
      // The Revenue box at the top of the page.
      utils.secretary.getShowEntryStats.invalidate({ showId });
      setRemoving(null);
    },
    onError: (err) => toast.error(err.message),
  });
  const addPaper = <AddPaperKennelGroup showId={showId} showStatus={showStatus} />;

  if (groups.length === 0) {
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{KENNEL_GROUP_LABEL}s</CardTitle>
          <CardDescription>
            None booked yet. Breeders book and pay for a {KENNEL_GROUP_LABEL} with the show&apos;s extras, and it will
            appear here with its dogs.
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-0">{addPaper}</CardContent>
      </Card>
    );
  }
  const list = sortGroupsForCatalogue(groups);

  return (
    <>
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">{KENNEL_GROUP_LABEL}s</CardTitle>
            <Badge variant="secondary">{list.length} booked</Badge>
          </div>
          <CardDescription>
            As they will print in the catalogue. Tap Change to correct a name or the coat.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 pt-0">
          {addPaper}
          {list.map((g) => {
            const warnings = groupBookingWarnings(g);
            return (
              <div key={g.id} className="rounded-lg border p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{groupBookingTitle(g)}</p>
                    {g.resolvedDogs.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No dogs named yet</p>
                    ) : (
                      <ol className="mt-1 space-y-1">
                        {g.resolvedDogs.map((d, i) => (
                          <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                            <span className="w-10 shrink-0 text-right font-semibold tabular-nums">
                              {d.catalogueNumber ?? '—'}
                            </span>
                            <span className="min-w-0">{d.name}</span>
                            {d.match === 'none' || d.match === 'ambiguous' ? (
                              <button
                                type="button"
                                className="inline-flex min-h-[2.75rem] items-center gap-1 text-sm font-medium text-primary underline underline-offset-2"
                                onClick={() => setLinking({ group: g, dogIndex: i })}
                              >
                                <Link2 className="size-3.5" />
                                {d.match === 'ambiguous' ? 'Several entries match - pick one' : 'Not matched - pick the entry'}
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="min-h-[2.75rem] text-xs text-muted-foreground underline underline-offset-2"
                                onClick={() => setLinking({ group: g, dogIndex: i })}
                              >
                                {d.match === 'picked' ? 'chosen by you - change' : 'change'}
                              </button>
                            )}
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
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
                <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3">
                  <p className="min-w-0 break-words text-sm text-muted-foreground">{groupBookedByText(g)}</p>
                  {g.paper && (
                    <button
                      type="button"
                      className="min-h-[2.75rem] shrink-0 text-sm text-destructive underline underline-offset-2"
                      onClick={() => setRemoving(g)}
                    >
                      Remove
                    </button>
                  )}
                </div>
                {warnings.length > 0 && (
                  <p className="mt-1 text-sm text-se-honey-deep">{warnings.join(' ')}</p>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>

      {linking && (
        <PickEntryDialog
          key={`${linking.group.id}-${linking.dogIndex}`}
          showId={showId}
          group={linking.group}
          dogIndex={linking.dogIndex}
          onClose={() => setLinking(null)}
        />
      )}

      <AlertDialog open={!!removing} onOpenChange={(open) => { if (!open) setRemoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this group?</AlertDialogTitle>
            <AlertDialogDescription>
              {removing ? groupBookingTitle(removing) : ''} will come out of the catalogue and out of the show&apos;s
              money. If you took a payment for it, give that back to the breeder yourself.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={remove.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (removing) remove.mutate({ showId, id: removing.id });
              }}
            >
              {remove.isPending && <Loader2 className="size-4 animate-spin" />}
              Remove group
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {editing && (
        <GroupBookingDialog
          key={editing.id}
          open
          onOpenChange={(o) => {
            if (!o) setEditing(null);
          }}
          initial={groupFormFromDetails(toDetails(editing))}
          title={`Change this ${KENNEL_GROUP_LABEL}`}
          description={`${editing.paper ? 'Paper form from' : 'Booked by'} ${editing.booker.name ?? 'unknown'}. The price and payment don't change.`}
          reminder="You can still save it - this is just a reminder of the rules."
          submitLabel="Save changes"
          pending={update.isPending}
          onSubmit={(details) => update.mutate({ showId, id: editing.id, details })}
        />
      )}
    </>
  );
}

/**
 * "Which entry is this dog?" - the show's confirmed entries, searchable by
 * name or catalogue number. Secretary only.
 */
function PickEntryDialog({
  showId,
  group,
  dogIndex,
  onClose,
}: {
  showId: string;
  group: ReportGroup;
  dogIndex: number;
  onClose: () => void;
}) {
  const dog = group.resolvedDogs[dogIndex]!;
  const utils = trpc.useUtils();
  const [search, setSearch] = useState(dog.name);
  const { data: candidates } = trpc.secretary.groupDogCandidates.useQuery({ showId });
  const link = trpc.secretary.linkGroupDog.useMutation({
    onSuccess: () => {
      toast.success('Saved');
      utils.secretary.getExtrasSummary.invalidate({ showId });
      onClose();
    },
    onError: (err) => toast.error(err.message),
  });
  // Same-dog matches (namesMatch) first, then entries containing EVERY typed
  // word - at a GSD show "vom" alone matches nearly everyone.
  const shown = useMemo(() => {
    const all = candidates ?? [];
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const same = all.filter((c) => namesMatch(search, c.registeredName));
    const rest = all.filter((c) => {
      if (same.includes(c)) return false;
      const hay = `${c.catalogueNumber ?? ''} ${c.registeredName}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    return [...same, ...rest].slice(0, 40);
  }, [candidates, search]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Which entry is {dog.name}?</DialogTitle>
          <DialogDescription>
            Pick the dog&apos;s entry so its catalogue number prints beside it in the group.
          </DialogDescription>
        </DialogHeader>
        <Input
          className="h-11 text-base"
          placeholder="Type a name or catalogue number"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="space-y-1">
          {shown.map((c) => (
            <button
              key={c.entryId}
              type="button"
              disabled={link.isPending}
              className="flex min-h-[2.75rem] w-full items-center gap-3 rounded-md border px-3 text-left text-sm hover:bg-muted"
              onClick={() => link.mutate({ showId, id: group.id, dogIndex, dogName: dog.name, entryId: c.entryId })}
            >
              <span className="w-10 shrink-0 text-right font-semibold tabular-nums">{c.catalogueNumber ?? '—'}</span>
              <span className="min-w-0">{c.registeredName}</span>
            </button>
          ))}
          {candidates && shown.length === 0 && (
            <p className="text-sm text-muted-foreground">No entry matches that. Try fewer letters.</p>
          )}
        </div>
        {dog.match === 'picked' && (
          <Button
            variant="outline"
            className="min-h-[2.75rem]"
            disabled={link.isPending}
            onClick={() => link.mutate({ showId, id: group.id, dogIndex, dogName: dog.name, entryId: null })}
          >
            Clear my choice
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
