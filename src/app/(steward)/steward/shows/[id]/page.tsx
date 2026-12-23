'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import { format, parseISO } from 'date-fns';
import {
  ArrowLeft,
  Award,
  CheckCircle2,
  ChevronRight,
  Clock,
  Loader2,
  Lock,
  Mail,
  Search,
  Send,
  Trophy,
  Users,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { isMultiBreedShow } from '@/lib/class-order';
import { trpc } from '@/lib/trpc';
import { saveTrouble } from '@/lib/save-problem';
import { WaitingToSend, useHasSignal, useKeepClasses } from '@/components/steward/steward-outbox';
import type { AchievementType } from '@/lib/placements';
import { resolveTopAwards, buildPlacementIndex, eligibleCandidates, isMostPromisingClass } from '@/lib/top-awards';
import { ShowAwardsPanel } from '@/components/awards/show-awards-panel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { Progress } from '@/components/ui/progress';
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export default function StewardShowPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: showId } = use(params);
  // A group or all-breed show has hundreds of classes, so its page is in
  // parts with a find box. What was typed is still there on coming back from a class.
  const findKey = `steward-find:${showId}`;
  const [part, setPart] = useState<'classes' | 'awards' | 'judges'>('classes');
  const [find, setFind] = useState(() => (typeof window === 'undefined' ? '' : (window.sessionStorage.getItem(findKey) ?? '')));
  const { data: classes, isLoading } =
    trpc.steward.getShowClasses.useQuery({ showId });
  const { data: summary } =
    trpc.steward.getResultsSummary.useQuery({ showId });
  const { data: showData } =
    trpc.shows.getById.useQuery({ id: showId });
  const { data: existingAchievements } =
    trpc.steward.getShowAchievements.useQuery({ showId });
  const { data: liveResults } =
    trpc.steward.getLiveResults.useQuery({ showId });
  const { data: lockStatus } =
    trpc.steward.getResultsLockStatus.useQuery({ showId });
  const { data: judgeApprovals } =
    trpc.steward.getJudgeApprovalStatus.useQuery({ showId });

  const signal = useHasSignal();
  useKeepClasses(showId, classes, { startDate: showData?.startDate });

  if (isLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!classes && !signal) {
    return (
      <div className="text-center text-muted-foreground">
        This show isn&apos;t on your phone yet. It will open when the signal comes back.
      </div>
    );
  }

  if (!classes) {
    return (
      <div className="rounded-xl border bg-card p-6 text-center sm:p-8">
        <div className="text-4xl font-bold text-muted-foreground/30">?</div>
        <h2 className="mt-3 text-lg font-semibold">Show not found</h2>
        <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
          This show may have been removed, or you may not be assigned as a steward.
        </p>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Link href="/steward">
            <Button variant="default" className="min-h-[2.75rem]">
              <ArrowLeft className="size-4" />
              Back to My Shows
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  const judged = summary?.judgedClasses ?? 0;
  const total = summary?.totalClasses ?? classes.length;
  const progress = total > 0 ? Math.round((judged / total) * 100) : 0;

  // Public-visibility counts, from the per-class flags getShowClasses returns.
  // A judged class isn't public until the steward taps Publish — surface how
  // many are still waiting so nothing quietly stays hidden from exhibitors.
  const liveCount = classes.filter((c) => c.isPublished).length;
  const judgedCount = classes.filter((c) => c.hasResults).length;
  const notLiveCount = Math.max(0, judgedCount - liveCount);

  // Group by breed
  const breedMap = new Map<
    string,
    typeof classes
  >();
  for (const sc of classes) {
    const breedName = sc.breedHeading;
    if (!breedMap.has(breedName)) breedMap.set(breedName, []);
    breedMap.get(breedName)!.push(sc);
  }
  const breeds = Array.from(breedMap.entries()).sort(([a], [b]) =>
    a.localeCompare(b)
  );

  const multiBreed = isMultiBreedShow(showData);
  const wanted = multiBreed ? find.trim().toLowerCase() : '';
  const listed = !wanted
    ? breeds
    : /^\d+$/.test(wanted)
      ? breeds
          .map(([name, rows]) => [name, rows.filter((sc) => String(sc.classNumber ?? '').startsWith(wanted))] as [string, typeof rows])
          .filter(([, rows]) => rows.length > 0)
      : breeds.filter(([name]) => name.toLowerCase().includes(wanted));
  const lockedBanner = lockStatus?.locked && (
    <div className="mt-4 flex items-center gap-2 rounded-lg border border-se-honey-line bg-se-honey-soft p-3 text-sm text-se-honey-deep">
      <Lock className="size-4 shrink-0" />
      <p>Results have been published. Contact the secretary to make changes.</p>
    </div>
  );

  return (
    <div>
      <Link
        href="/steward"
        className="inline-flex items-center gap-1 text-xs sm:text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-3.5 sm:size-4" />
        My Shows
      </Link>

      {/* Progress section */}
      <div className="mt-3 sm:mt-4">
        <div className="flex items-center justify-between text-xs sm:text-sm">
          <span className="font-medium">
            {judged} of {total} classes judged
          </span>
          <span className="text-muted-foreground">{progress}%</span>
        </div>
        <Progress value={progress} className="mt-2 h-2" />
        {judgedCount > 0 && (
          <p className="mt-1.5 text-xs text-muted-foreground">
            {judgedCount} judged · {liveCount} live to public
            {notLiveCount > 0 && (
              <span className="text-se-honey-deep"> · {notLiveCount} not yet live</span>
            )}
          </p>
        )}
      </div>

      {multiBreed && (
        <>
          {lockedBanner}
          <div role="tablist" className="mt-4 grid auto-cols-fr grid-flow-col gap-1 rounded-lg bg-muted p-1">
            {([['classes', 'Classes'], ['awards', 'Awards'], ...(judgeApprovals?.length ? [['judges', 'Judges']] : [])] as [typeof part, string][]).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={part === key}
                onClick={() => setPart(key)}
                className={cn('min-h-[2.75rem] rounded-md text-sm font-semibold', part === key ? 'bg-white shadow-sm' : 'text-muted-foreground')}
              >
                {label}
              </button>
            ))}
          </div>
          {part === 'classes' && (
            <div className="relative mt-4">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={find}
                onChange={(e) => { setFind(e.target.value); window.sessionStorage.setItem(findKey, e.target.value); }}
                placeholder="Find a breed or class number"
                aria-label="Find a breed or class number"
                className="h-11 pl-9"
              />
              {listed.length === 0 && <p className="mt-3 text-sm text-muted-foreground">Nothing at this show matches that.</p>}
            </div>
          )}
          {part === 'awards' && <StewardShowAwards showId={showId} />}
        </>
      )}

      {/* Classes grouped by breed */}
      {(!multiBreed || part === 'classes') && (
      <div className="mt-4 sm:mt-6 space-y-4 sm:space-y-6">
        {listed.map(([breedName, breedClasses]) => (
          <div key={breedName}>
            {breeds.length > 1 && (
              <h2 className="mb-2 text-xs sm:text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                {breedName}
              </h2>
            )}
            <div className="space-y-1">
              {breedClasses.map((sc) => (
                <Link
                  key={sc.id}
                  href={`/steward/shows/${showId}/classes/${sc.id}`}
                  className="flex items-center gap-2 sm:gap-3 rounded-lg border p-2.5 sm:p-3 transition-colors hover:bg-muted/30 active:bg-muted/50"
                >
                  {sc.hasResults ? (
                    <CheckCircle2 className="size-5 shrink-0 text-se-fresh-deep" />
                  ) : (
                    <div className="size-5 shrink-0 rounded-full border-2 border-muted-foreground/20" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      {sc.classNumber != null && (
                        <span className="text-xs font-bold text-muted-foreground">
                          #{sc.classNumber}
                        </span>
                      )}
                      <span className="font-medium text-xs sm:text-sm">
                        {sc.classDefinition.name}
                      </span>
                      {sc.sex && (
                        <Badge
                          variant="outline"
                          className="text-xs capitalize"
                        >
                          {sc.sex}
                        </Badge>
                      )}
                      {sc.isPublished && (
                        <Badge className="bg-se-fresh-soft text-se-fresh-deep text-[10px] uppercase tracking-wider">
                          Live
                        </Badge>
                      )}
                      {sc.hasResults && !sc.isPublished && (
                        <Badge variant="outline" className="border-se-honey-line bg-se-honey-soft text-se-honey-deep text-[10px] uppercase tracking-wider">
                          Not published
                        </Badge>
                      )}
                      <WaitingToSend classId={sc.id} />
                      {sc.hasUnpublishedChanges && (
                        <Badge variant="outline" className="border-se-honey-line bg-se-honey-soft text-se-honey-deep text-[10px]">
                          Updates pending
                        </Badge>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                      <Users className="size-3" />
                      {sc.entryCount} {sc.entryCount === 1 ? 'entry' : 'entries'}
                      {sc.absentCount > 0 && (
                        <span className="ml-1 text-se-honey-deep">
                          ({sc.absentCount} abs)
                        </span>
                      )}
                      {sc.resultsCount > 0 && (
                        <span className="ml-1 text-se-fresh-deep">
                          ({sc.resultsCount} placed)
                        </span>
                      )}
                    </div>
                  </div>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground/40" />
                </Link>
              ))}
            </div>
          </div>
        ))}
      </div>
      )}

      {!multiBreed && lockedBanner}

      {/* A breed club's top awards */}
      {judged > 0 && showData && !multiBreed && (
        <TopAwardsSection
          showId={showId}
          showDate={showData.startDate}
          showType={showData.showType}
          showRuleset={(showData as { showRuleset?: string }).showRuleset}
          customAwards={
            (showData as { scheduleData?: { bestAwards?: string[] } | null })
              .scheduleData?.bestAwards ?? []
          }
          liveResults={liveResults}
          existingAchievements={existingAchievements ?? []}
        />
      )}

      {/* Judge Approval Section */}
      {judgeApprovals && judgeApprovals.length > 0 && (!multiBreed || part === 'judges') && (
        <JudgeApprovalSection
          showId={showId}
          judges={judgeApprovals}
          isLocked={lockStatus?.locked ?? false}
          hasAnyResults={judged > 0}
        />
      )}
    </div>
  );
}

// ── A group or all-breed show's awards ────────────────────

function StewardShowAwards({ showId }: { showId: string }) {
  const utils = trpc.useUtils();
  const { data: areas } = trpc.steward.getShowAwards.useQuery({ showId }, { refetchInterval: 10_000 });
  const done = {
    onSettled: () => utils.steward.getShowAwards.invalidate({ showId }),
    onError: (err: unknown) => { toast.error(saveTrouble(err).message); },
    networkMode: 'always' as const,
  };
  const setAward = trpc.steward.setShowAward.useMutation(done);
  const setPublished = trpc.steward.setShowAwardsPublished.useMutation(done);
  if (!areas) return null;
  return (
    <div className="mt-4">
      <ShowAwardsPanel
        areas={areas}
        isPending={setAward.isPending || setPublished.isPending}
        onSet={(slotKey, dogId) => setAward.mutate({ showId, slotKey, dogId })}
        onPublish={(areaKey, published) => setPublished.mutate({ showId, areaKey, published })}
      />
    </div>
  );
}

// ── A breed club's top awards ─────────────────────────────

interface TopAwardsSectionProps {
  showId: string;
  showDate: string;
  showType: string;
  showRuleset?: string;
  customAwards?: string[];
  liveResults?: {
    breedGroups: {
      breedName: string;
      classes: {
        className: string;
        results: {
          placement: number | null;
          dogId: string | null;
          dogName: string;
          dogSex: string | null;
          dogDateOfBirth: string | null;
          exhibitorName: string;
          catalogueNumber: string | null;
        }[];
      }[];
    }[];
  };
  existingAchievements: {
    id: string;
    dogId: string;
    type: string;
    publishedAt: Date | null;
    dog?: { id: string; registeredName: string; breed?: { name: string } | null } | null;
  }[];
}

function TopAwardsSection({
  showId,
  showDate,
  showType,
  showRuleset,
  customAwards,
  liveResults,
  existingAchievements,
}: TopAwardsSectionProps) {
  const isWusv = showRuleset === 'wusv';
  const utils = trpc.useUtils();

  const recordAchievement = trpc.steward.recordAchievement.useMutation({
    onSuccess: () => {
      utils.steward.getShowAchievements.invalidate({ showId });
      toast.success('Achievement recorded');
    },
    onError: (err) => toast.error(saveTrouble(err).message),
    networkMode: 'always',
  });

  const removeAchievement = trpc.steward.removeAchievement.useMutation({
    onSuccess: () => {
      utils.steward.getShowAchievements.invalidate({ showId });
      toast.success('Achievement removed');
    },
    onError: (err) => toast.error(saveTrouble(err).message),
    networkMode: 'always',
  });

  const publishAchievement = trpc.steward.publishAchievement.useMutation({
    onSuccess: () => {
      utils.steward.getShowAchievements.invalidate({ showId });
      toast.success('Award published — now live to the public');
    },
    onError: (err) => toast.error(saveTrouble(err).message),
    networkMode: 'always',
  });

  const unpublishAchievement = trpc.steward.unpublishAchievement.useMutation({
    onSuccess: () => {
      utils.steward.getShowAchievements.invalidate({ showId });
      toast.success('Award hidden from the public');
    },
    onError: (err) => toast.error(saveTrouble(err).message),
    networkMode: 'always',
  });

  type CandidateDog = { dogId: string; dogName: string; dogSex: string | null; dogDateOfBirth: string | null; exhibitorName: string; catalogueNumber: string | null };

  // ── SV / WUSV regional top awards (Amanda 2026-05-28) ──────────────
  // Regionals have NO Best of Breed / CCs / BIS — only four awards:
  // Most Promising Young Dog/Bitch (from the young-class winners — the
  // shared `isMostPromisingClass`: Minor Puppy, Puppy, Junior, both coats;
  // Baby Puppy is NOT in the pool) and Best Dog/Bitch (from the Yearling,
  // Adult, Working winners).
  if (isWusv) {
    const SV_ADULT = new Set(['Yearling', 'Adult', 'Working']);
    const stripSv = (n: string) => n.replace(/^SV\s+/, '').trim();
    const young: CandidateDog[] = [];
    const adult: CandidateDog[] = [];
    const addUnique = (list: CandidateDog[], r: CandidateDog) => {
      if (!r.dogId || list.some((x) => x.dogId === r.dogId)) return;
      list.push(r);
    };
    if (liveResults) {
      for (const bg of liveResults.breedGroups) {
        for (const cls of bg.classes) {
          const w = cls.results.find((r) => r.placement === 1);
          if (!w?.dogId) continue;
          const cand: CandidateDog = {
            dogId: w.dogId,
            dogName: w.dogName,
            dogSex: w.dogSex ?? null,
            dogDateOfBirth: w.dogDateOfBirth ?? null,
            exhibitorName: w.exhibitorName,
            catalogueNumber: w.catalogueNumber,
          };
          const age = stripSv(cls.className);
          if (isMostPromisingClass(cls.className)) addUnique(young, cand);
          else if (SV_ADULT.has(age)) addUnique(adult, cand);
        }
      }
    }

    const SV_AWARDS: { type: AchievementType; label: string; pool: CandidateDog[]; sex: 'dog' | 'bitch' }[] = [
      { type: 'most_promising_young_dog', label: 'Most Promising Young Dog', pool: young, sex: 'dog' },
      { type: 'most_promising_young_bitch', label: 'Most Promising Young Bitch', pool: young, sex: 'bitch' },
      { type: 'best_dog', label: 'Best Dog', pool: adult, sex: 'dog' },
      { type: 'best_bitch', label: 'Best Bitch', pool: adult, sex: 'bitch' },
    ];

    if (young.length === 0 && adult.length === 0) return null;

    return (
      <div className="mt-6 sm:mt-8 space-y-4">
        <div className="flex items-center gap-2">
          <Trophy className="size-5 text-se-honey-deep" />
          <h2 className="text-sm sm:text-base font-semibold">Top Awards</h2>
        </div>
        <p className="text-xs text-muted-foreground">
          Most Promising Young Dog &amp; Bitch are chosen from the Minor Puppy,
          Puppy &amp; Junior class winners; Best Dog &amp; Bitch from the
          Yearling, Adult &amp; Working winners.
        </p>
        <div className="rounded-lg border p-3 sm:p-4 space-y-3">
          {SV_AWARDS.map((award) => {
            const candidates = award.pool.filter((w) => w.dogSex === award.sex);
            const existing = existingAchievements.find(
              (a) => a.type === award.type && award.pool.some((w) => w.dogId === a.dogId),
            );
            return (
              <AwardSelect
                key={award.type}
                label={award.label}
                type={award.type}
                existingDogId={existing?.dogId}
                existingDogName={existing?.dog?.registeredName}
                isPublished={!!existing?.publishedAt}
                candidates={candidates}
                onRecord={(dogId, type) => recordAchievement.mutate({ showId, dogId, type, date: showDate })}
                onRemove={(dogId, type) => removeAchievement.mutate({ showId, dogId, type })}
                onPublish={(dogId, type) => publishAchievement.mutate({ showId, dogId, type })}
                onUnpublish={(dogId, type) => unpublishAchievement.mutate({ showId, dogId, type })}
              />
            );
          })}
        </div>
      </div>
    );
  }

  // Nothing to choose from until a class has a winner.
  if (!liveResults?.breedGroups.some((bg) => bg.classes.some((c) => c.results.some((r) => r.placement === 1 && r.dogId)))) return null;

  // Driven by the show's OWN configured Best Awards list (#98), so it always
  // matches what the club gives, and flows to the results page and dog profiles.
  const topAwards = resolveTopAwards(showType, customAwards, showRuleset);
  if (topAwards.length === 0) return null;

  // Eligibility (#98 — the RKC "beaten" rule) runs through the shared engine
  // in lib/top-awards so the steward and secretary surfaces provably agree.
  // Scan EVERY breed group's classes, not just breedGroups[0] — otherwise a
  // breed-tagged class (e.g. BAGSD's Veteran, which sorts after "Any Breed")
  // is invisible to the pool and Best Veteran can never be filled. Keys are
  // qualified by breed group so identically-named classes across groups aren't
  // conflated by the beaten-rule matcher.
  type Cand = { dogId: string; dogName: string; sex: string | null; exhibitorName: string; catalogueNumber: string | null };
  const allClasses = (liveResults?.breedGroups ?? []).flatMap((bg) =>
    bg.classes.map((cls) => ({
      key: `${bg.breedName}:::${cls.className}`,
      className: cls.className,
      results: cls.results,
    })),
  );
  const dogInfo = new Map<string, Cand>();
  for (const cls of allClasses) {
    for (const r of cls.results) {
      if (!r.dogId || r.placement == null || dogInfo.has(r.dogId)) continue;
      dogInfo.set(r.dogId, {
        dogId: r.dogId, dogName: r.dogName, sex: r.dogSex ?? null,
        exhibitorName: r.exhibitorName, catalogueNumber: r.catalogueNumber,
      });
    }
  }
  const placedDogs = Array.from(dogInfo.values());
  const index = buildPlacementIndex(allClasses, showDate);
  return (
    <div className="mt-6 sm:mt-8 space-y-4">
      <div className="flex items-center gap-2">
        <Trophy className="size-5 text-se-honey-deep" />
        <h2 className="text-sm sm:text-base font-semibold">Top Awards</h2>
      </div>
      <p className="text-xs text-muted-foreground">
        At the end of judging, the judge announces these awards. Pick each winner
        here, then tap Publish to make it public. Only dogs that weren&apos;t beaten
        in their classes appear in each list.
      </p>
      <div className="rounded-lg border p-3 sm:p-4 space-y-3">
        {topAwards.map((award) => {
          const candidates = eligibleCandidates(award, placedDogs, index, existingAchievements);
          const existing = existingAchievements.find((a) => a.type === award.type);
          if (candidates.length === 0 && !existing) {
            return (
              <div key={award.type} className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                <span className="text-xs sm:text-sm font-medium sm:w-44 sm:shrink-0 sm:truncate" title={award.name}>
                  {award.name}
                </span>
                <p className="flex-1 text-xs italic text-muted-foreground">
                  No eligible dogs yet — winners appear here as classes are judged.
                </p>
              </div>
            );
          }
          return (
            <AwardSelect
              key={award.type}
              label={award.name}
              type={award.type}
              existingDogId={existing?.dogId}
              existingDogName={existing?.dog?.registeredName}
              isPublished={!!existing?.publishedAt}
              candidates={candidates}
              onRecord={(dogId, type) => recordAchievement.mutate({ showId, dogId, type, date: showDate })}
              onRemove={(dogId, type) => removeAchievement.mutate({ showId, dogId, type })}
              onPublish={(dogId, type) => publishAchievement.mutate({ showId, dogId, type })}
              onUnpublish={(dogId, type) => unpublishAchievement.mutate({ showId, dogId, type })}
            />
          );
        })}
      </div>
    </div>
  );
}

// ── Judge Approval Section ───────────────────────────────
function JudgeApprovalSection({
  showId,
  judges,
  isLocked,
  hasAnyResults,
}: {
  showId: string;
  judges: {
    judgeId: string;
    judgeName: string;
    contactEmail: string | null;
    breeds: string[];
    approvalStatus: string | null;
    approvalSentAt: Date | null;
    approvedAt: Date | null;
    approvalNote: string | null;
  }[];
  isLocked: boolean;
  hasAnyResults: boolean;
}) {
  const utils = trpc.useUtils();
  // Which judge we're about to email — drives the confirm dialog. Emailing a
  // judge is irreversible-ish (they get a "please confirm" mail), so it gets the
  // same "are you sure?" treatment publishing a class does.
  const [confirmJudge, setConfirmJudge] = useState<{ judgeId: string; judgeName: string } | null>(null);

  const submitApproval = trpc.steward.submitForJudgeApproval.useMutation({
    onSuccess: () => {
      utils.steward.getJudgeApprovalStatus.invalidate({ showId });
      toast.success('Approval request sent to judge');
      setConfirmJudge(null);
    },
    onError: (err) => toast.error(saveTrouble(err).message),
    networkMode: 'always',
  });

  return (
    <div className="mt-6 sm:mt-8 space-y-4">
      <div className="flex items-center gap-2">
        <Mail className="size-5 text-se-fresh-deep" />
        <h2 className="text-sm sm:text-base font-semibold">Judge Approval</h2>
      </div>
      <p className="text-xs text-muted-foreground">
        When you've finished recording results for a judge, submit for their digital approval.
      </p>

      <div className="space-y-2">
        {judges.map((judge) => (
          <div
            key={judge.judgeId}
            className="rounded-lg border p-3 space-y-2"
          >
            <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{judge.judgeName}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {judge.breeds.length > 0 ? judge.breeds.join(', ') : 'All breeds'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {judge.approvalStatus === 'approved' ? (
                  <Badge className="bg-se-fresh-soft text-se-fresh-deep text-xs gap-1">
                    <CheckCircle2 className="size-3" />
                    Approved
                  </Badge>
                ) : judge.approvalStatus === 'pending' ? (
                  <Badge className="bg-se-honey-soft text-se-honey-deep text-xs gap-1">
                    <Clock className="size-3" />
                    Awaiting
                  </Badge>
                ) : judge.approvalStatus === 'declined' ? (
                  <Badge className="bg-destructive/10 text-destructive text-xs gap-1">
                    <XCircle className="size-3" />
                    Query
                  </Badge>
                ) : null}
              </div>
            </div>

            {judge.approvalNote && (
              <p className="text-xs italic text-se-honey-deep">"{judge.approvalNote}"</p>
            )}

            {!judge.contactEmail ? (
              <p className="text-xs text-red-500">
                No email on file — ask the secretary to add one.
              </p>
            ) : !judge.approvalStatus ? (
              <>
                <Button
                  size="sm"
                  className="h-9 w-full bg-blue-600 hover:bg-blue-700 sm:w-auto"
                  disabled={submitApproval.isPending || isLocked || !hasAnyResults}
                  onClick={() =>
                    setConfirmJudge({ judgeId: judge.judgeId, judgeName: judge.judgeName })
                  }
                >
                  <Send className="mr-1 size-3" />
                  Submit for Approval
                </Button>
                {!hasAnyResults && (
                  <p className="text-xs text-muted-foreground">
                    Available once you&apos;ve recorded results.
                  </p>
                )}
              </>
            ) : judge.approvalStatus === 'declined' ? (
              <Button
                variant="outline"
                size="sm"
                className="h-9 w-full sm:w-auto"
                disabled={submitApproval.isPending || isLocked}
                onClick={() =>
                  setConfirmJudge({ judgeId: judge.judgeId, judgeName: judge.judgeName })
                }
              >
                <Send className="mr-1 size-3" />
                Resubmit
              </Button>
            ) : null}
          </div>
        ))}
      </div>

      {/* Confirm before emailing the judge — mirrors the publish confirmation. */}
      <Dialog open={confirmJudge != null} onOpenChange={(open) => !open && setConfirmJudge(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send results to {confirmJudge?.judgeName} for approval?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            This emails {confirmJudge?.judgeName} asking them to confirm the
            results you&apos;ve recorded. Ready?
          </p>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" className="h-11" onClick={() => setConfirmJudge(null)}>
              Cancel
            </Button>
            <Button
              className="h-11 bg-blue-600 hover:bg-blue-700"
              disabled={submitApproval.isPending}
              onClick={() =>
                confirmJudge && submitApproval.mutate({ showId, judgeId: confirmJudge.judgeId })
              }
            >
              <Send className="mr-1 size-4" />
              Yes, send
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// Reusable award select dropdown
export function AwardSelect({
  label,
  type,
  existingDogId,
  existingDogName,
  isPublished,
  candidates,
  onRecord,
  onRemove,
  onPublish,
  onUnpublish,
}: {
  label: string;
  type: AchievementType;
  existingDogId?: string;
  /** Display name of the recorded holder — needed so they still render as a
   *  visible, selected option when they've fallen out of `candidates` (a
   *  class re-judge, class-order edit, …). Without this the Select's `value`
   *  has no matching item and Radix shows an empty box: Mandy could neither
   *  see nor publish the recorded award, and once deleted one believing it
   *  was unset. */
  existingDogName?: string | null;
  isPublished: boolean;
  candidates: { dogId: string; dogName: string; catalogueNumber: string | null; exhibitorName: string }[];
  onRecord: (dogId: string, type: AchievementType) => void;
  onRemove: (dogId: string, type: AchievementType) => void;
  onPublish: (dogId: string, type: AchievementType) => void;
  onUnpublish: (dogId: string, type: AchievementType) => void;
}) {
  const holderMissing =
    !!existingDogId && !candidates.some((c) => c.dogId === existingDogId);
  const options = holderMissing
    ? [
        ...candidates,
        {
          dogId: existingDogId!,
          dogName: `${existingDogName ?? 'Recorded dog'} (recorded)`,
          catalogueNumber: null,
          exhibitorName: '',
        },
      ]
    : candidates;
  return (
    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
      <span
        className="text-xs sm:text-sm font-medium sm:w-44 sm:shrink-0 sm:truncate"
        title={label}
      >
        {label}
      </span>
      <div className="flex flex-1 items-center gap-2">
        <Select
          value={existingDogId ?? 'none'}
          onValueChange={(dogId) => {
            if (dogId === 'none') {
              if (existingDogId) onRemove(existingDogId, type);
            } else {
              if (existingDogId && existingDogId !== dogId) {
                onRemove(existingDogId, type);
              }
              onRecord(dogId, type);
            }
          }}
        >
          <SelectTrigger className="h-11 flex-1 text-xs sm:text-sm">
            <SelectValue placeholder="Select winner..." />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">— None —</SelectItem>
            {options.map((w) => (
              <SelectItem key={w.dogId} value={w.dogId}>
                {w.catalogueNumber ? `#${w.catalogueNumber} ` : ''}{w.dogName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {existingDogId &&
          (isPublished ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-11 shrink-0 gap-1 border-green-300 bg-green-50 text-green-800 hover:bg-green-100"
              onClick={() => onUnpublish(existingDogId, type)}
              title="Hide this award from the public again"
            >
              <CheckCircle2 className="size-4" />
              Live
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              className="h-11 shrink-0 gap-1 bg-green-700 hover:bg-green-800"
              onClick={() => onPublish(existingDogId, type)}
              title="Publish this award to the public results page"
            >
              <Send className="size-4" />
              Publish
            </Button>
          ))}
      </div>
    </div>
  );
}
