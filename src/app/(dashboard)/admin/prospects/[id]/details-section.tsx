'use client';

import { useState } from 'react';
import { ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  PROSPECT_CLUB_TYPES, PROSPECT_CLUB_TYPE_LABELS, PROSPECT_ENTRY_SYSTEMS, PROSPECT_ENTRY_SYSTEM_LABELS,
  type ProspectClubType, type ProspectEntrySystem,
} from '@/lib/prospect-options';
import { BreedPicker } from '@/components/admin/prospects/breed-picker';
import { Field } from './people-section';

interface ClubFields {
  id: string;
  name: string;
  clubType: ProspectClubType;
  region: string | null;
  country: string | null;
  website: string | null;
  facebookUrl: string | null;
  entrySystem: ProspectEntrySystem;
  entrySystemNote: string | null;
  isLimitedCompany: boolean | null;
  notes: string | null;
  sourceUrl: string | null;
  sourceCheckedOn: string | null;
}

const LTD = { unknown: 'Not known', yes: 'Yes', no: 'No' } as const;

/** Collapsed until asked for: the club's details, notes and where we found them. */
export function DetailsSection({ club, breedIds, onChange }: { club: ClubFields; breedIds: string[]; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <CardHeader>
        <button type="button" className="flex min-h-11 w-full items-center justify-between text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
          <CardTitle className="text-lg">Details and notes</CardTitle>
          {open ? <ChevronUp className="size-5" /> : <ChevronDown className="size-5" />}
        </button>
      </CardHeader>
      {open && <CardContent><DetailsForm club={club} breedIds={breedIds} onChange={onChange} /></CardContent>}
    </Card>
  );
}

function DetailsForm({ club, breedIds: initialBreeds, onChange }: { club: ClubFields; breedIds: string[]; onChange: () => void }) {
  const [name, setName] = useState(club.name);
  const [breedIds, setBreedIds] = useState(initialBreeds);
  const [clubType, setClubType] = useState(club.clubType);
  const [region, setRegion] = useState(club.region ?? '');
  const [country, setCountry] = useState(club.country ?? '');
  const [website, setWebsite] = useState(club.website ?? '');
  const [facebookUrl, setFacebookUrl] = useState(club.facebookUrl ?? '');
  const [entrySystem, setEntrySystem] = useState(club.entrySystem);
  const [entrySystemNote, setEntrySystemNote] = useState(club.entrySystemNote ?? '');
  const [ltd, setLtd] = useState<keyof typeof LTD>(club.isLimitedCompany === null ? 'unknown' : club.isLimitedCompany ? 'yes' : 'no');
  const [notes, setNotes] = useState(club.notes ?? '');
  const [sourceUrl, setSourceUrl] = useState(club.sourceUrl ?? '');
  const [sourceCheckedOn, setSourceCheckedOn] = useState(club.sourceCheckedOn ?? '');

  const update = trpc.adminProspects.update.useMutation({
    onSuccess: () => { toast.success('Saved'); onChange(); },
    onError: (err) => toast.error('Could not save', { description: err.message }),
  });

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        update.mutate({
          id: club.id, name, breedIds, clubType, region, country, website, facebookUrl, entrySystem, entrySystemNote,
          isLimitedCompany: ltd === 'unknown' ? null : ltd === 'yes',
          notes, sourceUrl, sourceCheckedOn: sourceCheckedOn || null,
        });
      }}
    >
      <Field id="d-name" label="Club name"><Input id="d-name" className="h-11" value={name} onChange={(e) => setName(e.target.value)} required /></Field>
      <div className="space-y-2">
        <p className="text-sm font-medium">Breeds</p>
        <BreedPicker multiple value={breedIds} onChange={setBreedIds} />
      </div>
      <Field id="d-type" label="What kind of club">
        <Select value={clubType} onValueChange={(v) => setClubType(v as ProspectClubType)}>
          <SelectTrigger id="d-type" className="h-11 w-full"><SelectValue /></SelectTrigger>
          <SelectContent>{PROSPECT_CLUB_TYPES.map((t) => <SelectItem key={t} value={t}>{PROSPECT_CLUB_TYPE_LABELS[t]}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      <Field id="d-region" label="Area (county or region)"><Input id="d-region" className="h-11" value={region} onChange={(e) => setRegion(e.target.value)} /></Field>
      <Field id="d-country" label="Country"><Input id="d-country" className="h-11" value={country} onChange={(e) => setCountry(e.target.value)} /></Field>
      <Field id="d-web" label="Website"><Input id="d-web" className="h-11" inputMode="url" autoCapitalize="none" value={website} onChange={(e) => setWebsite(e.target.value)} /></Field>
      <Field id="d-fb" label="Facebook page"><Input id="d-fb" className="h-11" inputMode="url" autoCapitalize="none" value={facebookUrl} onChange={(e) => setFacebookUrl(e.target.value)} /></Field>
      <Field id="d-sys" label="How do they take show entries now?">
        <Select value={entrySystem} onValueChange={(v) => setEntrySystem(v as ProspectEntrySystem)}>
          <SelectTrigger id="d-sys" className="h-11 w-full"><SelectValue /></SelectTrigger>
          <SelectContent>{PROSPECT_ENTRY_SYSTEMS.map((t) => <SelectItem key={t} value={t}>{PROSPECT_ENTRY_SYSTEM_LABELS[t]}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      <Field id="d-sysnote" label="A note on that"><Input id="d-sysnote" className="h-11" value={entrySystemNote} onChange={(e) => setEntrySystemNote(e.target.value)} /></Field>
      <Field id="d-ltd" label="Is it a limited company?">
        <Select value={ltd} onValueChange={(v) => setLtd(v as keyof typeof LTD)}>
          <SelectTrigger id="d-ltd" className="h-11 w-full"><SelectValue /></SelectTrigger>
          <SelectContent>{(Object.keys(LTD) as Array<keyof typeof LTD>).map((k) => <SelectItem key={k} value={k}>{LTD[k]}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      <Field id="d-notes" label="Notes"><Textarea id="d-notes" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <Field id="d-src" label="Where we found this club (web address)"><Input id="d-src" className="h-11" inputMode="url" autoCapitalize="none" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} /></Field>
      <Field id="d-srcdate" label="Date we looked"><Input id="d-srcdate" type="date" className="h-11" value={sourceCheckedOn} onChange={(e) => setSourceCheckedOn(e.target.value)} /></Field>
      <Button type="submit" size="lg" className="h-12 w-full sm:w-auto" disabled={update.isPending || !name.trim()}>
        {update.isPending && <Loader2 className="animate-spin" />}Save details
      </Button>
    </form>
  );
}
