'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CalendarClock, ExternalLink, Loader2, Trash2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';
import { trpc } from '@/lib/trpc/client';
import { londonCalendarDateStr } from '@/lib/date-utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  PROSPECT_CHANNEL_LABELS, PROSPECT_DIRECTION_LABELS, PROSPECT_OUTCOME_LABELS, formatProspectDate,
} from '@/lib/prospect-stage';
import { BreedsLine, StageBadge } from '@/components/admin/prospects/prospect-bits';
import { ConfirmAction } from './confirm-button';
import { LogContactDialog } from './log-contact-dialog';
import { PeopleSection } from './people-section';
import { ShowsSection } from './shows-section';
import { DetailsSection } from './details-section';

export function ClubDetail({ id }: { id: string }) {
  const utils = trpc.useUtils();
  const { data, isLoading, error } = trpc.adminProspects.get.useQuery({ id });
  const refresh = () => {
    utils.adminProspects.get.invalidate({ id });
    utils.adminProspects.list.invalidate();
  };

  const deleteLog = trpc.adminProspects.deleteLogEntry.useMutation({
    onSuccess: () => { toast.success('Entry deleted'); refresh(); },
    onError: (err) => toast.error('Could not delete it', { description: err.message }),
  });

  if (isLoading) return <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" /></div>;
  if (error || !data) {
    return (
      <div className="space-y-4 py-10 text-center">
        <p className="text-muted-foreground">We could not find that club.</p>
        <Button asChild variant="outline" className="h-11"><Link href="/admin/prospects">Back to the list</Link></Button>
      </div>
    );
  }

  const { club, breeds, organisation, contacts, log, stage } = data;

  return (
    <div className="space-y-5 pb-20 md:pb-0">
      <Link href="/admin/prospects" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary"><ArrowLeft className="size-4" />All clubs</Link>

      {/* Header */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-serif text-2xl font-bold leading-tight">{club.name}</h1>
          <StageBadge stage={stage} />
          {organisation && <span className="rounded-full bg-se-deep px-2.5 py-1 text-xs font-semibold text-se-cream">On Remi</span>}
        </div>
        {(breeds.length > 0 || club.region) && (
          <p className="text-muted-foreground">
            <BreedsLine names={breeds.map((b) => b.name)} />
            {breeds.length > 0 && club.region ? ' · ' : ''}
            {club.region}
          </p>
        )}
        <div className="flex flex-wrap gap-x-4">
          {club.website && <a href={club.website} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-primary underline">Website<ExternalLink className="size-3.5" /></a>}
          {club.facebookUrl && <a href={club.facebookUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 text-primary underline">Facebook<ExternalLink className="size-3.5" /></a>}
        </div>
      </div>

      {/* Log a contact, or the warning in its place */}
      {club.doNotContact ? (
        <div role="alert" className="flex gap-3 rounded-xl border-2 border-destructive bg-destructive/5 p-4">
          <TriangleAlert className="mt-0.5 size-6 shrink-0 text-destructive" />
          <div>
            <p className="text-base font-bold text-destructive">Do not contact this club</p>
            {club.doNotContactReason && <p className="mt-1">{club.doNotContactReason}</p>}
            {club.doNotContactAt && <p className="mt-1 text-sm text-muted-foreground">Marked on {formatProspectDate(londonCalendarDateStr(club.doNotContactAt))}</p>}
          </div>
        </div>
      ) : (
        <LogContactDialog clubId={club.id} people={contacts} onDone={refresh} />
      )}

      <FollowUpCard key={club.followUpOn ?? 'none'} clubId={club.id} followUpOn={club.followUpOn} onChange={refresh} />

      <PeopleSection clubId={club.id} people={contacts} onChange={refresh} />

      {/* Contact log */}
      <Card>
        <CardHeader><CardTitle className="text-lg">Contact log</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {log.length === 0 && <p className="text-muted-foreground">Nothing logged yet. Tap &quot;Log a contact&quot; after you phone, write or hear from them.</p>}
          {log.map((l) => (
            <div key={l.id} className="space-y-1 rounded-lg border p-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{formatProspectDate(l.happenedOn)} · {PROSPECT_CHANNEL_LABELS[l.channel]}</p>
                  <p className="text-sm text-muted-foreground">
                    {PROSPECT_DIRECTION_LABELS[l.direction]}
                    {l.contactName ? ` · ${l.contactName}` : ''}
                  </p>
                </div>
                <ConfirmAction
                  trigger={<Button variant="ghost" size="icon-lg" aria-label="Delete this entry"><Trash2 /></Button>}
                  title="Delete this entry?"
                  description="Only do this for a mistake. It cannot be put back."
                  confirmLabel="Delete entry"
                  onConfirm={() => deleteLog.mutate({ id: l.id })}
                />
              </div>
              <p className="whitespace-pre-wrap">{l.summary}</p>
              {l.outcome && <p className="text-sm font-medium">Result: {PROSPECT_OUTCOME_LABELS[l.outcome]}</p>}
              <p className="text-xs text-muted-foreground">Logged by {l.loggedByName || 'someone'}</p>
            </div>
          ))}
        </CardContent>
      </Card>

      <ShowsSection clubId={club.id} shows={club.knownShows} onChange={refresh} />

      <DetailsSection key={club.updatedAt.toISOString()} club={club} breedIds={breeds.map((b) => b.id)} onChange={refresh} />

      <OrganisationCard clubId={club.id} linked={organisation} onChange={refresh} />

      <DoNotContactCard clubId={club.id} on={club.doNotContact} reason={club.doNotContactReason} onChange={refresh} />

      <DeleteClubCard clubId={club.id} clubName={club.name} people={contacts.length} entries={log.length} />
    </div>
  );
}

function FollowUpCard({ clubId, followUpOn, onChange }: { clubId: string; followUpOn: string | null; onChange: () => void }) {
  const [value, setValue] = useState(followUpOn ?? '');
  const set = trpc.adminProspects.setFollowUp.useMutation({
    onSuccess: () => { toast.success('Follow-up date saved'); onChange(); },
    onError: (err) => toast.error('Could not save the date', { description: err.message }),
  });
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2 text-lg"><CalendarClock className="size-5" />Follow up on</CardTitle></CardHeader>
      <CardContent className="flex flex-wrap items-end gap-2">
        <div className="space-y-2">
          <Label htmlFor="fu-date" className="sr-only">Follow-up date</Label>
          <Input id="fu-date" type="date" className="h-11" value={value} onChange={(e) => setValue(e.target.value)} />
        </div>
        <Button className="h-11" disabled={set.isPending || !value || value === followUpOn} onClick={() => set.mutate({ id: clubId, followUpOn: value })}>Save date</Button>
        {followUpOn && <Button variant="outline" className="h-11" disabled={set.isPending} onClick={() => { setValue(''); set.mutate({ id: clubId, followUpOn: null }); }}>Clear</Button>}
      </CardContent>
    </Card>
  );
}

function OrganisationCard({ clubId, linked, onChange }: { clubId: string; linked: { id: string; name: string } | null; onChange: () => void }) {
  const [picking, setPicking] = useState(false);
  const [choice, setChoice] = useState('');
  const { data: options } = trpc.adminProspects.organisationOptions.useQuery(undefined, { enabled: picking });
  const link = trpc.adminProspects.linkOrganisation.useMutation({
    onSuccess: () => { toast.success('Saved'); setPicking(false); setChoice(''); onChange(); },
    onError: (err) => toast.error('Could not save', { description: err.message }),
  });
  return (
    <Card>
      <CardHeader><CardTitle className="text-lg">This club is on Remi</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {linked ? (
          <>
            <p>Linked to <span className="font-semibold">{linked.name}</span>.</p>
            <Button variant="outline" className="h-11" disabled={link.isPending} onClick={() => link.mutate({ id: clubId, organisationId: null })}>Unlink</Button>
          </>
        ) : picking ? (
          <div className="space-y-3">
            <Label htmlFor="org-pick">Which club on Remi is this?</Label>
            <Select value={choice} onValueChange={setChoice}>
              <SelectTrigger id="org-pick" className="h-11 w-full"><SelectValue placeholder={options ? 'Choose a club' : 'Loading...'} /></SelectTrigger>
              <SelectContent>
                {options?.map((o) => <SelectItem key={o.id} value={o.id}>{o.name} ({o.showCount} {o.showCount === 1 ? 'show' : 'shows'})</SelectItem>)}
              </SelectContent>
            </Select>
            <div className="flex gap-2">
              <Button className="h-11" disabled={!choice || link.isPending} onClick={() => link.mutate({ id: clubId, organisationId: choice })}>Link it</Button>
              <Button variant="outline" className="h-11" onClick={() => setPicking(false)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <>
            <p className="text-muted-foreground">Not linked. Once they run a show on Remi, link them here.</p>
            <Button variant="outline" className="h-11" onClick={() => setPicking(true)}>Link to a club on Remi</Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function DoNotContactCard({ clubId, on, reason, onChange }: { clubId: string; on: boolean; reason: string | null; onChange: () => void }) {
  const [asking, setAsking] = useState(false);
  const [why, setWhy] = useState('');
  const set = trpc.adminProspects.setDoNotContact.useMutation({
    onSuccess: () => { toast.success('Saved'); setAsking(false); setWhy(''); onChange(); },
    onError: (err) => toast.error('Could not save', { description: err.message }),
  });
  return (
    <Card>
      <CardHeader><CardTitle className="text-lg">Do not contact</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="flex min-h-11 items-center gap-3">
          <Switch
            id="dnc"
            checked={on}
            disabled={set.isPending}
            onCheckedChange={(next) => (next ? setAsking(true) : set.mutate({ id: clubId, on: false }))}
          />
          <Label htmlFor="dnc" className="text-base">{on ? 'On: we will not contact this club' : 'Off'}</Label>
        </div>
        {on && reason && <p className="text-sm text-muted-foreground">Reason: {reason}</p>}
      </CardContent>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Stop contacting this club?</DialogTitle>
            <DialogDescription>A red warning will show on the club instead of the &quot;Log a contact&quot; button.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="dnc-why">Why? (optional)</Label>
            <Textarea id="dnc-why" rows={3} value={why} onChange={(e) => setWhy(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" className="h-11" onClick={() => setAsking(false)}>Cancel</Button>
            <Button className="h-11" disabled={set.isPending} onClick={() => set.mutate({ id: clubId, on: true, reason: why })}>Yes, do not contact</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function DeleteClubCard({ clubId, clubName, people, entries }: { clubId: string; clubName: string; people: number; entries: number }) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const del = trpc.adminProspects.deleteClub.useMutation({
    onSuccess: () => {
      toast.success('Club deleted');
      utils.adminProspects.list.invalidate();
      router.push('/admin/prospects');
    },
    onError: (err) => toast.error('Could not delete the club', { description: err.message }),
  });
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return (
    <div className="border-t pt-5">
      <ConfirmAction
        trigger={<Button variant="outline" className="h-11 w-full border-destructive text-destructive sm:w-auto" disabled={del.isPending}><Trash2 />Delete this club</Button>}
        title={`Delete ${clubName}?`}
        description={`This removes the club, its ${plural(people, 'person', 'people')} and its ${plural(entries, 'log entry', 'log entries')}. It cannot be put back.`}
        confirmLabel="Delete club"
        onConfirm={() => del.mutate({ id: clubId })}
      />
    </div>
  );
}
