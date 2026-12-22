'use client';

/**
 * Progeny Groups on the secretary's Kennel & Progeny Groups page (regional
 * shows; British Sieger, Mandy 16 Dec 2026). Free and never booked: Remi finds them
 * from the entries (lib/progeny-groups.ts) and the secretary confirms the
 * ones that will run. Confirmed groups print in the catalogue with the
 * offspring whose owners ticked the box. Secretary only - owners' names and
 * emails (secretary.getProgenyGroups).
 */
import { useState } from 'react';
import { Check, Loader2, Mail, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import type { RouterOutputs } from '@/server/trpc/router';
import { PARENT_ROLE_LABELS, progenyGroupLists } from '@/lib/progeny-groups';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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

export type ProgenyReportGroup = RouterOutputs['secretary']['getProgenyGroups'][number];

/** "mothers" in a sire group, "fathers" in a dam group. */
function otherParentWord(g: ProgenyReportGroup, count: number) {
  if (g.role === 'sire') return count === 1 ? 'mother' : 'mothers';
  return count === 1 ? 'father' : 'fathers';
}

export function ProgenyGroupBlock({
  group,
  onConfirm,
  onRemove,
  onConsent,
  savingEntryId,
  busy,
}: {
  group: ProgenyReportGroup;
  onConfirm: () => void;
  onRemove: () => void;
  /** The owner has told the secretary yes (or she tapped by mistake). */
  onConsent: (entryId: string, consent: boolean) => void;
  /** The dog whose answer is being saved. */
  savingEntryId?: string | null;
  busy: boolean;
}) {
  const confirmed = group.confirmedIds.length > 0;
  const parentWord = group.role === 'sire' ? 'sire' : 'dam';
  const ruleText = `a ${parentWord} group needs ${group.rule.offspring} offspring from ${group.rule.otherParents} different ${otherParentWord(group, group.rule.otherParents)}`;
  return (
    <div className="space-y-3 rounded-lg border p-3 sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words font-semibold">{group.parentName}</p>
          {group.parentRegistrationNumber && (
            <p className="break-all text-xs text-muted-foreground">{group.parentRegistrationNumber}</p>
          )}
        </div>
        <Badge variant={confirmed ? 'default' : 'secondary'}>{PARENT_ROLE_LABELS[group.role]}</Badge>
      </div>

      <div className="space-y-0.5 text-sm">
        <p>
          Ticked: <span className="font-medium">{group.consentedCount}</span> of {group.totalCount} offspring, from{' '}
          <span className="font-medium">{group.consentedOtherParents}</span> different{' '}
          {otherParentWord(group, group.consentedOtherParents)}
          {group.totalOtherParents !== group.consentedOtherParents && <> ({group.totalOtherParents} counting all)</>}.
        </p>
        <p className="text-muted-foreground">{ruleText.charAt(0).toUpperCase() + ruleText.slice(1)}.</p>
      </div>

      {confirmed && group.status !== 'ready' && (
        <p className="flex gap-2 rounded-md bg-se-honey-soft p-2 text-sm text-se-honey-ink">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          <span>
            {group.consentedCount === 0
              ? "No owners have the box ticked now, so this group won't print in the catalogue."
              : `Fewer owners have the box ticked than the group needs now. It still prints, with the ${group.consentedCount} that do.`}
          </span>
        </p>
      )}

      <div className="rounded-md bg-muted/50 p-2 text-sm">
        {group.parentEntered ? (
          <div className="space-y-1">
            <p>
              The {parentWord} is entered
              {group.parentEntered.catalogueNumber ? ` (no. ${group.parentEntered.catalogueNumber})` : ''}. Owner:{' '}
              <span className="font-medium">{group.parentEntered.ownerName ?? 'not given'}</span>
            </p>
            {group.parentEntered.ownerEmail && (
              <a
                href={`mailto:${group.parentEntered.ownerEmail}?subject=${encodeURIComponent(`Progeny Group for ${group.parentName}`)}`}
                className="inline-flex min-h-[2.75rem] items-center gap-1.5 break-all text-primary underline"
              >
                <Mail className="size-4 shrink-0" />
                {group.parentEntered.ownerEmail}
              </a>
            )}
          </div>
        ) : (
          <p className="text-muted-foreground">
            The {parentWord} isn&apos;t entered &mdash; contact the owner yourself.
          </p>
        )}
      </div>

      <ul className="divide-y rounded-md border text-sm">
        {group.offspring.map((o) => (
          <li key={o.entryId} className="flex items-start gap-2 p-2">
            <span className="w-10 shrink-0 font-semibold tabular-nums">{o.catalogueNumber ?? '—'}</span>
            <div className="min-w-0 flex-1">
              <p className="break-words">{o.registeredName}</p>
              {o.ownerName && <p className="break-words text-xs text-muted-foreground">{o.ownerName}</p>}
            </div>
            {o.consented ? (
              <div className="flex shrink-0 items-center gap-2">
                <span className="inline-flex items-center gap-1 text-xs font-medium text-se-fresh-deep">
                  <Check className="size-3.5" /> Ticked
                </span>
                <button
                  type="button"
                  aria-label={`Undo the tick for ${o.registeredName}`}
                  className="min-h-[2.75rem] px-1 text-xs text-muted-foreground underline underline-offset-2 disabled:opacity-50"
                  disabled={busy}
                  onClick={() => onConsent(o.entryId, false)}
                >
                  Undo
                </button>
              </div>
            ) : (
              <div className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-xs text-muted-foreground">Not ticked</span>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-[2.75rem]"
                  aria-label={`The owner of ${o.registeredName} said yes`}
                  disabled={busy}
                  onClick={() => onConsent(o.entryId, true)}
                >
                  {savingEntryId === o.entryId && <Loader2 className="size-3.5 animate-spin" />}
                  Owner said yes
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {group.offspring.some((o) => !o.consented) && (
        <p className="text-xs text-muted-foreground">
          If an owner tells you yes, tap &ldquo;Owner said yes&rdquo; beside their dog and it joins the group.
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
        {!confirmed && group.status === 'ready' && (
          <Button className="min-h-[2.75rem] w-full sm:w-auto" onClick={onConfirm} disabled={busy}>
            Confirm group
          </Button>
        )}
        {confirmed && (
          <Button variant="outline" className="min-h-[2.75rem] w-full sm:w-auto" onClick={onRemove} disabled={busy}>
            Remove group
          </Button>
        )}
      </div>
    </div>
  );
}

function Section({ title, hint, groups, children }: { title: string; hint?: string; groups: ProgenyReportGroup[]; children: (g: ProgenyReportGroup) => React.ReactNode }) {
  if (groups.length === 0) return null;
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold">
          {title} ({groups.length})
        </h3>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {groups.map(children)}
    </section>
  );
}

export function ProgenyGroupsReport({ showId }: { showId: string }) {
  const utils = trpc.useUtils();
  const { data: show } = trpc.shows.getById.useQuery({ id: showId });
  const isRegional = show?.showRuleset === 'wusv';
  const { data: groups, isLoading } = trpc.secretary.getProgenyGroups.useQuery({ showId }, { enabled: isRegional });
  const [removing, setRemoving] = useState<ProgenyReportGroup | null>(null);

  const refresh = () => utils.secretary.getProgenyGroups.invalidate({ showId });
  const confirm = trpc.secretary.confirmProgenyGroup.useMutation({
    onSuccess: () => {
      toast.success('Group confirmed. It will print in the catalogue.');
      refresh();
    },
    onError: (err) => {
      toast.error(err.message);
      refresh();
    },
  });
  const remove = trpc.secretary.removeProgenyGroup.useMutation({
    onSuccess: () => {
      toast.success('Group removed');
      setRemoving(null);
      refresh();
    },
    onError: (err) => toast.error(err.message),
  });

  const consent = trpc.secretary.setEntryProgenyGroupConsent.useMutation({
    onSuccess: (res) => {
      toast.success(res.progenyGroupConsent ? 'Ticked for the owner' : 'Tick taken off');
      refresh();
      // The Entries page shows the same tick.
      utils.entries.getForShow.invalidate({ showId });
    },
    onError: (err) => toast.error(err.message),
  });

  if (!isRegional) return null;
  const list = groups ?? [];
  const { confirmed, ready, potential } = progenyGroupLists(list);
  const busy = confirm.isPending || remove.isPending || consent.isPending;

  const block = (g: ProgenyReportGroup) => (
    <ProgenyGroupBlock
      key={g.key}
      group={g}
      busy={busy}
      onConfirm={() => confirm.mutate({ showId, candidateKey: g.key })}
      onRemove={() => setRemoving(g)}
      onConsent={(entryId, yes) => consent.mutate({ showId, entryId, consent: yes })}
      savingEntryId={consent.isPending ? consent.variables.entryId : null}
    />
  );

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Progeny Groups</CardTitle>
        <CardDescription>
          Free, and not placed by the judge. Remi finds them from the entries: a sire needs 5 offspring from 3 different
          mothers, a dam 5 offspring from 2 different fathers, and only dogs whose owners ticked the box count.
          Confirmed groups print in the catalogue.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 pt-0">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Looking through the entries&hellip;</p>
        ) : list.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No sire or dam has enough offspring entered for a Progeny Group yet.
          </p>
        ) : (
          <>
            <Section title="Ready to confirm" groups={ready}>
              {block}
            </Section>
            <Section title="Confirmed" groups={confirmed}>
              {block}
            </Section>
            <Section
              title="Could be a group if more owners tick the box"
              hint="Enough offspring are entered, but not enough owners have ticked the box yet. If you speak to an owner and they agree, tick it for them here."
              groups={potential}
            >
              {block}
            </Section>
          </>
        )}
      </CardContent>

      <AlertDialog open={!!removing} onOpenChange={(open) => { if (!open) setRemoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this group?</AlertDialogTitle>
            <AlertDialogDescription>
              {removing ? `${PARENT_ROLE_LABELS[removing.role]}: ${removing.parentName}` : ''} will come out of the
              catalogue. The dogs&apos; entries aren&apos;t changed, and you can confirm it again later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={remove.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (removing?.confirmedIds[0]) remove.mutate({ showId, groupId: removing.confirmedIds[0] });
              }}
            >
              Remove group
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
