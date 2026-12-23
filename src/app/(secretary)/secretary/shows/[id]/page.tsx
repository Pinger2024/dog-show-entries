'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'next/navigation';
import { fireDogConfetti } from '@/lib/confetti';
import {
  CalendarDays,
  Camera,
  ChevronDown,
  Edit3,
  Gavel,
  ImageIcon,
  Loader2,
  Mail,
  MapPin,
  Trash2,
  Upload,
  X,
  Users,
  Clock,
} from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import { isVarietiesShow, SHOW_SCOPE_LABELS, showScopeLabel, type ShowScope } from '@/lib/show-scope';
import { VenuePicker } from '@/components/show/venue-picker';
import { format } from 'date-fns';
import {
  formatDateRange,
  poundsToPence,
  toLondonDateTimeInput,
  closeInputForPickedDate,
  closeInputDate,
  closeInputTime,
} from '@/lib/date-utils';
import {
  checkCloseInput,
  latestPermissibleCloseDate,
  latestPermissibleCloseDateInputValue,
  entryCloseAdjustedMessage,
  type CloseDateField,
} from '@/lib/entry-close-rules';
import { EntryCloseHint, CloseDateRuleHint } from '@/components/shows/entry-close-hint';
import { displayShowTypeLabel } from '@/lib/show-types';
import { cn } from '@/lib/utils';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { uploadImage } from '@/lib/upload';
import { SECard, SecLabel, Eyebrow } from '@/components/show-experience/kit';
import { SE_H } from '@/components/show-experience/tokens';
import { formatDate } from './_lib/show-utils';
import { useShowId } from './_lib/show-context';
import { PhaseActionPanel } from './_components/phase-action-panel';
import { ProgenyReadyReminder } from './_components/progeny-ready-reminder';
import { SetupWizard } from './_components/setup-wizard';
import { BreedClassesCard } from './_components/breed-classes-card';
import { ClassManager, BulkClassCreator, AddIndividualClass, VarietyClassQuickAdd } from './_components/class-manager';
import { SundryItemManager } from './_components/sundry-item-manager';
import { DiscountsSection } from './_components/discounts-section';
import {
  FirstEntryFeeBands,
  useFirstEntryBandBoxes,
  poundsInputToPence,
  penceToPoundsInput,
} from './_components/first-entry-fee-bands';
import { bandBlankHelp } from '@/lib/fee-wording';
import {
  LateEntrySurchargeSettings,
  lateEntrySurchargeFormFromShow,
  lateEntrySurchargeToSave,
} from './_components/late-entry-surcharge';
import { RegionalFeesEditor, type RegionalFeePayload } from './_components/regional-fees-editor';
import type { RegionalFeeConfig } from '@/server/db/schema/shows';

export default function OverviewPage() {
  const showId = useShowId();
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const searchParams = useSearchParams();

  const { data: show } = trpc.shows.getById.useQuery({ id: showId });

  // Fire confetti when arriving from show creation
  useEffect(() => {
    if (searchParams.get('created') === 'true') {
      fireDogConfetti();
      // Clean up the URL param without a navigation
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [searchParams]);

  if (!show) return null;

  // Show the setup wizard for draft/published shows
  if (show.status === 'draft' || show.status === 'published') {
    return <SetupWizard showId={showId} show={show} />;
  }

  // Derived display values
  const dateDisplay = formatDateRange(show.startDate, show.endDate);
  const venueDisplay = show.venue?.name ?? 'No venue set';
  const uniqueJudges = show.judgeAssignments?.length
    ? Array.from(
        new Map(show.judgeAssignments.map((a) => [a.judge.id, a.judge.name])).values()
      )
    : [];

  // Count how many secondary details exist
  const hasSecretaryInfo = !!(show.secretaryName || show.secretaryEmail);
  const hasScheduleInfo = !!(show.showOpenTime || show.entryCloseDate || show.postalCloseDate);
  const hasSecondaryDetails = hasSecretaryInfo || hasScheduleInfo || uniqueJudges.length > 0 || !!show.description;

  return (
    <div className="space-y-6">
      {/* Regional shows: a Progeny Group is waiting to be confirmed */}
      <ProgenyReadyReminder showId={showId} />

      {/* Phase Action Panel */}
      <PhaseActionPanel />

      {/* Show Details — compact "boarding pass" style */}
      <div>
        <SecLabel>Show Details</SecLabel>
        <SECard className="overflow-hidden">
          {/* Hero strip — key info at a glance */}
          <div className="border-b border-se-line bg-se-fresh-soft/30 px-4 py-4 sm:px-6">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-2.5">
                {/* Date — the most important thing */}
                <div className="flex items-center gap-2.5">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-se-fresh-soft">
                    <CalendarDays className="size-4 text-se-fresh-deep" />
                  </div>
                  <div className="min-w-0">
                    <Eyebrow>Date</Eyebrow>
                    <p className={cn(SE_H, 'truncate text-sm text-se-ink')}>{dateDisplay}</p>
                  </div>
                </div>

                {/* Venue */}
                <div className="flex items-center gap-2.5">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-se-fresh-soft">
                    <MapPin className="size-4 text-se-fresh-deep" />
                  </div>
                  <div className="min-w-0">
                    <Eyebrow>Venue</Eyebrow>
                    <p className="truncate text-sm font-medium text-se-ink">
                      {venueDisplay}
                      {show.venue?.postcode && (
                        <span className="ml-1 text-xs text-se-ink3">({show.venue.postcode})</span>
                      )}
                    </p>
                  </div>
                </div>
              </div>

              {/* Edit button */}
              <EditShowDetailsDialog show={show} showId={showId} />
            </div>

            {/* Type / Scope / Structure badges — dense horizontal row */}
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Badge variant="secondary" className="text-[11px] font-medium">
                {displayShowTypeLabel(show.showType, show.showRuleset)}
              </Badge>
              <Badge variant="outline" className="text-[11px] font-medium">
                {showScopeLabel(show.showScope)}
              </Badge>
              {show.classSexArrangement && (
                <Badge variant="outline" className="text-[11px] font-medium">
                  {show.classSexArrangement === 'separate_sex' ? 'Separate Dog & Bitch' : 'Combined'}
                </Badge>
              )}
              {show.showOpenTime && (
                <Badge variant="outline" className="text-[11px] font-medium">
                  <Clock className="mr-0.5 size-3" />
                  Opens {show.showOpenTime}
                </Badge>
              )}
            </div>
          </div>

          {/* Quick-reference row — close dates side by side */}
          {(show.entryCloseDate || show.postalCloseDate) && (
            <div className="grid grid-cols-2 divide-x divide-se-line border-b border-se-line text-center">
              <div className="px-3 py-2.5">
                <Eyebrow>Entries Close</Eyebrow>
                <p className="mt-0.5 text-xs font-semibold text-se-ink">{formatDate(show.entryCloseDate)}</p>
              </div>
              <div className="px-3 py-2.5">
                <Eyebrow>Postal Close</Eyebrow>
                <p className="mt-0.5 text-xs font-semibold text-se-ink">{formatDate(show.postalCloseDate)}</p>
              </div>
            </div>
          )}

          {/* Expandable secondary details */}
          {hasSecondaryDetails && (
            <div>
              <button
                type="button"
                onClick={() => setDetailsExpanded((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-medium text-se-ink3 transition-colors hover:bg-se-paper2/50 hover:text-se-ink sm:px-6"
              >
                <span>{detailsExpanded ? 'Hide details' : 'More details'}</span>
                <ChevronDown
                  className={`size-3.5 transition-transform duration-200 ${detailsExpanded ? 'rotate-180' : ''}`}
                />
              </button>

              {detailsExpanded && (
                <div className="animate-in slide-in-from-top-1 fade-in border-t border-se-line px-4 pb-4 pt-3 sm:px-6">
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                    {/* Secretary info */}
                    {show.secretaryName && (
                      <div className="min-w-0">
                        <dt className="flex items-center gap-1">
                          <Users className="size-3 text-se-ink3" /> <Eyebrow>Secretary</Eyebrow>
                        </dt>
                        <dd className="mt-0.5 truncate font-medium text-se-ink">{show.secretaryName}</dd>
                      </div>
                    )}
                    {show.secretaryEmail && (
                      <div className="min-w-0">
                        <dt className="flex items-center gap-1">
                          <Mail className="size-3 text-se-ink3" /> <Eyebrow>Email</Eyebrow>
                        </dt>
                        <dd className="mt-0.5 truncate text-xs text-se-ink">{show.secretaryEmail}</dd>
                      </div>
                    )}

                    {/* Judges */}
                    {uniqueJudges.length > 0 && (
                      <div className="col-span-2 min-w-0">
                        <dt className="flex items-center gap-1">
                          <Gavel className="size-3 text-se-ink3" /> <Eyebrow>{uniqueJudges.length === 1 ? 'Judge' : 'Judges'}</Eyebrow>
                        </dt>
                        <dd className="mt-0.5 font-medium text-se-ink">{uniqueJudges.join(', ')}</dd>
                      </div>
                    )}

                    {/* Description */}
                    {show.description && (
                      <div className="col-span-2 min-w-0">
                        <dt><Eyebrow>Description</Eyebrow></dt>
                        <dd className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-se-ink3">
                          {show.description}
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>
              )}
            </div>
          )}
        </SECard>
      </div>

      {/* Venue image upload */}
      {show.venue && (
        <VenueImageUpload
          venueId={show.venue.id}
          currentImageUrl={(show.venue as Record<string, unknown>).imageUrl as string | null}
          venueName={show.venue.name}
          showId={showId}
        />
      )}

      {/* Class management */}
      <div>
        <SecLabel>Classes</SecLabel>
        <div className="space-y-6">
          {(show.showScope === 'general' || isVarietiesShow(show)) && show.showRuleset !== 'wusv' && <BreedClassesCard showId={showId} status={show.status} />}
          <ClassManager showId={showId} showType={show.showType} showScope={show.showScope} showRuleset={show.showRuleset} showBreeds={show.showBreeds} classes={show.showClasses ?? []} />

          {/* Add classes — prominent when empty, folded into ClassManager when classes exist */}
          {(show.showClasses?.length ?? 0) === 0 && (
            <>
              <BulkClassCreator showId={showId} />
              <AddIndividualClass showId={showId} />
            </>
          )}

          {/* Variety class quick-add for multi-breed shows */}
          {show.showScope === 'general' && (
            <VarietyClassQuickAdd showId={showId} />
          )}
        </div>
      </div>

      {/* Sundry items management */}
      <div id="sundry-items">
        <SecLabel>Sundry Items</SecLabel>
        <SundryItemManager showId={showId} showRuleset={show.showRuleset} />
      </div>

      {/* Delete show (draft only) */}
      {show.status === 'draft' && (
        <DeleteShowSection showId={showId} showName={show.name} />
      )}
    </div>
  );
}

// ── Venue Image Upload ───────────────────────────────────

function VenueImageUpload({
  venueId,
  currentImageUrl,
  venueName,
  showId,
}: {
  venueId: string;
  currentImageUrl: string | null;
  venueName: string;
  showId: string;
}) {
  const [imageUrl, setImageUrl] = useState(currentImageUrl ?? '');
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();

  const updateMutation = trpc.secretary.updateVenue.useMutation({
    onSuccess: () => {
      utils.shows.getById.invalidate({ id: showId });
      toast.success('Venue photo updated');
    },
    onError: (err) => toast.error(err.message ?? 'Failed to update venue'),
  });

  const handleUpload = useCallback(async (file: File) => {
    setUploading(true);
    try {
      const publicUrl = await uploadImage(file);
      setImageUrl(publicUrl);
      updateMutation.mutate({ venueId, imageUrl: publicUrl });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to upload image');
    } finally {
      setUploading(false);
    }
  }, [venueId, updateMutation]);

  function handleRemove() {
    setImageUrl('');
    updateMutation.mutate({ venueId, imageUrl: null });
  }

  return (
    <div>
      <SecLabel>Venue Photo</SecLabel>
      <SECard className="p-4 sm:p-5">
        <div className="mb-3 flex items-center gap-2">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-se-fresh-soft">
            <MapPin className="size-4 text-se-fresh-deep" />
          </div>
          <div className="min-w-0">
            <p className={cn(SE_H, 'truncate text-sm text-se-ink')}>{venueName}</p>
            <p className="text-xs text-se-ink3">Shows on the public page. Landscape images work best.</p>
          </div>
        </div>
        <div
          className={cn(
            'group relative flex cursor-pointer items-center justify-center overflow-hidden rounded-lg border-2 border-dashed transition-all duration-200',
            imageUrl ? 'h-36 border-transparent' : 'h-28',
            dragOver
              ? 'border-primary bg-primary/5 scale-[1.01]'
              : !imageUrl && 'border-muted-foreground/20 bg-muted/20 hover:border-primary/40 hover:bg-muted/40'
          )}
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file) handleUpload(file);
          }}
        >
          {uploading ? (
            <div className="flex flex-col items-center gap-2">
              <Loader2 className="size-6 animate-spin text-primary" />
              <span className="text-xs font-medium text-muted-foreground">Uploading...</span>
            </div>
          ) : imageUrl ? (
            <>
              <img src={imageUrl} alt={`${venueName} photo`} className="size-full object-cover" />
              <div className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 transition-opacity group-hover:opacity-100">
                <Camera className="size-6 text-white" />
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center gap-1.5 px-3 text-center">
              <div className="rounded-full bg-muted p-2.5">
                <ImageIcon className="size-5 text-muted-foreground" />
              </div>
              <span className="text-xs font-medium text-muted-foreground">
                {dragOver ? 'Drop here' : 'Click or drag to upload venue photo'}
              </span>
            </div>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleUpload(file);
            e.target.value = '';
          }}
        />
        {imageUrl && (
          <div className="mt-2 flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={(e) => { e.stopPropagation(); fileRef.current?.click(); }}
              disabled={uploading}
            >
              <Upload className="size-3.5" />
              Replace
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={handleRemove}
              disabled={uploading}
            >
              <X className="size-3.5" />
              Remove
            </Button>
          </div>
        )}
      </SECard>
    </div>
  );
}

// ── Edit Show Details Dialog ──────────────────────────────

/**
 * Mandy's hard rule (2026-08-04): entries — and postal entries — must close
 * at least two weeks before the show. Shared by the start-date onChange
 * handler below for both the entry-close and postal-close fields: if moving
 * the start date puts `closeDate` inside the floor, auto-adjust it to the
 * latest date the floor still allows, rather than let the secretary save an
 * invalid gap and hit the error on Save instead.
 */
function adjustCloseDateForFloor(
  closeDate: string,
  setCloseDate: (value: string) => void,
  newStartDate: string,
  field: CloseDateField,
) {
  if (!newStartDate) return;
  const check = checkCloseInput(closeDate, newStartDate, field);
  if (check.ok || check.reason !== 'too-late') return;
  const adjusted = latestPermissibleCloseDate(newStartDate);
  setCloseDate(closeInputForPickedDate(format(adjusted, 'yyyy-MM-dd')));
  toast.info(entryCloseAdjustedMessage(field, adjusted));
}

function EditShowDetailsDialog({
  show,
  showId,
}: {
  show: {
    name: string;
    showType: string;
    showScope: string;
    showRuleset: string | null;
    classSexArrangement: string | null;
    secretaryEmail: string | null;
    secretaryName: string | null;
    secretaryAddress: string | null;
    secretaryPhone: string | null;
    showOpenTime: string | null;
    startTime: string | null;
    onCallVet: string | null;
    startDate: string;
    endDate: string;
    entryCloseDate: Date | string | null;
    postalCloseDate: Date | string | null;
    organisationId: string;
    venueId: string | null;
    kcLicenceNo: string | null;
    description: string | null;
    bannerImageUrl: string | null;
    bannerImageStorageKey: string | null;
    firstEntryFee: number | null;
    firstEntryFeeCc: number | null;
    firstEntryFeeVariety: number | null;
    subsequentEntryFee: number | null;
    nfcEntryFee: number | null;
    juniorHandlerFee: number | null;
    multiDogThreshold: number | null;
    multiDogPackagePence: number | null;
    lateEntrySurchargePence: number | null;
    lateEntrySurchargeFrom: Date | string | null;
    regionalFeeConfig: RegionalFeeConfig | null;
  };
  showId: string;
}) {
  const [open, setOpen] = useState(false);
  const isWusv = show.showRuleset === 'wusv';
  // Embedded RegionalFeesEditor reports its config here so the dialog's single
  // Save persists fees alongside everything else (no two-save-button trap).
  const [regionalPayload, setRegionalPayload] = useState<RegionalFeePayload | null>(null);
  const [name, setName] = useState(show.name);
  const [showType, setShowType] = useState(show.showType);
  const [showScope, setShowScope] = useState(show.showScope);
  const [classSexArrangement, setClassSexArrangement] = useState(show.classSexArrangement ?? '');
  const [secretaryEmail, setSecretaryEmail] = useState(show.secretaryEmail ?? '');
  const [secretaryName, setSecretaryName] = useState(show.secretaryName ?? '');
  const [secretaryAddress, setSecretaryAddress] = useState(show.secretaryAddress ?? '');
  const [secretaryPhone, setSecretaryPhone] = useState(show.secretaryPhone ?? '');
  const [showOpenTime, setShowOpenTime] = useState(show.showOpenTime ?? '');
  const [onCallVet, setOnCallVet] = useState(show.onCallVet ?? '');
  const [startDate, setStartDate] = useState(show.startDate);
  const [endDate, setEndDate] = useState(show.endDate);
  // Close date/time boxes hold UK wall-clock 'YYYY-MM-DDTHH:mm' — never the
  // UTC clock (2026-09-22: that moved every BST close an hour earlier per Save).
  const [entryCloseDate, setEntryCloseDate] = useState(
    show.entryCloseDate ? toLondonDateTimeInput(show.entryCloseDate) : ''
  );
  const [postalCloseDate, setPostalCloseDate] = useState(
    show.postalCloseDate ? toLondonDateTimeInput(show.postalCloseDate) : ''
  );
  const [venueId, setVenueId] = useState<string | null>(show.venueId);
  const [kcLicenceNo, setKcLicenceNo] = useState(show.kcLicenceNo ?? '');
  const [description, setDescription] = useState(show.description ?? '');
  const [bannerImageUrl, setBannerImageUrl] = useState(show.bannerImageUrl ?? '');
  const [bannerUploading, setBannerUploading] = useState(false);
  const [bannerDragOver, setBannerDragOver] = useState(false);
  const bannerFileRef = useRef<HTMLInputElement>(null);
  const [firstEntryFee, setFirstEntryFee] = useState(show.firstEntryFee != null ? (show.firstEntryFee / 100).toFixed(2) : '');
  // First-entry fee bands (group / general shows) — hidden on single-breed.
  const [firstEntryFeeCc, setFirstEntryFeeCc] = useState(penceToPoundsInput(show.firstEntryFeeCc));
  const [firstEntryFeeVariety, setFirstEntryFeeVariety] = useState(penceToPoundsInput(show.firstEntryFeeVariety));
  // Late online entry surcharge (group / general shows) — hidden on single-breed.
  const [lateEntry, setLateEntry] = useState(lateEntrySurchargeFormFromShow(show));
  const bandBoxes = useFirstEntryBandBoxes(showId, show);
  const [subsequentEntryFee, setSubsequentEntryFee] = useState(show.subsequentEntryFee != null ? (show.subsequentEntryFee / 100).toFixed(2) : '');
  const [nfcEntryFee, setNfcEntryFee] = useState(show.nfcEntryFee != null ? (show.nfcEntryFee / 100).toFixed(2) : '');
  const [juniorHandlerFee, setJuniorHandlerFee] = useState(show.juniorHandlerFee != null ? (show.juniorHandlerFee / 100).toFixed(2) : '');
  const [multiDog, setMultiDog] = useState({
    threshold: show.multiDogThreshold != null ? String(show.multiDogThreshold) : '',
    packagePence: show.multiDogPackagePence != null ? (show.multiDogPackagePence / 100).toFixed(2) : '',
  });
  const [startTime, setStartTime] = useState(show.startTime ?? '');

  const handleBannerUpload = useCallback(async (file: File) => {
    setBannerUploading(true);
    try {
      const publicUrl = await uploadImage(file);
      setBannerImageUrl(publicUrl);
      toast.success('Banner image uploaded');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to upload image');
    } finally {
      setBannerUploading(false);
    }
  }, []);

  const utils = trpc.useUtils();
  const updateMutation = trpc.shows.update.useMutation({
    onSuccess: () => {
      utils.shows.getById.invalidate({ id: showId });
      toast.success('Show details updated');
      setOpen(false);
    },
    onError: (err) => toast.error(err.message ?? 'Failed to update show'),
  });

  function handleSave() {
    // Mandy's hard rule (2026-08-04): entries — and postal entries — must
    // close at least two weeks before the show. Same helper + message the
    // server uses, so this can never drift from what the server accepts.
    // checkCloseInput also hands back the exact instant to send, so the
    // value checked is the value saved.
    const entryClose = checkCloseInput(entryCloseDate, startDate, 'entry close date');
    if (!entryClose.ok) {
      toast.error(entryClose.message);
      return;
    }
    const postalClose = checkCloseInput(postalCloseDate, startDate, 'postal close date');
    if (!postalClose.ok) {
      toast.error(postalClose.message);
      return;
    }
    const lateEntrySave = lateEntrySurchargeToSave(lateEntry);
    if (!isWusv && !lateEntrySave.ok) {
      toast.error(lateEntrySave.message);
      return;
    }
    updateMutation.mutate({
      id: showId,
      name,
      showType: showType as 'companion' | 'primary' | 'limited' | 'open' | 'premier_open' | 'championship',
      showScope: showScope as ShowScope,
      classSexArrangement: (classSexArrangement as 'separate_sex' | 'combined_sex') || null,
      secretaryEmail: secretaryEmail || null,
      secretaryName: secretaryName || null,
      secretaryAddress: secretaryAddress || null,
      secretaryPhone: secretaryPhone || null,
      showOpenTime: showOpenTime || null,
      onCallVet: onCallVet || null,
      startDate,
      endDate,
      entryCloseDate: entryClose.instant,
      postalCloseDate: postalClose.instant,
      venueId,
      kcLicenceNo: kcLicenceNo || null,
      description: description || null,
      bannerImageUrl: bannerImageUrl || null,
      // Regional (SV/WUSV) shows price via regionalFeeConfig (reported up by the
      // embedded RegionalFeesEditor); their RKC fee fields are left untouched
      // (undefined) so the single Save never clobbers the regional config.
      firstEntryFee: isWusv ? undefined : firstEntryFee ? poundsToPence(Number(firstEntryFee)) : null,
      firstEntryFeeCc: isWusv ? undefined : poundsInputToPence(firstEntryFeeCc),
      firstEntryFeeVariety: isWusv ? undefined : poundsInputToPence(firstEntryFeeVariety),
      subsequentEntryFee: isWusv ? undefined : subsequentEntryFee ? poundsToPence(Number(subsequentEntryFee)) : null,
      nfcEntryFee: isWusv ? undefined : nfcEntryFee ? poundsToPence(Number(nfcEntryFee)) : null,
      juniorHandlerFee: isWusv
        ? regionalPayload?.juniorHandlerFeePence ?? undefined
        : juniorHandlerFee ? poundsToPence(Number(juniorHandlerFee)) : null,
      regionalFeeConfig: isWusv ? regionalPayload?.config ?? undefined : undefined,
      multiDogThreshold: isWusv ? undefined : multiDog.threshold ? Number(multiDog.threshold) : null,
      multiDogPackagePence: isWusv ? undefined : multiDog.packagePence ? poundsToPence(Number(multiDog.packagePence)) : null,
      lateEntrySurchargePence: isWusv || !lateEntrySave.ok ? undefined : lateEntrySave.lateEntrySurchargePence,
      lateEntrySurchargeFrom: isWusv || !lateEntrySave.ok ? undefined : lateEntrySave.lateEntrySurchargeFrom,
      startTime: startTime || null,
    });
  }

  // Sync form state from server data when dialog opens
  useEffect(() => {
    if (!open) return;
    setName(show.name);
    setShowType(show.showType);
    setShowScope(show.showScope);
    setStartDate(show.startDate);
    setEndDate(show.endDate);
    setEntryCloseDate(show.entryCloseDate ? toLondonDateTimeInput(show.entryCloseDate) : '');
    setPostalCloseDate(show.postalCloseDate ? toLondonDateTimeInput(show.postalCloseDate) : '');
    setVenueId(show.venueId);
    setKcLicenceNo(show.kcLicenceNo ?? '');
    setDescription(show.description ?? '');
    setClassSexArrangement(show.classSexArrangement ?? '');
    setSecretaryEmail(show.secretaryEmail ?? '');
    setSecretaryName(show.secretaryName ?? '');
    setSecretaryAddress(show.secretaryAddress ?? '');
    setSecretaryPhone(show.secretaryPhone ?? '');
    setShowOpenTime(show.showOpenTime ?? '');
    setOnCallVet(show.onCallVet ?? '');
    setBannerImageUrl(show.bannerImageUrl ?? '');
    setFirstEntryFee(show.firstEntryFee != null ? (show.firstEntryFee / 100).toFixed(2) : '');
    setFirstEntryFeeCc(penceToPoundsInput(show.firstEntryFeeCc));
    setFirstEntryFeeVariety(penceToPoundsInput(show.firstEntryFeeVariety));
    setLateEntry(lateEntrySurchargeFormFromShow(show));
    setSubsequentEntryFee(show.subsequentEntryFee != null ? (show.subsequentEntryFee / 100).toFixed(2) : '');
    setNfcEntryFee(show.nfcEntryFee != null ? (show.nfcEntryFee / 100).toFixed(2) : '');
    setJuniorHandlerFee(show.juniorHandlerFee != null ? (show.juniorHandlerFee / 100).toFixed(2) : '');
    setStartTime(show.startTime ?? '');
  }, [open]); // reads current `show` via closure when dialog opens

  return (
    <>
      <Button variant="outline" size="sm" className="min-h-[2.75rem]" onClick={() => setOpen(true)}>
        <Edit3 className="size-4" />
        Edit
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Edit Show Details</DialogTitle>
            <DialogDescription>
              Update the basic details for this show.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            {/* Banner image upload */}
            <div className="space-y-1.5">
              <Label>Banner Image</Label>
              <p className="text-xs text-muted-foreground">
                Appears as the hero background on your show page. Use a wide landscape photo (1200&times;400px or larger).
              </p>
              <div
                className={cn(
                  'group relative flex cursor-pointer items-center justify-center overflow-hidden rounded-lg border-2 border-dashed transition-all duration-200',
                  bannerImageUrl ? 'h-32 border-transparent' : 'h-28',
                  bannerDragOver
                    ? 'border-primary bg-primary/5 scale-[1.01]'
                    : !bannerImageUrl && 'border-muted-foreground/20 bg-muted/20 hover:border-primary/40 hover:bg-muted/40'
                )}
                onClick={() => bannerFileRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setBannerDragOver(true); }}
                onDragLeave={() => setBannerDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setBannerDragOver(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) handleBannerUpload(file);
                }}
              >
                {bannerUploading ? (
                  <div className="flex flex-col items-center gap-2">
                    <Loader2 className="size-6 animate-spin text-primary" />
                    <span className="text-xs font-medium text-muted-foreground">Uploading...</span>
                  </div>
                ) : bannerImageUrl ? (
                  <>
                    <img src={bannerImageUrl} alt="Banner preview" className="size-full object-cover" />
                    <div className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 transition-opacity group-hover:opacity-100">
                      <Camera className="size-6 text-white" />
                    </div>
                  </>
                ) : (
                  <div className="flex flex-col items-center gap-1.5 px-3 text-center">
                    <div className="rounded-full bg-muted p-2.5">
                      <ImageIcon className="size-5 text-muted-foreground" />
                    </div>
                    <span className="text-xs font-medium text-muted-foreground">
                      {bannerDragOver ? 'Drop here' : 'Click or drag to upload banner'}
                    </span>
                  </div>
                )}
              </div>
              <input
                ref={bannerFileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleBannerUpload(file);
                  e.target.value = '';
                }}
              />
              {bannerImageUrl && (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={(e) => { e.stopPropagation(); bannerFileRef.current?.click(); }}
                    disabled={bannerUploading}
                  >
                    <Upload className="size-3.5" />
                    Replace
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-destructive hover:text-destructive"
                    onClick={(e) => { e.stopPropagation(); setBannerImageUrl(''); }}
                    disabled={bannerUploading}
                  >
                    <X className="size-3.5" />
                    Remove
                  </Button>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-name">Show Name</Label>
              <Input
                id="edit-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            {isWusv ? (
              <>
                <div className="rounded-lg border border-se-honey-line bg-se-honey-soft p-3 text-sm">
                  <p className="font-medium text-se-honey-ink">Show Format: Regional</p>
                  <p className="mt-1 text-xs text-se-honey-ink/80">
                    WUSV / SV ruleset — single breed (German Shepherd Dog), separate Dog &amp; Bitch classes,
                    coat type split. These are fixed for Regional shows and aren&apos;t editable here.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-secretary-email">Secretary Contact Email</Label>
                  <Input
                    id="edit-secretary-email"
                    type="email"
                    value={secretaryEmail}
                    onChange={(e) => setSecretaryEmail(e.target.value)}
                    placeholder="e.g. secretary@club.co.uk"
                  />
                </div>
              </>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Show Type</Label>
                    <Select value={showType} onValueChange={setShowType}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="companion">Companion</SelectItem>
                        <SelectItem value="primary">Primary</SelectItem>
                        <SelectItem value="limited">Limited</SelectItem>
                        <SelectItem value="open">Open</SelectItem>
                        <SelectItem value="premier_open">Premier Open</SelectItem>
                        <SelectItem value="championship">Championship</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Show Scope</Label>
                    <Select value={showScope} onValueChange={setShowScope}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(['single_breed', 'sub_group', 'group', 'general'] as const).map((scope) => (
                          <SelectItem key={scope} value={scope}>{SHOW_SCOPE_LABELS[scope]}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Class Structure</Label>
                    <Select value={classSexArrangement} onValueChange={setClassSexArrangement}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select class structure" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="separate_sex">Separate Dog & Bitch</SelectItem>
                        <SelectItem value="combined_sex">Combined Dog & Bitch</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-secretary-email">Secretary Contact Email</Label>
                    <Input
                      id="edit-secretary-email"
                      type="email"
                      value={secretaryEmail}
                      onChange={(e) => setSecretaryEmail(e.target.value)}
                      placeholder="e.g. secretary@club.co.uk"
                    />
                  </div>
                </div>
              </>
            )}

            {/* Secretary & Schedule Details */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="edit-secretary-name">Secretary Name</Label>
                <Input
                  id="edit-secretary-name"
                  value={secretaryName}
                  onChange={(e) => setSecretaryName(e.target.value)}
                  placeholder="e.g. Amanda Smith"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-secretary-phone">Secretary Phone</Label>
                <Input
                  id="edit-secretary-phone"
                  type="tel"
                  value={secretaryPhone}
                  onChange={(e) => setSecretaryPhone(e.target.value)}
                  placeholder="e.g. 07700 900000"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-secretary-address">Secretary Address</Label>
              <Input
                id="edit-secretary-address"
                value={secretaryAddress}
                onChange={(e) => setSecretaryAddress(e.target.value)}
                placeholder="House/flat, street, town, postcode"
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="edit-show-open-time">Show Opens At</Label>
                <Input
                  id="edit-show-open-time"
                  type="time"
                  value={showOpenTime}
                  onChange={(e) => setShowOpenTime(e.target.value)}
                  placeholder="e.g. 09:00"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-judging-commences">Judging Commences</Label>
                <Input
                  id="edit-judging-commences"
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  placeholder="e.g. 10:00"
                />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="edit-on-call-vet">On-Call Vet</Label>
                <Input
                  id="edit-on-call-vet"
                  value={onCallVet}
                  onChange={(e) => setOnCallVet(e.target.value)}
                  placeholder="Vet name & contact"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="edit-start">Start Date</Label>
                <Input
                  id="edit-start"
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    const newStartDate = e.target.value;
                    setStartDate(newStartDate);
                    adjustCloseDateForFloor(entryCloseDate, setEntryCloseDate, newStartDate, 'entry close date');
                    adjustCloseDateForFloor(postalCloseDate, setPostalCloseDate, newStartDate, 'postal close date');
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-end">End Date</Label>
                <Input
                  id="edit-end"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </div>
            </div>
            {/* Separate date + time inputs (Mandy 2026-07-23): closes default
                to 11:59pm on the chosen date. A combined datetime-local can't
                deliver that on iOS — the wheel starts at an arbitrary time. */}
            {startDate && <EntryCloseHint startDate={startDate} />}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="edit-entry-close">Entry Close Date</Label>
                <div className="flex gap-2">
                  <Input
                    id="edit-entry-close"
                    type="date"
                    className="flex-1"
                    value={closeInputDate(entryCloseDate)}
                    max={startDate ? latestPermissibleCloseDateInputValue(startDate) : undefined}
                    onChange={(e) => {
                      // A picked date closes at 23:59 UK time (founder rule).
                      const newClose = e.target.value ? closeInputForPickedDate(e.target.value) : '';
                      const check = checkCloseInput(newClose, startDate, 'entry close date');
                      if (!check.ok) {
                        // Still being typed (e.g. a 5-digit year): wait quietly.
                        if (check.reason === 'too-late') toast.error(check.message);
                        return;
                      }
                      setEntryCloseDate(newClose);
                    }}
                  />
                  <Input
                    aria-label="Closing time"
                    type="time"
                    className="w-28"
                    value={closeInputTime(entryCloseDate)}
                    disabled={!entryCloseDate}
                    onChange={(e) =>
                      entryCloseDate &&
                      setEntryCloseDate(closeInputForPickedDate(closeInputDate(entryCloseDate), e.target.value))
                    }
                  />
                </div>
                <CloseDateRuleHint field="entry close date" startDate={startDate} showRuleset={show.showRuleset} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-postal-close">Postal Close Date</Label>
                <div className="flex gap-2">
                  <Input
                    id="edit-postal-close"
                    type="date"
                    className="flex-1"
                    value={closeInputDate(postalCloseDate)}
                    max={startDate ? latestPermissibleCloseDateInputValue(startDate) : undefined}
                    onChange={(e) => {
                      // A picked date closes at 23:59 UK time (founder rule).
                      const newClose = e.target.value ? closeInputForPickedDate(e.target.value) : '';
                      const check = checkCloseInput(newClose, startDate, 'postal close date');
                      if (!check.ok) {
                        // Still being typed (e.g. a 5-digit year): wait quietly.
                        if (check.reason === 'too-late') toast.error(check.message);
                        return;
                      }
                      setPostalCloseDate(newClose);
                    }}
                  />
                  <Input
                    aria-label="Postal closing time"
                    type="time"
                    className="w-28"
                    value={closeInputTime(postalCloseDate)}
                    disabled={!postalCloseDate}
                    onChange={(e) =>
                      postalCloseDate &&
                      setPostalCloseDate(closeInputForPickedDate(closeInputDate(postalCloseDate), e.target.value))
                    }
                  />
                </div>
                <CloseDateRuleHint field="postal close date" startDate={startDate} showRuleset={show.showRuleset} />
              </div>
            </div>
            {isWusv ? (
              <RegionalFeesEditor
                showId={showId}
                config={show.regionalFeeConfig}
                juniorHandlerFeePence={show.juniorHandlerFee}
                onChange={setRegionalPayload}
              />
            ) : (
              <>
            {/* Entry Fees */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="edit-first-fee">First Entry Fee</Label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">£</span>
                  <Input
                    id="edit-first-fee"
                    type="number"
                    min="0"
                    step="0.01"
                    className="pl-7"
                    value={firstEntryFee}
                    onChange={(e) => setFirstEntryFee(e.target.value)}
                    placeholder="0.00"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-subsequent-fee">Subsequent Fee</Label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">£</span>
                  <Input
                    id="edit-subsequent-fee"
                    type="number"
                    min="0"
                    step="0.01"
                    className="pl-7"
                    value={subsequentEntryFee}
                    onChange={(e) => setSubsequentEntryFee(e.target.value)}
                    placeholder="0.00"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-nfc-fee">NFC Fee</Label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">£</span>
                  <Input
                    id="edit-nfc-fee"
                    type="number"
                    min="0"
                    step="0.01"
                    className="pl-7"
                    value={nfcEntryFee}
                    onChange={(e) => setNfcEntryFee(e.target.value)}
                    placeholder="0.00"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-jh-fee">Junior Handler Fee</Label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">£</span>
                  <Input
                    id="edit-jh-fee"
                    type="number"
                    min="0"
                    step="0.01"
                    className="pl-7"
                    value={juniorHandlerFee}
                    onChange={(e) => setJuniorHandlerFee(e.target.value)}
                    placeholder="0.00"
                  />
                </div>
              </div>
            </div>

            <FirstEntryFeeBands
              idPrefix="edit-band"
              boxes={bandBoxes}
              cc={firstEntryFeeCc}
              variety={firstEntryFeeVariety}
              onCcChange={setFirstEntryFeeCc}
              onVarietyChange={setFirstEntryFeeVariety}
              ccHelp={bandBlankHelp('cc', { firstEntryFee: poundsInputToPence(firstEntryFee) })}
              varietyHelp={bandBlankHelp('variety', { firstEntryFee: poundsInputToPence(firstEntryFee) })}
            />

            <DiscountsSection
              showId={showId}
              multiDog={multiDog}
              onMultiDogChange={setMultiDog}
              bandBoxes={bandBoxes}
              bandShow={{
                firstEntryFee: poundsInputToPence(firstEntryFee),
                firstEntryFeeCc: poundsInputToPence(firstEntryFeeCc),
                firstEntryFeeVariety: poundsInputToPence(firstEntryFeeVariety),
              }}
            />

            <LateEntrySurchargeSettings show={{ ...show, showScope }} firstEntryFeePence={poundsInputToPence(firstEntryFee)} value={lateEntry} onChange={setLateEntry} />
              </>
            )}

            {/* Venue — editable here as well as in the setup wizard, so a
                show whose venue changes after entries open can be fixed
                without support (Mandy, 28 Oct 2026). */}
            <div className="space-y-1.5">
              <Label htmlFor="edit-venue-select">Venue</Label>
              <VenuePicker
                organisationId={show.organisationId}
                value={venueId}
                onChange={setVenueId}
                idPrefix="edit-venue"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-kc">RKC Licence Number</Label>
              <Input
                id="edit-kc"
                value={kcLicenceNo}
                onChange={(e) => setKcLicenceNo(e.target.value)}
                placeholder="e.g. 12345"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-description">Description</Label>
              <textarea
                id="edit-description"
                className="flex min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional description for exhibitors..."
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleSave}
              disabled={!name.trim() || !startDate || !endDate || updateMutation.isPending}
            >
              {updateMutation.isPending && <Loader2 className="size-4 animate-spin" />}
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ── Delete Show ─────────────────────────────────────────────

function DeleteShowSection({ showId, showName }: { showId: string; showName: string }) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const deleteMutation = trpc.secretary.deleteShow.useMutation({
    onSuccess: () => {
      toast.success('Show deleted');
      window.location.href = '/secretary';
    },
    onError: (err) => toast.error(err.message),
  });

  return (
    <>
    <div>
      <SecLabel>Danger Zone</SecLabel>
      <SECard className="border-destructive/30 bg-destructive/5 p-4 sm:p-5">
        <p className={cn(SE_H, 'text-sm text-destructive')}>Delete this show</p>
        <p className="mt-1 text-xs text-se-ink3">
          Permanently delete this show and all associated classes. This action cannot be undone.
        </p>
        <Button
          variant="destructive"
          className="mt-3 min-h-[2.75rem]"
          onClick={() => setConfirmOpen(true)}
          disabled={deleteMutation.isPending}
        >
          {deleteMutation.isPending && (
            <Loader2 className="size-4 animate-spin" />
          )}
          <Trash2 className="size-4" />
          Delete Show
        </Button>
      </SECard>
    </div>

    <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete &ldquo;{showName}&rdquo;?</AlertDialogTitle>
          <AlertDialogDescription>
            This will permanently delete the show and all its classes. This action cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => deleteMutation.mutate({ showId })}>
            Delete Show
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
}

