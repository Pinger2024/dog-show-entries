'use client';

import { use, useState, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ChevronLeft,
  Loader2,
  ArrowUpRight,
  ArrowDownRight,
  Info,
} from 'lucide-react';
import { trpc } from '@/lib/trpc/client';
import { formatCurrency } from '@/lib/date-utils';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { StripeProvider } from '@/components/providers/stripe-provider';
import { PaymentForm } from '@/app/(shows)/shows/[id]/enter/payment-form';
import { cn } from '@/lib/utils';
import { SE_H } from '@/components/show-experience/tokens';
import { toast } from 'sonner';
import { entryClassChangeBlock, ENTRY_CLASS_CHANGE_MESSAGES } from '@/lib/entry-edit-rules';
import { classClosedToEntry, classTypeSections, handlerAgeFits, oneClassOnly, toggleClassChoice } from '@/lib/class-eligibility';
import { hasWorkingTitle } from '@/lib/sv-entry-readiness';
import { ageChecker, ClassGroup } from '@/app/(shows)/shows/[id]/enter/class-group';

export default function EditEntryPage({
  params,
}: {
  params: Promise<{ id: string; entryId: string }>;
}) {
  const { id: showId, entryId } = use(params);
  const router = useRouter();
  const utils = trpc.useUtils();

  const [selectedClassIds, setSelectedClassIds] = useState<string[] | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  // The server's feeDiff from the mutation result — used for the top-up
  // payment screen so the amount shown always matches what Stripe charges
  // (ONE owner: priceEntryClassChange via entries.update).
  const [paymentFeeDiff, setPaymentFeeDiff] = useState<number | null>(null);

  const { data: entry, isLoading: entryLoading } = trpc.entries.getById.useQuery(
    { id: entryId }
  );

  const breedId = entry?.dog?.breedId;
  const { data: showClasses, isLoading: classesLoading } =
    trpc.shows.getClasses.useQuery(
      { showId, breedId },
      { enabled: !!entry }
    );

  // The entry page is already in memory with the OLD class: forget it before
  // going back, or a saved change looks as if it never happened.
  async function backToEntry() {
    await Promise.all([
      utils.entries.getById.invalidate({ id: entryId }),
      utils.entries.list.invalidate(),
    ]);
    router.push(`/entries/${entryId}`);
  }

  const updateEntry = trpc.entries.update.useMutation({
    onSuccess: async (result) => {
      if (result.requiresPayment && result.clientSecret) {
        setPaymentFeeDiff(result.feeDiff);
        setClientSecret(result.clientSecret);
      } else {
        toast.success('Entry updated', {
          description:
            result.feeDiff < 0
              ? `A refund of ${formatCurrency(Math.abs(result.feeDiff))} has been processed.`
              : 'Your class selections have been updated.',
        });
        await backToEntry();
      }
    },
    onError: (error) => {
      toast.error('Failed to update', { description: error.message });
    },
  });

  // Initialize selection from current entry
  const currentClassIds = useMemo(
    () => entry?.entryClasses.map((ec) => ec.showClassId) ?? [],
    [entry]
  );

  const effectiveSelection = selectedClassIds ?? currentClassIds;

  // The classes this entry may go in — the SAME rule the enter wizard offers
  // and the server enforces (lib/class-eligibility.ts) — plus the ones it is
  // in now, so the exhibitor can always take the dog out of one.
  const isRegional = entry?.show.showRuleset === 'wusv';
  const { data: svProfile } = trpc.dogs.getSvProfile.useQuery(
    { dogId: entry?.dogId ?? '' },
    { enabled: isRegional && !!entry?.dogId }
  );
  const onlyOne = oneClassOnly(entry?.show, entry ?? {});
  const sections = useMemo(() => {
    if (!showClasses || !entry) return [];
    const handlerDob = entry.juniorHandlerDetails?.dateOfBirth;
    return classTypeSections(
      showClasses.filter((sc) => {
        if (currentClassIds.includes(sc.id)) return true;
        if (entry.entryType === 'junior_handler' && handlerDob && !handlerAgeFits(sc, handlerDob, entry.show.startDate)) return false;
        return !classClosedToEntry(sc, {
          entryType: entry.entryType,
          dog: entry.dog && { ...entry.dog, breedName: entry.dog.breed?.name, workingTitle: svProfile?.workingTitle },
        });
      }),
      entry.show.showRuleset,
    );
  }, [showClasses, entry, currentClassIds, svProfile?.workingTitle]);
  // Said out loud, because the owner often just hasn't recorded the title yet.
  const needsTitleForWorking =
    isRegional && !!entry?.dog && svProfile !== undefined && !hasWorkingTitle(svProfile?.workingTitle) &&
    !!showClasses?.some((sc) => sc.classDefinition.name === 'Working');

  const currentTotal = entry?.totalFee ?? 0;

  const hasChanges = selectedClassIds !== null &&
    (selectedClassIds.length !== currentClassIds.length ||
      selectedClassIds.some((id) => !currentClassIds.includes(id)));

  // What the change will actually cost — the SAME computation `update` then
  // charges (`priceEntryClassChange`, ONE owner). Never hand-sum class fees
  // here: show_classes.entryFee is seeded to firstEntryFee, so a raw sum
  // overstates the price whenever first/subsequent tiers, the regional
  // scale, a discount group or the multi-dog package apply.
  const { data: preview, isFetching: previewLoading, error: previewError } = trpc.entries.previewUpdate.useQuery(
    { id: entryId, classIds: effectiveSelection },
    { enabled: hasChanges && effectiveSelection.length > 0, retry: false }
  );

  const newTotal = preview?.newFee ?? currentTotal;
  const feeDiff = preview?.feeDiff ?? 0;

  function toggleClass(classId: string) {
    setSelectedClassIds(toggleClassChoice(effectiveSelection, classId, onlyOne));
  }

  function handleSubmit() {
    updateEntry.mutate({ id: entryId, classIds: effectiveSelection });
  }

  if (entryLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!entry) {
    return (
      <div className="container mx-auto py-8 text-center">
        <p className="text-muted-foreground">Entry not found.</p>
      </div>
    );
  }

  // Same rule as the server (src/lib/entry-edit-rules.ts): only a paid entry
  // on a show still taking entries. Say so plainly rather than offer a form
  // the server will refuse.
  const changeBlock = entryClassChangeBlock(entry, entry.show);
  if (changeBlock && !clientSecret) {
    return (
      <div className="container mx-auto max-w-3xl px-4 py-8 text-center">
        <p className="text-muted-foreground">{ENTRY_CLASS_CHANGE_MESSAGES[changeBlock]}</p>
        <Button className="mt-4 min-h-[2.75rem]" variant="outline" onClick={() => router.push(`/entries/${entryId}`)}>
          Back to your entry
        </Button>
      </div>
    );
  }

  // If we have a client secret, show the additional payment form
  if (clientSecret) {
    return (
      <div className="container mx-auto max-w-3xl px-4 py-6">
        <h1 className={cn(SE_H, 'mb-6 text-lg sm:text-2xl')}>Additional Payment Required</h1>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Pay {formatCurrency(paymentFeeDiff ?? 0)}
            </CardTitle>
            <CardDescription>
              Your class changes require an additional payment.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <StripeProvider clientSecret={clientSecret}>
              <PaymentForm
                amount={paymentFeeDiff ?? 0}
                onSuccess={() => {
                  toast.success('Entry updated and payment processed');
                  void backToEntry();
                }}
                onBack={() => setClientSecret(null)}
              />
            </StripeProvider>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-3xl px-3 py-6 pb-24 sm:px-4">
      {/* Header */}
      <div className="mb-6">
        <Link
          href={`/entries/${entryId}`}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-4" />
          Back to entry
        </Link>
        <h1 className={cn(SE_H, 'mt-2 text-lg sm:text-2xl')}>Edit Classes</h1>
        <p className="text-sm text-muted-foreground">
          {entry.show.name} &middot; {entry.dog?.registeredName ?? 'Junior Handler'}
        </p>
      </div>

      <div className="space-y-6">
        {/* Class selection */}
        {classesLoading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <>
            <p className="text-sm text-se-ink2">
              {onlyOne
                ? 'Your dog goes in one class at a regional. Tap the class you want and it takes the place of the one you have.'
                : 'Tick a class to add it, or untick one to take it out. Nothing changes until you press Save.'}
            </p>
            {needsTitleForWorking && (
              <div className="flex gap-3 rounded-[14px] border border-se-line bg-se-surface p-3">
                <Info className="mt-0.5 size-4 shrink-0 text-se-fresh-deep" />
                <p className="text-sm text-se-ink2">
                  The Working class needs a working title on {entry.dog?.registeredName ?? 'your dog'}&apos;s record. If your dog has one,{' '}
                  <Link href={`/dogs/${entry.dogId}/edit`} className="font-semibold text-se-fresh-deep underline underline-offset-2">
                    add it here
                  </Link>{' '}
                  and come back.
                </p>
              </div>
            )}
            {sections.map((section) => (
              <ClassGroup
                key={section.title}
                title={section.title}
                classes={section.classes}
                selectedIds={effectiveSelection}
                heldIds={currentClassIds}
                onToggle={toggleClass}
                getAgeEligibility={ageChecker(entry.dog?.dateOfBirth, entry.show.startDate)}
                dogName={entry.dog?.registeredName}
                hideFee
              />
            ))}
          </>
        )}

        {/* Fee diff summary */}
        <Card>
          <CardContent className="space-y-2 py-4">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Current total</span>
              <span>{formatCurrency(currentTotal)}</span>
            </div>
            {previewError ? (
              <p role="alert" className="rounded-lg border border-se-honey-line bg-se-honey-soft px-3 py-2.5 text-sm text-se-honey-deep">
                {previewError.message}
              </p>
            ) : hasChanges && previewLoading && !preview ? (
              <p className="flex items-center gap-2 py-1 text-sm text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                Calculating…
              </p>
            ) : (
              <>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">New total</span>
                  <span>{formatCurrency(newTotal)}</span>
                </div>
                <Separator />
                <div className="flex items-center justify-between font-bold">
                  <span>Difference</span>
                  <span
                    className={cn(
                      feeDiff > 0 && 'text-orange-600',
                      feeDiff < 0 && 'text-se-fresh-deep'
                    )}
                  >
                    <span className="inline-flex items-center gap-1">
                      {feeDiff > 0 ? (
                        <ArrowUpRight className="size-4" />
                      ) : feeDiff < 0 ? (
                        <ArrowDownRight className="size-4" />
                      ) : null}
                      {feeDiff > 0 ? '+' : ''}
                      {formatCurrency(feeDiff)}
                    </span>
                  </span>
                </div>
              </>
            )}
            {feeDiff > 0 && (
              <p className="text-sm text-muted-foreground">
                An additional payment of {formatCurrency(feeDiff)} will be required.
              </p>
            )}
            {feeDiff < 0 && (
              <p className="text-sm text-muted-foreground">
                A refund of {formatCurrency(Math.abs(feeDiff))} will be processed.
              </p>
            )}
          </CardContent>
        </Card>

        {/* Actions */}
        <div className="flex gap-2">
          <Button variant="outline" asChild>
            <Link href={`/entries/${entryId}`}>Cancel</Link>
          </Button>
          <Button
            className="flex-1"
            onClick={handleSubmit}
            disabled={
              !hasChanges ||
              effectiveSelection.length === 0 ||
              updateEntry.isPending ||
              !!previewError ||
              (previewLoading && !preview)
            }
          >
            {updateEntry.isPending ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Saving...
              </>
            ) : (
              'Save Changes'
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
