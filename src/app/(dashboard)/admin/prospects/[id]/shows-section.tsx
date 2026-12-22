'use client';

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatProspectDate } from '@/lib/prospect-stage';
import { PROSPECT_SHOW_TYPES, PROSPECT_SHOW_TYPE_LABELS, type ProspectShowType } from '@/lib/prospect-options';
import type { ProspectKnownShow } from '@/server/db/schema';

export function ShowsSection({ clubId, shows, onChange }: { clubId: string; shows: ProspectKnownShow[]; onChange: () => void }) {
  const [date, setDate] = useState('');
  const [type, setType] = useState<ProspectShowType>('unknown');
  const save = trpc.adminProspects.setKnownShows.useMutation({
    onSuccess: () => onChange(),
    onError: (err) => toast.error('Could not save the show dates', { description: err.message }),
  });
  const send = (next: ProspectKnownShow[]) => save.mutate({ id: clubId, shows: next.map((s) => ({ date: s.date, type: s.type, note: s.note ?? null })) });

  return (
    <Card>
      <CardHeader><CardTitle className="text-lg">Show dates</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {shows.length === 0 && <p className="text-muted-foreground">No show dates noted yet.</p>}
        {shows.map((s) => (
          <div key={s.date} className="flex items-center justify-between gap-2 rounded-lg border p-3">
            <div>
              <p className="font-medium">{formatProspectDate(s.date)}</p>
              <p className="text-sm text-muted-foreground">{PROSPECT_SHOW_TYPE_LABELS[s.type]}{s.note ? ` · ${s.note}` : ''}</p>
            </div>
            <Button variant="ghost" size="icon-lg" aria-label={`Remove ${formatProspectDate(s.date)}`} onClick={() => send(shows.filter((x) => x.date !== s.date))} disabled={save.isPending}><Trash2 /></Button>
          </div>
        ))}
        <form
          className="space-y-3 border-t pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!date) return;
            send([...shows, { date, type }]);
            setDate('');
          }}
        >
          <Label htmlFor="sd-date">Add a show date</Label>
          <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <Input id="sd-date" type="date" className="h-11" value={date} onChange={(e) => setDate(e.target.value)} required />
            <Select value={type} onValueChange={(v) => setType(v as ProspectShowType)}>
              <SelectTrigger className="h-11 w-full" aria-label="Kind of show"><SelectValue /></SelectTrigger>
              <SelectContent>{PROSPECT_SHOW_TYPES.map((t) => <SelectItem key={t} value={t}>{PROSPECT_SHOW_TYPE_LABELS[t]}</SelectItem>)}</SelectContent>
            </Select>
            <Button type="submit" className="h-11" disabled={save.isPending || !date}><Plus />Add</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
