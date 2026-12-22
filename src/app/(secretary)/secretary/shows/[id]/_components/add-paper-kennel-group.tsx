'use client';

/**
 * "Add a Kennel Group" - for one that came in on a paper form (Mandy, 22 Dec
 * 2026). The breeder's name, how they paid the club, then the same group form
 * breeders fill in themselves. No dog is entered. Saved by
 * secretary.addPaperKennelGroup; the club already holds the money.
 */
import { useState } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import { formatCurrency } from '@/lib/date-utils';
import { isGroupKind } from '@/lib/sundry-kind';
import { showTakesManualRecords } from '@/lib/show-status';
import {
  MANUAL_PAYMENT_METHOD_LABELS,
  PAPER_FORM_PAYMENT_METHODS,
  type PaperFormPaymentMethod,
} from '@/lib/manual-payment-method';
import { KENNEL_GROUP_LABEL } from '@/lib/group-bookings';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ChoiceButtons, GroupBookingDialog, emptyGroupForm } from '@/components/group-bookings/group-booking-form';

export type PaperFormValue = {
  sundryItemId: string | null;
  breederName: string;
  breederEmail: string;
  paymentMethod: PaperFormPaymentMethod | null;
};

type GroupItem = { id: string; name: string; priceInPence: number };

/** What still needs filling in, in the order it is asked. */
export function paperFormProblem(v: PaperFormValue, items: GroupItem[]): string | null {
  const item = items.find((i) => i.id === v.sundryItemId);
  if (!item) return 'Please choose which price they paid.';
  if (!v.breederName.trim()) return "Please type the breeder's name.";
  const email = v.breederEmail.trim();
  if (email && !/^\S+@\S+\.\S+$/.test(email)) return "That email doesn't look right. You can leave it blank.";
  if (item.priceInPence > 0 && !v.paymentMethod) return 'Please say how they paid.';
  return null;
}

export function PaperFormQuestions({
  value,
  onChange,
  items,
}: {
  value: PaperFormValue;
  onChange: (v: PaperFormValue) => void;
  items: GroupItem[];
}) {
  const set = (patch: Partial<PaperFormValue>) => onChange({ ...value, ...patch });
  const item = items.find((i) => i.id === value.sundryItemId);
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="paper-breeder" className="text-base">Breeder&apos;s name</Label>
        <Input
          id="paper-breeder"
          className="h-11 text-base"
          autoComplete="off"
          value={value.breederName}
          onChange={(e) => set({ breederName: e.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="paper-email" className="text-base">Their email, if you have it</Label>
        <Input
          id="paper-email"
          type="email"
          inputMode="email"
          className="h-11 text-base"
          autoComplete="off"
          value={value.breederEmail}
          onChange={(e) => set({ breederEmail: e.target.value })}
        />
        <p className="text-sm text-se-ink3">
          If this email is on Remi, we&apos;ll email them a receipt and they&apos;ll see the group in My Entries.
        </p>
      </div>
      {items.length > 1 && (
        <div className="space-y-1.5">
          <p className="text-base font-medium text-se-ink">Which price?</p>
          <ChoiceButtons
            name="Which price?"
            className="grid-cols-1"
            options={items.map((i) => ({ value: i.id, label: `${i.name} - ${formatCurrency(i.priceInPence)}` }))}
            value={value.sundryItemId}
            onChange={(sundryItemId) => set({ sundryItemId })}
          />
        </div>
      )}
      {item && item.priceInPence > 0 && (
        <div className="space-y-1.5">
          <p className="text-base font-medium text-se-ink">How did they pay the {formatCurrency(item.priceInPence)}?</p>
          <ChoiceButtons
            name="How did they pay?"
            className="grid-cols-1 sm:grid-cols-3"
            options={PAPER_FORM_PAYMENT_METHODS.map((m) => ({ value: m, label: MANUAL_PAYMENT_METHOD_LABELS[m] }))}
            value={value.paymentMethod}
            onChange={(paymentMethod) => set({ paymentMethod })}
          />
        </div>
      )}
    </div>
  );
}

export function AddPaperKennelGroup({ showId, showStatus }: { showId: string; showStatus: string }) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const { data: extras } = trpc.secretary.getSundryItems.useQuery({ showId });
  const items = (extras ?? []).filter((i) => i.enabled && isGroupKind(i.kind));
  const blank = (): PaperFormValue => ({
    sundryItemId: items.length === 1 ? items[0]!.id : null,
    breederName: '',
    breederEmail: '',
    paymentMethod: null,
  });
  const [form, setForm] = useState<PaperFormValue>(blank);
  const add = trpc.secretary.addPaperKennelGroup.useMutation({
    onSuccess: (res) => {
      toast.success(`${KENNEL_GROUP_LABEL} added`, {
        description: res.confirmationEmailedTo
          ? `We've emailed a receipt to ${res.confirmationEmailedTo}.`
          : "No email was sent, because we don't have an email for them that's on Remi.",
        duration: 8000,
      });
      utils.secretary.getExtrasSummary.invalidate({ showId });
      utils.secretary.getShowStats.invalidate({ showId });
      // The Revenue box at the top of the page.
      utils.secretary.getShowEntryStats.invalidate({ showId });
      setOpen(false);
    },
    onError: (err) => toast.error(err.message),
  });

  if (!extras || !showTakesManualRecords({ status: showStatus })) return null;
  if (items.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        To add one from a paper form, first add a {KENNEL_GROUP_LABEL} to the show&apos;s{' '}
        <Link className="font-medium text-primary underline underline-offset-2" href={`/secretary/shows/${showId}#sundry-items`}>
          extras
        </Link>
        , so Remi knows the price.
      </p>
    );
  }
  return (
    <div className="space-y-1.5">
      <Button
        variant="outline"
        className="min-h-[2.75rem] w-full text-base sm:w-auto"
        onClick={() => {
          setForm(blank());
          setOpen(true);
        }}
      >
        <Plus className="size-4" />
        Add a {KENNEL_GROUP_LABEL}
      </Button>
      <p className="text-sm text-muted-foreground">For one that came to you on a paper form.</p>
      {open && (
        <GroupBookingDialog
          open
          onOpenChange={setOpen}
          initial={emptyGroupForm()}
          title={`Add a ${KENNEL_GROUP_LABEL}`}
          description="From a paper form, paid straight to the club."
          submitLabel={`Add ${KENNEL_GROUP_LABEL}`}
          reminder="You can still add it - this is just a reminder of the rules."
          pending={add.isPending}
          before={<PaperFormQuestions value={form} onChange={setForm} items={items} />}
          checkBefore={() => paperFormProblem(form, items)}
          onSubmit={(details) =>
            add.mutate({
              showId,
              sundryItemId: form.sundryItemId!,
              breederName: form.breederName,
              breederEmail: form.breederEmail.trim() || undefined,
              paymentMethod: form.paymentMethod ?? undefined,
              details,
            })
          }
        />
      )}
    </div>
  );
}
