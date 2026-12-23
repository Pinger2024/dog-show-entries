'use client';

import { useParams } from 'next/navigation';
import Link from 'next/link';
import { format, parseISO } from 'date-fns';
import {
  ChevronLeft,
  CalendarDays,
  MapPin,
  Dog,
  Loader2,
  AlertTriangle,
  Pencil,
  Trophy,
  Plus,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc/client';
import { cn } from '@/lib/utils';
import { formatCurrency } from '@/lib/date-utils';
import { LATE_ENTRY_CHARGE_LABEL } from '@/lib/fee-wording';
import { entryWindowOpen } from '@/lib/show-status';
import { SE_H } from '@/components/show-experience/tokens';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { canChangeEntryClasses, canWithdrawEntry, entryWithdrawBlock, ENTRY_WITHDRAW_MESSAGES } from '@/lib/entry-edit-rules';
import { MyGroupBookings } from '@/components/group-bookings/my-group-bookings';
import { MyEntryProgenyConsent } from '@/components/progeny-groups/my-entry-progeny-consent';

const statusConfig: Record<
  string,
  { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }
> = {
  pending: { label: 'Pending Payment', variant: 'outline' },
  confirmed: { label: 'Confirmed', variant: 'default' },
  withdrawn: { label: 'Withdrawn', variant: 'secondary' },
  transferred: { label: 'Transferred', variant: 'secondary' },
  cancelled: { label: 'Cancelled', variant: 'destructive' },
};

const paymentStatusConfig: Record<
  string,
  { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }
> = {
  pending: { label: 'Pending', variant: 'outline' },
  succeeded: { label: 'Paid', variant: 'default' },
  failed: { label: 'Failed', variant: 'destructive' },
  refunded: { label: 'Refunded', variant: 'secondary' },
  partially_refunded: { label: 'Partially Refunded', variant: 'secondary' },
};

export default function EntryDetailPage() {
  const params = useParams();
  const entryId = params.id as string;
  const [withdrawOpen, setWithdrawOpen] = useState(false);

  const { data: entry, isLoading } = trpc.entries.getById.useQuery({
    id: entryId,
  });

  const utils = trpc.useUtils();
  const withdrawEntry = trpc.entries.withdraw.useMutation({
    onSuccess: () => {
      utils.entries.getById.invalidate({ id: entryId });
      utils.entries.list.invalidate();
      setWithdrawOpen(false);
      toast.success('Entry withdrawn', {
        description: 'Your entry has been withdrawn from this show.',
      });
    },
    onError: (error) => {
      toast.error('Failed to withdraw', {
        description: error.message,
      });
    },
  });

  if (isLoading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!entry) {
    return (
      <div className="text-center">
        <p className="text-muted-foreground">Entry not found.</p>
      </div>
    );
  }

  const status = statusConfig[entry.status] ?? statusConfig.pending;
  const latestPayment = entry.payments?.[0];
  const paymentStatus = latestPayment
    ? paymentStatusConfig[latestPayment.status] ?? paymentStatusConfig.pending
    : null;

  return (
    <div className="space-y-6 pb-16 md:pb-0">
      <div>
        <Link
          href="/entries"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-4" />
          Back to entries
        </Link>
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className={cn(SE_H, 'text-lg sm:text-2xl')}>{entry.show.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <span className="flex items-center gap-1">
              <CalendarDays className="size-3.5" />
              {format(parseISO(entry.show.startDate), 'dd MMM yyyy')}
            </span>
            {entry.show.venue && (
              <span className="flex items-center gap-1">
                <MapPin className="size-3.5" />
                {entry.show.venue.name}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={status.variant}>{status.label}</Badge>
          {paymentStatus && (
            <Badge variant={paymentStatus.variant}>
              {paymentStatus.label}
            </Badge>
          )}
        </div>
      </div>

      {/* Entry Reference */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Entry Details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Reference</span>
            <span className="font-mono font-medium">
              {entry.id.slice(0, 8).toUpperCase()}
            </span>
          </div>
          {entry.catalogueNumber && (
            <div className="flex justify-between">
              <span className="text-muted-foreground">Catalogue Number</span>
              <span className="font-mono font-bold text-primary">
                #{entry.catalogueNumber}
              </span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-muted-foreground">Entry Date</span>
            <span>
              {format(new Date(entry.entryDate), 'dd MMM yyyy, HH:mm')}
            </span>
          </div>
          {entry.isNfc && (
            <div className="flex justify-between">
              <span className="text-muted-foreground">Competition</span>
              <Badge variant="secondary">Not For Competition</Badge>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Dog */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            {(entry as { dogPhotoUrl?: string | null }).dogPhotoUrl ? (
              <img src={(entry as { dogPhotoUrl?: string | null }).dogPhotoUrl!} alt="" className="size-8 rounded-full object-cover" />
            ) : (
              <Dog className="size-4" />
            )}
            Dog
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {entry.dog ? (
            <>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Name</span>
                <span className="font-medium">{entry.dog.registeredName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Breed</span>
                <span>{entry.dog.breed?.name}</span>
              </div>
              {entry.dog.kcRegNumber && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">RKC Registration</span>
                  <span>{entry.dog.kcRegNumber}</span>
                </div>
              )}
            </>
          ) : (
            <p className="text-muted-foreground">Junior Handler entry</p>
          )}
        </CardContent>
      </Card>

      {/* Classes */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Classes Entered</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {entry.entryClasses.map((ec) => (
            <div key={ec.id} className="flex justify-between text-sm">
              <span>{ec.showClass?.classDefinition?.name ?? 'Class'}</span>
              <span className="font-medium">{formatCurrency(ec.fee)}</span>
            </div>
          ))}
          <Separator />
          <div className="flex justify-between font-bold">
            <span>Total</span>
            <span>{formatCurrency(entry.totalFee)}</span>
          </div>
        </CardContent>
      </Card>

      {/* Regional shows: may this dog be in its sire's or dam's Progeny Group? */}
      <MyEntryProgenyConsent entry={entry} />

      {/* Extras — items purchased on this entry's order, either at checkout
          or added after entry (add-extras-to-entry, 2026-09-21). */}
      {entry.order && entry.order.orderSundryItems.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Extras</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {entry.order.orderSundryItems.map((osi) => (
              <div key={osi.id} className="flex justify-between text-sm">
                <span>
                  {osi.sundryItem?.name ?? 'Extra'}
                  {osi.quantity > 1 ? ` ×${osi.quantity}` : ''}
                </span>
                <span className="font-medium">{formatCurrency(osi.unitPrice * osi.quantity)}</span>
              </div>
            ))}
            <MyGroupBookings orderId={entry.order.id} />
          </CardContent>
        </Card>
      )}

      {/* Late online entry surcharge — on the ORDER this entry was paid in
          (one charge per late dog, not part of any entry fee above). */}
      {entry.order && entry.order.lateEntrySurchargeTotalPence > 0 && (
        <Card>
          <CardContent className="flex justify-between gap-3 py-4 text-sm">
            <span className="min-w-0">{LATE_ENTRY_CHARGE_LABEL} on this order</span>
            <span className="shrink-0 font-medium">{formatCurrency(entry.order.lateEntrySurchargeTotalPence)}</span>
          </CardContent>
        </Card>
      )}

      {entry.status === 'confirmed' && (!entry.orderId || !entry.order?.stripePaymentIntentId) && (
        <p className="text-center text-sm text-muted-foreground">
          {entry.orderId
            ? 'This entry was paid directly to the club, so extras like a catalogue or class sponsorship can\'t be added online — please contact the show secretary.'
            : 'This entry doesn\'t have an order attached — to add extras like a catalogue or class sponsorship, please contact the show secretary.'}
        </p>
      )}

      {/* Actions */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-3">
        <Button variant="outline" asChild className="w-full sm:w-auto min-h-[2.75rem]">
          <Link href={`/shows/${entry.show.slug ?? entry.showId}`}>View Show</Link>
        </Button>
        {entry.show.resultsPublishedAt && (
          <Button asChild className="w-full sm:w-auto min-h-[2.75rem]">
            <Link href={`/shows/${entry.show.slug ?? entry.showId}/results`}>
              <Trophy className="size-4" />
              View Results
            </Link>
          </Button>
        )}
        {canChangeEntryClasses(entry, entry.show) && (
          <Button variant="outline" asChild className="w-full sm:w-auto min-h-[2.75rem]">
            <Link href={`/shows/${entry.show.slug ?? entry.showId}/entries/${entry.id}/edit`}>
              <Pencil className="size-4" />
              Edit Classes
            </Link>
          </Button>
        )}
        {/* Add extras (add-extras-to-entry, 2026-09-21): shown only when the
            entry is confirmed, has an order to attach the purchase to, and
            the window is still open. A legacy entry with no order can't take
            extras online — the copy under the Extras card below explains why. */}
        {entry.status === 'confirmed' && entry.orderId && entry.order?.stripePaymentIntentId && entryWindowOpen(entry.show) && (
          <Button variant="outline" asChild className="w-full sm:w-auto min-h-[2.75rem]">
            <Link href={`/shows/${entry.show.slug ?? entry.showId}/entries/${entry.id}/extras`}>
              <Plus className="size-4" />
              Add Extras
            </Link>
          </Button>
        )}
        {canWithdrawEntry(entry, entry.show) && (
          <Dialog open={withdrawOpen} onOpenChange={setWithdrawOpen}>
            <DialogTrigger asChild>
              <Button variant="destructive" size="default" className="w-full sm:w-auto min-h-[2.75rem]">
                <AlertTriangle className="size-4" />
                Withdraw Entry
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Withdraw this entry?</DialogTitle>
                <DialogDescription>
                  This will withdraw your entry for{' '}
                  <span className="font-medium text-foreground">
                    {entry.dog?.registeredName ?? 'this entry'}
                  </span>{' '}
                  from{' '}
                  <span className="font-medium text-foreground">
                    {entry.show.name}
                  </span>
                  . Refund policies are set by the show society.
                </DialogDescription>
              </DialogHeader>
              <div className="flex justify-end gap-3 pt-4">
                <Button
                  variant="outline"
                  onClick={() => setWithdrawOpen(false)}
                  className="min-h-[2.75rem]"
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  disabled={withdrawEntry.isPending}
                  onClick={() => withdrawEntry.mutate({ id: entryId })}
                  className="min-h-[2.75rem]"
                >
                  {withdrawEntry.isPending && (
                    <Loader2 className="size-4 animate-spin" />
                  )}
                  Yes, Withdraw
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        )}
      </div>
      {/* After close the Withdraw button goes (Mandy, 30 Sept 2026) — say why,
          and what to do instead, rather than leave a gap where it was. */}
      {entryWithdrawBlock(entry, entry.show) === 'entries_closed' && (
        <p className="text-sm text-muted-foreground">{ENTRY_WITHDRAW_MESSAGES.entries_closed}</p>
      )}
    </div>
  );
}
