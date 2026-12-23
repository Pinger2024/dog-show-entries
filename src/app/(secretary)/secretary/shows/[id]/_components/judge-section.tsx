'use client';

import { useState, useMemo } from 'react';
import {
  Check,
  ChevronDown,
  ChevronsUpDown,
  Download,
  FileCheck,
  Pencil,
  Gavel,
  Loader2,
  Mail,
  Plus,
  PoundSterling,
  RefreshCw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/utils';
import { buildJudgeBreedAndClassification, showBreedNamesForJudging } from '@/lib/judge-breed-classification';
import { formatCurrency, poundsToPence, penceToPoundsString } from '@/lib/date-utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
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
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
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
import { contractStageConfig } from '../_lib/show-utils';
import { JudgeCoverageDashboard } from '@/components/judges/judge-coverage-dashboard';
import { AddJudgeWizard } from '@/components/judges/add-judge-wizard';
import { GroupJudgesPanel } from '@/components/judges/group-judges-panel';
import { displayShowTypeLabel } from '@/lib/show-types';
import { judgeOfferTerms, showCarriesJudgeOfferTerms, LIVES_OVERSEAS_LABEL } from '@/lib/judge-offer-terms';
import { isPanelRow } from '@/lib/judging/kinds';
import { isMultiBreedShow } from '@/lib/class-order';
import type { ClassNeed } from '@/lib/judging/class-judge';
import {
  JudgeOfferTermsPreview,
  AlreadyAgreedAnswer,
  LivesOverseasField,
} from '@/components/judges/judge-offer-terms-view';

function formatContractTimeline(contract: {
  offerSentAt: Date | string | null;
  acceptedAt: Date | string | null;
  confirmedAt: Date | string | null;
  declinedAt: Date | string | null;
}): string {
  const short = (d: Date | string) =>
    new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const parts: string[] = [];
  if (contract.offerSentAt) parts.push(`Offer sent ${short(contract.offerSentAt)}`);
  if (contract.acceptedAt) parts.push(`Accepted ${short(contract.acceptedAt)}`);
  if (contract.confirmedAt) parts.push(`Confirmed ${short(contract.confirmedAt)}`);
  if (contract.declinedAt) parts.push(`Declined ${short(contract.declinedAt)}`);
  return parts.join(' · ');
}

export function JudgesSection({ showId }: { showId: string }) {
  const [adding, setAdding] = useState(false);
  const [judgeName, setJudgeName] = useState('');
  const [judgeKc, setJudgeKc] = useState('');
  const [judgeEmail, setJudgeEmail] = useState('');
  const [selectedJudgeId, setSelectedJudgeId] = useState('');
  const [judgePopoverOpen, setJudgePopoverOpen] = useState(false);
  const [selectedBreedIds, setSelectedBreedIds] = useState<string[]>([]);
  const [breedPopoverOpen, setBreedPopoverOpen] = useState(false);
  const [selectedRingId, setSelectedRingId] = useState('');
  const [selectedSexFilter, setSelectedSexFilter] = useState('both');
  const [offerDialogOpen, setOfferDialogOpen] = useState(false);
  const [offerJudgeId, setOfferJudgeId] = useState('');
  const [offerEmail, setOfferEmail] = useState('');
  const [offerNotes, setOfferNotes] = useState('');
  const [offerHotel, setOfferHotel] = useState('');
  const [offerTravel, setOfferTravel] = useState('');
  const [offerOther, setOfferOther] = useState('');
  const [offerExpenseNotes, setOfferExpenseNotes] = useState('');
  // The judge's "lives overseas" flag as shown in the offer dialog. Saved to
  // the judge the moment it changes; the send path reads the saved flag.
  const [offerLivesOverseas, setOfferLivesOverseas] = useState(false);
  // The standard-terms block in the offer dialog starts open on a wide
  // screen and closed on a phone, where it would push the form out of sight.
  const [offerTermsOpen, setOfferTermsOpen] = useState(false);
  // RKC judge search state
  const [kcSearchSurname, setKcSearchSurname] = useState('');
  const [kcSearchBreed, setKcSearchBreed] = useState('');
  const [kcSelectedJudge, setKcSelectedJudge] = useState<{
    name: string;
    location: string | null;
    kcJudgeId: string;
  } | null>(null);
  // Wizard state — undefined = no prefill (generic), null = all breeds, string = specific breed UUID
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardPrefillBreedId, setWizardPrefillBreedId] = useState<string | null | undefined>(undefined);
  const [wizardPrefillSex, setWizardPrefillSex] = useState<string | null | undefined>(undefined);
  const [wizardPrefillSpecialAwards, setWizardPrefillSpecialAwards] = useState(false);
  const [wizardPrefillNeed, setWizardPrefillNeed] = useState<ClassNeed | undefined>(undefined);
  const [wizardPrefillShowClassId, setWizardPrefillShowClassId] = useState<string | null | undefined>(undefined);
  const utils = trpc.useUtils();

  const { data: assignments, isLoading } =
    trpc.secretary.getShowJudges.useQuery({ showId });
  const { data: allJudges } = trpc.secretary.getJudges.useQuery();
  const { data: breeds } = trpc.breeds.list.useQuery();
  const { data: showRings } = trpc.secretary.getShowRings.useQuery({ showId });
  const { data: contracts } = trpc.secretary.getJudgeContracts.useQuery({ showId });
  const { data: showData } = trpc.shows.getById.useQuery({ id: showId });
  // SV/WUSV regional shows aren't RKC-licensed — soften the RKC-specific judge
  // wording (contract process, "subject to approval", affix, duplicate-check).
  const isWusv =
    (showData as { showRuleset?: 'rkc' | 'wusv' } | undefined)?.showRuleset === 'wusv';
  // Only a show held under RKC Regulation F(1) carries offer terms, so only
  // there does "Lives overseas" change anything (src/lib/judge-offer-terms.ts).
  const showHasOfferTerms = showCarriesJudgeOfferTerms(
    showData?.showType,
    (showData as { showRuleset?: 'rkc' | 'wusv' } | undefined)?.showRuleset ?? null,
  );

  // For single-breed shows, derive the breed from the show's classes
  const singleBreedId = useMemo(() => {
    if (!showData || showData.showScope !== 'single_breed') return null;
    const breedIds = new Set<string>();
    for (const sc of showData.showClasses ?? []) {
      if (sc.breed?.id) breedIds.add(sc.breed.id);
    }
    // If all classes share one breed, that's our single breed
    return breedIds.size === 1 ? Array.from(breedIds)[0]! : null;
  }, [showData]);

  // Group breeds by their RKC breed group for the searchable combobox
  const breedsByGroup = useMemo(() => {
    if (!breeds) return null;
    return breeds.reduce(
      (acc, breed) => {
        const groupName = breed.group?.name ?? 'Other';
        if (!acc[groupName]) acc[groupName] = [];
        acc[groupName].push(breed);
        return acc;
      },
      {} as Record<string, typeof breeds>
    );
  }, [breeds]);

  const addJudgeMutation = trpc.secretary.addJudge.useMutation({
    onSuccess: (judge) => {
      toast.success(`Judge "${judge.name}" created`);
      setJudgeName('');
      setJudgeKc('');
      setJudgeEmail('');
      setAdding(false);
      setSelectedJudgeId(judge.id);
      // Auto-select breed for single-breed shows
      if (singleBreedId) {
        setSelectedBreedIds([singleBreedId]);
      }
      utils.secretary.getJudges.invalidate();
    },
    onError: (err) => {
      const msg = err.message ?? 'Failed to add judge';
      // Provide more helpful error messages for common issues
      if (msg.includes('unique') || msg.includes('duplicate')) {
        toast.error(isWusv ? 'A judge with this name already exists. Select them from the dropdown instead.' : 'A judge with this name or RKC number already exists. Select them from the dropdown instead.');
      } else if (msg.includes('required') || msg.includes('min')) {
        toast.error('Judge name is required.');
      } else {
        toast.error(msg);
      }
    },
  });

  // Track which breed IDs are already assigned to any judge for this show
  const assignedBreedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const a of assignments ?? []) {
      if (a.breedId) ids.add(a.breedId);
    }
    return ids;
  }, [assignments]);

  const assignMutation = trpc.secretary.assignJudge.useMutation({
    onSuccess: () => {
      toast.success('Judge assigned to show');
      setSelectedJudgeId('');
      setSelectedBreedIds([]);
      setSelectedRingId('');
      setSelectedSexFilter('both');
      utils.secretary.getShowJudges.invalidate({ showId });
      utils.secretary.getJudgeCoverage.invalidate({ showId });
      utils.secretary.getPhaseBlockers.invalidate({ showId });
      utils.secretary.getChecklistAutoDetect.invalidate({ showId });
    },
    onError: (err) => {
      const msg = err.message ?? 'Failed to assign judge';
      if (msg.includes('unique') || msg.includes('duplicate') || msg.includes('already')) {
        toast.error('This judge is already assigned to that breed. Check the assignments below.');
      } else {
        toast.error(msg);
      }
    },
  });

  const bulkAssignMutation = trpc.secretary.bulkAssignJudge.useMutation({
    onSuccess: (data) => {
      toast.success(`Judge assigned to ${data.count} breed${data.count !== 1 ? 's' : ''}`);
      setSelectedJudgeId('');
      setSelectedBreedIds([]);
      setSelectedRingId('');
      setSelectedSexFilter('both');
      utils.secretary.getShowJudges.invalidate({ showId });
      utils.secretary.getJudgeCoverage.invalidate({ showId });
      utils.secretary.getPhaseBlockers.invalidate({ showId });
      utils.secretary.getChecklistAutoDetect.invalidate({ showId });
    },
    onError: (err) => {
      const msg = err.message ?? 'Failed to assign judge';
      if (msg.includes('unique') || msg.includes('duplicate') || msg.includes('already')) {
        toast.error('This judge is already assigned to one or more of those breeds.');
      } else {
        toast.error(msg);
      }
    },
  });

  const removeMutation = trpc.secretary.removeJudgeAssignment.useMutation({
    onSuccess: () => {
      toast.success('Judge assignment removed');
      utils.secretary.getShowJudges.invalidate({ showId });
      utils.secretary.getJudgeCoverage.invalidate({ showId });
      utils.secretary.getPhaseBlockers.invalidate({ showId });
      utils.secretary.getChecklistAutoDetect.invalidate({ showId });
    },
    onError: () => toast.error('Failed to remove judge assignment'),
  });

  const sendOfferMutation = trpc.secretary.sendJudgeOffer.useMutation({
    onSuccess: () => {
      toast.success('Offer email sent to judge');
      setOfferDialogOpen(false);
      setOfferJudgeId('');
      setOfferEmail('');
      setOfferNotes('');
      utils.secretary.getJudgeContracts.invalidate({ showId });
    },
    onError: (err) => toast.error(err.message ?? 'Failed to send offer'),
  });

  const resendOfferMutation = trpc.secretary.resendJudgeOffer.useMutation({
    onSuccess: () => {
      toast.success('Offer email resent');
      utils.secretary.getJudgeContracts.invalidate({ showId });
    },
    onError: (err) => toast.error(err.message ?? 'Failed to resend offer'),
  });

  const kcSearchMutation = trpc.secretary.kcJudgeSearch.useMutation();
  const kcProfileMutation = trpc.secretary.kcJudgeProfile.useMutation();

  const [pendingAction, setPendingAction] = useState<{ message: string; action: () => void } | null>(null);
  const [expandedExpenses, setExpandedExpenses] = useState<string | null>(null);
  const [expenseForm, setExpenseForm] = useState({
    hotelCost: '',
    travelCost: '',
    otherExpenses: '',
    expenseNotes: '',
  });

  const expenseMutation = trpc.secretary.updateJudgeExpenses.useMutation({
    onSuccess: () => {
      toast.success('Expenses updated');
      utils.secretary.getJudgeContracts.invalidate({ showId });
    },
    onError: (err) => toast.error(err.message ?? 'Failed to update expenses'),
  });

  const confirmMutation = trpc.secretary.sendJudgeConfirmation.useMutation({
    onSuccess: () => {
      toast.success('Confirmation email sent to judge');
      utils.secretary.getJudgeContracts.invalidate({ showId });
    },
    onError: (err) => toast.error(err.message ?? 'Failed to send confirmation'),
  });

  // Edit judge — corrects a mis-entered email / phone / affix on an
  // existing judge record without going through the add-judge wizard.
  const [editJudgeId, setEditJudgeId] = useState<string | null>(null);
  const [editJudgeForm, setEditJudgeForm] = useState({
    name: '',
    contactEmail: '',
    contactPhone: '',
    kennelClubAffix: '',
    livesOverseas: false,
  });
  const updateJudgeMutation = trpc.secretary.updateJudge.useMutation({
    onSuccess: () => {
      toast.success('Judge details updated');
      setEditJudgeId(null);
      utils.secretary.getShowJudges.invalidate({ showId });
      utils.secretary.searchJudges.invalidate();
    },
    onError: (err) => toast.error(err.message ?? 'Failed to update judge'),
  });

  // The Send Offer dialog's "Lives overseas" box saves straight to the judge
  // through the same procedure (and the same "engaged by another club" lock)
  // as Edit judge details — its own mutation, so it neither closes that
  // dialog nor says "Judge details updated".
  const livesOverseasMutation = trpc.secretary.updateJudge.useMutation({
    onSuccess: (judge) => {
      toast.success(judge.livesOverseas ? `Saved: ${judge.name} lives overseas` : `Saved: ${judge.name} does not live overseas`);
      utils.secretary.getShowJudges.invalidate({ showId });
      utils.secretary.searchJudges.invalidate();
    },
    onError: (err) => toast.error(err.message ?? 'Could not save. Please try again.'),
  });

  const setRkcApprovalMutation = trpc.secretary.setJudgeRkcApproval.useMutation({
    onSuccess: (_data, vars) => {
      toast.success(
        vars.subjectToRkcApproval
          ? (isWusv ? 'Judge flagged as subject to approval' : 'Judge flagged as subject to RKC approval')
          : (isWusv ? 'Approval flag cleared' : 'RKC approval flag cleared'),
      );
      utils.secretary.getShowJudges.invalidate({ showId });
    },
    onError: (err) => toast.error(err.message ?? (isWusv ? 'Failed to update approval flag' : 'Failed to update RKC approval flag')),
  });

  function openEditJudge(judge: { judgeId: string; name: string; contactEmail: string | null; contactPhone: string | null; kennelClubAffix?: string | null; livesOverseas: boolean }) {
    setEditJudgeForm({
      name: judge.name,
      contactEmail: judge.contactEmail ?? '',
      contactPhone: judge.contactPhone ?? '',
      kennelClubAffix: judge.kennelClubAffix ?? '',
      livesOverseas: judge.livesOverseas,
    });
    setEditJudgeId(judge.judgeId);
  }

  // Build a map of judgeId -> latest contract for quick lookups
  const contractsByJudge = useMemo(() => {
    const map = new Map<string, NonNullable<typeof contracts>[number]>();
    for (const c of contracts ?? []) {
      const existing = map.get(c.judgeId);
      if (!existing || new Date(c.createdAt) > new Date(existing.createdAt)) {
        map.set(c.judgeId, c);
      }
    }
    return map;
  }, [contracts]);

  // Deduplicate judges from assignments (a judge may have multiple breed/ring assignments)
  const uniqueJudges = useMemo(() => {
    type JudgeRow = {
      judgeId: string;
      name: string;
      kcNumber: string | null;
      contactEmail: string | null;
      contactPhone: string | null;
      kennelClubAffix: string | null;
      livesOverseas: boolean;
      rings: string[];
      assignmentIds: string[];
      subjectToRkcApproval: boolean;
    };

    const seen = new Map<string, JudgeRow>();
    for (const a of assignments ?? []) {
      // Group and show-level (panel) assignments are shown in GroupJudgesPanel, not here
      if (isPanelRow(a)) continue;
      const existing = seen.get(a.judgeId);
      if (existing) {
        if (a.ring && !existing.rings.includes(`Ring ${a.ring.number}`)) {
          existing.rings.push(`Ring ${a.ring.number}`);
        }
        existing.assignmentIds.push(a.id);
        if ((a as { subjectToRkcApproval?: boolean }).subjectToRkcApproval) {
          existing.subjectToRkcApproval = true;
        }
      } else {
        seen.set(a.judgeId, {
          judgeId: a.judgeId,
          name: a.judge.name,
          kcNumber: a.judge.kcNumber,
          contactEmail: a.judge.contactEmail,
          contactPhone: a.judge.contactPhone,
          kennelClubAffix: a.judge.kennelClubAffix,
          livesOverseas: a.judge.livesOverseas,
          rings: a.ring ? [`Ring ${a.ring.number}`] : [],
          assignmentIds: [a.id],
          subjectToRkcApproval: (a as { subjectToRkcApproval?: boolean }).subjectToRkcApproval === true,
        });
      }
    }
    return Array.from(seen.values());
  }, [assignments]);

  // The show's breed list for buildJudgeBreedAndClassification — the same
  // function the offer send paths use (it used to be mirrored here).
  const showBreedNames = useMemo(() => showBreedNamesForJudging(showData ?? {}), [showData]);

  // Build the breed + classification labels Amanda wants shown on the
  // assignments card and inside the offer email preview (2026-05-15).
  // breed line = the actual breed(s); classification = what kind of judging
  // (breed classes / Special Awards / Junior Handling). ONE owner for this
  // label: buildJudgeBreedAndClassification (src/lib/judge-breed-classification.ts)
  // — this used to be reimplemented inline here, which let the assignments
  // card and the offer email/contract PDF drift apart (fixed 2026-09-18).
  function deriveJudgeLabels(j: typeof uniqueJudges[number]): {
    breedLine: string;
    classificationLines: string[];
    breedNames: string[];
  } {
    const judgeAssignments = (assignments ?? []).filter((a) => a.judgeId === j.judgeId && !isPanelRow(a));
    const { breedLine, classifications, breedNames } = buildJudgeBreedAndClassification(
      judgeAssignments,
      showBreedNames,
      showData && { name: showData.name, showClasses: showData.showClasses ?? [] },
    );
    return { breedLine, classificationLines: classifications, breedNames };
  }

  function openOfferDialog(judge: { judgeId: string; livesOverseas: boolean }, email: string) {
    setOfferTermsOpen(typeof window !== 'undefined' && window.matchMedia('(min-width: 640px)').matches);
    setOfferJudgeId(judge.judgeId);
    setOfferLivesOverseas(judge.livesOverseas);
    setOfferEmail(email);
    setOfferNotes('');
    setOfferHotel('');
    setOfferTravel('');
    setOfferOther('');
    setOfferExpenseNotes('');
    setOfferDialogOpen(true);
  }

  return (
    <div className="space-y-6">
      {/* Coverage Dashboard */}
      <JudgeCoverageDashboard
        showId={showId}
        onAddJudge={(breedId, sex, isSpecialAwards, need, showClassId) => {
          setWizardPrefillBreedId(breedId);
          setWizardPrefillSex(sex);
          setWizardPrefillSpecialAwards(isSpecialAwards);
          setWizardPrefillNeed(need);
          setWizardPrefillShowClassId(showClassId);
          setWizardOpen(true);
        }}
      />

      {/* Add Judge Wizard */}
      <AddJudgeWizard
        showId={showId}
        open={wizardOpen}
        onOpenChange={setWizardOpen}
        prefillBreedId={wizardPrefillBreedId}
        prefillSex={wizardPrefillSex}
        prefillSpecialAwards={wizardPrefillSpecialAwards}
        prefillNeed={wizardPrefillNeed}
        prefillShowClassId={wizardPrefillShowClassId}
      />

      {/* Group & show-level judges — multi-breed shows only (a group or a
          general show; the same test as the class order, isMultiBreedShow) */}
      {showData && isMultiBreedShow(showData) && (
        <GroupJudgesPanel showId={showId} />
      )}

      {/* Current judge assignments with contract status */}
      <Card>
        <CardHeader>
          <CardTitle>Current Assignments ({uniqueJudges.length})</CardTitle>
          <CardDescription>
            Manage judge assignments and track the three-stage {isWusv ? 'contract' : 'RKC contract'} process.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
          ) : uniqueJudges.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed py-12 text-center">
              <Gavel className="mb-4 size-10 text-muted-foreground/40" />
              <h3 className="font-semibold">No judges assigned</h3>
              <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                Assign judges to this show using the form above.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {uniqueJudges.map((j) => {
                const contract = contractsByJudge.get(j.judgeId);
                const stage = contract?.stage;
                const stageConf = stage ? contractStageConfig[stage] : null;

                return (
                  <div key={j.judgeId} className="rounded-lg border p-4">
                    {/* Stacks on a phone: details full width, actions in their own
                        row below. Side by side from sm up. */}
                    <div data-judge-card-row className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold">{j.name}</span>
                          {j.kcNumber && (
                            <span className="text-sm text-muted-foreground">({j.kcNumber})</span>
                          )}
                          {showHasOfferTerms && j.livesOverseas && (
                            <Badge variant="outline">{LIVES_OVERSEAS_LABEL}</Badge>
                          )}
                          {stageConf ? (
                            <Badge variant={stageConf.variant}>{stageConf.label}</Badge>
                          ) : (
                            <Badge variant="outline" className="text-muted-foreground">No Contract</Badge>
                          )}
                        </div>
                        <div className="mt-1 space-y-1">
                          {(() => {
                            const { breedLine, classificationLines } = deriveJudgeLabels(j);
                            return (
                              <>
                                <p className="text-xs text-muted-foreground">
                                  <span className="font-medium text-foreground">Breed:</span> {breedLine}
                                </p>
                                {classificationLines.length > 0 && (
                                  <p className="text-xs text-muted-foreground">
                                    <span className="font-medium text-foreground">Classification:</span> {classificationLines.join('; ')}
                                  </p>
                                )}
                                {j.rings.length > 0 && (
                                  <div className="flex flex-wrap gap-1.5">
                                    {j.rings.map((r) => (
                                      <Badge key={r} variant="outline" className="text-xs">{r}</Badge>
                                    ))}
                                  </div>
                                )}
                              </>
                            );
                          })()}
                        </div>
                        {j.contactEmail && (
                          <p className="mt-1 text-xs text-muted-foreground flex items-center gap-1">
                            <Mail className="size-3" />
                            {j.contactEmail}
                          </p>
                        )}
                        {contract?.offerSentAt && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            {formatContractTimeline(contract)}
                          </p>
                        )}
                        {contract && (stage === 'offer_accepted' || stage === 'confirmed') && (
                          <AlreadyAgreedAnswer contract={contract} className="mt-2" />
                        )}
                        {contract?.contractPdfKey && (
                          <a
                            href={`/api/judge-contract-pdf/${contract.id}`}
                            className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
                          >
                            <Download className="size-3.5" />
                            Download signed contract (PDF)
                          </a>
                        )}
                        <label
                          htmlFor={`rkc-approval-${j.judgeId}`}
                          className="mt-3 flex min-h-[2.75rem] cursor-pointer items-center gap-2.5 rounded-md border border-dashed border-muted-foreground/30 px-3 py-2 text-sm transition-colors hover:bg-muted/40"
                        >
                          <Checkbox
                            id={`rkc-approval-${j.judgeId}`}
                            checked={j.subjectToRkcApproval}
                            disabled={setRkcApprovalMutation.isPending}
                            onCheckedChange={(checked) => {
                              setRkcApprovalMutation.mutate({
                                showId,
                                judgeId: j.judgeId,
                                subjectToRkcApproval: checked === true,
                              });
                            }}
                          />
                          <span className="flex-1">
                            <span className="font-medium">{isWusv ? 'Subject to approval' : 'Subject to RKC approval'}</span>
                            <span className="ml-1 text-xs text-muted-foreground">
                              — adds the note after the judge&apos;s name on the schedule
                            </span>
                          </span>
                        </label>
                      </div>
                      <div data-judge-card-actions className="flex flex-wrap items-center gap-1.5 max-sm:[&>button]:min-h-11 sm:shrink-0">
                        {!contract && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openOfferDialog(j, j.contactEmail ?? '')}
                          >
                            <Send className="size-3.5" />
                            Send Offer
                          </Button>
                        )}
                        {stage === 'offer_sent' && contract && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setPendingAction({
                              message: 'Resend the offer email to this judge?',
                              action: () => resendOfferMutation.mutate({ contractId: contract.id }),
                            })}
                            disabled={resendOfferMutation.isPending}
                          >
                            {resendOfferMutation.isPending ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="size-3.5" />
                            )}
                            Resend
                          </Button>
                        )}
                        {stage === 'offer_accepted' && contract && (
                          <Button
                            size="sm"
                            onClick={() => setPendingAction({
                              message: 'Send the formal confirmation email to this judge?',
                              action: () => confirmMutation.mutate({ contractId: contract.id }),
                            })}
                            disabled={confirmMutation.isPending}
                          >
                            {confirmMutation.isPending ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <FileCheck className="size-3.5" />
                            )}
                            Send Confirmation
                          </Button>
                        )}
                        {stage === 'declined' && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openOfferDialog(j, j.contactEmail ?? contract?.judgeEmail ?? '')}
                          >
                            <Send className="size-3.5" />
                            New Offer
                          </Button>
                        )}
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-11 text-muted-foreground hover:text-foreground"
                          onClick={() => openEditJudge(j)}
                          aria-label={`Edit ${j.name}`}
                        >
                          <Pencil className="size-3.5" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-11 text-destructive hover:text-destructive"
                          onClick={() => setPendingAction({
                            message: 'Remove all assignments for this judge from this show?',
                            action: () => {
                              for (const aId of j.assignmentIds) {
                                removeMutation.mutate({ assignmentId: aId });
                              }
                            },
                          })}
                          disabled={removeMutation.isPending}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    </div>

                    {/* Expenses section */}
                    {contract && (
                      <div className="mt-3 border-t pt-3">
                        <button
                          type="button"
                          className="flex w-full items-center justify-between text-sm text-muted-foreground hover:text-foreground transition-colors"
                          onClick={() => {
                            if (expandedExpenses === contract.id) {
                              setExpandedExpenses(null);
                            } else {
                              setExpandedExpenses(contract.id);
                              setExpenseForm({
                                hotelCost: contract.hotelCost ? penceToPoundsString(contract.hotelCost) : '',
                                travelCost: contract.travelCost ? penceToPoundsString(contract.travelCost) : '',
                                otherExpenses: contract.otherExpenses ? penceToPoundsString(contract.otherExpenses) : '',
                                expenseNotes: contract.expenseNotes ?? '',
                              });
                            }
                          }}
                        >
                          <span className="flex items-center gap-1.5 font-medium">
                            <PoundSterling className="size-3.5" />
                            Expenses
                            {(contract.hotelCost || contract.travelCost || contract.otherExpenses) && (
                              <span className="text-xs font-normal">
                                — {formatCurrency((contract.hotelCost ?? 0) + (contract.travelCost ?? 0) + (contract.otherExpenses ?? 0))} total
                              </span>
                            )}
                          </span>
                          <ChevronDown className={cn('size-4 transition-transform', expandedExpenses === contract.id && 'rotate-180')} />
                        </button>

                        {expandedExpenses === contract.id && (
                          <div className="mt-3 space-y-3">
                            <div className="grid gap-3 sm:grid-cols-3">
                              <div>
                                <Label className="text-xs">Hotel (£)</Label>
                                <Input
                                  type="number"
                                  min={0}
                                  step={0.01}
                                  placeholder="0.00"
                                  value={expenseForm.hotelCost}
                                  onChange={(e) => setExpenseForm({ ...expenseForm, hotelCost: e.target.value })}
                                  className="mt-1 h-11"
                                />
                              </div>
                              <div>
                                <Label className="text-xs">Travel (£)</Label>
                                <Input
                                  type="number"
                                  min={0}
                                  step={0.01}
                                  placeholder="0.00"
                                  value={expenseForm.travelCost}
                                  onChange={(e) => setExpenseForm({ ...expenseForm, travelCost: e.target.value })}
                                  className="mt-1 h-11"
                                />
                              </div>
                              <div>
                                <Label className="text-xs">Other (£)</Label>
                                <Input
                                  type="number"
                                  min={0}
                                  step={0.01}
                                  placeholder="0.00"
                                  value={expenseForm.otherExpenses}
                                  onChange={(e) => setExpenseForm({ ...expenseForm, otherExpenses: e.target.value })}
                                  className="mt-1 h-11"
                                />
                              </div>
                            </div>
                            <div>
                              <Label className="text-xs">Notes</Label>
                              <Input
                                placeholder="e.g. 2 nights at Premier Inn"
                                value={expenseForm.expenseNotes}
                                onChange={(e) => setExpenseForm({ ...expenseForm, expenseNotes: e.target.value })}
                                className="mt-1 h-11"
                              />
                            </div>
                            <Button
                              size="sm"
                              onClick={() => {
                                expenseMutation.mutate({
                                  contractId: contract.id,
                                  hotelCost: expenseForm.hotelCost ? poundsToPence(parseFloat(expenseForm.hotelCost)) : null,
                                  travelCost: expenseForm.travelCost ? poundsToPence(parseFloat(expenseForm.travelCost)) : null,
                                  otherExpenses: expenseForm.otherExpenses ? poundsToPence(parseFloat(expenseForm.otherExpenses)) : null,
                                  expenseNotes: expenseForm.expenseNotes.trim() || null,
                                });
                              }}
                              disabled={expenseMutation.isPending}
                            >
                              {expenseMutation.isPending && <Loader2 className="size-3.5 animate-spin" />}
                              Save Expenses
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Send Offer Dialog */}
      <Dialog open={offerDialogOpen} onOpenChange={setOfferDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Send Judging Offer</DialogTitle>
            <DialogDescription>
              Stage 1 of the {isWusv ? 'three-part' : 'RKC three-part'} contract process. Review the email preview below.
            </DialogDescription>
          </DialogHeader>

          {/* Email preview */}
          {(() => {
            const judge = uniqueJudges.find((j) => j.judgeId === offerJudgeId);
            const labels = judge ? deriveJudgeLabels(judge) : { breedLine: '—', classificationLines: [], breedNames: [] };
            const breedLine = labels.breedLine;
            const classificationText = labels.classificationLines.length > 0
              ? labels.classificationLines.join(' / ')
              : '—';
            const showDate = showData?.startDate
              ? new Date(showData.startDate).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
              : 'TBC';
            const venue = showData?.venue
              ? `${showData.venue.name}${showData.venue.postcode ? `, ${showData.venue.postcode}` : ''}`
              : 'Venue TBC';
            const orgName = showData?.organisation?.name ?? 'the Show Society';

            return (
              <div className="rounded-lg border bg-muted/30 p-4 space-y-3 text-sm">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Email preview</p>
                <div className="rounded-md bg-[#20452c] px-4 py-3 text-center">
                  <p className="font-semibold text-[#f3ecdc]">Judging Appointment Offer</p>
                  <p className="text-xs text-[#f3ecdc]/70">from {orgName}</p>
                </div>
                <p className="text-muted-foreground">Dear {judge?.name ?? 'Judge'},</p>
                <p className="text-muted-foreground">On behalf of {orgName}, I have much pleasure in inviting you to judge at our forthcoming show...</p>
                <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                  <span className="font-medium">Show</span>
                  <span>{showData?.name ?? '—'}</span>
                  <span className="font-medium">Date</span>
                  <span>{showDate}</span>
                  <span className="font-medium">Venue</span>
                  <span>{venue}</span>
                  <span className="font-medium">Breed</span>
                  <span>{breedLine}</span>
                  <span className="font-medium">Classification</span>
                  <span>{classificationText}</span>
                  {showData?.showType && (
                    <>
                      <span className="font-medium">Type</span>
                      <span>
                        {displayShowTypeLabel(showData.showType, (showData as { showRuleset?: 'rkc' | 'wusv' }).showRuleset)}
                      </span>
                    </>
                  )}
                </div>
                {(parseFloat(offerHotel) > 0 || parseFloat(offerTravel) > 0 || parseFloat(offerOther) > 0) && (
                  <>
                    <span className="font-medium">Expenses</span>
                    <span>
                      {[
                        parseFloat(offerHotel) > 0 && `Hotel: £${parseFloat(offerHotel).toFixed(2)}`,
                        parseFloat(offerTravel) > 0 && `Travel: £${parseFloat(offerTravel).toFixed(2)}`,
                        parseFloat(offerOther) > 0 && `Other: £${parseFloat(offerOther).toFixed(2)}`,
                      ].filter(Boolean).join(', ')}
                      {offerExpenseNotes.trim() ? ` (${offerExpenseNotes.trim()})` : ''}
                    </span>
                  </>
                )}
                {offerNotes.trim() && (
                  <div className="col-span-2 rounded-md bg-background px-3 py-2 text-muted-foreground italic">
                    {offerNotes}
                  </div>
                )}
                <div className="col-span-2 flex justify-center gap-4 pt-1">
                  <span className="rounded-md bg-[#2f6b43] px-4 py-1.5 text-xs font-medium text-[#f3ecdc]">Accept Appointment</span>
                  <span className="text-xs text-muted-foreground underline">Decline</span>
                </div>
              </div>
            );
          })()}

          {/* The standard terms this offer will carry — from the same owner
              the send path stores them with (src/lib/judge-offer-terms.ts).
              The "Lives overseas" box sits right above them: ticking it saves
              to the judge and the terms below change at once. Not shown where
              the show carries no terms (a regional, companion or primary). */}
          {(() => {
            const judge = uniqueJudges.find((j) => j.judgeId === offerJudgeId);
            if (!judge || !showData?.showType) return null;
            const terms = judgeOfferTerms({
              showType: showData.showType,
              showRuleset: (showData as { showRuleset?: 'rkc' | 'wusv' }).showRuleset ?? null,
              breedNames: deriveJudgeLabels(judge).breedNames,
              judgeLivesOverseas: offerLivesOverseas,
            });
            if (!terms) return null;
            return (
              <div className="space-y-3">
                <LivesOverseasField
                  id={`offer-lives-overseas-${judge.judgeId}`}
                  checked={offerLivesOverseas}
                  disabled={livesOverseasMutation.isPending}
                  onCheckedChange={(next) => {
                    const previous = offerLivesOverseas;
                    setOfferLivesOverseas(next);
                    livesOverseasMutation.mutate(
                      { judgeId: judge.judgeId, livesOverseas: next },
                      { onError: () => setOfferLivesOverseas(previous) },
                    );
                  }}
                />
                <JudgeOfferTermsPreview key={offerJudgeId} terms={terms} defaultOpen={offerTermsOpen} />
              </div>
            );
          })()}

          <div className="space-y-4">
            <div>
              <Label className="text-sm font-medium">Judge Email</Label>
              <Input
                type="email"
                placeholder="judge@example.com"
                value={offerEmail}
                onChange={(e) => setOfferEmail(e.target.value)}
                className="mt-1 h-11"
              />
            </div>
            {/* Expenses */}
            <div>
              <Label className="text-sm font-medium">Expenses Offered (optional)</Label>
              <div className="grid grid-cols-3 gap-2 mt-1">
                <div>
                  <Label className="text-xs text-muted-foreground">Hotel (£)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={offerHotel}
                    onChange={(e) => setOfferHotel(e.target.value)}
                    className="h-11"
                  />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Travel (£)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={offerTravel}
                    onChange={(e) => setOfferTravel(e.target.value)}
                    className="h-11"
                  />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Other (£)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={offerOther}
                    onChange={(e) => setOfferOther(e.target.value)}
                    className="h-11"
                  />
                </div>
              </div>
              <Input
                placeholder="e.g. 2 nights at Premier Inn"
                value={offerExpenseNotes}
                onChange={(e) => setOfferExpenseNotes(e.target.value)}
                className="mt-2 h-11"
              />
            </div>

            <div>
              <Label className="text-sm font-medium">Additional Notes (optional)</Label>
              <Input
                placeholder="Any special instructions or details..."
                value={offerNotes}
                onChange={(e) => setOfferNotes(e.target.value)}
                className="mt-1 h-11"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOfferDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() =>
                sendOfferMutation.mutate({
                  showId,
                  judgeId: offerJudgeId,
                  judgeEmail: offerEmail.trim(),
                  notes: offerNotes.trim() || undefined,
                  hotelCost: offerHotel ? Math.round(parseFloat(offerHotel) * 100) : undefined,
                  travelCost: offerTravel ? Math.round(parseFloat(offerTravel) * 100) : undefined,
                  otherExpenses: offerOther ? Math.round(parseFloat(offerOther) * 100) : undefined,
                  expenseNotes: offerExpenseNotes.trim() || undefined,
                })
              }
              disabled={!offerEmail.trim() || sendOfferMutation.isPending || livesOverseasMutation.isPending}
            >
              {sendOfferMutation.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Send className="size-4" />
              )}
              Send Offer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Judge Dialog — corrects mis-entered contact details */}
      <Dialog
        open={editJudgeId !== null}
        onOpenChange={(open) => { if (!open) setEditJudgeId(null); }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Edit judge details</DialogTitle>
            <DialogDescription>
              Update the judge&apos;s name, contact details or affix
              {showHasOfferTerms ? ', or whether they live overseas' : ''}. Changes
              apply to every show this judge is on.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label htmlFor="edit-judge-name" className="text-sm">Name</Label>
              <Input
                id="edit-judge-name"
                value={editJudgeForm.name}
                onChange={(e) => setEditJudgeForm((f) => ({ ...f, name: e.target.value }))}
                className="mt-1 h-11"
              />
            </div>
            <div>
              <Label htmlFor="edit-judge-email" className="text-sm">Email</Label>
              <Input
                id="edit-judge-email"
                type="email"
                placeholder="Leave blank to clear"
                value={editJudgeForm.contactEmail}
                onChange={(e) => setEditJudgeForm((f) => ({ ...f, contactEmail: e.target.value }))}
                className="mt-1 h-11"
              />
            </div>
            <div>
              <Label htmlFor="edit-judge-phone" className="text-sm">Phone</Label>
              <Input
                id="edit-judge-phone"
                type="tel"
                value={editJudgeForm.contactPhone}
                onChange={(e) => setEditJudgeForm((f) => ({ ...f, contactPhone: e.target.value }))}
                className="mt-1 h-11"
              />
            </div>
            <div>
              <Label htmlFor="edit-judge-affix" className="text-sm">{isWusv ? 'Kennel name' : 'Kennel Club affix'}</Label>
              <Input
                id="edit-judge-affix"
                value={editJudgeForm.kennelClubAffix}
                onChange={(e) => setEditJudgeForm((f) => ({ ...f, kennelClubAffix: e.target.value }))}
                placeholder="e.g. Sadira"
                className="mt-1 h-11"
              />
            </div>
            {showHasOfferTerms && (
              <LivesOverseasField
                id="edit-judge-lives-overseas"
                checked={editJudgeForm.livesOverseas}
                onCheckedChange={(next) => setEditJudgeForm((f) => ({ ...f, livesOverseas: next }))}
              />
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditJudgeId(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!editJudgeId) return;
                updateJudgeMutation.mutate({
                  judgeId: editJudgeId,
                  name: editJudgeForm.name.trim() || undefined,
                  contactEmail: editJudgeForm.contactEmail.trim(),
                  contactPhone: editJudgeForm.contactPhone.trim(),
                  kennelClubAffix: editJudgeForm.kennelClubAffix.trim(),
                  livesOverseas: editJudgeForm.livesOverseas,
                });
              }}
              disabled={updateJudgeMutation.isPending || !editJudgeForm.name.trim()}
            >
              {updateJudgeMutation.isPending && <Loader2 className="size-4 animate-spin" />}
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!pendingAction} onOpenChange={(open) => { if (!open) setPendingAction(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Are you sure?</AlertDialogTitle>
            <AlertDialogDescription>{pendingAction?.message}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { pendingAction?.action(); setPendingAction(null); }}>
              Continue
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
