'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import { format, parseISO } from 'date-fns';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Globe,
  Loader2,
  Lock,
  Award,
  X,
  UserX,
  Plus,
  CircleSlash,
  Ban,
} from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import { SPECIAL_AWARDS, comparePlacing } from '@/lib/placements';
import {
  allowedSvGradesForClass,
  bulkSvGradesForClass,
  gradedByGradeAll,
  isPlacedWithoutSvGrade,
  isSvDisqualified,
  stewardStatusWrite,
  type StewardStatusOutcome,
} from '@/lib/sv-grading';
import { groupStewardClassEntries } from '@/lib/steward-class-groups';
import type { StewardSave } from '@/lib/steward-outbox';
import { saveTrouble } from '@/lib/save-problem';
import { useClassSaves, useHasSignal, useKeepClasses } from '@/components/steward/steward-outbox';
import { SvMeasurementsCard } from '@/components/sv/sv-measurements-card';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';

// Ordinal label for a placement integer. 1-5 use the named labels
// (Reserve / VHC), 6+ use "6th", "7th" etc.
function placementLabel(n: number): string {
  if (n === 1) return '1st';
  if (n === 2) return '2nd';
  if (n === 3) return '3rd';
  if (n === 4) return 'Res';
  if (n === 5) return 'VHC';
  return `${n}th`;
}

// Per-slot accent colour. 1-5 follow the prize-card ribbon palette;
// 6+ use a neutral slate.
function placementColour(n: number): { bg: string; ring: string } {
  switch (n) {
    case 1: return { bg: 'bg-red-600', ring: 'ring-red-600' };
    case 2: return { bg: 'bg-blue-700', ring: 'ring-blue-700' };
    case 3: return { bg: 'bg-yellow-500', ring: 'ring-yellow-500' };
    case 4: return { bg: 'bg-green-700', ring: 'ring-green-700' };
    case 5: return { bg: 'bg-purple-700', ring: 'ring-purple-700' };
    default: return { bg: 'bg-slate-600', ring: 'ring-slate-600' };
  }
}

type SvGradeValue = 'v' | 'sg' | 'g' | 'a' | 'm' | 'u' | 'vp' | 'p' | 'wv' | 'disqualified';

export default function StewardClassResultsPage({
  params,
}: {
  params: Promise<{ id: string; classId: string }>;
}) {
  const { id: showId, classId } = use(params);
  const [specialAwardEntryId, setSpecialAwardEntryId] = useState<string | null>(null);
  // How many extra placement slots above the default 5 the steward has
  // explicitly added with the "+ Add Nth" button. Resets per-class.
  const [extraSlots, setExtraSlots] = useState(0);

  const utils = trpc.useUtils();

  const { data: fromRemi, isLoading } = trpc.steward.getClassEntries.useQuery({
    showClassId: classId,
  });

  // Every save goes through the phone's own list, so it shows at once and isn't
  // lost when the signal drops (lib/steward-outbox.ts).
  const { shown: data, save, waitingHere } = useClassSaves(fromRemi, { showId, classId });
  const signal = useHasSignal();

  const { data: allClasses } = trpc.steward.getShowClasses.useQuery({
    showId,
  });

  const { data: lockStatus } = trpc.steward.getResultsLockStatus.useQuery({
    showId,
  });

  useKeepClasses(showId, allClasses, {
    startDate: fromRemi?.showStartDate,
    currentId: classId,
  });

  // Publishing waits for signal: it is for other people to see, so it only
  // happens once Remi has every save on this class.
  const publishClass = trpc.steward.publishClassResults.useMutation({
    networkMode: 'always',
    onSuccess: () => {
      utils.steward.getClassEntries.invalidate({ showClassId: classId });
      utils.steward.getShowClasses.invalidate({ showId });
      toast.success('Class results are now live for the public');
    },
    onError: (error) => toast.error(saveTrouble(error).message),
  });

  const unpublishClass = trpc.steward.unpublishClassResults.useMutation({
    networkMode: 'always',
    onSuccess: () => {
      utils.steward.getClassEntries.invalidate({ showClassId: classId });
      utils.steward.getShowClasses.invalidate({ showId });
      toast.success('Class results hidden from the public');
    },
    onError: (error) => toast.error(saveTrouble(error).message),
  });

  const [publishDialogOpen, setPublishDialogOpen] = useState(false);

  if (isLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="text-center text-muted-foreground">
        {signal
          ? 'Class not found.'
          : "This class isn't on your phone yet. It will open when the signal comes back."}
      </div>
    );
  }

  if (data.lockedUntilShowDay) {
    const showDayLabel = data.showStartDate
      ? format(parseISO(data.showStartDate), 'EEEE d MMMM')
      : 'the morning of the show';
    return (
      <div>
        <Link
          href={`/steward/shows/${showId}`}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          Back to classes
        </Link>
        <div className="mt-6 rounded-xl border border-se-honey-line bg-se-honey-soft p-5 text-se-honey-ink sm:p-6">
          <div className="flex items-start gap-3">
            <CalendarClock className="mt-0.5 size-5 shrink-0" />
            <div>
              <p className="font-semibold">Entries unlock on {showDayLabel}</p>
              <p className="mt-1 text-sm text-se-honey-ink/80">
                To keep judging fair, exhibitors and dogs aren&apos;t shown to
                stewards until the morning of the show. Come back then and
                you&apos;ll see the full class list ready for placements.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const { showClass, entries, judgeName } = data;
  const isLocked = lockStatus?.locked ?? false;
  const isWusv = showClass.showRuleset === 'wusv';
  // Grades the steward may award in THIS class (Amanda 2026-05-28): puppies
  // get VP/P/WV, 12m+ get SG/G/A/M/U, Working also gets V.
  const svGradeOptions = allowedSvGradesForClass(showClass.classDefinition?.name);

  const judgeBreederWarnings = judgeName
    ? entries.filter(
        (e) =>
          e.breederName &&
          judgeName &&
          e.breederName.toLowerCase().trim() === judgeName.toLowerCase().trim()
      )
    : [];

  // The placing ladder and the groups at the foot of the class — one rule
  // (lib/steward-class-groups.ts). At a regional a Disqualified dog has its
  // own group (Mandy, 16 Nov 2026) and counts as dealt with.
  const {
    placedByValue,
    remaining,
    withheld,
    unplaced: explicitlyUnplaced,
    disqualified,
    absent,
  } = groupStewardClassEntries(entries);
  const highestPlaced = placedByValue.size > 0
    ? Math.max(...Array.from(placedByValue.keys()))
    : 0;
  const baseSlotCount = Math.max(5, highestPlaced);
  const totalSlots = baseSlotCount + extraSlots;
  const slots = Array.from({ length: totalSlots }, (_, i) => i + 1);
  const nextOpenSlot = slots.find((n) => !placedByValue.has(n)) ?? null;

  const dogsForward = entries.filter((e) => !e.absent).length;
  const placedCount = placedByValue.size;
  const progressPct = dogsForward > 0 ? Math.round((placedCount / dogsForward) * 100) : 0;
  // Everyone in the ring has been dealt with (placed / withheld / unplaced /
  // disqualified) but
  // the class isn't live yet — make the Publish call-to-action loud so the last
  // step doesn't get missed.
  // Regionals: every dog the judge places gets a grade. A placing with no
  // grade slipped through at the NE Regional (no. 11, 5 Sept 2026) and went to
  // the League blank — so the class isn't "ready" until each placed dog has
  // one. Publishing is never blocked; this only changes the prompt.
  const needGrade = isWusv
    ? Array.from(placedByValue.values())
        .filter((e) => isPlacedWithoutSvGrade({ placement: e.result?.placement, svGrade: e.result?.svGrade }))
        .sort((a, b) => comparePlacing(a.result?.placement, b.result?.placement))
    : [];
  const readyToPublish =
    remaining.length === 0 && placedCount > 0 && needGrade.length === 0 && !showClass.isPublished;

  const sortedClasses = allClasses?.sort((a, b) => a.sortOrder - b.sortOrder);
  const currentIndex = sortedClasses?.findIndex((c) => c.id === classId) ?? -1;
  const prevClass = currentIndex > 0 ? sortedClasses?.[currentIndex - 1] : undefined;
  const nextClass =
    sortedClasses && currentIndex < sortedClasses.length - 1
      ? sortedClasses[currentIndex + 1]
      : undefined;

  type Entry = (typeof entries)[number];
  // Said if Remi refuses a save: the steward may be on another class by then.
  const className = [showClass.breed?.name, showClass.classDefinition.name, showClass.sex === 'dog' ? 'Dog' : showClass.sex === 'bitch' ? 'Bitch' : null]
    .filter(Boolean)
    .join(' ');
  const nameOf = (e: Entry) => `#${e.catalogueNumber ?? '—'} ${e.dogName} (${className})`;
  const saveFor = (entryClassId: string, item: (e: Entry) => StewardSave) => {
    const entry = entries.find((e) => e.entryClassId === entryClassId);
    if (entry) save(item(entry), nameOf(entry));
  };
  const setAbsent = (entryClassId: string, absent: boolean) =>
    saveFor(entryClassId, () => ({ kind: 'absent', entryClassId, absent }));
  /** Keeps the dog's placing and status, changing only the award. */
  const setSpecialAward = (entry: Entry, specialAward: string | null) =>
    save(
      {
        kind: 'result',
        entryClassId: entry.entryClassId,
        placement: entry.result?.placement ?? null,
        placementStatus: (entry.result?.placementStatus as 'withheld' | 'unplaced' | null | undefined) ?? null,
        specialAward,
      },
      nameOf(entry),
    );
  function gradeAll(svGrade: Exclude<SvGradeValue, 'disqualified'>) {
    const n = entries.filter(gradedByGradeAll).length;
    save({ kind: 'grade-all', svGrade }, `Grade all (${className})`);
    toast.success(`Graded ${n} dog${n === 1 ? '' : 's'}`);
  }

  function placeNext(entryClassId: string, specialAward: string | null) {
    if (nextOpenSlot == null) {
      toast.error('No empty placement slot — clear one first or add another');
      return;
    }
    saveFor(entryClassId, () => ({
      kind: 'result',
      entryClassId,
      placement: nextOpenSlot,
      placementStatus: null,
      specialAward,
    }));
  }

  function clearPlacement(entryClassId: string) {
    saveFor(entryClassId, () => ({ kind: 'clear', entryClassId }));
  }

  // Withheld / Unplaced / Disqualified from a dog's Status menu. What each one
  // records is the shared rule (lib/sv-grading.ts stewardStatusWrite):
  // Disqualified is no placing + the grade Disqualified, and Withheld or
  // Unplaced clear any grade — so they also undo a Disqualified.
  function setStatus(
    entryClassId: string,
    status: StewardStatusOutcome,
    currentSpecialAward: string | null
  ) {
    saveFor(entryClassId, () => ({
      kind: 'result',
      entryClassId,
      ...stewardStatusWrite(status),
      specialAward: currentSpecialAward,
    }));
  }

  // Set the SV grade on a single (already-recorded) dog, preserving its
  // placement/status/special award. Amanda 2026-05-28: grade sits beside the
  // placement, set after the dog's been placed. Disqualified is not a grade a
  // placed dog can keep — "not 3rd disqualified" (Mandy, 16 Nov 2026) — so
  // picking it here records the Disqualified outcome and the dog leaves the
  // ladder for the Disqualified group (the server settles it the same way).
  function setGrade(entry: (typeof entries)[number], grade: SvGradeValue | null) {
    if (isSvDisqualified({ svGrade: grade })) {
      setStatus(entry.entryClassId, 'disqualified', entry.result?.specialAward ?? null);
      return;
    }
    save(
      {
        kind: 'result',
        entryClassId: entry.entryClassId,
        placement: entry.result?.placement ?? null,
        placementStatus:
          (entry.result?.placementStatus as 'withheld' | 'unplaced' | null | undefined) ?? null,
        specialAward: entry.result?.specialAward ?? null,
        svGrade: grade,
      },
      nameOf(entry),
    );
  }

  return (
    <div>
      <Link
        href={`/steward/shows/${showId}`}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        Back to classes
      </Link>

      <div className="mt-3">
        <h1 className="font-serif text-xl font-bold">
          {showClass.classDefinition.name}
          {showClass.sex && (
            <Badge variant="outline" className="ml-2 capitalize text-xs align-middle">
              {showClass.sex}
            </Badge>
          )}
          {showClass.isPublished && (
            <Badge className="ml-2 bg-green-600 text-white text-xs align-middle">
              <Globe className="mr-1 size-3" />
              Live to public
            </Badge>
          )}
          {showClass.hasUnpublishedChanges && (
            <Badge variant="outline" className="ml-2 border-se-honey-line bg-se-honey-soft text-se-honey-deep text-xs align-middle">
              Unpublished edits
            </Badge>
          )}
        </h1>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {showClass.breed && <span>{showClass.breed.name}</span>}
          <span>{entries.length} {entries.length === 1 ? 'entry' : 'entries'}</span>
          <span className="font-medium text-foreground">· {dogsForward} presented</span>
          {entries.length - dogsForward > 0 && (
            <span className="text-se-honey-deep">({entries.length - dogsForward} absent)</span>
          )}
        </div>

        {/* Progress bar */}
        {dogsForward > 0 && (
          <>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-gradient-to-r from-green-700 to-green-500 transition-all"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{placedCount} placed</span>
              {' · '}
              {remaining.length} remaining
              {' · '}
              <span>{progressPct}%</span>
            </p>
          </>
        )}
      </div>

      {isLocked && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-se-honey-line bg-se-honey-soft p-3 text-sm text-se-honey-deep">
          <Lock className="size-4 shrink-0" />
          <p>Results have been published. Editing is locked. Contact the secretary to make changes.</p>
        </div>
      )}

      {judgeBreederWarnings.length > 0 && (
        <div className="mt-4 space-y-1.5 rounded-lg border border-se-honey-line bg-se-honey-soft p-3">
          {judgeBreederWarnings.map((entry) => (
            <div key={entry.entryClassId} className="flex items-center gap-2 text-sm text-se-honey-deep">
              <AlertTriangle className="size-4 shrink-0" />
              <p>{entry.dogName} was bred by the assigned judge ({judgeName})</p>
            </div>
          ))}
        </div>
      )}

      {entries.length === 0 ? (
        <p className="mt-8 py-8 text-center text-sm text-muted-foreground">
          No confirmed entries in this class.
        </p>
      ) : (
        <div className={cn('mt-5', isLocked && 'pointer-events-none opacity-60')}>
          {/* How to use — quick reference */}
          <div className="mb-4 rounded-lg border border-green-200 bg-green-50/60 p-3 text-xs text-green-900">
            <p className="font-semibold">How to use this page</p>
            <ul className="mt-1 space-y-0.5 text-green-800">
              <li>· <strong>Tap any dog</strong> in the list to place it in the next open slot</li>
              <li>· <strong>Tap ×</strong> next to a placed dog to undo</li>
              <li>· <strong>Tap "Status ▾"</strong> on a dog to mark Absent / Withheld / Unplaced{isWusv ? ' / Disqualified' : ''}</li>
              <li>· <strong>Tap Award</strong> to note a special class award — the show&apos;s Top Awards (Best Dog, Best Bitch…) are chosen on the show page when judging finishes</li>
              <li>· <strong>When the class is finished, tap Publish</strong> so exhibitors can see the results</li>
            </ul>
          </div>

          {/* Placement ladder */}
          <div className="overflow-hidden rounded-xl border bg-card">
            <div className="bg-green-800 px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-white">
              Placements
            </div>
            {/* SV: bulk-grade the whole class, then tweak the odd one
                (Amanda 2026-05-28). */}
            {isWusv && placedCount > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-3 py-2">
                <span className="text-xs font-medium text-muted-foreground">Grade all as</span>
                {bulkSvGradesForClass(showClass.classDefinition?.name).map((g) => (
                  <button
                    key={g.value}
                    type="button"
                    onClick={() => gradeAll(g.value as Exclude<SvGradeValue, 'disqualified'>)}
                    className="inline-flex h-8 items-center rounded-full border border-green-300 bg-green-50 px-3 text-xs font-semibold text-green-800 hover:bg-green-100 disabled:opacity-50"
                  >
                    {g.value.toUpperCase()}
                  </button>
                ))}
              </div>
            )}
            <div className="divide-y">
              {slots.map((n) => {
                const placed = placedByValue.get(n);
                const isActive = nextOpenSlot === n;
                const colour = placementColour(n);
                return (
                  <div
                    key={n}
                    className={cn(
                      'flex min-h-[58px] items-center gap-3 px-3 py-2',
                      isActive && 'border-l-4 border-se-honey bg-se-honey-soft/60 pl-2'
                    )}
                  >
                    <div
                      className={cn(
                        'flex size-10 shrink-0 items-center justify-center rounded-lg text-sm font-bold text-white',
                        colour.bg
                      )}
                    >
                      {placementLabel(n)}
                    </div>
                    <div className="min-w-0 flex-1">
                      {placed ? (
                        <>
                          <p className="text-xs font-semibold text-muted-foreground">
                            #{placed.catalogueNumber ?? '—'}
                          </p>
                          <p className="truncate text-sm font-semibold">
                            {placed.dogName}
                          </p>
                          {placed.result?.specialAward && (
                            <Badge variant="secondary" className="mt-1 text-xs bg-se-honey-soft text-se-honey-deep">
                              <Award className="mr-0.5 size-3" />
                              {placed.result.specialAward}
                            </Badge>
                          )}
                        </>
                      ) : isActive ? (
                        <p className="text-sm italic text-muted-foreground">
                          Tap a dog below to place {placementLabel(n)} →
                        </p>
                      ) : (
                        <p className="text-sm italic text-muted-foreground">—</p>
                      )}
                    </div>
                    {placed && isWusv && (
                      <Select
                        value={placed.result?.svGrade ?? 'none'}
                        onValueChange={(v) => setGrade(placed, v === 'none' ? null : (v as SvGradeValue))}
                      >
                        <SelectTrigger
                          className={cn(
                            'h-9 w-[100px] shrink-0 text-xs',
                            needGrade.includes(placed) && 'border-2 border-se-honey bg-se-honey-soft',
                          )}
                          aria-label={needGrade.includes(placed) ? `Grade needed for #${placed.catalogueNumber ?? ''}` : 'Grade'}
                        >
                          <SelectValue placeholder="Grade" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">No grade</SelectItem>
                          {svGradeOptions.map((g) => (
                            <SelectItem key={g.value} value={g.value}>
                              {g.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    {placed && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-9 shrink-0 text-muted-foreground"
                        onClick={() => clearPlacement(placed.entryClassId)}
                        title="Clear this placement"
                      >
                        <X className="size-4" />
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="flex gap-2 border-t bg-muted/40 px-3 py-2">
              <Button
                variant="outline"
                size="sm"
                className="h-10 flex-1"
                onClick={() => setExtraSlots((n) => n + 1)}
              >
                <Plus className="mr-1 size-4" />
                Add {placementLabel(totalSlots + 1)}
              </Button>
              {extraSlots > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-10"
                  onClick={() => setExtraSlots((n) => Math.max(0, n - 1))}
                  disabled={placedByValue.has(totalSlots)}
                  title="Remove last empty slot"
                >
                  Remove last
                </Button>
              )}
            </div>
          </div>

          {/* Not-yet-placed list */}
          {remaining.length > 0 && (
            <>
              <div className="mt-5 flex items-center justify-between">
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                  Not yet placed ({remaining.length})
                </p>
                {nextOpenSlot != null && (
                  <p className="text-xs text-muted-foreground">
                    Tap to place {placementLabel(nextOpenSlot)}
                  </p>
                )}
              </div>
              <div className="mt-2 space-y-2">
                {remaining.map((entry) => (
                  <DogCard
                    key={entry.entryClassId}
                    entry={entry}
                    canPlace={nextOpenSlot != null}
                    onPlace={() => placeNext(entry.entryClassId, entry.result?.specialAward ?? null)}
                    onMarkAbsent={() => setAbsent(entry.entryClassId, true)}
                    onWithhold={() => setStatus(entry.entryClassId, 'withheld', entry.result?.specialAward ?? null)}
                    onUnplaced={() => setStatus(entry.entryClassId, 'unplaced', entry.result?.specialAward ?? null)}
                    onDisqualify={isWusv ? () => setStatus(entry.entryClassId, 'disqualified', entry.result?.specialAward ?? null) : undefined}
                    onOpenSpecialAward={() => setSpecialAwardEntryId(entry.entryClassId)}
                  />
                ))}
              </div>
            </>
          )}

          {/* Withheld / Unplaced / Disqualified / Absent categories */}
          {(withheld.length > 0 || explicitlyUnplaced.length > 0 || disqualified.length > 0 || absent.length > 0) && (
            <div className="mt-5 space-y-3">
              {withheld.length > 0 && (
                <CategoryCard
                  title="Withheld"
                  tone="amber"
                  entries={withheld}
                  onClear={(id) => clearPlacement(id)}
                />
              )}
              {explicitlyUnplaced.length > 0 && (
                <CategoryCard
                  title="Unplaced"
                  tone="slate"
                  entries={explicitlyUnplaced}
                  onClear={(id) => clearPlacement(id)}
                />
              )}
              {disqualified.length > 0 && (
                <CategoryCard
                  title="Disqualified"
                  tone="red"
                  entries={disqualified}
                  onClear={(id) => clearPlacement(id)}
                />
              )}
              {absent.length > 0 && (
                <CategoryCard
                  title="Absent"
                  tone="muted"
                  entries={absent}
                  onClear={(id) => setAbsent(id, false)}
                  clearLabel="Mark present"
                />
              )}
            </div>
          )}

          {/* Publish to public — appears once at least one placement is recorded */}
          {placedCount > 0 && !isLocked && (
            <div
              className={cn(
                'mt-5 rounded-xl border p-4',
                showClass.isPublished
                  ? 'border-green-300 bg-green-50/60'
                  : readyToPublish
                    ? 'border-se-fresh-line bg-se-fresh-soft'
                    : 'border-se-line bg-se-paper2'
              )}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <div
                    className={cn(
                      'flex size-9 shrink-0 items-center justify-center rounded-full',
                      showClass.isPublished || readyToPublish ? 'bg-green-600 text-white' : 'bg-se-line2 text-se-ink2'
                    )}
                  >
                    <Globe className="size-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">
                      {showClass.isPublished
                        ? 'Live to public'
                        : readyToPublish
                          ? 'All dogs placed — publish the results'
                          : remaining.length === 0 && needGrade.length > 0
                            ? 'All dogs placed — now give each one a grade'
                            : 'Not yet visible to the public'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {showClass.isPublished
                        ? showClass.hasUnpublishedChanges
                          ? 'You have new edits since you published. Publish again to push them live.'
                          : 'Anyone viewing the show results page can see these placements.'
                        : 'Once published, results show up on the public results page.'}
                    </p>
                    {!signal && (
                      <p className="mt-1 text-xs font-medium text-se-honey-deep">
                        {showClass.isPublished
                          ? 'You can change this when the signal comes back.'
                          : 'You can publish when the signal comes back.'}
                      </p>
                    )}
                    {needGrade.length > 0 && (
                      <p className="mt-1 text-xs font-medium text-se-honey-deep">
                        Still needs a grade: {needGrade.map((e) => `#${e.catalogueNumber ?? '—'} ${e.dogName}`).join(', ')}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex gap-2">
                  {showClass.isPublished ? (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-10"
                        onClick={() => unpublishClass.mutate({ showId, showClassId: classId })}
                        disabled={!signal || unpublishClass.isPending || publishClass.isPending}
                      >
                        Unpublish
                      </Button>
                      {showClass.hasUnpublishedChanges && (
                        <Button
                          size="sm"
                          className="h-10 bg-green-700 hover:bg-green-800"
                          onClick={() => setPublishDialogOpen(true)}
                          disabled={!signal || publishClass.isPending || unpublishClass.isPending}
                        >
                          <Globe className="size-4" />
                          Publish updates
                        </Button>
                      )}
                    </>
                  ) : (
                    <Button
                      size="sm"
                      className="h-10 bg-green-700 hover:bg-green-800"
                      onClick={() => setPublishDialogOpen(true)}
                      disabled={!signal || publishClass.isPending}
                    >
                      <Globe className="size-4" />
                      Publish to public
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Publish confirmation — Amanda's "flash up a reminder" requirement */}
          <Dialog open={publishDialogOpen} onOpenChange={setPublishDialogOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Publish {showClass.classDefinition.name} results?</DialogTitle>
              </DialogHeader>
              <div className="space-y-3 text-sm">
                <div className="flex gap-2 rounded-lg border border-se-honey-line bg-se-honey-soft p-3 text-se-honey-ink">
                  <AlertTriangle className="size-5 shrink-0 text-se-honey-deep" />
                  <p>
                    <strong>Double-check your placements first.</strong> Once published,
                    everyone on the public results page can see them — including
                    exhibitors, judges, and the world at large. You can still
                    unpublish afterwards if you spot a mistake.
                  </p>
                </div>
                <p className="text-muted-foreground">
                  You're about to publish <strong>{placedCount}</strong> placement
                  {placedCount === 1 ? '' : 's'} for this class.
                </p>
                {needGrade.length > 0 && (
                  <p className="font-medium text-se-honey-deep">
                    {needGrade.length === 1 ? 'This dog has' : 'These dogs have'} no grade yet:{' '}
                    {needGrade.map((e) => `#${e.catalogueNumber ?? '—'} ${e.dogName}`).join(', ')}.
                    Pick the grade beside each one before you publish.
                  </p>
                )}
              </div>
              <div className="flex gap-2 sm:justify-end">
                <Button
                  variant="outline"
                  onClick={() => setPublishDialogOpen(false)}
                  className="h-11"
                >
                  Cancel
                </Button>
                <Button
                  className="h-11 bg-green-700 hover:bg-green-800"
                  onClick={() => {
                    publishClass.mutate({ showId, showClassId: classId });
                    setPublishDialogOpen(false);
                  }}
                  disabled={!signal || waitingHere > 0 || publishClass.isPending}
                >
                  <Globe className="size-4" />
                  Yes, publish now
                </Button>
              </div>
            </DialogContent>
          </Dialog>

          {/* Special-award dialog (one shared, scoped by selected entry id) */}
          {specialAwardEntryId && (() => {
            const entry = entries.find((e) => e.entryClassId === specialAwardEntryId);
            if (!entry) return null;
            return (
              <Dialog
                open={true}
                onOpenChange={(open) => setSpecialAwardEntryId(open ? specialAwardEntryId : null)}
              >
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Special Award — {entry.dogName}</DialogTitle>
                  </DialogHeader>
                  <div className="grid gap-2">
                    {SPECIAL_AWARDS.map((award) => (
                      <Button
                        key={award}
                        variant={entry.result?.specialAward === award ? 'default' : 'outline'}
                        className="justify-start h-11"
                        onClick={() => {
                          setSpecialAward(entry, entry.result?.specialAward === award ? null : award);
                          setSpecialAwardEntryId(null);
                        }}
                      >
                        {award}
                      </Button>
                    ))}
                    {entry.result?.specialAward && (
                      <Button
                        variant="ghost"
                        className="text-destructive h-11"
                        onClick={() => {
                          setSpecialAward(entry, null);
                          setSpecialAwardEntryId(null);
                        }}
                      >
                        <X className="mr-1 size-4" />
                        Remove Award
                      </Button>
                    )}
                  </div>
                </DialogContent>
              </Dialog>
            );
          })()}
        </div>
      )}

      {/* SV height and chest depth — Junior upwards (Mandy, 30 Sept 2026).
          Outside the results area above so it stays usable after results are
          published and locked. Which dogs get boxes is the server's
          svMeasurable (the save's own rule); the card is the one the
          secretary's Height and depth page uses too. */}
      <SvMeasurementsCard
        intro="Every dog from Junior upwards is measured. Fill these in on the day or afterwards — each one saves as soon as you move to the next box."
        entries={entries.filter((e) => e.svMeasurable)}
        onSave={(entryClassId, heightCm, depthCm) =>
          Promise.resolve(saveFor(entryClassId, () => ({ kind: 'measure', entryClassId, heightCm, depthCm })))
        }
      />

      {/* Previous / Next class navigation */}
      <div className="mt-8 flex items-center justify-between gap-2 sm:gap-4">
        {prevClass ? (
          <Button variant="outline" asChild className="h-11">
            <Link href={`/steward/shows/${showId}/classes/${prevClass.id}`}>
              <ChevronLeft className="mr-1 size-4 shrink-0" />
              Previous Class
            </Link>
          </Button>
        ) : (
          <div />
        )}
        {nextClass ? (
          <Button variant="outline" asChild className="h-11">
            <Link href={`/steward/shows/${showId}/classes/${nextClass.id}`}>
              Next Class
              <ChevronRight className="ml-1 size-4 shrink-0" />
            </Link>
          </Button>
        ) : (
          <div />
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────

interface DogCardEntry {
  entryClassId: string;
  entryId: string;
  catalogueNumber: string | null;
  dogName: string;
  exhibitorName: string | null;
  absent: boolean;
  result: {
    specialAward: string | null;
    svGrade?: SvGradeValue | null;
  } | null;
}

function DogCard({
  entry,
  canPlace,
  onPlace,
  onMarkAbsent,
  onWithhold,
  onUnplaced,
  onDisqualify,
  onOpenSpecialAward,
}: {
  entry: DogCardEntry;
  canPlace: boolean;
  onPlace: () => void;
  onMarkAbsent: () => void;
  onWithhold: () => void;
  onUnplaced: () => void;
  /** Regionals only — the judge disqualified the dog (no placing). */
  onDisqualify?: () => void;
  onOpenSpecialAward: () => void;
}) {
  return (
    <div
      className={cn(
        'group flex items-center gap-3 rounded-xl border bg-card p-2.5 transition-all',
        canPlace && 'cursor-pointer hover:border-green-700 hover:shadow-sm active:scale-[0.99]'
      )}
      onClick={(e) => {
        if (!canPlace) return;
        // Don't fire when tapping the dog row's action buttons
        const tag = (e.target as HTMLElement).closest('button,[role="menuitem"],[role="dialog"]');
        if (tag) return;
        onPlace();
      }}
    >
      <div className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-green-800 text-base font-bold text-white">
        {entry.catalogueNumber ?? '—'}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{entry.dogName}</p>
        <p className="truncate text-xs text-muted-foreground">{entry.exhibitorName}</p>
        {entry.result?.specialAward && (
          <Badge variant="secondary" className="mt-1 text-xs bg-se-honey-soft text-se-honey-deep">
            <Award className="mr-0.5 size-3" />
            {entry.result.specialAward}
          </Badge>
        )}
      </div>
      <div className="flex flex-col items-end gap-1 shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenSpecialAward();
            }}
            className={cn(
              'inline-flex h-9 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold transition-colors',
              entry.result?.specialAward
                ? 'border-se-honey bg-se-honey-soft text-se-honey-ink'
                : 'border-se-honey-line bg-se-honey-soft/60 text-se-honey-deep hover:bg-se-honey-soft'
            )}
            title="Give a Special Award (Best of Breed, etc)"
          >
            <Award className="size-3.5" />
            Award
          </button>
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex h-9 items-center gap-1 rounded-full border border-se-line2 bg-white px-2.5 text-xs font-semibold text-se-ink2 transition-colors hover:bg-se-paper2"
              title={onDisqualify ? 'Mark as absent / withheld / unplaced / disqualified' : 'Mark as absent / withheld / unplaced'}
            >
              Status
              <ChevronDown className="size-3.5" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-52 p-1.5" align="end" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-muted"
              onClick={onMarkAbsent}
            >
              <UserX className="size-4 text-se-honey-deep" />
              Mark as absent
            </button>
            <button
              type="button"
              className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-muted"
              onClick={onWithhold}
            >
              <CircleSlash className="size-4 text-se-honey-deep" />
              Mark as withheld
            </button>
            <button
              type="button"
              className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-muted"
              onClick={onUnplaced}
            >
              <CircleSlash className="size-4 text-muted-foreground" />
              Mark as unplaced
            </button>
            {onDisqualify && (
              <button
                type="button"
                className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-destructive hover:bg-destructive/10"
                onClick={onDisqualify}
              >
                <Ban className="size-4" />
                Mark as disqualified
              </button>
            )}
          </PopoverContent>
        </Popover>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────

function CategoryCard({
  title,
  tone,
  entries,
  onClear,
  clearLabel = 'Clear',
}: {
  title: string;
  tone: 'amber' | 'slate' | 'red' | 'muted';
  entries: {
    entryClassId: string;
    catalogueNumber: string | null;
    dogName: string;
    exhibitorName: string | null;
  }[];
  onClear: (entryClassId: string) => void;
  clearLabel?: string;
}) {
  const toneClasses =
    tone === 'amber'
      ? 'border-se-honey-line bg-se-honey-soft/70'
      : tone === 'slate'
        ? 'border-se-line bg-se-paper2/70'
        : tone === 'red'
          ? 'border-destructive/30 bg-destructive/5'
          : 'border-muted-foreground/10 bg-muted/30';
  const titleClasses =
    tone === 'amber'
      ? 'text-se-honey-deep'
      : tone === 'slate'
        ? 'text-se-ink2'
        : tone === 'red'
          ? 'text-destructive'
          : 'text-muted-foreground';
  return (
    <div className={cn('overflow-hidden rounded-xl border', toneClasses)}>
      <div
        className={cn(
          'px-4 py-1.5 text-[10px] font-semibold uppercase tracking-[0.18em]',
          titleClasses
        )}
      >
        {title} ({entries.length})
      </div>
      <div className="divide-y divide-white/40">
        {entries.map((e) => (
          <div key={e.entryClassId} className="flex items-center gap-3 px-3 py-2">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-white text-xs font-bold text-muted-foreground">
              {e.catalogueNumber ?? '—'}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{e.dogName}</p>
              <p className="truncate text-xs text-muted-foreground">{e.exhibitorName}</p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="min-h-11 shrink-0 text-xs"
              onClick={() => onClear(e.entryClassId)}
            >
              {clearLabel}
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

