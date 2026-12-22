'use client';

import { useState } from 'react';
import { Loader2, MessageSquarePlus } from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc/client';
import { cn } from '@/lib/utils';
import { todayInLondon } from '@/lib/date-utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  PROSPECT_CHANNEL_LABELS,
  PROSPECT_DIRECTION_LABELS,
  PROSPECT_OUTCOME_LABELS,
  type ProspectChannel,
  type ProspectDirection,
  type ProspectOutcome,
} from '@/lib/prospect-stage';

const NONE = 'none';

export function LogContactDialog({ clubId, people, onDone }: { clubId: string; people: Array<{ id: string; name: string; role: string | null }>; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [happenedOn, setHappenedOn] = useState(todayInLondon());
  const [direction, setDirection] = useState<ProspectDirection>('out');
  const [channel, setChannel] = useState<ProspectChannel>('phone');
  const [summary, setSummary] = useState('');
  const [contactId, setContactId] = useState(NONE);
  const [outcome, setOutcome] = useState<ProspectOutcome | null>(null);
  const [followUpOn, setFollowUpOn] = useState('');

  const add = trpc.adminProspects.addLogEntry.useMutation({
    onSuccess: () => {
      toast.success('Contact logged');
      setOpen(false);
      setSummary(''); setOutcome(null); setFollowUpOn(''); setContactId(NONE); setHappenedOn(todayInLondon());
      onDone();
    },
    onError: (err) => toast.error('Could not save that', { description: err.message }),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="lg" className="h-14 w-full text-base"><MessageSquarePlus className="size-5" />Log a contact</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Log a contact</DialogTitle>
          <DialogDescription>This only keeps a note. It does not send anything.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!summary.trim()) return;
            add.mutate({
              clubId, happenedOn, direction, channel, summary,
              contactId: contactId === NONE ? null : contactId,
              outcome,
              followUpOn: followUpOn || null,
            });
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="lc-date">Date</Label>
            <Input id="lc-date" type="date" className="h-12" value={happenedOn} onChange={(e) => setHappenedOn(e.target.value)} required />
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Who got in touch?</legend>
            <div className="grid grid-cols-2 gap-2">
              {(['out', 'in'] as const).map((d) => (
                <ChoiceButton key={d} active={direction === d} onClick={() => setDirection(d)}>{PROSPECT_DIRECTION_LABELS[d]}</ChoiceButton>
              ))}
            </div>
          </fieldset>

          <div className="space-y-2">
            <Label htmlFor="lc-channel">How?</Label>
            <Select value={channel} onValueChange={(v) => setChannel(v as ProspectChannel)}>
              <SelectTrigger id="lc-channel" className="h-12 w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(PROSPECT_CHANNEL_LABELS) as ProspectChannel[]).map((c) => <SelectItem key={c} value={c}>{PROSPECT_CHANNEL_LABELS[c]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="lc-summary">What was said or sent?</Label>
            <Textarea id="lc-summary" rows={4} value={summary} onChange={(e) => setSummary(e.target.value)} required />
          </div>

          {people.length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="lc-person">Who at the club? (optional)</Label>
              <Select value={contactId} onValueChange={setContactId}>
                <SelectTrigger id="lc-person" className="h-12 w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Not sure / the club in general</SelectItem>
                  {people.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}{p.role ? ` (${p.role})` : ''}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Result (optional)</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(Object.keys(PROSPECT_OUTCOME_LABELS) as ProspectOutcome[]).map((o) => (
                <ChoiceButton key={o} active={outcome === o} onClick={() => setOutcome(outcome === o ? null : o)}>{PROSPECT_OUTCOME_LABELS[o]}</ChoiceButton>
              ))}
            </div>
          </fieldset>

          <div className="space-y-2">
            <Label htmlFor="lc-follow">Follow up on (optional)</Label>
            <Input id="lc-follow" type="date" className="h-12" value={followUpOn} onChange={(e) => setFollowUpOn(e.target.value)} />
          </div>

          <DialogFooter>
            <Button type="submit" size="lg" className="h-12 w-full sm:w-auto" disabled={add.isPending || !summary.trim()}>
              {add.isPending && <Loader2 className="animate-spin" />}Save contact
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ChoiceButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'min-h-12 rounded-lg border px-3 text-sm font-medium transition-colors',
        active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background hover:bg-muted',
      )}
    >
      {children}
    </button>
  );
}
