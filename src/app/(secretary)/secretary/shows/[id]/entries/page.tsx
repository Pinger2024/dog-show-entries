'use client';

import { regionalMembershipOptions } from '@/lib/regional-fee-calc';
import { useState, useMemo } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Download,
  Edit3,
  FileClock,
  Loader2,
  Plus,
  Search,
  Ticket,
  X,
} from 'lucide-react';
import { RegistrationFlagsField } from '@/components/shows/registration-flags-field';
import { ProgenyConsentCheckbox } from '@/components/progeny-groups/progeny-consent-checkbox';
import { progenyGroupConsentAsked } from '@/lib/progeny-groups';
import { appendRegistrationFlags, atcAppliesToShow, registrationFlagSuffix } from '@/lib/registration-flags';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import { buildClassLabelMap, formatSvClassName, svClassHeading, svCoatDisplayName } from '@/lib/class-labels';
import { cn, formatDogName } from '@/lib/utils';
import { formatCurrency, isAgeEligibleOnShowDay, isAgeRestrictedClass } from '@/lib/date-utils';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SelectGroup,
  SelectLabel,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { classClosedToEntry, classRefusal } from '@/lib/class-eligibility';
import {
  DEFAULT_MANUAL_PAYMENT_METHOD,
  MANUAL_PAYMENT_METHODS,
  MANUAL_PAYMENT_METHOD_LABELS,
  type ManualPaymentMethod,
} from '@/lib/manual-payment-method';
import { EmptyState } from '@/components/ui/empty-state';
import { SECard, Eyebrow } from '@/components/show-experience/kit';
import { SE_H } from '@/components/show-experience/tokens';
import { EntryItem, entryStatusConfig, formatDate, formatDogsEnteredParts, classEntriesLabel } from '../_lib/show-utils';
import { useShowId } from '../_lib/show-context';
import { ownerNameIssue, ownerNameProblem, splitJointOwnerName } from '@/lib/owner-name';
import { isGroupKind } from '@/lib/sundry-kind';

/* Entry status pill — same fresh/honey/light pill language as the rest of
 * the Show Experience surfaces (dashboard's getStatusPill, section nav's
 * SECTION_BADGE_TONES). entryStatusConfig's Badge variants stay in
 * show-utils.ts for anywhere still using shadcn Badge. */
const ENTRY_STATUS_TONES: Record<string, string> = {
  pending: 'bg-se-honey-soft text-se-honey-deep',
  confirmed: 'bg-se-fresh-soft text-se-fresh-deep',
  withdrawn: 'bg-se-surface text-se-ink2 shadow-[inset_0_0_0_1px_var(--color-se-line)]',
  transferred: 'bg-se-surface text-se-ink2 shadow-[inset_0_0_0_1px_var(--color-se-line)]',
  cancelled: 'bg-destructive/10 text-destructive',
};

function EntryStatusPill({ status }: { status: string }) {
  const config = entryStatusConfig[status] ?? { label: status };
  return (
    <span className={cn(
      'inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[11.5px] font-semibold',
      ENTRY_STATUS_TONES[status] ?? 'bg-se-surface text-se-ink2 shadow-[inset_0_0_0_1px_var(--color-se-line)]',
    )}>
      {config.label}
    </span>
  );
}

export default function EntriesPage() {
  const showId = useShowId();

  // Default to "active" — withdrawn/cancelled entries are noise on the primary
  // entries view (and their count drifts from the layout banner's confirmed
  // count, which secretaries flag as a discrepancy). The dropdown still has
  // explicit Pending/Withdrawn/Cancelled/All options for when they drill in.
  // Declared above the query so the query key can depend on it: "pending"
  // (awaiting-payment) entries are hidden from the default list as abandoned
  // checkouts, so we ask the server for them explicitly when that filter is on.
  const [statusFilter, setStatusFilter] = useState('active');

  const { data: showData } = trpc.shows.getById.useQuery({ id: showId });
  const { data: entriesData, isLoading: entriesLoading } = trpc.entries.getForShow.useQuery({
    showId,
    limit: 500,
    ...(statusFilter === 'pending' ? { status: 'pending' as const } : {}),
  });
  const entries = entriesData?.items ?? [];
  const total = entriesData?.total ?? 0;
  // Summary tiles read the same canonical stats query the dashboard and
  // banner use (same query key as layout.tsx's getShowEntryStats — React
  // Query dedupes it, no extra network call) rather than filtering the
  // client-side entries list, so this page can never disagree with the
  // dashboard about how many dogs are entered (Amanda's 74/75/78 report).
  const { data: entryStats } = trpc.secretary.getShowEntryStats.useQuery(
    { showId },
    { staleTime: 60_000 }
  );

  const [search, setSearch] = useState('');
  const [editingEntry, setEditingEntry] = useState<EntryItem | null>(null);
  const [flagsEntry, setFlagsEntry] = useState<EntryItem | null>(null);
  const [transferringEntry, setTransferringEntry] = useState<EntryItem | null>(null);
  const [showAddEntry, setShowAddEntry] = useState(false);

  const formatClassWithSex = (ec: {
    showClass?: {
      sex?: string | null;
      svCoatType?: 'stock' | 'long_stock' | null;
      classDefinition?: { name?: string | null } | null;
    } | null;
  }): string => {
    const name = ec.showClass?.classDefinition?.name ?? '?';
    // Coat-split classes: a long-coat entry must read e.g. "Adult Long Coat
    // Dog", not just "Adult Dog" — the coat was being dropped (Mandy
    // 2026-07-13). Wording is now "Long Coat" everywhere, RKC and regional
    // alike (regional groups dropped their "Long Stock Coat" wording
    // 2026-08-11 — see svCoatDisplayName). Stock/unsplit classes stay
    // unlabelled.
    const coatLabel = svCoatDisplayName('long_stock');
    const coat = ec.showClass?.svCoatType === 'long_stock' ? `${coatLabel} ` : '';
    const base = `${name} ${coat}`.trim();
    const sex = ec.showClass?.sex;
    if (sex === 'dog') return `${base} Dog`;
    if (sex === 'bitch') return `${base} Bitch`;
    return base;
  };

  const filtered = useMemo(() => {
    return entries.filter((entry) => {
      const q = search.toLowerCase();
      const matchesSearch =
        !search ||
        entry.dog?.registeredName?.toLowerCase().includes(q) ||
        entry.exhibitor?.name?.toLowerCase().includes(q) ||
        entry.dog?.breed?.name?.toLowerCase().includes(q);

      const matchesStatus =
        statusFilter === 'all'
          ? true
          : statusFilter === 'active'
            ? entry.status !== 'withdrawn' && entry.status !== 'cancelled'
            : entry.status === statusFilter;

      return matchesSearch && matchesStatus;
    });
  }, [entries, search, statusFilter]);

  function exportCsv() {
    const headers = [
      'Exhibitor',
      'Email',
      'Dog',
      'Breed',
      'Classes',
      'Fee',
      'Status',
      'NFC',
      'Date',
    ];
    // Always export ALL entries, not just the filtered view
    const rows = entries.map((e) => [
      e.exhibitor?.name ?? '',
      e.exhibitor?.email ?? '',
      // Carries the RKC paperwork flags, same as the catalogue does.
      e.dog?.registeredName ? appendRegistrationFlags(e.dog.registeredName, e) : '',
      e.dog?.breed?.name ?? '',
      e.entryClasses
        .map((ec) => formatClassWithSex(ec))
        .filter((s) => s && s !== '?')
        .join('; '),
      (e.totalFee / 100).toFixed(2),
      e.status,
      e.isNfc ? 'Yes' : 'No',
      formatDate(e.createdAt),
    ]);

    const csv = [headers, ...rows]
      .map((row) =>
        row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')
      )
      .join('\n');

    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `entries-${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`${entries.length} entries exported to CSV`);
  }

  const dogsEntered = entryStats?.dogsEntered ?? 0;
  const awaitingPayment = entryStats?.pending ?? 0;
  const withdrawnCount = entryStats?.withdrawn ?? 0;
  const dogsEnteredSub = entryStats
    ? formatDogsEnteredParts({
        paid: entryStats.confirmed,
        notForCompetition: entryStats.notForCompetitionEntries,
        otherOrderless: entryStats.otherOrderlessEntries,
      })
    : '';
  const classEntriesSub = classEntriesLabel(dogsEntered, entryStats?.classEntries);

  return (
    <>
      {/* Stat summary — DOGS ENTERED spans the full row on mobile (its
          sub-line is longer than "Total"/"Confirmed" ever were), AWAITING
          PAYMENT + WITHDRAWN sit 2-up beneath; sm and up go back to a
          single 3-across row. */}
      <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <SECard className="col-span-2 p-3.5 sm:col-span-1">
          <Eyebrow>Dogs entered</Eyebrow>
          <p className={cn(SE_H, 'mt-1 text-[22px] leading-none tabular-nums text-se-ink')}>{dogsEntered}</p>
          {dogsEnteredSub && (
            <p className="mt-1 truncate text-[11px] text-se-ink3">{dogsEnteredSub}</p>
          )}
          {classEntriesSub && (
            <p className="mt-1 truncate text-[11px] text-se-ink3">{classEntriesSub}</p>
          )}
        </SECard>
        <SECard className="p-3.5">
          <Eyebrow>Awaiting payment</Eyebrow>
          <p className={cn(SE_H, 'mt-1 text-[22px] leading-none tabular-nums text-se-honey-deep')}>{awaitingPayment}</p>
          <p className="mt-1 text-[11px] text-se-ink3">{awaitingPayment} started checkout</p>
        </SECard>
        <SECard className="p-3.5">
          <Eyebrow>Withdrawn</Eyebrow>
          <p className={cn(SE_H, 'mt-1 text-[22px] leading-none tabular-nums text-se-ink')}>{withdrawnCount}</p>
          {withdrawnCount > 0 && (
            <p className="mt-1 text-[11px] text-se-ink3">
              fee kept · {formatCurrency(entryStats?.withdrawnKeptPence ?? 0)}
            </p>
          )}
        </SECard>
      </div>

      <SECard>
        <div className="flex flex-col gap-3 p-4 pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4 sm:p-6 sm:pb-0">
            <div>
              <p className={cn(SE_H, 'text-base text-se-ink sm:text-lg')}>Entries ({filtered.length})</p>
              <p className="mt-0.5 text-sm text-se-ink3">
                {statusFilter === 'active' && 'Active entries — withdrawn and cancelled hidden by default'}
                {statusFilter === 'all' && 'Every entry on this show, including withdrawn and cancelled'}
                {statusFilter === 'pending' && 'Entries on orders awaiting payment'}
                {statusFilter === 'confirmed' && 'Confirmed entries on paid orders'}
                {statusFilter === 'withdrawn' && 'Entries the exhibitor pulled out of after paying'}
                {statusFilter === 'cancelled' && 'Cancelled entries'}
              </p>
              {total > entries.length && (
                <p className="text-xs text-se-honey-deep">
                  Showing {entries.length} of {total} — CSV export may be incomplete
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" className="min-h-[2.75rem] sm:min-h-0" onClick={() => setShowAddEntry(true)}>
                <Plus className="size-4" />
                Add Entry
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="min-h-[2.75rem] sm:min-h-0"
                onClick={exportCsv}
                disabled={filtered.length === 0}
              >
                <Download className="size-4" />
                Export CSV
              </Button>
            </div>
        </div>
        <div className="p-4 sm:p-6">
          {/* Filters — same search/select language as the public browse page */}
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-se-ink3" />
              <Input
                placeholder="Search exhibitor, dog, or breed..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-11 rounded-[13px] border-se-line bg-se-surface pl-10 text-se-ink placeholder:text-se-ink3 shadow-none transition-shadow focus-visible:border-se-fresh focus-visible:ring-se-fresh/25"
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-11 w-full rounded-[13px] border-se-line bg-se-surface text-se-ink shadow-none sm:w-36">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent className="border-se-line bg-se-surface text-se-ink">
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="confirmed">Confirmed</SelectItem>
                <SelectItem value="withdrawn">Withdrawn</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {entriesLoading ? (
            <div className="flex items-center justify-center py-12">
              <p className="text-sm text-muted-foreground">Loading entries...</p>
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={Ticket}
              title="No entries found"
              description={
                search || statusFilter !== 'all'
                  ? 'Try adjusting your search or filter.'
                  : 'No one has entered this show yet.'
              }
            />
          ) : (
            <>
              {/* Mobile card view */}
              <div className="space-y-2.5 sm:hidden">
                {filtered.map((entry) => (
                  <SECard key={entry.id} className="space-y-2 p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-se-ink">
                            {entry.dog?.registeredName ?? '\u2014'}
                            {entry.isNfc && (
                              <Badge variant="outline" className="ml-1.5 text-xs align-middle">
                                NFC
                              </Badge>
                            )}
                          </p>
                          <p className="truncate text-xs text-se-ink3">
                            {entry.dog?.breed?.name ?? ''} &middot; {entry.exhibitor?.name ?? '\u2014'}
                          </p>
                          {/* A secretary may save an entry whose dog is
                              incomplete, so the list has to show which ones \u2014
                              otherwise the warning at save time is the only
                              notice she ever gets and it prints blank in the
                              catalogue. Spelled out rather than a bare icon:
                              she should not have to hover or guess. */}
                          {(entry.requirementWarnings?.length ?? 0) > 0 && (
                            <p className="mt-1 text-xs text-se-honey-deep">
                              Still needed: {entry.requirementWarnings.join(', ')}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <EntryStatusPill status={entry.status} />
                          {entry.entryClasses.length > 0 && (
                            <button
                              onClick={() => setTransferringEntry(entry)}
                              className="flex size-9 items-center justify-center rounded-md text-se-ink3 hover:bg-se-paper2 hover:text-se-ink"
                              title="Transfer class"
                            >
                              <ArrowLeftRight className="size-4" />
                            </button>
                          )}
                          {entry.dog && (
                            <button
                              onClick={() => setEditingEntry(entry)}
                              className="flex size-9 items-center justify-center rounded-md text-se-ink3 hover:bg-se-paper2 hover:text-se-ink"
                              title="Edit dog details"
                            >
                              <Edit3 className="size-4" />
                            </button>
                          )}
                          {entry.dog && (
                            <button
                              onClick={() => setFlagsEntry(entry)}
                              className="flex size-9 items-center justify-center rounded-md text-se-ink3 hover:bg-se-paper2 hover:text-se-ink"
                              title="RKC paperwork (NAF / TAF / CNAF)"
                            >
                              <FileClock className="size-4" />
                            </button>
                          )}
                        </div>
                      </div>
                      <SecretaryProgenyConsent entry={entry} showId={showId} showRuleset={showData?.showRuleset} />
                      <div className="flex items-center justify-between">
                        <div className="flex flex-wrap gap-1">
                          {entry.entryClasses.map((ec, i) => (
                            <Badge
                              key={i}
                              variant="secondary"
                              className="text-xs"
                            >
                              {formatClassWithSex(ec)}
                            </Badge>
                          ))}
                        </div>
                        <span className="ml-2 shrink-0 text-sm font-semibold text-se-ink">
                          {formatCurrency(entry.totalFee)}
                        </span>
                      </div>
                  </SECard>
                ))}
              </div>

              {/* Desktop table view */}
              <div className="hidden sm:block overflow-x-auto -mx-4 px-4 lg:-mx-6 lg:px-6">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Exhibitor</TableHead>
                    <TableHead>Dog</TableHead>
                    <TableHead className="hidden md:table-cell">Breed</TableHead>
                    <TableHead>Classes</TableHead>
                    <TableHead>Fee</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden md:table-cell">Date</TableHead>
                    <TableHead className="w-10" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((entry) => {
                    return (
                      <TableRow key={entry.id}>
                        <TableCell>
                          <div>
                            <p className="font-medium">
                              {entry.exhibitor?.name ?? '\u2014'}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {entry.exhibitor?.email ?? ''}
                            </p>
                          </div>
                        </TableCell>
                        <TableCell>
                          {entry.dog?.registeredName ?? '\u2014'}
                          {entry.isNfc && (
                            <Badge variant="outline" className="ml-1.5 text-xs">
                              NFC
                            </Badge>
                          )}
                          <SecretaryProgenyConsent
                            entry={entry}
                            showId={showId}
                            showRuleset={showData?.showRuleset}
                            className="mt-1.5"
                          />
                        </TableCell>
                        <TableCell className="hidden md:table-cell">{entry.dog?.breed?.name ?? '\u2014'}</TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {entry.entryClasses.map((ec, i) => (
                              <Badge
                                key={i}
                                variant="secondary"
                                className="text-xs"
                              >
                                {formatClassWithSex(ec)}
                              </Badge>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell>{formatCurrency(entry.totalFee)}</TableCell>
                        <TableCell>
                          <EntryStatusPill status={entry.status} />
                        </TableCell>
                        <TableCell className="hidden md:table-cell text-muted-foreground">
                          {formatDate(entry.createdAt)}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1">
                            {entry.entryClasses.length > 0 && (
                              <button
                                onClick={() => setTransferringEntry(entry)}
                                className="flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                                title="Transfer class"
                              >
                                <ArrowLeftRight className="size-4" />
                              </button>
                            )}
                            {entry.dog && (
                              <button
                                onClick={() => setEditingEntry(entry)}
                                className="flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                                title="Edit dog details"
                              >
                                <Edit3 className="size-4" />
                              </button>
                            )}
                            {entry.dog && (
                              <button
                                onClick={() => setFlagsEntry(entry)}
                                className="flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                                title="RKC paperwork (NAF / TAF / CNAF)"
                              >
                                <FileClock className="size-4" />
                              </button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              </div>
            </>
          )}
        </div>

        {editingEntry && (
          <EditDogDialog
            entry={editingEntry}
            showId={showId}
            onClose={() => setEditingEntry(null)}
          />
        )}

        {flagsEntry && (
          <RegistrationFlagsDialog
            entry={flagsEntry}
            showId={showId}
            showAtc={atcAppliesToShow(showData?.showRuleset)}
            onClose={() => setFlagsEntry(null)}
          />
        )}

        {showAddEntry && (
          <AddEntryDialog
            showId={showId}
            showDate={showData?.startDate ?? null}
            regionalFeeConfig={showData?.showRuleset === 'wusv' ? showData.regionalFeeConfig ?? null : null}
            showRuleset={showData?.showRuleset ?? null}
            onClose={() => setShowAddEntry(false)}
          />
        )}

        {transferringEntry && (
          <TransferClassDialog
            entry={transferringEntry}
            showId={showId}
            showDate={showData?.startDate ?? null}
            showRuleset={showData?.showRuleset ?? null}
            onClose={() => setTransferringEntry(null)}
          />
        )}
      </SECard>
    </>
  );
}

// -- Edit Dog Dialog ----------------------------------------------------------

function EditDogDialog({
  entry,
  showId,
  onClose,
}: {
  entry: EntryItem;
  showId: string;
  onClose: () => void;
}) {
  const [registeredName, setRegisteredName] = useState(
    entry.dog?.registeredName ?? ''
  );
  const [sireName, setSireName] = useState(entry.dog?.sireName ?? '');
  const [damName, setDamName] = useState(entry.dog?.damName ?? '');
  const [breederName, setBreederName] = useState(
    entry.dog?.breederName ?? ''
  );
  const [reason, setReason] = useState('');
  const utils = trpc.useUtils();

  const updateDog = trpc.secretary.updateDog.useMutation({
    onSuccess: () => {
      toast.success('Dog details updated');
      utils.entries.getForShow.invalidate({ showId });
      onClose();
    },
    onError: (err) => toast.error(err.message ?? 'Failed to update dog'),
  });

  function handleSave() {
    if (!reason.trim()) {
      toast.error('Please provide a reason for the change');
      return;
    }

    const changes: Record<string, string> = {};
    if (registeredName !== (entry.dog?.registeredName ?? ''))
      changes.registeredName = registeredName;
    if (sireName !== (entry.dog?.sireName ?? ''))
      changes.sireName = sireName;
    if (damName !== (entry.dog?.damName ?? ''))
      changes.damName = damName;
    if (breederName !== (entry.dog?.breederName ?? ''))
      changes.breederName = breederName;

    if (Object.keys(changes).length === 0) {
      toast.error('No changes to save');
      return;
    }

    updateDog.mutate({
      showId,
      entryId: entry.id,
      changes,
      reason: reason.trim(),
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
      <Card className="w-full max-w-lg rounded-t-2xl sm:rounded-xl max-h-[90vh] overflow-y-auto">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle>Edit Dog Details</CardTitle>
            <button
              onClick={onClose}
              className="flex size-10 items-center justify-center rounded-full hover:bg-muted"
            >
              <X className="size-5" />
            </button>
          </div>
          <CardDescription>
            Editing {entry.dog?.registeredName ?? 'Unknown'} — entered by{' '}
            {entry.exhibitor?.name ?? 'Unknown'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Label className="text-sm font-medium">Registered Name</Label>
            <Input
              value={registeredName}
              onChange={(e) => setRegisteredName(e.target.value)}
              className="mt-1"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label className="text-sm font-medium">Sire</Label>
              <Input
                value={sireName}
                onChange={(e) => setSireName(e.target.value)}
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-sm font-medium">Dam</Label>
              <Input
                value={damName}
                onChange={(e) => setDamName(e.target.value)}
                className="mt-1"
              />
            </div>
          </div>
          <div>
            <Label className="text-sm font-medium">Breeder</Label>
            <Input
              value={breederName}
              onChange={(e) => setBreederName(e.target.value)}
              className="mt-1"
            />
          </div>
          {/* The reason is what gates Save, so it gets its own panel rather
              than sitting as a fifth identical field — Michael 2026-09-11
              cleared a sire, found Save greyed out and reasonably assumed the
              clearing was what blocked it. Someone not confident with
              computers reads a dead button as a broken form, so the panel
              says plainly what it wants and why. */}
          <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
            <Label htmlFor="dog-edit-reason" className="text-sm font-medium">
              Why are you changing this? <span className="text-destructive">*</span>
            </Label>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Every change to an exhibitor&apos;s dog is recorded, so the club can
              always show who changed what and why.
            </p>
            <Input
              id="dog-edit-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Exhibitor requested correction to sire name"
              className="mt-2 bg-background"
            />
            {!reason.trim() && (
              <p className="mt-2 text-xs font-medium text-muted-foreground">
                Fill this in to turn on Save Changes.
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              onClick={handleSave}
              disabled={updateDog.isPending || !reason.trim()}
            >
              {updateDog.isPending && (
                <Loader2 className="size-4 animate-spin" />
              )}
              Save Changes
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// -- Add Entry Dialog (Secretary-Initiated) -----------------------------------

function AddEntryDialog({
  showId,
  showDate,
  regionalFeeConfig,
  showRuleset,
  onClose,
}: {
  showId: string;
  showDate: string | null;
  /** Regional (SV) shows only — its membership options for the member choice. */
  regionalFeeConfig: Parameters<typeof regionalMembershipOptions>[0];
  showRuleset: string | null;
  onClose: () => void;
}) {
  const [step, setStep] = useState<'search' | 'register' | 'classes'>('search');
  const [dogSearch, setDogSearch] = useState('');
  const [selectedDogId, setSelectedDogId] = useState<string | null>(null);
  const [selectedDogName, setSelectedDogName] = useState('');
  const [selectedDogSex, setSelectedDogSex] = useState<string | null>(null);
  const [selectedDogDob, setSelectedDogDob] = useState<string | null>(null);
  const [selectedDogBreedId, setSelectedDogBreedId] = useState<string | null>(null);
  const [selectedDogBreedName, setSelectedDogBreedName] = useState<string | null>(null);
  const [exhibitorEmail, setExhibitorEmail] = useState('');
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<ManualPaymentMethod>(DEFAULT_MANUAL_PAYMENT_METHOD);
  const [isNfc, setIsNfc] = useState(false);
  // Regional shows: the owner's Progeny Group answer, unticked by default
  // (the same question the online entry asks - lib/progeny-groups.ts).
  const [progenyConsent, setProgenyConsent] = useState(false);
  const asksProgenyConsent = progenyGroupConsentAsked({ showRuleset, entryType: 'standard', hasDog: true });
  // Member choice (Mandy, 30 Sept 2026: "yes add member now") — the same
  // options an exhibitor sees online: the show's RKC discount groups ("dg:<id>")
  // or a regional show's memberships ("rm:<label>"). Priced on the server by
  // resolveEntryMembership, the same owner online checkout uses.
  const [memberChoice, setMemberChoice] = useState('none');
  const [membershipNumber, setMembershipNumber] = useState('');
  const { data: discountGroups } = trpc.shows.getDiscountGroups.useQuery({ showId });
  const regionalOptions = regionalFeeConfig ? regionalMembershipOptions(regionalFeeConfig) : [];
  const memberOptions = [
    ...(discountGroups ?? []).map((dg) => ({ value: `dg:${dg.id}`, label: dg.label })),
    ...regionalOptions.map((m) => ({ value: `rm:${m.label}`, label: m.label })),
  ];
  const membershipInput = {
    discountGroupId: memberChoice.startsWith('dg:') ? memberChoice.slice(3) : undefined,
    regionalMembership: memberChoice.startsWith('rm:') ? memberChoice.slice(3) : undefined,
  };
  const chosenRegional = regionalOptions.find((m) => m.label === membershipInput.regionalMembership);
  const [sundryQuantities, setSundryQuantities] = useState<Record<string, number>>({});

  // Register dog form
  const [regName, setRegName] = useState('');
  const [regKc, setRegKc] = useState('');
  const [regBreed, setRegBreed] = useState('');
  const [regSex, setRegSex] = useState<string>('');
  const [regDob, setRegDob] = useState('');
  const [regSire, setRegSire] = useState('');
  const [regDam, setRegDam] = useState('');
  const [regOwnerName, setRegOwnerName] = useState('');
  const [regOwnerAddress, setRegOwnerAddress] = useState('');
  // A postal entry's second owner (Mandy, 3 Nov 2026): two names in the one
  // owner box are refused (lib/owner-name.ts), so joint owners go in here.
  const [regJointOwnerName, setRegJointOwnerName] = useState('');
  const regOwnerIssue = ownerNameIssue(regOwnerName);
  const regJointOwnerIssue = ownerNameIssue(regJointOwnerName);
  const regOwnerSplit = splitJointOwnerName(regOwnerName);

  const utils = trpc.useUtils();

  // Search dogs
  const { data: dogResults, isLoading: searchLoading } =
    trpc.secretary.searchDogs.useQuery(
      { query: dogSearch, limit: 10 },
      { enabled: dogSearch.length >= 2 }
    );

  // Get show classes for the class selection — filtered to dog's breed, excluding JH classes
  const { data: classesData } = trpc.shows.getClasses.useQuery(
    { showId, breedId: selectedDogBreedId ?? undefined },
    { enabled: step === 'classes' }
  );

  // Get sundry items available for this show. Kennel Groups need
  // their details (kennel, coat, dogs), which this dialog can't take -
  // they're left out here and booked online (secretary.createManualEntry
  // refuses them too).
  const { data: allSundryItemsData } = trpc.shows.getSundryItems.useQuery(
    { showId },
    { enabled: step === 'classes' }
  );
  const sundryItemsData = allSundryItemsData?.filter((i) => !isGroupKind(i.kind));
  const showHasGroupItems = (allSundryItemsData ?? []).some((i) => isGroupKind(i.kind));

  // What this entry will cost — priced on the server by the SAME function the
  // entry is recorded with (priceManualEntry): the subsequent-class rate, the
  // regional scale, the multi-dog package and the exhibitor's dogs already
  // entered. Never add up class fees here (28 Sept 2026: that showed one figure
  // while Remi recorded another).
  const { data: feePreview, isFetching: feePreviewLoading } = trpc.secretary.previewManualEntryFee.useQuery(
    { showId, classIds: selectedClassIds, exhibitorEmail, isNfc, ...membershipInput },
    { enabled: step === 'classes' && selectedClassIds.length > 0 },
  );

  // Get breeds for registration
  const { data: allBreeds } = trpc.breeds.list.useQuery(undefined, {
    enabled: step === 'register',
  });

  const registerDogMutation = trpc.secretary.registerDogForExhibitor.useMutation({
    onSuccess: (dog) => {
      toast.success(`Dog "${dog.registeredName}" registered`);
      setSelectedDogId(dog.id);
      setSelectedDogName(dog.registeredName);
      setSelectedDogSex(regSex || null);
      setSelectedDogDob(regDob || null);
      setSelectedDogBreedId(regBreed || null);
      setSelectedDogBreedName(allBreeds?.find((b) => b.id === regBreed)?.name ?? null);
      setStep('classes');
      utils.secretary.searchDogs.invalidate();
    },
    onError: (err) => toast.error(err.message ?? 'Failed to register dog'),
  });

  const createEntryMutation = trpc.secretary.createManualEntry.useMutation({
    onSuccess: (result) => {
      // Missing details never stop the save — a postal entry is already in her
      // hand and often paid for (Michael 2026-09-11). (An under-age dog in a
      // competition class IS refused, by the server's age gate — onError.) But
      // the missing details print blank in the catalogue, so say so plainly
      // and keep it on screen long enough to write down. The entries list
      // marks the row too, so it can be found again after the toast has gone.
      const missing = result.requirementWarnings ?? [];
      // Whether the exhibitor was emailed their confirmation — only an email
      // on Remi can be (secretary.createManualEntry says which).
      const emailNote = result.confirmationEmailedTo
        ? `We've emailed a confirmation to ${result.confirmationEmailedTo}.`
        : `No confirmation email was sent: ${exhibitorEmail.trim()} isn't on Remi.`;
      if (missing.length > 0) {
        toast.warning(`Entry created — ${missing.length} detail${missing.length === 1 ? '' : 's'} still needed`, {
          description: `Still to add: ${missing.join(', ')}. These print blank in the catalogue until filled in. ${emailNote}`,
          duration: 12000,
        });
      } else {
        toast.success('Entry created', { description: emailNote, duration: 8000 });
      }
      utils.entries.getForShow.invalidate({ showId });
      utils.secretary.getShowStats.invalidate({ showId });
      onClose();
    },
    onError: (err) => toast.error(err.message ?? 'Failed to create entry'),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {step === 'search' && 'Search for a Dog'}
            {step === 'register' && 'Register New Dog'}
            {step === 'classes' && `Select Classes \u2014 ${selectedDogName}`}
          </DialogTitle>
          <DialogDescription>
            {step === 'search' &&
              'Search by registered name to find a dog in the database, or register a new one.'}
            {step === 'register' &&
              'Register a new dog on behalf of the exhibitor.'}
            {step === 'classes' &&
              'Select the classes to enter and provide exhibitor details.'}
          </DialogDescription>
        </DialogHeader>

        {/* Step 1: Search for existing dog */}
        {step === 'search' && (
          <div className="space-y-4 py-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input
                placeholder="Search by registered name..."
                value={dogSearch}
                onChange={(e) => setDogSearch(e.target.value)}
                className="pl-9"
                autoFocus
              />
            </div>

            {searchLoading && (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
              </div>
            )}

            {dogSearch.length >= 2 && dogResults && dogResults.length === 0 && (
              <div className="rounded-lg border border-dashed py-8 text-center">
                <p className="text-sm text-muted-foreground">No dogs found matching &ldquo;{dogSearch}&rdquo;</p>
              </div>
            )}

            {dogResults && dogResults.length > 0 && (
              <div className="max-h-60 space-y-1 overflow-y-auto">
                {dogResults.map((dog) => (
                  <button
                    key={dog.id}
                    onClick={() => {
                      setSelectedDogId(dog.id);
                      setSelectedDogName(dog.registeredName);
                      setSelectedDogSex(dog.sex);
                      setSelectedDogDob(dog.dateOfBirth);
                      setSelectedDogBreedId(dog.breedId);
                      setSelectedDogBreedName(dog.breed?.name ?? null);
                      // Pre-fill exhibitor email from primary owner
                      const primaryOwner = dog.owners?.[0];
                      if (primaryOwner?.ownerEmail) {
                        setExhibitorEmail(primaryOwner.ownerEmail);
                      }
                      setStep('classes');
                    }}
                    className="flex w-full items-center justify-between rounded-lg border px-4 py-3 text-left transition-colors hover:bg-muted/50"
                  >
                    <div>
                      <p className="font-medium">{dog.registeredName}</p>
                      <p className="text-xs text-muted-foreground">
                        {dog.breed?.name} · {dog.sex === 'dog' ? 'Dog' : 'Bitch'}
                        {dog.kcRegNumber ? ` · RKC: ${dog.kcRegNumber}` : ''}
                      </p>
                      {dog.owners?.[0] && (
                        <p className="text-xs text-muted-foreground">
                          Owner: {dog.owners[0].ownerName}
                        </p>
                      )}
                    </div>
                    <ArrowRight className="size-4 text-muted-foreground" />
                  </button>
                ))}
              </div>
            )}

            <div className="border-t pt-4">
              <Button
                variant="outline"
                className="w-full"
                onClick={() => {
                  setRegName(dogSearch);
                  setStep('register');
                }}
              >
                <Plus className="size-4" />
                Register New Dog
              </Button>
            </div>
          </div>
        )}

        {/* Step 2: Register new dog */}
        {step === 'register' && (
          <div className="space-y-4 py-2">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">Registered Name *</label>
                <Input value={regName} onChange={(e) => setRegName(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">RKC Reg Number</label>
                <Input value={regKc} onChange={(e) => setRegKc(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Breed *</label>
                <Select value={regBreed} onValueChange={setRegBreed}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select breed" />
                  </SelectTrigger>
                  <SelectContent>
                    {(allBreeds ?? []).map((b) => (
                      <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Sex *</label>
                <Select value={regSex} onValueChange={setRegSex}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select sex" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="dog">Dog</SelectItem>
                    <SelectItem value="bitch">Bitch</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Date of Birth *</label>
                <Input type="date" value={regDob} onChange={(e) => setRegDob(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Sire</label>
                <Input value={regSire} onChange={(e) => setRegSire(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Dam</label>
                <Input value={regDam} onChange={(e) => setRegDam(e.target.value)} />
              </div>
            </div>

            <div className="border-t pt-4">
              <p className="mb-3 text-sm font-medium">Owner Details</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="text-xs font-medium">Owner&apos;s name (one person) *</label>
                  <Input
                    value={regOwnerName}
                    onChange={(e) => setRegOwnerName(e.target.value)}
                    aria-invalid={regOwnerIssue ? true : undefined}
                  />
                  {regOwnerIssue && (
                    <p className="text-xs text-destructive">
                      {ownerNameProblem(regOwnerName) === 'two_people'
                        ? 'This looks like two people. Put one name here and the other in Joint owner below — the catalogue shows both together.'
                        : regOwnerIssue}
                    </p>
                  )}
                  {regOwnerSplit && !regJointOwnerName && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-11"
                      onClick={() => {
                        setRegOwnerName(regOwnerSplit[0]);
                        setRegJointOwnerName(regOwnerSplit[1]);
                      }}
                    >
                      <Plus className="size-4" />
                      Make it two owners
                    </Button>
                  )}
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">Owner Email *</label>
                  <Input
                    type="email"
                    inputMode="email"
                    value={exhibitorEmail}
                    onChange={(e) => setExhibitorEmail(e.target.value)}
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-xs font-medium">Owner Address *</label>
                  <Input value={regOwnerAddress} onChange={(e) => setRegOwnerAddress(e.target.value)} />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-xs font-medium">Joint owner (optional, same address)</label>
                  <Input
                    value={regJointOwnerName}
                    onChange={(e) => setRegJointOwnerName(e.target.value)}
                    aria-invalid={regJointOwnerIssue ? true : undefined}
                  />
                  {regJointOwnerIssue && <p className="text-xs text-destructive">{regJointOwnerIssue}</p>}
                </div>
              </div>
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => setStep('search')}>
                Back
              </Button>
              <Button
                disabled={
                  !regName || !regBreed || !regSex || !regDob ||
                  !regOwnerName || !exhibitorEmail || !regOwnerAddress ||
                  !!regOwnerIssue || !!regJointOwnerIssue ||
                  registerDogMutation.isPending
                }
                onClick={() =>
                  registerDogMutation.mutate({
                    registeredName: regName,
                    kcRegNumber: regKc || undefined,
                    breedId: regBreed,
                    sex: regSex as 'dog' | 'bitch',
                    dateOfBirth: regDob,
                    sireName: regSire || undefined,
                    damName: regDam || undefined,
                    exhibitorEmail,
                    ownerName: regOwnerName,
                    ownerAddress: regOwnerAddress,
                    jointOwnerName: regJointOwnerName.trim() || undefined,
                  })
                }
              >
                {registerDogMutation.isPending && <Loader2 className="size-4 animate-spin" />}
                Register & Continue
              </Button>
            </DialogFooter>
          </div>
        )}

        {/* Step 3: Select classes and submit */}
        {step === 'classes' && (
          <div className="space-y-4 py-2">
            {/* Exhibitor email */}
            <div className="space-y-1">
              <label className="text-sm font-medium">Exhibitor Email</label>
              <Input
                type="email"
                inputMode="email"
                placeholder="exhibitor@example.com"
                value={exhibitorEmail}
                onChange={(e) => setExhibitorEmail(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                If this email is on Remi, we&apos;ll email them a confirmation and the entry shows in their My Entries.
              </p>
            </div>

            {/* Payment method */}
            <div className="space-y-1">
              <label className="text-sm font-medium">Payment Method</label>
              <Select value={paymentMethod} onValueChange={(v) => setPaymentMethod(v as ManualPaymentMethod)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MANUAL_PAYMENT_METHODS.map((m) => (
                    <SelectItem key={m} value={m}>{MANUAL_PAYMENT_METHOD_LABELS[m]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* NFC toggle */}
            <div className="flex items-center gap-2">
              <Checkbox
                id="nfc-check"
                checked={isNfc}
                onCheckedChange={(v) => setIsNfc(!!v)}
              />
              <Label htmlFor="nfc-check" className="text-sm">Not for Competition (NFC)</Label>
            </div>

            {asksProgenyConsent && (
              <ProgenyConsentCheckbox
                id="manual-progeny-consent"
                checked={progenyConsent}
                onChange={setProgenyConsent}
                label={SECRETARY_PROGENY_LABEL}
              />
            )}

            {/* Member choice — only when the show offers a membership */}
            {memberOptions.length > 0 && (
              <div className="space-y-1">
                <Label className="text-sm font-medium">Is the exhibitor a member?</Label>
                <Select value={memberChoice} onValueChange={setMemberChoice}>
                  <SelectTrigger className="min-h-[2.75rem]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not a member</SelectItem>
                    {memberOptions.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {chosenRegional?.requiresNumber && (
                  <Input
                    className="min-h-[2.75rem]"
                    placeholder="Membership number (if you have it)"
                    value={membershipNumber}
                    onChange={(e) => setMembershipNumber(e.target.value)}
                  />
                )}
              </div>
            )}

            {/* Class selection */}
            <div className="space-y-1">
              <label className="text-sm font-medium">Classes</label>
              <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border p-3">
                {classesData && classesData.length > 0 ? (() => {
                  // Which classes a dog may go in: lib/class-eligibility.ts. Counted by
                  // reason, so an empty list says why.
                  let filteredBySex = 0;
                  let filteredByAge = 0;
                  let filteredByBreedClass = 0;
                  const eligible = classesData.filter((sc) => {
                    const closed = classClosedToEntry(sc, {
                      entryType: 'standard',
                      dog: { sex: selectedDogSex, breedId: selectedDogBreedId, breedName: selectedDogBreedName },
                    });
                    // A working title may simply not be recorded yet; the secretary decides.
                    if (closed && closed.why !== 'needs_title') {
                      if (closed.why === 'sex') filteredBySex++;
                      else if (closed.why !== 'handling') filteredByBreedClass++;
                      return false;
                    }
                    if (sc.classDefinition && isAgeRestrictedClass(sc.classDefinition) && selectedDogDob && showDate) {
                      const { minAgeMonths, maxAgeMonths } = sc.classDefinition;
                      if (!isAgeEligibleOnShowDay(selectedDogDob, showDate, minAgeMonths, maxAgeMonths)) {
                        filteredByAge++;
                        return false;
                      }
                    }
                    return true;
                  });
                  return eligible.length > 0 ? eligible.map((sc) => (
                    <label
                      key={sc.id}
                      className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-muted/50"
                    >
                      <Checkbox
                        checked={selectedClassIds.includes(sc.id)}
                        onCheckedChange={(checked) => {
                          setSelectedClassIds((prev) =>
                            checked ? [...prev, sc.id] : prev.filter((id) => id !== sc.id)
                          );
                        }}
                      />
                      <span className="flex-1 text-sm">
                        {formatSvClassName(
                          sc.classDefinition?.name,
                          (sc as { svCoatType?: 'stock' | 'long_stock' | null }).svCoatType,
                        )}
                        {sc.sex ? ` (${sc.sex === 'dog' ? 'Dog' : 'Bitch'})` : ''}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {formatCurrency(sc.entryFee)}
                      </span>
                    </label>
                  )) : (
                    <div className="py-4 text-center text-sm text-muted-foreground space-y-1">
                      <p className="font-medium">No eligible classes for this dog.</p>
                      {filteredBySex > 0 && (
                        <p>{filteredBySex} class{filteredBySex !== 1 ? 'es' : ''} excluded — wrong sex ({selectedDogSex === 'dog' ? 'bitch' : 'dog'} classes only)</p>
                      )}
                      {filteredByAge > 0 && (
                        <p>{filteredByAge} class{filteredByAge !== 1 ? 'es' : ''} excluded — age not eligible</p>
                      )}
                      {filteredByBreedClass > 0 && (
                        <p>{filteredByBreedClass} class{filteredByBreedClass !== 1 ? 'es' : ''} excluded — breed-specific class</p>
                      )}
                    </div>
                  );
                })() : (
                  <p className="py-4 text-center text-sm text-muted-foreground">
                    No classes defined for this breed in this show.
                  </p>
                )}
              </div>
              {selectedClassIds.length > 0 && (
                <div>
                  <p className="text-sm font-medium">
                    Entry fees: {feePreview && !feePreviewLoading ? formatCurrency(feePreview.entryFee) : 'working it out…'}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Includes any multi-dog discount for dogs this exhibitor has already entered at this show.
                  </p>
                </div>
              )}
            </div>

            {showHasGroupItems && (
              <p className="text-sm text-muted-foreground">
                Kennel Groups can&apos;t be added here. The exhibitor can book them
                online from the show&apos;s entry page, using &quot;Just extras, no dog&quot;.
              </p>
            )}

            {/* Sundry items */}
            {sundryItemsData && sundryItemsData.length > 0 && (
              <div className="space-y-1">
                <label className="text-sm font-medium">Add-ons (optional)</label>
                <div className="space-y-1 rounded-lg border p-3">
                  {sundryItemsData.map((item) => {
                    const qty = sundryQuantities[item.id] ?? 0;
                    const isCheckbox = item.maxPerOrder === 1;
                    if (isCheckbox) {
                      return (
                        <label key={item.id} className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-muted/50">
                          <Checkbox
                            checked={qty > 0}
                            onCheckedChange={(checked) =>
                              setSundryQuantities((prev) => ({ ...prev, [item.id]: checked ? 1 : 0 }))
                            }
                          />
                          <span className="flex-1 text-sm">{item.name}</span>
                          <span className="text-xs text-muted-foreground">{formatCurrency(item.priceInPence)}</span>
                        </label>
                      );
                    }
                    return (
                      <div key={item.id} className="flex items-center gap-2 rounded px-2 py-1.5">
                        <span className="flex-1 text-sm">{item.name}</span>
                        <span className="text-xs text-muted-foreground mr-2">{formatCurrency(item.priceInPence)} each</span>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button" variant="outline" size="icon" className="size-10"
                            disabled={qty === 0}
                            onClick={() => setSundryQuantities((prev) => ({ ...prev, [item.id]: Math.max(0, qty - 1) }))}
                          >−</Button>
                          <span className="w-8 text-center text-sm">{qty}</span>
                          <Button
                            type="button" variant="outline" size="icon" className="size-10"
                            disabled={item.maxPerOrder != null && qty >= item.maxPerOrder}
                            onClick={() => setSundryQuantities((prev) => ({ ...prev, [item.id]: qty + 1 }))}
                          >+</Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {Object.values(sundryQuantities).some((q) => q > 0) && (
                  <p className="text-sm font-medium">
                    Add-ons: {formatCurrency(
                      (sundryItemsData ?? []).reduce(
                        (sum, item) => sum + item.priceInPence * (sundryQuantities[item.id] ?? 0),
                        0
                      )
                    )}
                  </p>
                )}
              </div>
            )}

            <DialogFooter>
              <Button variant="outline" onClick={() => setStep('search')}>
                Back
              </Button>
              <Button
                disabled={
                  !selectedDogId || !exhibitorEmail || selectedClassIds.length === 0 ||
                  createEntryMutation.isPending
                }
                onClick={() => {
                  const sundryItems = Object.entries(sundryQuantities)
                    .filter(([, qty]) => qty > 0)
                    .map(([sundryItemId, quantity]) => ({ sundryItemId, quantity }));
                  createEntryMutation.mutate({
                    showId,
                    dogId: selectedDogId!,
                    classIds: selectedClassIds,
                    exhibitorEmail,
                    isNfc,
                    progenyGroupConsent: asksProgenyConsent && progenyConsent,
                    ...membershipInput,
                    regionalMembershipNumber: chosenRegional ? membershipNumber.trim() || undefined : undefined,
                    paymentMethod,
                    sundryItems: sundryItems.length > 0 ? sundryItems : undefined,
                  });
                }}
              >
                {createEntryMutation.isPending && <Loader2 className="size-4 animate-spin" />}
                Create Entry
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// -- Progeny Group tickbox (regional shows) -----------------------------------

/** The question as the secretary answers it for an owner. */
const SECRETARY_PROGENY_LABEL =
  "The owner is happy for this dog to be in its sire's or dam's Progeny Group at this show";

/**
 * An entry's Progeny Group tickbox on the secretary's list - an owner rings to
 * say yes or no, so she can change it at any time (secretary.
 * setEntryProgenyGroupConsent -> services/progeny-groups.ts). Regional dog
 * entries only.
 */
function SecretaryProgenyConsent({
  entry,
  showId,
  showRuleset,
  className,
}: {
  entry: EntryItem;
  showId: string;
  showRuleset: string | null | undefined;
  className?: string;
}) {
  const utils = trpc.useUtils();
  const save = trpc.secretary.setEntryProgenyGroupConsent.useMutation({
    onSuccess: () => {
      utils.entries.getForShow.invalidate({ showId });
      // The Kennel & Progeny Groups page counts the ticks.
      utils.secretary.getProgenyGroups.invalidate({ showId });
    },
    onError: (err) => toast.error(err.message),
  });
  if (!progenyGroupConsentAsked({ showRuleset, entryType: entry.entryType, hasDog: !!entry.dogId })) return null;
  return (
    <ProgenyConsentCheckbox
      id={`sec-progeny-${entry.id}`}
      checked={entry.progenyGroupConsent}
      pending={save.isPending}
      onChange={(consent) => save.mutate({ showId, entryId: entry.id, consent })}
      label="Happy to be in a Progeny Group"
      showTitle={false}
      showHelp={false}
      className={cn('p-2 text-left', className)}
    />
  );
}

// -- Transfer Class Dialog ---------------------------------------------------

function TransferClassDialog({
  entry,
  showId,
  showDate,
  showRuleset,
  onClose,
}: {
  entry: EntryItem;
  showId: string;
  showDate: string | null;
  showRuleset: string | null;
  onClose: () => void;
}) {
  const [selectedEntryClassId, setSelectedEntryClassId] = useState(
    entry.entryClasses.length === 1 ? entry.entryClasses[0].id : ''
  );
  const [newShowClassId, setNewShowClassId] = useState('');
  const [reason, setReason] = useState('');

  const utils = trpc.useUtils();

  // Get all classes for this show
  const { data: classesData } = trpc.shows.getClasses.useQuery({ showId });

  const transferClass = trpc.secretary.transferClass.useMutation({
    onSuccess: (result) => {
      toast.success(
        `Transferred ${result.dogName} from ${result.fromClass} to ${result.toClass}`
      );
      utils.entries.getForShow.invalidate({ showId });
      onClose();
    },
    onError: (err) => toast.error(err.message ?? 'Failed to transfer class'),
  });

  // Find current class IDs to exclude from transfer targets
  const currentClassIds = new Set(
    entry.entryClasses.map((ec) => ec.showClass?.id).filter(Boolean)
  );

  // Every class can still be picked (the paper is in the secretary's hand), but
  // the ones that suit this dog come first and the rest say why they don't —
  // ONE owner: classRefusal (lib/class-eligibility.ts). The name carries the
  // number and the coat: a regional has two "Working Dog" classes (Mandy 8046).
  const labels = buildClassLabelMap(classesData ?? [], showRuleset);
  const classLabel = (sc: { id: string; sex?: string | null; svCoatType?: 'stock' | 'long_stock' | null; classDefinition?: { name: string } | null }) =>
    svClassHeading({ classLabel: labels.get(sc.id) || null, className: sc.classDefinition?.name ?? 'Unknown', sex: sc.sex, svCoatType: sc.svCoatType });
  const targets = (classesData ?? [])
    .filter((sc) => !currentClassIds.has(sc.id))
    .map((sc) => ({
      sc,
      concern: classRefusal(
        sc,
        {
          entryType: entry.entryType,
          isNfc: entry.isNfc,
          dog: entry.dog && { ...entry.dog, breedName: entry.dog.breed?.name, workingTitle: entry.dog.svProfile?.workingTitle },
        },
        showDate ?? new Date(),
      ),
    }));
  const suits = targets.filter((t) => !t.concern);
  const others = targets.filter((t) => t.concern);
  const concern = targets.find((t) => t.sc.id === newShowClassId)?.concern;

  const currentEntryClass = entry.entryClasses.find(
    (ec) => ec.id === selectedEntryClassId
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Transfer Class</DialogTitle>
          <DialogDescription>
            Move {entry.dog?.registeredName ?? 'this entry'} to a different class.
            This will be recorded in the audit log.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Select which entry class to transfer (if multiple) */}
          {entry.entryClasses.length > 1 && (
            <div>
              <Label className="text-sm font-medium">Class to Transfer</Label>
              <Select value={selectedEntryClassId} onValueChange={setSelectedEntryClassId}>
                <SelectTrigger className="mt-1">
                  <SelectValue placeholder="Select class..." />
                </SelectTrigger>
                <SelectContent>
                  {entry.entryClasses.map((ec) => (
                    <SelectItem key={ec.id} value={ec.id}>
                      {ec.showClass ? classLabel(ec.showClass) : 'Unknown'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Show current class */}
          {currentEntryClass && (
            <div className="rounded-lg bg-muted/50 p-3">
              <p className="text-xs text-muted-foreground">Current class</p>
              <p className="font-medium">
                {currentEntryClass.showClass ? classLabel(currentEntryClass.showClass) : 'Unknown'}
              </p>
            </div>
          )}

          {/* Select target class */}
          <div>
            <Label className="text-sm font-medium">Transfer To</Label>
            <Select value={newShowClassId} onValueChange={setNewShowClassId}>
              <SelectTrigger className="mt-1">
                <SelectValue placeholder="Select target class..." />
              </SelectTrigger>
              <SelectContent>
                {suits.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>Classes that suit this entry</SelectLabel>
                    {suits.map(({ sc }) => (
                      <SelectItem key={sc.id} value={sc.id}>{classLabel(sc)}</SelectItem>
                    ))}
                  </SelectGroup>
                )}
                {others.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>Other classes</SelectLabel>
                    {others.map(({ sc }) => (
                      <SelectItem key={sc.id} value={sc.id}>{classLabel(sc)}</SelectItem>
                    ))}
                  </SelectGroup>
                )}
              </SelectContent>
            </Select>
            {concern && (
              <p role="alert" className="mt-2 rounded-lg border border-se-honey-line bg-se-honey-soft px-3 py-2.5 text-sm text-se-honey-deep">
                <span className="font-semibold">Please check.</span> {concern} You can still move the entry if this is right.
              </p>
            )}
          </div>

          {/* Reason */}
          <div>
            <Label className="text-sm font-medium">
              Reason for Transfer <span className="text-destructive">*</span>
            </Label>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Wrong age group selected"
              className="mt-1"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              This will be recorded in the audit log
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              transferClass.mutate({
                entryClassId: selectedEntryClassId,
                newShowClassId,
                reason: reason.trim(),
              });
            }}
            disabled={
              !selectedEntryClassId ||
              !newShowClassId ||
              !reason.trim() ||
              transferClass.isPending
            }
          >
            {transferClass.isPending && (
              <Loader2 className="size-4 animate-spin" />
            )}
            Transfer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Set an entry's RKC paperwork flags after the fact — exhibitors ring up to
 * say the transfer has come through, or that it hasn't yet.
 *
 * Deliberately NOT part of EditDogDialog: that one edits the DOG (permanent,
 * and demands a reason for the audit log), whereas these are per-show and
 * change as the RKC processes the paperwork.
 */
function RegistrationFlagsDialog({
  entry,
  showId,
  showAtc,
  onClose,
}: {
  entry: EntryItem;
  showId: string;
  /** `atcAppliesToShow(show.showRuleset)` — regionals take no ATC number. */
  showAtc: boolean;
  onClose: () => void;
}) {
  const [flags, setFlags] = useState({
    naf: entry.naf ?? false,
    taf: entry.taf ?? false,
    cnaf: entry.cnaf ?? false,
    atcNumber: entry.atcNumber ?? '',
  });
  const utils = trpc.useUtils();

  const update = trpc.secretary.updateEntryRegistrationFlags.useMutation({
    onSuccess: () => {
      toast.success('RKC paperwork updated');
      utils.entries.getForShow.invalidate({ showId });
      onClose();
    },
    onError: (err) => toast.error(err.message ?? 'Could not update the paperwork flags'),
  });

  const dogName = entry.dog?.registeredName ?? 'this dog';

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
      <Card className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl sm:rounded-xl">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle>RKC paperwork</CardTitle>
            <button
              onClick={onClose}
              className="flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
              aria-label="Close"
            >
              <X className="size-4" />
            </button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            For <span className="font-semibold text-foreground">{dogName}</span> at this show
            only. It prints after the dog&apos;s name in the catalogue.
          </p>

          <RegistrationFlagsField
            idPrefix={`sec-regflags-${entry.id}`}
            showAtc={showAtc}
            value={flags}
            onChange={setFlags}
          />

          <p className="text-sm">
            Will print as{' '}
            <span className="font-semibold">
              {dogName}
              {registrationFlagSuffix(showAtc ? flags : { ...flags, atcNumber: '' })}
            </span>
          </p>

          <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" className="min-h-[2.75rem]" onClick={onClose}>
              Cancel
            </Button>
            <Button
              className="min-h-[2.75rem]"
              disabled={update.isPending}
              onClick={() =>
                update.mutate({
                  entryId: entry.id,
                  naf: flags.naf,
                  taf: flags.taf,
                  cnaf: flags.cnaf,
                  atcNumber: showAtc ? flags.atcNumber.trim() || undefined : undefined,
                })
              }
            >
              {update.isPending && <Loader2 className="mr-2 size-4 animate-spin" />}
              Save
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
