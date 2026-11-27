'use client';

import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  Check,
  ChevronRight,
  Loader2,
  Plus,
  Search,
  UserPlus,
} from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { showCarriesJudgeOfferTerms } from '@/lib/judge-offer-terms';
import { LivesOverseasField } from '@/components/judges/judge-offer-terms-view';
import { isBreedRow, isJuniorHandlingRow, isSpecialAwardsClassesRow, type JudgeAssignmentKind } from '@/lib/judging/kinds';

// ── Types ───────────────────────────────────────────────

type Step = 'find' | 'assign' | 'confirm';

interface FoundJudge {
  id?: string; // set if from local DB
  name: string;
  kcNumber: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  kennelClubAffix: string | null;
  kcJudgeId?: string; // RKC UUID for profile lookup
  /** What the "Lives overseas" box shows: the stored flag for a judge picked
   *  from Remi; undefined (unticked) for an RKC or manual judge. */
  livesOverseas?: boolean;
  /** True once the secretary changes the box. Only then is the flag sent:
   *  untouched, the server keeps what the matched judge row already has (it
   *  may resolve to a different row than the one picked), and a new judge
   *  gets the default, living in the UK. */
  livesOverseasChanged?: boolean;
  source: 'local' | 'rkc' | 'manual';
  rkcApprovals?: { breed: string; group: string; level: number }[];
}

interface BreedSexCombo {
  /** What a judge ticked here becomes (src/lib/judging/kinds.ts). Sent with
   *  the combo: Junior Handling and a both-sexes breed judge are both "no
   *  breed, no sex", and used to be submitted as the same row. */
  kind: WizardKind;
  breedId: string | null;
  breedName: string | null;
  sex: string | null;
  selected: boolean;
  notApproved?: boolean;
  alreadyAssigned?: string; // judge name if already assigned
  isJuniorHandling?: boolean;
  isSpecialAwardsClasses?: boolean;
}

interface AddJudgeWizardProps {
  showId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pre-select a specific breed+sex when triggered from the coverage dashboard */
  prefillBreedId?: string | null;
  prefillSex?: string | null;
  /** True when the coverage cell that triggered this wizard was a Special
   *  Awards Classes cell. Routes the prefill to the SAC combo only and
   *  prevents the regular breed combo (which also matches breedId=GSD)
   *  from being auto-ticked. Fixes Amanda's bug 2026-05-15. */
  prefillSpecialAwards?: boolean;
}

import { sexLabel } from './utils';

type WizardKind = Extract<JudgeAssignmentKind, 'breed' | 'junior_handling' | 'special_awards_classes'>;

/** One key per role a combo stands for — the combo's own, and the ones an
 *  existing assignment row covers (a both-sexes breed row covers each sex). */
const comboKey = (kind: WizardKind, breedId: string | null, sex: string | null) =>
  `${kind}:${breedId ?? 'all'}:${sex ?? 'both'}`;

// ── Helpers ─────────────────────────────────────────────

const STEPS: { key: Step; label: string }[] = [
  { key: 'find', label: 'Find Judge' },
  { key: 'assign', label: 'Assign Breeds' },
  { key: 'confirm', label: 'Confirm' },
];

// ── Component ───────────────────────────────────────────

export function AddJudgeWizard({
  showId,
  open,
  onOpenChange,
  prefillBreedId,
  prefillSex,
  prefillSpecialAwards = false,
}: AddJudgeWizardProps) {
  // ── Step state ──
  const [step, setStep] = useState<Step>('find');

  // ── Find step state ──
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedJudge, setSelectedJudge] = useState<FoundJudge | null>(null);
  const [manualMode, setManualMode] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualKc, setManualKc] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [manualAffix, setManualAffix] = useState('');

  // ── Assign step state ──
  const [breedCombos, setBreedCombos] = useState<BreedSexCombo[]>([]);

  // ── Queries ──
  const utils = trpc.useUtils();
  const { data: showData } = trpc.shows.getById.useQuery(
    { id: showId },
    { refetchOnMount: 'always' }, // Ensure fresh class data after classes are added
  );
  const { data: existingAssignments } = trpc.secretary.getShowJudges.useQuery({ showId });

  const localSearchQuery = trpc.secretary.searchJudges.useQuery(
    { query: searchQuery, limit: 10 },
    { enabled: searchQuery.length >= 2 },
  );

  const kcSearchMutation = trpc.secretary.kcJudgeSearch.useMutation();
  const kcProfileMutation = trpc.secretary.kcJudgeProfile.useMutation();

  // SV regional shows draw most of their judges from overseas, so the RKC
  // database is rarely useful — skip the auto-search + hide the RKC search
  // affordance (Amanda 2026-05-19). Local Remi search still runs.
  const isWusvShow =
    (showData as { showRuleset?: 'rkc' | 'wusv' } | undefined)?.showRuleset === 'wusv';
  // "Lives overseas" only changes anything on a show that carries offer terms.
  const showHasOfferTerms = showCarriesJudgeOfferTerms(
    showData?.showType,
    (showData as { showRuleset?: 'rkc' | 'wusv' } | undefined)?.showRuleset ?? null,
  );

  // Auto-search RKC when local DB has no results and query is long enough (debounced)
  const lastAutoSearchRef = useRef('');
  useEffect(() => {
    if (
      isWusvShow ||
      searchQuery.length < 2 ||
      !localSearchQuery.isFetched ||
      (localSearchQuery.data?.length ?? 0) > 0 ||
      kcSearchMutation.isPending ||
      lastAutoSearchRef.current === searchQuery.trim().toLowerCase()
    ) {
      return;
    }
    const timer = setTimeout(() => {
      lastAutoSearchRef.current = searchQuery.trim().toLowerCase();
      kcSearchMutation.mutate({ surname: searchQuery.trim() });
    }, 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isWusvShow, searchQuery, localSearchQuery.isFetched, localSearchQuery.data?.length, kcSearchMutation.isPending]);
  const addAndAssignMutation = trpc.secretary.addAndAssignJudge.useMutation({
    onSuccess: (data) => {
      toast.success(`${data.judge.name} added — ${data.assignmentCount} assignment${data.assignmentCount !== 1 ? 's' : ''} created`);
      utils.secretary.getShowJudges.invalidate({ showId });
      utils.secretary.getJudgeCoverage.invalidate({ showId });
      utils.secretary.getChecklistAutoDetect.invalidate({ showId });
      resetAndClose();
    },
    onError: (err) => {
      toast.error(err.message ?? 'Failed to add judge');
    },
  });

  // ── Derive show breed+sex combos for the assign step ──
  const showBreedSexCombos = useMemo(() => {
    if (!showData?.showClasses) return [];
    const combos = new Map<string, { kind: WizardKind; breedId: string | null; breedName: string | null; sex: string | null; isJuniorHandling: boolean; isSpecialAwardsClasses: boolean }>();
    let hasSpecialAwardsClasses = false;
    for (const sc of showData.showClasses) {
      const isJH = sc.classDefinition?.type === 'junior_handler';
      if (sc.classDefinition?.name?.startsWith('Special Award Class')) {
        hasSpecialAwardsClasses = true;
      }
      // Junior Handling gets its own combo, separate from breed classes
      const kind: WizardKind = isJH ? 'junior_handling' : 'breed';
      // A Junior Handling judge names no breed, whatever breed the JH class
      // carries (Winter Spectacular's did); the combo is one per show.
      const breedId = isJH ? null : (sc.breed?.id ?? null);
      const key = comboKey(kind, breedId, sc.sex);
      if (!combos.has(key)) {
        combos.set(key, {
          kind,
          breedId,
          breedName: isJH ? 'Junior Handling' : (sc.breed?.name ?? null),
          sex: sc.sex,
          isJuniorHandling: isJH,
          isSpecialAwardsClasses: false,
        });
      }
    }
    const arr = Array.from(combos.values());
    // Virtual combo for the lunchtime Special Awards Classes judge — only
    // surfaced when the show has at least one Special Award Class set up.
    // Amanda's spec (2026-05-14): one judge covers all three SAC classes,
    // separate from the breed judge.
    if (hasSpecialAwardsClasses) {
      arr.push({
        kind: 'special_awards_classes',
        breedId: null,
        breedName: 'Special Awards Classes',
        sex: null,
        isJuniorHandling: false,
        isSpecialAwardsClasses: true,
      });
    }
    return arr;
  }, [showData]);

  // ── Reset ──
  const resetAndClose = useCallback(() => {
    setStep('find');
    setSearchQuery('');
    setSelectedJudge(null);
    setManualMode(false);
    setManualName('');
    setManualKc('');
    setManualEmail('');
    setManualPhone('');
    setManualAffix('');
    setBreedCombos([]);
    onOpenChange(false);
  }, [onOpenChange]);

  // ── Step transitions ──

  function goToAssign(judge: FoundJudge) {
    setSelectedJudge(judge);

    // Build a set of already-assigned breed+sex combos from existing assignments
    // Keyed by KIND as well as breed+sex: a Junior Handling row no longer
    // marks the both-sexes breed combo (or either sex) as taken.
    const assignedMap = new Map<string, string>(); // key -> judge name
    for (const a of existingAssignments ?? []) {
      if (isSpecialAwardsClassesRow(a)) {
        assignedMap.set(comboKey('special_awards_classes', null, null), a.judge.name);
      } else if (isJuniorHandlingRow(a)) {
        assignedMap.set(comboKey('junior_handling', null, null), a.judge.name);
      } else if (isBreedRow(a)) {
        // A breed row with sex=null covers both sexes
        const sexes = a.sex === null ? [null, 'dog', 'bitch'] : [a.sex];
        for (const sex of sexes) assignedMap.set(comboKey('breed', a.breedId, sex), a.judge.name);
      }
    }

    // Build breed combos, marking already-assigned ones
    const combos: BreedSexCombo[] = showBreedSexCombos.map((c) => {
      const assignedTo = assignedMap.get(comboKey(c.kind, c.breedId, c.sex));

      // Prefill rules — Amanda's 2026-05-15 bugs forced a tightening here:
      //  • If the user clicked Add on the SAC coverage cell, ONLY the SAC
      //    combo should pre-tick. Regular breed combos must stay clear
      //    even when they share the same breedId.
      //  • Otherwise (regular breed cell), the regular breed combo
      //    pre-ticks but neither SAC nor JH does — those need an
      //    explicit click because their breedId/sex shape overlaps with
      //    breed-null prefills.
      let isPrefilled = false;
      if (prefillSpecialAwards) {
        isPrefilled = !assignedTo && c.isSpecialAwardsClasses === true;
      } else if (!c.isJuniorHandling && !c.isSpecialAwardsClasses) {
        isPrefilled = !assignedTo
          && prefillBreedId !== undefined
          && c.breedId === prefillBreedId
          && (prefillSex === undefined || c.sex === prefillSex);
      }

      return {
        kind: c.kind,
        breedId: c.breedId,
        breedName: c.breedName,
        sex: c.sex,
        selected: isPrefilled,
        alreadyAssigned: assignedTo,
        isJuniorHandling: c.isJuniorHandling,
        isSpecialAwardsClasses: c.isSpecialAwardsClasses,
      };
    });

    // If judge has RKC approvals, mark unapproved breeds (skip Junior Handling — not a breed)
    if (judge.rkcApprovals && judge.rkcApprovals.length > 0) {
      const approvedBreedNames = new Set(judge.rkcApprovals.map((a) => a.breed.toLowerCase()));
      for (const combo of combos) {
        if (combo.breedName && !combo.isJuniorHandling && !approvedBreedNames.has(combo.breedName.toLowerCase())) {
          combo.notApproved = true;
        }
      }
    }

    setBreedCombos(combos);
    setStep('assign');
  }

  function selectLocalJudge(judge: NonNullable<typeof localSearchQuery.data>[number]) {
    goToAssign({
      id: judge.id,
      name: judge.name,
      kcNumber: judge.kcNumber,
      contactEmail: judge.contactEmail,
      contactPhone: judge.contactPhone,
      kennelClubAffix: judge.kennelClubAffix,
      livesOverseas: judge.livesOverseas,
      source: 'local',
    });
  }

  function selectRkcJudge(result: { name: string; kcJudgeId: string; location: string | null }) {
    // Fetch profile for breed approvals
    kcProfileMutation.mutate({ kcJudgeId: result.kcJudgeId }, {
      onSuccess: (profile) => {
        goToAssign({
          name: result.name,
          kcNumber: null, // RKC search doesn't return the KC number
          contactEmail: null,
          contactPhone: null,
          kennelClubAffix: null,
          kcJudgeId: result.kcJudgeId,
          source: 'rkc',
          rkcApprovals: profile.breeds,
        });
      },
    });
  }

  function selectManual() {
    goToAssign({
      name: manualName.trim(),
      kcNumber: manualKc.trim() || null,
      contactEmail: manualEmail.trim() || null,
      contactPhone: manualPhone.trim() || null,
      kennelClubAffix: manualAffix.trim() || null,
      source: 'manual',
    });
  }

  function handleConfirm() {
    if (!selectedJudge) return;

    if (selectedCombos.length === 0) {
      toast.error('Select at least one breed/sex combination');
      return;
    }

    // Email is only strictly required when we'll need to email this judge
    // their offer — i.e. at least one breed-class assignment. JH-only
    // judges don't get an offer email, so email is optional for them.
    const email = selectedJudge.contactEmail ?? manualEmail;
    const hasBreedAssignment = selectedCombos.some((c) => !c.isJuniorHandling);
    if (hasBreedAssignment && !email) {
      toast.error('Email is required — judges need it to receive their offer');
      return;
    }

    addAndAssignMutation.mutate({
      showId,
      name: selectedJudge.name,
      kcNumber: selectedJudge.kcNumber ?? undefined,
      contactEmail: email || undefined,
      contactPhone: selectedJudge.contactPhone ?? undefined,
      kcJudgeId: selectedJudge.kcJudgeId,
      kennelClubAffix: selectedJudge.kennelClubAffix ?? undefined,
      livesOverseas: selectedJudge.livesOverseasChanged ? selectedJudge.livesOverseas : undefined,
      assignments: selectedCombos.map((c) => ({
        kind: c.kind,
        breedId: c.breedId,
        sex: c.sex as 'dog' | 'bitch' | null,
      })),
    });
  }

  function toggleBreedCombo(index: number) {
    setBreedCombos((prev) => prev.map((c, i) => i === index ? { ...c, selected: !c.selected } : c));
  }

  // ── Render ────────────────────────────────────────────

  const currentStepIndex = STEPS.findIndex((s) => s.key === step);
  const selectedCombos = useMemo(() => breedCombos.filter((c) => c.selected), [breedCombos]);
  const selectedCount = selectedCombos.length;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) resetAndClose(); else onOpenChange(o); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="size-5" />
            Add Judge to Show
          </DialogTitle>
          <DialogDescription>
            {step === 'find' && 'Search for a judge or enter their details manually'}
            {step === 'assign' && `Select which breeds ${selectedJudge?.name} will judge`}
            {step === 'confirm' && 'Review and confirm the assignment'}
          </DialogDescription>
        </DialogHeader>

        {/* Step indicator */}
        <div className="flex items-center gap-1 mb-2">
          {STEPS.map((s, i) => (
            <div key={s.key} className="flex items-center gap-1">
              <div className={cn(
                'flex size-6 items-center justify-center rounded-full text-xs font-medium',
                i < currentStepIndex && 'bg-se-fresh-deep text-white',
                i === currentStepIndex && 'bg-primary text-primary-foreground',
                i > currentStepIndex && 'bg-muted text-muted-foreground',
              )}>
                {i < currentStepIndex ? <Check className="size-3" /> : i + 1}
              </div>
              <span className={cn(
                'text-xs',
                i === currentStepIndex ? 'font-medium' : 'text-muted-foreground',
              )}>
                {s.label}
              </span>
              {i < STEPS.length - 1 && <ChevronRight className="size-3 text-muted-foreground" />}
            </div>
          ))}
        </div>

        {/* ── Step 1: Find Judge ── */}
        {step === 'find' && (
          <div className="space-y-4">
            {/* Search input */}
            <div>
              <Label htmlFor="judge-search" className="text-sm font-medium">Judge surname</Label>
              <div className="relative mt-1">
                <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="judge-search"
                  placeholder="Type to search..."
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); setManualMode(false); kcSearchMutation.reset(); }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && searchQuery.trim().length >= 2) {
                      kcSearchMutation.mutate({ surname: searchQuery.trim() });
                    }
                  }}
                  className="h-11 pl-9"
                  autoFocus
                />
              </div>
            </div>

            {/* Local DB results */}
            {searchQuery.length >= 2 && localSearchQuery.data && localSearchQuery.data.length > 0 && (
              <div>
                <p className="mb-1.5 text-xs font-medium text-muted-foreground">
                  Judges in Remi ({localSearchQuery.data.length})
                </p>
                <div className="max-h-32 space-y-1 overflow-y-auto">
                  {localSearchQuery.data.map((j) => (
                    <button
                      key={j.id}
                      type="button"
                      onClick={() => selectLocalJudge(j)}
                      className="flex w-full items-center justify-between rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-accent"
                    >
                      <div>
                        <span className="font-medium">{j.name}</span>
                        {j.kcNumber && <span className="ml-2 text-xs text-muted-foreground">KC# {j.kcNumber}</span>}
                      </div>
                      <Badge variant="outline" className="text-xs">Select</Badge>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* RKC search trigger — hidden for SV regional shows (most
                SV judges are overseas and not in the RKC database). */}
            {!isWusvShow && searchQuery.length >= 2 && (
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => kcSearchMutation.mutate({ surname: searchQuery.trim() })}
                  disabled={kcSearchMutation.isPending}
                  className="min-h-[2.75rem]"
                >
                  {kcSearchMutation.isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Search className="size-4" />
                  )}
                  Search RKC Database
                </Button>
                {kcSearchMutation.isPending && (
                  <>
                    <span className="text-xs text-muted-foreground">This takes a few seconds...</span>
                    <button
                      type="button"
                      onClick={() => kcSearchMutation.reset()}
                      className="text-xs text-muted-foreground hover:text-destructive"
                    >
                      Cancel
                    </button>
                  </>
                )}
              </div>
            )}

            {/* RKC results — hidden for SV regional shows. */}
            {!isWusvShow && kcSearchMutation.data && (
              <div>
                <p className="mb-1.5 text-xs font-medium text-muted-foreground">
                  RKC Results ({kcSearchMutation.data.length})
                </p>
                <div className="max-h-40 space-y-1 overflow-y-auto">
                  {kcSearchMutation.data.map((j) => (
                    <button
                      key={j.kcJudgeId}
                      type="button"
                      onClick={() => selectRkcJudge(j)}
                      disabled={kcProfileMutation.isPending}
                      className={cn(
                        'flex w-full items-center justify-between rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-accent',
                        kcProfileMutation.isPending && 'opacity-50',
                      )}
                    >
                      <div>
                        <span className="font-medium">{j.name}</span>
                        {j.location && <span className="ml-2 text-xs text-muted-foreground">{j.location}</span>}
                      </div>
                      <Badge variant="outline" className="text-xs">Select</Badge>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {kcSearchMutation.isError && (
              <p className="text-sm text-destructive">{kcSearchMutation.error.message}</p>
            )}

            {kcProfileMutation.isPending && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                Loading judge approvals...
              </div>
            )}

            {/* Manual entry fallback — for SV shows this is the primary
                add path (most SV judges are overseas, not in RKC), so it
                renders as a prominent button rather than a hyperlink. */}
            <div className="border-t pt-3">
              {!manualMode ? (
                isWusvShow ? (
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    onClick={() => setManualMode(true)}
                    className="min-h-[2.75rem]"
                  >
                    <Plus className="size-4" />
                    Add judge details manually
                  </Button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setManualMode(true)}
                    className="text-sm text-primary hover:underline"
                  >
                    Not found? Enter details manually
                  </button>
                )
              ) : (
                <div className="space-y-3">
                  <p className="text-sm font-medium">Enter Judge Details</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label className="text-xs text-muted-foreground">Name *</Label>
                      <Input
                        placeholder="Full name"
                        value={manualName}
                        onChange={(e) => setManualName(e.target.value)}
                        className="h-11"
                      />
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground">
                        Email — required for breed judges (not for Junior Handling)
                      </Label>
                      <Input
                        type="email"
                        inputMode="email"
                        placeholder="judge@example.com"
                        value={manualEmail}
                        onChange={(e) => setManualEmail(e.target.value)}
                        className="h-11"
                      />
                    </div>
                    {!isWusvShow && (
                      <div>
                        <Label className="text-xs text-muted-foreground">RKC Number</Label>
                        <Input
                          placeholder="Optional"
                          value={manualKc}
                          onChange={(e) => setManualKc(e.target.value)}
                          className="h-11"
                        />
                      </div>
                    )}
                    <div>
                      <Label className="text-xs text-muted-foreground">Phone</Label>
                      <Input
                        type="tel"
                        inputMode="tel"
                        placeholder="Optional"
                        value={manualPhone}
                        onChange={(e) => setManualPhone(e.target.value)}
                        className="h-11"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Label className="text-xs text-muted-foreground">{isWusvShow ? 'Kennel Name' : 'Kennel Club Affix'}</Label>
                      <Input
                        placeholder="e.g. Sadira"
                        value={manualAffix}
                        onChange={(e) => setManualAffix(e.target.value)}
                        className="h-11"
                      />
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Shown in brackets after the judge name on the schedule
                      </p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    onClick={selectManual}
                    disabled={!manualName.trim()}
                    className="min-h-[2.75rem]"
                  >
                    Next — Assign Breeds
                    <ChevronRight className="size-4" />
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Step 2: Assign Breeds ── */}
        {step === 'assign' && selectedJudge && (
          <div className="space-y-4">
            {/* Judge summary */}
            <div className="rounded-md border bg-muted/30 px-3 py-2">
              <p className="text-sm font-medium">{selectedJudge.name}</p>
              {selectedJudge.kcNumber && (
                <p className="text-xs text-muted-foreground">KC# {selectedJudge.kcNumber}</p>
              )}
              {selectedJudge.rkcApprovals && selectedJudge.rkcApprovals.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {selectedJudge.rkcApprovals.slice(0, 8).map((a, i) => (
                    <Badge key={i} variant="outline" className="text-xs">
                      {a.breed} (L{a.level})
                    </Badge>
                  ))}
                  {selectedJudge.rkcApprovals.length > 8 && (
                    <Badge variant="outline" className="text-xs">
                      +{selectedJudge.rkcApprovals.length - 8} more
                    </Badge>
                  )}
                </div>
              )}
            </div>

            {/* Email if not yet provided — required for breed judges (to send
                the offer), optional for JH-only judges (no offer). */}
            {!selectedJudge.contactEmail && (
              <div>
                <Label className="text-xs text-muted-foreground">
                  Email — required for breed judges (not for Junior Handling)
                </Label>
                <Input
                  type="email"
                  inputMode="email"
                  placeholder="judge@example.com"
                  value={manualEmail}
                  onChange={(e) => setManualEmail(e.target.value)}
                  className="h-11"
                />
              </div>
            )}

            {/* Breed+sex selection */}
            <div>
              <p className="mb-2 text-sm font-medium">
                Which breeds will {selectedJudge.name.split(' ')[0]} judge at this show?
              </p>
              {breedCombos.length === 0 ? (
                <p className="text-sm text-muted-foreground">No classes found for this show. Add classes first.</p>
              ) : (
                <div className="max-h-48 space-y-1 overflow-y-auto">
                  {breedCombos.map((combo, i) => {
                    const notApproved = combo.notApproved;
                    const disabled = !!combo.alreadyAssigned;
                    return (
                      <label
                        key={i}
                        className={cn(
                          'flex items-center gap-3 rounded-md border px-3 py-2.5 transition-colors',
                          disabled ? 'opacity-50 cursor-not-allowed bg-muted/30' : 'cursor-pointer hover:bg-accent',
                          combo.selected && !disabled && 'border-primary bg-primary/5',
                          notApproved && !disabled && 'opacity-60',
                        )}
                      >
                        <Checkbox
                          checked={combo.selected}
                          onCheckedChange={() => !disabled && toggleBreedCombo(i)}
                          disabled={disabled}
                        />
                        <div className="flex-1 min-w-0">
                          <span className="text-sm font-medium">
                            {combo.breedName ?? (showData?.showScope === 'single_breed' ? 'Breed Classes' : 'All Breeds')}
                          </span>
                          {combo.isJuniorHandling && (
                            <Badge variant="secondary" className="ml-1.5 text-xs">JH</Badge>
                          )}
                          {combo.sex && (
                            <span className="ml-1.5 text-xs text-muted-foreground">
                              — {sexLabel(combo.sex)}
                            </span>
                          )}
                        </div>
                        {disabled && (
                          <Badge variant="outline" className="text-xs text-muted-foreground">
                            {combo.alreadyAssigned}
                          </Badge>
                        )}
                        {notApproved && !disabled && (
                          <Badge variant="outline" className="text-xs text-se-honey-deep border-se-honey-line">
                            Not on RKC approvals
                          </Badge>
                        )}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {selectedCount === 0 && breedCombos.length > 0 && (
              <p className="text-xs text-se-honey-deep">Select at least one breed/sex to assign</p>
            )}
            {selectedCount > 0 && !selectedJudge.contactEmail && !manualEmail && (
              <p className="text-xs text-se-honey-deep">An email address is required — judges need it to receive their offer</p>
            )}
            <DialogFooter className="flex-col gap-2 sm:flex-row">
              <Button variant="outline" onClick={() => setStep('find')} className="min-h-[2.75rem]">
                Back
              </Button>
              <Button
                onClick={() => setStep('confirm')}
                disabled={selectedCount === 0 || (!selectedJudge.contactEmail && !manualEmail)}
                className="min-h-[2.75rem]"
              >
                Review ({selectedCount} selected)
                <ChevronRight className="size-4" />
              </Button>
            </DialogFooter>
          </div>
        )}

        {/* ── Step 3: Confirm ── */}
        {step === 'confirm' && selectedJudge && (
          <div className="space-y-4">
            <div className="rounded-md border bg-muted/30 p-4 space-y-3">
              <div>
                <p className="text-xs text-muted-foreground">Judge</p>
                <p className="font-medium">{selectedJudge.name}</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="text-xs text-muted-foreground">Email</p>
                  <p className="text-sm">{selectedJudge.contactEmail ?? manualEmail}</p>
                </div>
                {selectedJudge.kcNumber && (
                  <div>
                    <p className="text-xs text-muted-foreground">RKC Number</p>
                    <p className="text-sm">{selectedJudge.kcNumber}</p>
                  </div>
                )}
              </div>
              <div>
                <Label htmlFor="affix-confirm" className="text-xs text-muted-foreground">
                  {isWusvShow ? 'Kennel Name' : 'Kennel Club Affix'}
                </Label>
                <Input
                  id="affix-confirm"
                  placeholder="e.g. Sadira"
                  value={selectedJudge.kennelClubAffix ?? ''}
                  onChange={(e) =>
                    setSelectedJudge({ ...selectedJudge, kennelClubAffix: e.target.value || null })
                  }
                  className="h-10"
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Shown in brackets after the judge name on the schedule
                </p>
              </div>
              {showHasOfferTerms && (
                <LivesOverseasField
                  id="wizard-lives-overseas"
                  checked={selectedJudge.livesOverseas ?? false}
                  onCheckedChange={(next) => setSelectedJudge({ ...selectedJudge, livesOverseas: next, livesOverseasChanged: true })}
                  className="bg-background"
                />
              )}
              <div>
                <p className="text-xs text-muted-foreground">
                  Judging ({selectedCount} assignment{selectedCount !== 1 ? 's' : ''})
                </p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {selectedCombos.map((c, i) => (
                    <Badge key={i} variant="secondary" className="text-xs">
                      {c.breedName ?? (showData?.showScope === 'single_breed' ? 'Breed Classes' : 'All Breeds')}
                      {c.sex && ` — ${sexLabel(c.sex)}`}
                    </Badge>
                  ))}
                </div>
              </div>
            </div>

            <DialogFooter className="flex-col gap-2 sm:flex-row">
              <Button variant="outline" onClick={() => setStep('assign')} className="min-h-[2.75rem]">
                Back
              </Button>
              <Button
                onClick={handleConfirm}
                disabled={addAndAssignMutation.isPending}
                className="min-h-[2.75rem]"
              >
                {addAndAssignMutation.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Check className="size-4" />
                )}
                Add Judge to Show
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
