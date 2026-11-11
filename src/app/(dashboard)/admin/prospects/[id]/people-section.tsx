'use client';

import { useState } from 'react';
import { Loader2, Mail, Pencil, Phone, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ConfirmAction } from './confirm-button';

interface Person {
  id: string;
  name: string;
  role: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  source: string | null;
}

export function PeopleSection({ clubId, people, onChange }: { clubId: string; people: Person[]; onChange: () => void }) {
  const [editing, setEditing] = useState<Person | 'new' | null>(null);

  const del = trpc.adminProspects.deleteContact.useMutation({
    onSuccess: () => { toast.success('Person removed'); onChange(); },
    onError: (err) => toast.error('Could not remove them', { description: err.message }),
  });

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <CardTitle className="text-lg">People at this club</CardTitle>
        <Button variant="outline" className="h-11" onClick={() => setEditing('new')}><Plus />Add a person</Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {people.length === 0 && <p className="text-muted-foreground">No one added yet. Add the person you speak to, and how to reach them.</p>}
        {people.map((p) => (
          <div key={p.id} className="space-y-2 rounded-lg border p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold">{p.name}</p>
                {p.role && <p className="text-sm text-muted-foreground">{p.role}</p>}
              </div>
              <div className="flex shrink-0 gap-1">
                <Button variant="ghost" size="icon-lg" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}><Pencil /></Button>
                <ConfirmAction
                  trigger={<Button variant="ghost" size="icon-lg" aria-label={`Delete ${p.name}`}><Trash2 /></Button>}
                  title={`Remove ${p.name}?`}
                  description="Their name goes from this list. Notes of past contacts with them stay in the log."
                  confirmLabel="Remove"
                  onConfirm={() => del.mutate({ id: p.id })}
                />
              </div>
            </div>
            {p.phone && (
              <a href={`tel:${p.phone.replace(/\s+/g, '')}`} className="flex min-h-11 items-center gap-2 text-primary underline"><Phone className="size-4" />{p.phone}</a>
            )}
            {p.email && (
              <a href={`mailto:${p.email}`} className="flex min-h-11 items-center gap-2 break-all text-primary underline"><Mail className="size-4 shrink-0" />{p.email}</a>
            )}
            {p.notes && <p className="text-sm">{p.notes}</p>}
            {p.source && <p className="text-xs text-muted-foreground">Details from: {p.source}</p>}
          </div>
        ))}
      </CardContent>
      {editing && <PersonDialog clubId={clubId} person={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={onChange} />}
    </Card>
  );
}

function PersonDialog({ clubId, person, onClose, onSaved }: { clubId: string; person: Person | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(person?.name ?? '');
  const [role, setRole] = useState(person?.role ?? '');
  const [phone, setPhone] = useState(person?.phone ?? '');
  const [email, setEmail] = useState(person?.email ?? '');
  const [notes, setNotes] = useState(person?.notes ?? '');
  const [source, setSource] = useState(person?.source ?? '');

  const done = { onSuccess: () => { toast.success('Saved'); onSaved(); onClose(); }, onError: (err: { message: string }) => toast.error('Could not save', { description: err.message }) };
  const add = trpc.adminProspects.addContact.useMutation(done);
  const update = trpc.adminProspects.updateContact.useMutation(done);
  const busy = add.isPending || update.isPending;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{person ? 'Edit person' : 'Add a person'}</DialogTitle></DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const fields = { name, role, phone, email, notes, source };
            if (person) update.mutate({ id: person.id, ...fields });
            else add.mutate({ clubId, ...fields });
          }}
        >
          <Field id="pp-name" label="Name"><Input id="pp-name" className="h-11" value={name} onChange={(e) => setName(e.target.value)} required /></Field>
          <Field id="pp-role" label="Their job at the club (for example Secretary)"><Input id="pp-role" className="h-11" value={role} onChange={(e) => setRole(e.target.value)} /></Field>
          <Field id="pp-phone" label="Phone"><Input id="pp-phone" className="h-11" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          <Field id="pp-email" label="Email"><Input id="pp-email" className="h-11" type="email" inputMode="email" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field id="pp-source" label="Where did you get these details?"><Input id="pp-source" className="h-11" placeholder="For example: club website" value={source} onChange={(e) => setSource(e.target.value)} /></Field>
          <Field id="pp-notes" label="Notes"><Textarea id="pp-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <DialogFooter>
            <Button type="submit" size="lg" disabled={busy || !name.trim()}>{busy && <Loader2 className="animate-spin" />}Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}
