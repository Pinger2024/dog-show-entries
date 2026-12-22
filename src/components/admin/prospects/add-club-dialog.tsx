'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PROSPECT_CLUB_TYPES, PROSPECT_CLUB_TYPE_LABELS, type ProspectClubType } from '@/lib/prospect-options';
import { BreedPicker } from './breed-picker';

export function AddClubDialog() {
  const router = useRouter();
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [breedIds, setBreedIds] = useState<string[]>([]);
  const [clubType, setClubType] = useState<ProspectClubType>('breed_club');
  const [region, setRegion] = useState('');
  const [website, setWebsite] = useState('');

  const create = trpc.adminProspects.create.useMutation({
    onSuccess: (club) => {
      toast.success('Club added');
      utils.adminProspects.list.invalidate();
      setOpen(false);
      setName(''); setBreedIds([]); setRegion(''); setWebsite(''); setClubType('breed_club');
      router.push(`/admin/prospects/${club.id}`);
    },
    onError: (err) => toast.error('Could not add the club', { description: err.message }),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="lg" className="w-full sm:w-auto"><Plus />Add a club</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a club</DialogTitle>
          <DialogDescription>Only the name is needed. You can add the rest later.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            create.mutate({ name, breedIds, clubType, region, website });
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="pc-name">Club name</Label>
            <Input id="pc-name" className="h-11" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label>Breeds (if it is a breed club)</Label>
            <BreedPicker multiple value={breedIds} onChange={setBreedIds} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pc-type">What kind of club</Label>
            <Select value={clubType} onValueChange={(v) => setClubType(v as ProspectClubType)}>
              <SelectTrigger id="pc-type" className="h-11 w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {PROSPECT_CLUB_TYPES.map((t) => <SelectItem key={t} value={t}>{PROSPECT_CLUB_TYPE_LABELS[t]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="pc-region">Area (county or region)</Label>
            <Input id="pc-region" className="h-11" value={region} onChange={(e) => setRegion(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pc-web">Website</Label>
            <Input id="pc-web" className="h-11" inputMode="url" autoCapitalize="none" value={website} onChange={(e) => setWebsite(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="submit" size="lg" disabled={create.isPending || !name.trim()}>
              {create.isPending && <Loader2 className="animate-spin" />}Add club
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
