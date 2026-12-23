'use client';

import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Search, Send, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type { ShowAwards } from '@/server/services/show-awards';

type Area = ShowAwards[number];
type Slot = Area['slots'][number];

interface PanelProps {
  areas: ShowAwards;
  isPending: boolean;
  onSet: (slotKey: string, dogId: string | null) => void;
  /** Ringside only: show a breed's or a group's awards to the public as they are given. */
  onPublish?: (areaKey: string, published: boolean) => void;
}

const dogLine = (d: { catalogueNumber: string | null; name: string }) => `${d.catalogueNumber ? `${d.catalogueNumber} ` : ''}${d.name}`;

/** Breeds are finished when somebody is Best of Breed; a group when it has its winner, or what it gives where groups aren't placed. */
const isDone = (area: Area) => {
  const main = { breed: 'best_of_breed', group: 'group_placement', show: 'best_in_show' }[area.kind];
  const first = area.slots.find((s) => s.type === main);
  return first ? !!first.holder : area.slots.some((s) => s.holder);
};

function AwardPick({ slot, showBreed, isPending, onSet }: { slot: Slot; showBreed: boolean } & Pick<PanelProps, 'isPending' | 'onSet'>) {
  const { holder, choices, waitingFor } = slot;
  // A recorded winner is always listed, even when the rules no longer offer it.
  const options = holder && !choices.some((c) => c.dogId === holder.dogId) ? [...choices, holder] : choices;
  return (
    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-3">
      <span className="text-sm font-medium sm:w-44 sm:shrink-0 sm:pt-3">{slot.label}</span>
      <div className="min-w-0 flex-1 space-y-1.5">
        {options.length === 0 ? (
          <p className="text-sm text-muted-foreground sm:pt-3">{waitingFor}</p>
        ) : (
          <Select value={holder?.dogId ?? 'none'} disabled={isPending} onValueChange={(v) => onSet(slot.key, v === 'none' ? null : v)}>
            <SelectTrigger className="h-11 w-full text-sm" aria-label={slot.fullName}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Choose the winner</SelectItem>
              {options.map((c) => (
                <SelectItem key={c.dogId} value={c.dogId}>
                  {dogLine(c)}
                  {showBreed && c.breedName ? ` (${c.breedName})` : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {holder?.outOfDate && (
          <p className="flex items-start gap-1.5 text-sm text-se-honey-deep">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            Please check this one. An earlier result or award has changed since it was recorded.
          </p>
        )}
      </div>
    </div>
  );
}

/** An area's awards, and one button to show them all to the public. */
function AreaAwards({ area, onPublish, ...rest }: { area: Area } & Omit<PanelProps, 'areas'>) {
  const held = area.slots.filter((s) => s.holder);
  const live = held.length > 0 && held.every((s) => s.holder?.isPublished);
  return (
    <>
      {area.slots.map((slot) => <AwardPick key={slot.key} slot={slot} showBreed={area.kind !== 'breed'} {...rest} />)}
      {onPublish && held.length > 0 && (
        <Button type="button" variant={live ? 'outline' : 'default'} className="h-11 w-full gap-2" disabled={rest.isPending} onClick={() => onPublish(area.key, !live)}>
          {live ? <CheckCircle2 className="size-4 text-se-fresh-deep" /> : <Send className="size-4" />}
          {live ? 'Live to the public. Tap to hide' : `Publish ${area.kind === 'group' ? `the ${area.name} Group` : area.name}`}
        </Button>
      )}
    </>
  );
}

function BreedRow({ area, ...rest }: { area: Area } & Omit<PanelProps, 'areas'>) {
  const [open, setOpen] = useState(false);
  const best = area.slots.find((s) => s.type === 'best_of_breed')?.holder;
  const check = area.slots.some((s) => s.holder?.outOfDate);
  return (
    <div className="rounded-lg border bg-white">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-[3.25rem] w-full items-center gap-3 px-3 py-2 text-left">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{area.name}</span>
          <span className={cn('block truncate text-sm', best ? 'text-muted-foreground' : 'text-se-honey-deep')}>
            {check ? 'Please check the awards' : best ? `Best of Breed: ${dogLine(best)}` : 'Choose Best of Breed'}
          </span>
        </span>
        {best && !check && <CheckCircle2 className="size-5 shrink-0 text-se-fresh-deep" aria-label="Done" />}
        {open ? <ChevronUp className="size-4 shrink-0" /> : <ChevronDown className="size-4 shrink-0" />}
      </button>
      {open && (
        <div className="space-y-4 border-t p-3">
          <AreaAwards area={area} {...rest} />
        </div>
      )}
    </div>
  );
}

function BreedsStep({ breeds, ...rest }: { breeds: Area[] } & Omit<PanelProps, 'areas'>) {
  const [find, setFind] = useState('');
  const judged = breeds.filter((b) => b.judged || b.slots.some((s) => s.holder));
  const listed = judged.filter((b) => b.name.toLowerCase().includes(find.trim().toLowerCase()));
  const waiting = breeds.length - judged.length;
  return (
    <div className="space-y-3">
      {judged.length > 8 && (
        <div className="relative">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a breed" aria-label="Find a breed" className="h-11 pl-9" />
        </div>
      )}
      {listed.map((area) => <BreedRow key={area.key} area={area} {...rest} />)}
      {judged.length > 0 && listed.length === 0 && <p className="text-sm text-muted-foreground">No judged breed has that name.</p>}
      {waiting > 0 && (
        <p className="text-sm text-muted-foreground">
          {waiting} {waiting === 1 ? 'breed has' : 'breeds have'} no placings yet. {waiting === 1 ? 'It appears' : 'They appear'} here once a class is judged.
        </p>
      )}
    </div>
  );
}

/**
 * Recording the awards of a group or all-breed show, in the order they are
 * given: each breed, then the groups, then Best in Show. Used by the steward
 * ringside and by the secretary.
 */
export function ShowAwardsPanel({ areas, ...rest }: PanelProps) {
  const steps = [
    { key: 'breed', title: 'Breeds', areas: areas.filter((a) => a.kind === 'breed') },
    { key: 'group', title: 'Groups', areas: areas.filter((a) => a.kind === 'group') },
    { key: 'show', title: 'Best in Show', areas: areas.filter((a) => a.kind === 'show') },
  ].filter((s) => s.areas.length > 0);
  const [step, setStep] = useState('breed');
  const current = steps.find((s) => s.key === step) ?? steps[0];
  if (!current) return null;

  return (
    <section className="space-y-4 rounded-lg border border-se-honey-line bg-se-honey-soft/40 p-3 sm:p-4">
      <div className="flex items-center gap-2">
        <Trophy className="size-5 text-se-honey-deep" />
        <h2 className="font-serif text-lg font-semibold text-se-honey-ink">Awards</h2>
      </div>
      <div role="tablist" className="grid auto-cols-fr grid-flow-col gap-2">
        {steps.map((s) => {
          const done = s.areas.filter(isDone).length;
          return (
            <button
              key={s.key}
              type="button"
              role="tab"
              aria-selected={s.key === current.key}
              onClick={() => setStep(s.key)}
              className={cn(
                'min-h-[3.25rem] rounded-lg border px-2 py-1.5 text-center text-sm font-semibold',
                s.key === current.key ? 'border-primary bg-primary text-primary-foreground' : 'bg-white',
              )}
            >
              {s.title}
              <span className="block text-xs font-normal">{s.key === 'show' ? (done ? 'Recorded' : 'To do') : `${done} of ${s.areas.length}`}</span>
            </button>
          );
        })}
      </div>
      {current.key === 'breed' ? (
        <BreedsStep breeds={current.areas} {...rest} />
      ) : (
        current.areas.map((area) => (
          <div key={area.key} className="space-y-4 rounded-lg border bg-white p-3">
            {area.kind === 'group' && <h3 className="text-base font-semibold">{area.name} Group</h3>}
            <AreaAwards area={area} {...rest} />
          </div>
        ))
      )}
    </section>
  );
}
