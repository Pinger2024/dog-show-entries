'use client';

import { useState, useRef, useCallback, useMemo } from 'react';
import { useShowId } from '../_lib/show-context';
import Link from 'next/link';
import {
  Trophy,
  Award,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardEdit,
  Clock,
  ExternalLink,
  Globe,
  Loader2,
  Lock,
  Ruler,
  Unlock,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import { uploadImage } from '@/lib/upload';
import { cn } from '@/lib/utils';
import {
  getPlacementLabel,
  placementColors,
  achievementLabels,
  type AchievementType,
} from '@/lib/placements';
import { svCoatDisplayName } from '@/lib/class-labels';
import { computeSvClassRatings, isSvDisqualified } from '@/lib/sv-grading';
import { RESULTS_PUBLICATION_LABEL, RESULTS_LIVE_NOTE } from '@/lib/results-publication';
import { SE_H } from '@/components/show-experience/tokens';
import { resolveTopAwards, buildPlacementIndex, eligibleCandidates, isPuppyOnShowDate, awardFilter, inAwardGroup } from '@/lib/top-awards';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ClassAbsentees } from '@/components/shows/class-absentees';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { isShowLive } from '@/lib/show-status';

// ── Achievement award groupings ──────────────────────────

const SHOW_LEVEL_AWARDS: { type: AchievementType; label: string }[] = [
  { type: 'best_in_show', label: 'Best in Show' },
  { type: 'reserve_best_in_show', label: 'Reserve Best in Show' },
  { type: 'best_puppy_in_show', label: 'Best Puppy in Show' },
  // New 2026 — RKC F(1).27 Best Veteran in Show progression
  { type: 'best_veteran_in_show', label: 'Best Veteran in Show' },
  { type: 'reserve_best_veteran_in_show', label: 'Reserve Best Veteran in Show' },
  { type: 'best_long_coat_in_show', label: 'Best Long Coat in Show' },
];

const BREED_LEVEL_AWARDS: { type: AchievementType; label: string }[] = [
  { type: 'best_of_breed', label: 'Best of Breed' },
  { type: 'best_puppy_in_breed', label: 'Best Puppy in Breed' },
  { type: 'best_veteran_in_breed', label: 'Best Veteran in Breed' },
];

const CHAMPIONSHIP_AWARDS: { type: AchievementType; label: string }[] = [
  { type: 'dog_cc', label: 'Dog CC' },
  { type: 'reserve_dog_cc', label: 'Reserve Dog CC' },
  { type: 'best_puppy_dog', label: 'Best Puppy Dog' },
  { type: 'best_long_coat_dog', label: 'Best Long Coat Dog' },
  { type: 'bitch_cc', label: 'Bitch CC' },
  { type: 'reserve_bitch_cc', label: 'Reserve Bitch CC' },
  { type: 'best_puppy_bitch', label: 'Best Puppy Bitch' },
  { type: 'best_long_coat_bitch', label: 'Best Long Coat Bitch' },
];

/**
 * Show-level awards cascade from breed-level awards:
 * - Best in Show → Dog CC + Bitch CC winners
 * - Reserve Best in Show → Dog CC + Reserve Dog CC + Bitch CC + Reserve Bitch CC
 * - Best Puppy in Show → Best Puppy Dog + Best Puppy Bitch
 * - Best Long Coat in Show → Best Long Coat Dog + Best Long Coat Bitch
 */
function getShowAwardCandidateIds(
  type: AchievementType,
  achievements: { type: string; dogId: string | null }[],
): string[] {
  const sourceTypes: Record<string, string[]> = {
    best_in_show: ['dog_cc', 'bitch_cc', 'best_of_breed'],
    reserve_best_in_show: ['dog_cc', 'reserve_dog_cc', 'bitch_cc', 'reserve_bitch_cc', 'best_of_breed'],
    best_puppy_in_show: ['best_puppy_dog', 'best_puppy_bitch', 'best_puppy_in_breed'],
    best_long_coat_in_show: ['best_long_coat_dog', 'best_long_coat_bitch'],
  };
  const sources = sourceTypes[type];
  if (!sources) return [];
  return achievements
    .filter((a) => sources.includes(a.type) && a.dogId)
    .map((a) => a.dogId!);
}

// ── Sub-components ────────────────────────────────────────

function WinnerPhotoButton({
  entryClassId,
  currentPhotoUrl,
  dogName,
  showId,
}: {
  entryClassId: string;
  currentPhotoUrl: string | null;
  dogName: string;
  showId: string;
}) {
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();

  const updatePhoto = trpc.steward.updateWinnerPhoto.useMutation({
    onSuccess: () => {
      utils.steward.getLiveResults.invalidate({ showId });
      toast.success('Winner photo updated');
    },
    onError: (err) => toast.error(err.message),
  });

  const handleUpload = useCallback(async (file: File) => {
    setUploading(true);
    try {
      const publicUrl = await uploadImage(file);
      updatePhoto.mutate({
        entryClassId,
        winnerPhotoUrl: publicUrl,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to upload photo');
    } finally {
      setUploading(false);
    }
  }, [entryClassId, updatePhoto]);

  return (
    <>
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
      {currentPhotoUrl ? (
        <div className="mt-1.5 flex items-center gap-2">
          <img src={currentPhotoUrl} alt={dogName} className="size-10 rounded-full object-cover ring-1 ring-border/40" />
          <button
            onClick={() => fileRef.current?.click()}
            className="text-xs text-primary hover:underline min-h-[2rem] px-2"
            disabled={uploading}
          >
            {uploading ? 'Uploading...' : 'Replace'}
          </button>
        </div>
      ) : (
        <button
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          title={`Add winner photo for ${dogName}`}
          className="flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-primary min-h-[2.75rem]"
        >
          {uploading ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Camera className="size-4" />
          )}
          <span className="hidden sm:inline">Add Photo</span>
        </button>
      )}
    </>
  );
}

function ClassPublishButton({
  showId,
  showClassId,
  results,
}: {
  showId: string;
  showClassId: string;
  results: { entryClassId: string; placement: number | null }[];
}) {
  const utils = trpc.useUtils();
  // Publishing a class puts it on the public page, which changes the show's
  // publication state ('none' → 'live', lib/results-publication.ts).
  const publishMut = trpc.secretary.publishClassResults.useMutation({
    onSuccess: () => {
      utils.steward.getLiveResults.invalidate();
      utils.secretary.getResultsPublicationStatus.invalidate({ showId });
      utils.shows.getById.invalidate({ id: showId });
      toast.success('Class results published');
    },
    onError: (err) => toast.error(err.message),
  });
  const unpublishMut = trpc.secretary.unpublishClassResults.useMutation({
    onSuccess: () => {
      utils.steward.getLiveResults.invalidate();
      utils.secretary.getResultsPublicationStatus.invalidate({ showId });
      utils.shows.getById.invalidate({ id: showId });
      toast.success('Class results unpublished');
    },
    onError: (err) => toast.error(err.message),
  });

  const isPending = publishMut.isPending || unpublishMut.isPending;

  return (
    <Button
      variant="outline"
      size="sm"
      className="ml-auto h-7 gap-1 px-2 text-xs"
      disabled={isPending}
      onClick={() => {
        publishMut.mutate({ showId, showClassId });
      }}
    >
      {isPending ? (
        <Loader2 className="size-3 animate-spin" />
      ) : (
        <Globe className="size-3" />
      )}
      Publish
    </Button>
  );
}

// ── Best Awards Section ───────────────────────────────────

function BestAwardsSection({
  showId,
  showDate,
  showType,
  showRuleset,
  customAwards,
  confirmedDogs,
  existingAchievements,
  classResults,
}: {
  showId: string;
  showDate: string;
  showType: string;
  showRuleset?: string | null;
  customAwards?: string[];
  classResults?: { breedName: string; classes: { className: string; sex: string | null; results: { dogId: string | null; placement: number | null; dogDateOfBirth?: string | null }[] }[] }[];
  confirmedDogs: {
    dogId: string;
    registeredName: string;
    sex: string | null;
    breedName: string | null;
    catalogueNumber: string | null;
  }[];
  existingAchievements: {
    id: string;
    dogId: string;
    type: string;
    createdAt?: Date | string;
    dog?: {
      id: string;
      registeredName: string;
      sex: string | null;
      breed?: { name: string } | null;
    } | null;
  }[];
}) {
  const [expanded, setExpanded] = useState(true);
  const utils = trpc.useUtils();
  const isChampionship = showType === 'championship';

  // Derive puppy class winner dogIds from live results for filtering. (The
  // veteran band is not derived here — it comes from buildPlacementIndex.)
  // Prefers AGE on the show's start date when a result's DOB is known — the
  // RKC puppy band ("six and not exceeding twelve calendar months", see
  // isPuppyOnShowDate) is authoritative regardless of which class the dog
  // actually ran in (Scotland 30 Aug 2026: a 12-month-old winner ran "Junior
  // Bitch", not anything named "Puppy"). DOB missing falls back to the
  // previous class-name inference — never silently widening who counts.
  const puppyClassWinnerIds = useMemo(() => {
    if (!classResults) return new Set<string>();
    const ids = new Set<string>();
    for (const group of classResults) {
      for (const cls of group.classes) {
        const name = cls.className.toLowerCase();
        const isPuppyClassName = (name.includes('puppy') || name.includes('minor')) && !name.includes('post');
        for (const r of cls.results) {
          if (!r.dogId) continue;
          const isPuppy = r.dogDateOfBirth != null
            ? isPuppyOnShowDate(r.dogDateOfBirth, showDate)
            : isPuppyClassName;
          if (isPuppy) ids.add(r.dogId);
        }
      }
    }
    return ids;
  }, [classResults, showDate]);

  const recordMut = trpc.secretary.recordAchievement.useMutation({
    onSuccess: () => {
      utils.secretary.getShowAchievements.invalidate({ showId });
      utils.steward.getPublicShowAchievements.invalidate({ showId });
      utils.steward.getLiveResults.invalidate({ showId });
      toast.success('Award recorded');
    },
    onError: (err) => toast.error(err.message),
  });

  const removeMut = trpc.secretary.removeAchievement.useMutation({
    onSuccess: () => {
      utils.secretary.getShowAchievements.invalidate({ showId });
      utils.steward.getPublicShowAchievements.invalidate({ showId });
      utils.steward.getLiveResults.invalidate({ showId });
      toast.success('Award removed');
    },
    onError: (err) => toast.error(err.message),
  });

  // Group dogs by breed for breed-level awards
  const breedNames = [...new Set(confirmedDogs.map((d) => d.breedName).filter(Boolean))] as string[];
  breedNames.sort((a, b) => a.localeCompare(b));

  // An award has one holder in its scope — the server's recordTopAward
  // replaces the previous one. Rows saved before that fix can still hold the
  // same award twice, so show the most recently recorded (her latest choice)
  // and let "None" clear every one of them, not just whichever came first.
  function holdersOf(rows: typeof existingAchievements, type: string) {
    return rows
      .filter((a) => a.type === type)
      .sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime());
  }

  function getExisting(type: string) {
    return holdersOf(existingAchievements, type)[0];
  }

  /** `scopeRows` — the rows this picker row covers: the whole show, or one
   *  breed's rows for a per-breed award on a multi-breed show (so "None" on
   *  breed Y's Best of Breed can never remove breed X's). */
  function handleAwardChange(type: AchievementType, dogId: string, scopeRows = existingAchievements) {
    if (dogId === 'none') {
      for (const holder of holdersOf(scopeRows, type)) {
        removeMut.mutate({ showId, achievementId: holder.id });
      }
    } else {
      // The server replaces the previous holder (recordTopAward).
      recordMut.mutate({ showId, dogId, type, date: showDate });
    }
  }

  const isPending = recordMut.isPending || removeMut.isPending;
  const hasAnyAwards = existingAchievements.length > 0;

  return (
    <div className="rounded-lg border border-se-honey-line bg-gradient-to-b from-se-honey-soft/80 to-se-honey-soft/30">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-2 p-3 sm:p-4 min-h-[2.75rem]"
      >
        <Trophy className="size-5 text-se-honey-deep" />
        <h3 className="flex-1 text-left font-serif text-base font-semibold text-se-honey-ink">
          Best Awards
        </h3>
        {hasAnyAwards && (
          <Badge variant="secondary" className="text-xs mr-2">
            {existingAchievements.length} recorded
          </Badge>
        )}
        {expanded ? (
          <ChevronUp className="size-4 text-se-honey-deep" />
        ) : (
          <ChevronDown className="size-4 text-se-honey-deep" />
        )}
      </button>

      {expanded && (
        <div className="space-y-4 border-t border-se-honey-line p-3 sm:p-4">
          {/* Single-breed shows (#98): drive the recordable Top Awards off the
              show's OWN configured Best Awards list — matches what the show
              actually gives (BAGSD: Best Dog/Bitch + reserves + Best Puppy in
              Show + Best Long Coat in Show, not CCs). */}
          {breedNames.length === 1 && (() => {
            const topAwards = resolveTopAwards(showType, customAwards, showRuleset);
            if (topAwards.length === 0) return null;

            // Eligibility (#98 — the RKC "beaten" rule) runs through the shared
            // engine in lib/top-awards so this page and the steward ringside page
            // provably agree. A dog is eligible unless an in-category rival (same
            // sex / age band) beat it in a shared class; reserve awards keep the
            // runners-up. A puppy 4th in Junior behind ADULTS stays eligible
            // (adults aren't puppies); two puppies who each beat the other across
            // Minor Puppy/Puppy are both out (neither is unbeaten by a puppy).
            const index = buildPlacementIndex(
              (classResults ?? []).flatMap((g) =>
                g.classes.map((c) => ({
                  key: `${g.breedName}|${c.className}`,
                  className: c.className,
                  results: c.results,
                })),
              ),
              showDate,
            );

            return (
              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-se-honey-deep">
                  Top Awards
                </h4>
                {topAwards.map((award) => {
                  const candidates = eligibleCandidates(award, confirmedDogs, index, existingAchievements);
                  return (
                    <AwardRow
                      key={award.type}
                      label={award.name}
                      type={award.type}
                      existing={getExisting(award.type)}
                      candidates={candidates}
                      isPending={isPending}
                      onSelect={(dogId) => handleAwardChange(award.type, dogId)}
                    />
                  );
                })}
              </div>
            );
          })()}
          {breedNames.length > 1 && (
          <>
          {/* Show-level awards — candidates cascade from breed-level achievements */}
          <div className="space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-se-honey-deep">
              Show Awards
            </h4>
            {SHOW_LEVEL_AWARDS
              .filter((award) => award.type !== 'best_long_coat_in_show' || isChampionship)
              .map((award) => {
                // Cascade: show awards only from relevant breed-level award winners
                const sourceDogIds = getShowAwardCandidateIds(award.type, existingAchievements);
                const candidates = sourceDogIds.length > 0
                  ? confirmedDogs.filter((d) => sourceDogIds.includes(d.dogId))
                  : confirmedDogs; // fallback to all if no breed awards recorded yet
                return (
                  <AwardRow
                    key={award.type}
                    label={award.label}
                    type={award.type}
                    existing={getExisting(award.type)}
                    candidates={candidates}
                    isPending={isPending}
                    onSelect={(dogId) => handleAwardChange(award.type, dogId)}
                  />
                );
              })}
          </div>

          {/* Breed-level awards per breed */}
          {breedNames.map((breedName) => {
            const breedDogs = confirmedDogs.filter((d) => d.breedName === breedName);
            // For breed-level awards, we need to filter by breed
            // But achievements are global — find the one matching this breed
            const breedAchievements = existingAchievements.filter(
              (a) => a.dog?.breed?.name === breedName
            );

            return (
              <div key={breedName} className="space-y-2 border-t border-se-honey-line pt-3">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {breedName}
                </h4>
                {BREED_LEVEL_AWARDS.map((award) => {
                  const existing = holdersOf(breedAchievements, award.type)[0];
                  return (
                    <AwardRow
                      key={`${breedName}-${award.type}`}
                      label={award.label}
                      type={award.type}
                      existing={existing}
                      candidates={breedDogs}
                      isPending={isPending}
                      onSelect={(dogId) => handleAwardChange(award.type, dogId, breedAchievements)}
                    />
                  );
                })}
                {isChampionship && (
                  <>
                    {CHAMPIONSHIP_AWARDS.map((award) => {
                      const sexFilter = awardFilter(award.type).sex;
                      let filtered = sexFilter
                        ? breedDogs.filter((d) => d.sex === sexFilter)
                        : breedDogs;
                      // Best Puppy awards: only show dogs from puppy-age classes
                      if (award.type === 'best_puppy_dog' || award.type === 'best_puppy_bitch') {
                        const puppyFiltered = filtered.filter((d) => puppyClassWinnerIds.has(d.dogId));
                        if (puppyFiltered.length > 0) filtered = puppyFiltered;
                      }
                      const existing = holdersOf(breedAchievements, award.type)[0];
                      return (
                        <AwardRow
                          key={`${breedName}-${award.type}`}
                          label={award.label}
                          type={award.type}
                          existing={existing}
                          candidates={filtered}
                          isPending={isPending}
                          onSelect={(dogId) => handleAwardChange(award.type, dogId, breedAchievements)}
                        />
                      );
                    })}
                  </>
                )}
              </div>
            );
          })}
          </>
          )}
        </div>
      )}
    </div>
  );
}

/** Single award row with label + select dropdown */
export function AwardRow({
  label,
  type,
  existing,
  candidates,
  isPending,
  onSelect,
}: {
  label: string;
  type: AchievementType;
  existing?: {
    id: string;
    dogId: string;
    dog?: { id: string; registeredName: string } | null;
  };
  candidates: {
    dogId: string;
    registeredName: string;
    catalogueNumber: string | null;
  }[];
  isPending: boolean;
  onSelect: (dogId: string) => void;
}) {
  // A recorded holder can fall out of `candidates` (a class re-judge, class
  // order edit, …). Without this the Select's `value` has no matching item
  // and Radix renders an empty box — Mandy could neither see nor publish the
  // recorded award, and once deleted one believing it was unset. Show them
  // as a visible, labelled option instead of silently dropping them.
  const holderMissing = !!existing && !candidates.some((c) => c.dogId === existing.dogId);
  const options = holderMissing
    ? [
        ...candidates,
        {
          dogId: existing!.dogId,
          registeredName: `${existing!.dog?.registeredName ?? 'Recorded dog'} (recorded)`,
          catalogueNumber: null,
        },
      ]
    : candidates;
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
      <span className="text-xs sm:text-sm font-medium w-full sm:w-44 shrink-0 truncate" title={label}>
        {label}
      </span>
      <Select
        value={existing?.dogId ?? 'none'}
        onValueChange={onSelect}
        disabled={isPending}
      >
        <SelectTrigger className="h-11 flex-1 text-xs sm:text-sm">
          <SelectValue placeholder="Select winner..." />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">-- None --</SelectItem>
          {options.map((d) => (
            <SelectItem key={d.dogId} value={d.dogId}>
              {d.catalogueNumber ? `#${d.catalogueNumber} ` : ''}{d.registeredName}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

// ── Main Page Component ───────────────────────────────────

export default function SecretaryResultsPage() {
  const showId = useShowId();
  const [sendNotifications, setSendNotifications] = useState(true);
  const utils = trpc.useUtils();

  // All hooks must be called before any early returns (React Rules of Hooks)
  const { data, isLoading, dataUpdatedAt } =
    trpc.steward.getLiveResults.useQuery(
      { showId },
      { refetchInterval: 10_000 }
    );

  const { data: summary } = trpc.steward.getResultsSummary.useQuery(
    { showId },
    { refetchInterval: 10_000 }
  );

  const { data: achievements } =
    trpc.steward.getPublicShowAchievements.useQuery(
      { showId },
      { refetchInterval: 10_000 }
    );

  // Polls with the results above: stewards publish classes live from their
  // own phones, and the banner must say so (Mandy, 16 Nov 2026).
  const { data: pubStatus } =
    trpc.secretary.getResultsPublicationStatus.useQuery(
      { showId },
      { refetchInterval: 10_000 }
    );

  const { data: showData } =
    trpc.shows.getById.useQuery({ id: showId });

  const { data: confirmedDogs } =
    trpc.secretary.getConfirmedDogs.useQuery({ showId });

  const { data: secAchievements } =
    trpc.secretary.getShowAchievements.useQuery(
      { showId },
      { refetchInterval: 10_000 }
    );

  const publishMutation = trpc.secretary.publishResults.useMutation({
    onSuccess: () => {
      utils.secretary.getResultsPublicationStatus.invalidate({ showId });
      toast.success('Results published successfully');
    },
    onError: (err) => toast.error(err.message),
  });

  const unpublishMutation = trpc.secretary.unpublishResults.useMutation({
    onSuccess: () => {
      utils.secretary.getResultsPublicationStatus.invalidate({ showId });
      toast.success('Results unpublished');
    },
    onError: (err) => toast.error(err.message),
  });

  const resendApproval = trpc.secretary.resendJudgeApprovalRequest.useMutation({
    onSuccess: () => {
      utils.secretary.getResultsPublicationStatus.invalidate({ showId });
      toast.success('Approval request sent');
    },
    onError: (err) => toast.error(err.message),
  });

  if (isLoading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="size-8 animate-spin text-primary/40" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-center">
        <Trophy className="size-12 text-muted-foreground/40" />
        <p className="text-muted-foreground">No results data available.</p>
      </div>
    );
  }

  const { show, breedGroups } = data;
  const isWusv = show.showRuleset === 'wusv';

  // Gate: results only make sense from entries_closed onwards
  const tooEarly = ['draft', 'published', 'entries_open'].includes(show.status);
  if (tooEarly) {
    return (
      <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-center px-4">
        <Trophy className="size-12 text-muted-foreground/20" />
        <h2 className="text-lg font-semibold">Results aren&apos;t available yet</h2>
        <p className="max-w-sm text-sm text-muted-foreground">
          Results can be recorded once entries have closed and the show is underway.
          Close entries first, then come back here on show day.
        </p>
      </div>
    );
  }

  const isLive = isShowLive(show);
  const judged = summary?.judgedClasses ?? 0;
  const total = summary?.totalClasses ?? 0;
  const progress = total > 0 ? Math.round((judged / total) * 100) : 0;

  const showLevelTypes = ['best_in_show', 'reserve_best_in_show', 'best_puppy_in_show', 'best_veteran_in_show', 'reserve_best_veteran_in_show', 'best_long_coat_in_show'];
  const breedLevelTypes = [
    'best_of_breed', 'best_puppy_in_breed', 'best_veteran_in_breed',
    'dog_cc', 'reserve_dog_cc', 'bitch_cc', 'reserve_bitch_cc',
    'best_dog', 'best_bitch', 'reserve_best_dog', 'reserve_best_bitch',
    'best_puppy_dog', 'best_puppy_bitch',
    'best_long_coat_dog', 'best_long_coat_bitch',
    'cc', 'reserve_cc',
  ];
  // Best Opposite Sex sits with its top award: in the show box after Best in
  // Show, or in the breed strip after Best of Breed (inAwardGroup).
  const recordedTypes = new Set((achievements ?? []).map((a) => a.type));
  const showLevelSet = new Set(showLevelTypes);
  const showAwards = (achievements ?? []).filter((a) =>
    inAwardGroup(a.type, showLevelSet, recordedTypes)
  );
  const breedAwards = (achievements ?? []).filter((a) =>
    !showAwards.includes(a) && inAwardGroup(a.type, new Set(breedLevelTypes), recordedTypes)
  );
  const breedAwardsByBreed = new Map<string, typeof breedAwards>();
  for (const a of breedAwards) {
    const breedName = a.dog?.breed?.name ?? 'Unknown';
    if (!breedAwardsByBreed.has(breedName)) breedAwardsByBreed.set(breedName, []);
    breedAwardsByBreed.get(breedName)!.push(a);
  }

  const lastUpdated = dataUpdatedAt
    ? new Date(dataUpdatedAt).toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  const published = pubStatus?.published ?? false;
  // 'none' | 'live' | 'final' — one owner (lib/results-publication.ts).
  const publication = pubStatus?.publication ?? 'none';
  const publishedAt = pubStatus?.publishedAt;
  const canPublish = pubStatus ? ['in_progress', 'completed'].includes(pubStatus.showStatus) : false;

  return (
    <div className="space-y-6">
      {/* Publication Status Banner */}
      {published ? (
        <div className="flex items-start gap-3 rounded-lg border border-se-fresh-line bg-se-fresh-soft p-4">
          <Globe className="mt-0.5 size-5 shrink-0 text-se-fresh-deep" />
          <div className="flex-1">
            <p className="font-medium text-se-fresh-deep">{RESULTS_PUBLICATION_LABEL[publication]}</p>
            {publishedAt && (
              <p className="mt-0.5 text-xs text-se-fresh-deep">
                Published {new Date(publishedAt).toLocaleString('en-GB', {
                  day: 'numeric', month: 'short', year: 'numeric',
                  hour: '2-digit', minute: '2-digit',
                })}
              </p>
            )}
            <p className="mt-1 text-xs text-se-fresh-deep">
              <Lock className="mr-0.5 inline size-3" />
              Stewards cannot edit results while published
            </p>
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-3 rounded-lg border border-se-honey-line bg-se-honey-soft p-4">
          <Unlock className="mt-0.5 size-5 shrink-0 text-se-honey-deep" />
          <div>
            <p className="font-medium text-se-honey-ink">{RESULTS_PUBLICATION_LABEL[publication]}</p>
            <p className="mt-0.5 text-xs text-se-honey-deep">
              {publication === 'live'
                ? RESULTS_LIVE_NOTE
                : 'Results are only visible to stewards, secretaries, and admins.'}
            </p>
          </div>
        </div>
      )}

      {/* Judge Approval Summary */}
      {pubStatus && pubStatus.approvals.total > 0 && (
        <div className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex gap-1.5">
              <Badge variant="secondary" className="gap-1 text-xs">
                <CheckCircle2 className="size-3 text-se-fresh-deep" />
                {pubStatus.approvals.approved} approved
              </Badge>
              {pubStatus.approvals.pending > 0 && (
                <Badge variant="secondary" className="gap-1 text-xs">
                  <Clock className="size-3 text-se-honey-deep" />
                  {pubStatus.approvals.pending} pending
                </Badge>
              )}
              {pubStatus.approvals.declined > 0 && (
                <Badge variant="secondary" className="gap-1 text-xs">
                  <XCircle className="size-3 text-destructive" />
                  {pubStatus.approvals.declined} queried
                </Badge>
              )}
            </div>
            <span className="text-xs text-muted-foreground">
              {pubStatus.approvals.approved} of {pubStatus.approvals.total} judges
            </span>
          </div>

          {/* Publish / Unpublish */}
          {published ? (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-[2.75rem] border-destructive/30 text-destructive hover:bg-destructive/10"
                  disabled={unpublishMutation.isPending}
                >
                  <Unlock className="mr-1 size-3" />
                  Unpublish
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Unpublish Results?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Results will be hidden from the public and stewards will be able to edit again.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={() => unpublishMutation.mutate({ showId })}
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  >
                    Unpublish
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  size="sm"
                  className="min-h-[2.75rem] bg-se-fresh-deep hover:bg-se-fresh-deep/90"
                  disabled={!canPublish || publishMutation.isPending}
                >
                  <Globe className="mr-1 size-3" />
                  Publish Results
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Publish Results?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Publishing will make results public, lock steward editing, and send notification emails.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <div className="flex items-center gap-2 px-1 py-2">
                  <input
                    type="checkbox"
                    id="send-notifs-results"
                    checked={sendNotifications}
                    onChange={(e) => setSendNotifications(e.target.checked)}
                    className="size-4 rounded border-input"
                  />
                  <label htmlFor="send-notifs-results" className="text-sm">
                    Send notification emails
                  </label>
                </div>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={() => publishMutation.mutate({ showId, sendNotifications })}
                    className="bg-se-fresh-deep hover:bg-se-fresh-deep/90"
                  >
                    Publish
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      )}

      {/* Header with progress + Record Results button */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className={cn(SE_H, 'font-serif text-lg sm:text-xl')}>Results</h2>
            {isLive && (
              <Badge className="bg-se-fresh-deep text-xs">
                <span className="relative mr-1.5 flex size-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" />
                  <span className="relative inline-flex size-2 rounded-full bg-white" />
                </span>
                Live
              </Badge>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <span>{judged} of {total} classes judged</span>
            {lastUpdated && <span>Updated {lastUpdated}</span>}
          </div>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button size="sm" className="min-h-[2.75rem]" asChild>
            <Link href={`/steward/shows/${showId}`}>
              <ClipboardEdit className="size-3.5" />
              Record Results
            </Link>
          </Button>
          {/* Regional shows: the secretary types every dog's height and
              depth on one page — she needn't be a steward (Mandy, 30 Sept 2026). */}
          {showData?.showRuleset === 'wusv' && (
            <Button variant="outline" size="sm" className="min-h-[2.75rem]" asChild>
              <Link href={`/secretary/shows/${showId}/results/height-and-depth`}>
                <Ruler className="size-3.5" />
                Height and depth
              </Link>
            </Button>
          )}
          <Button variant="outline" size="sm" className="min-h-[2.75rem]" asChild>
            <Link href={`/shows/${showId}/results`}>
              <ExternalLink className="size-3.5" />
              Public Results Page
            </Link>
          </Button>
        </div>
      </div>

      {/* Progress bar */}
      {total > 0 && (
        <div>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Progress</span>
            <span>{progress}%</span>
          </div>
          <Progress value={progress} className="mt-1 h-2" />
        </div>
      )}

      {/* Best Awards Section */}
      {showData && confirmedDogs && confirmedDogs.length > 0 && (
        <BestAwardsSection
          showId={showId}
          showDate={showData.startDate}
          showType={showData.showType}
          showRuleset={showData.showRuleset}
          customAwards={
            (showData as { scheduleData?: { bestAwards?: string[] } | null })
              .scheduleData?.bestAwards ?? []
          }
          confirmedDogs={confirmedDogs}
          existingAchievements={secAchievements ?? []}
          classResults={breedGroups}
        />
      )}

      {breedGroups.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
          <Trophy className="size-12 text-muted-foreground/30" />
          <p className="text-muted-foreground">
            No results recorded yet.
            {isLive && ' Results will appear here as stewards record them.'}
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Show-level awards (read-only display from public achievements) */}
          {showAwards.length > 0 && (
            <div className="rounded-lg border border-se-fresh-line bg-gradient-to-b from-se-fresh-soft/80 to-se-fresh-soft/30 p-3 sm:p-4">
              <div className="mb-3 flex items-center gap-2">
                <Trophy className="size-5 text-se-fresh-deep" />
                <h3 className="font-serif text-base font-semibold text-se-fresh-deep">
                  Recorded Show Awards
                </h3>
              </div>
              <div className="space-y-2">
                {showAwards.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center gap-1.5 sm:gap-3">
                    <Badge className="bg-se-fresh-soft text-se-fresh-deep border-se-fresh-line text-xs font-semibold whitespace-nowrap">
                      {achievementLabels[a.type] ?? a.type}
                    </Badge>
                    <span className="font-medium text-sm">
                      {a.dog?.registeredName ?? 'Unknown'}
                    </span>
                    {a.dog?.breed && (
                      <span className="text-xs text-muted-foreground">
                        ({a.dog.breed.name})
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Results by breed */}
          {breedGroups.map((group) => (
            <div key={group.breedName}>
              <h3 className="mb-2 font-serif text-base font-semibold">
                {group.breedName}
              </h3>

              {/* Breed-level awards */}
              {breedAwardsByBreed.has(group.breedName) && (
                <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1.5">
                  {breedAwardsByBreed.get(group.breedName)!.map((a) => (
                    <div key={a.id} className="flex items-center gap-1.5 text-sm">
                      <Award className="size-4 text-se-honey-deep" />
                      <span className="text-xs font-medium text-muted-foreground">
                        {achievementLabels[a.type] ?? a.type}:
                      </span>
                      <span className="text-xs font-medium">
                        {a.dog?.registeredName ?? 'Unknown'}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-3">
                {group.classes.map((cls) => {
                  // Regionals read V1 / SG2 / Disqualified — the one owner the
                  // public results page reads too, so the secretary checks
                  // exactly what the public sees (Mandy, 16 Nov 2026).
                  const svRatings = isWusv ? computeSvClassRatings(cls.results) : null;
                  return (
                  <div
                    key={cls.classId}
                    className="rounded-lg border bg-white p-3"
                  >
                    <div className="mb-2 flex items-center gap-2">
                      {/* Label-first guard — a Junior Handling class has no
                          class_number but does have a canonical label. */}
                      {(cls.classLabel || cls.classNumber != null) && (
                        <span className="text-xs font-bold text-muted-foreground">
                          #{cls.classLabel || cls.classNumber}
                        </span>
                      )}
                      <h4 className="font-semibold text-sm">
                        {cls.className}
                      </h4>
                      {cls.sex && (
                        <Badge variant="outline" className="text-xs capitalize">
                          {cls.sex}
                        </Badge>
                      )}
                      {svCoatDisplayName(cls.svCoatType) && (
                        <Badge variant="outline" className="text-xs">
                          {svCoatDisplayName(cls.svCoatType)}
                        </Badge>
                      )}
                      <span className="text-xs text-muted-foreground">
                        {cls.dogsForward} presented / {cls.entriesCount} entered
                      </span>
                      {cls.results.length > 0 && (
                        <ClassPublishButton showId={showId} showClassId={cls.classId} results={cls.results} />
                      )}
                    </div>
                    {cls.results.length === 0 ? (
                      <p className="text-xs text-muted-foreground italic">
                        {cls.allAbsent ? 'No dogs present' : 'No results yet'}
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {cls.results.map((result) => (
                          <div key={result.entryClassId} className="flex flex-wrap items-center gap-1.5 sm:gap-3 text-sm">
                              {svRatings?.get(result.entryClassId) ? (
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    'text-xs font-semibold whitespace-nowrap',
                                    isSvDisqualified(result)
                                      ? 'border-destructive/30 bg-destructive/5 text-destructive'
                                      : result.placement
                                        ? (placementColors[result.placement] ?? '')
                                        : '',
                                  )}
                                >
                                  {svRatings.get(result.entryClassId)}
                                </Badge>
                              ) : result.placement ? (
                                <Badge
                                  variant="outline"
                                  className={`text-xs font-semibold whitespace-nowrap ${placementColors[result.placement] ?? ''}`}
                                >
                                  {getPlacementLabel(result.placement)}
                                </Badge>
                              ) : result.placementStatus === 'withheld' ? (
                                <Badge
                                  variant="outline"
                                  className="text-xs font-semibold whitespace-nowrap bg-se-honey-soft text-se-honey-deep border-se-honey-line"
                                >
                                  Withheld
                                </Badge>
                              ) : result.placementStatus === 'unplaced' ? (
                                <Badge
                                  variant="outline"
                                  className="text-xs font-semibold whitespace-nowrap bg-muted text-muted-foreground border-border"
                                >
                                  Unplaced
                                </Badge>
                              ) : null}
                              <span className="font-mono text-xs text-muted-foreground">
                                {result.catalogueNumber ?? '—'}
                              </span>
                              <span className="flex-1 truncate font-medium">
                                {result.dogName}
                              </span>
                              {result.specialAward && (
                                <Badge
                                  variant="secondary"
                                  className="shrink-0 text-xs bg-se-honey-soft text-se-honey-deep"
                                >
                                  <Award className="mr-0.5 size-3" />
                                  {result.specialAward}
                                </Badge>
                              )}
                              {result.placement === 1 && (
                                <WinnerPhotoButton
                                  entryClassId={result.entryClassId}
                                  currentPhotoUrl={result.winnerPhotoUrl}
                                  dogName={result.dogName}
                                  showId={showId}
                                />
                              )}
                          </div>
                        ))}
                      </div>
                    )}
                    <ClassAbsentees absentees={cls.absentees} className="mt-1" />
                  </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
