'use client';

/**
 * The Kennel Group / Progeny Group form - the exhibitor's booking form (entry
 * page, add-extras page) and the secretary's "correct the details" dialog use
 * this one component, so both ask the same questions in the same words.
 * Rules, warnings and words come from src/lib/group-bookings.ts.
 *
 * Built for a phone and for people who don't like forms: big boxes, one
 * question at a time, the schedule's rules shown as guidance, and warnings
 * that never stop anyone booking (Mandy, Dec 2026).
 */
import { useState } from 'react';
import { Loader2, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import {
  GROUP_COATS,
  GROUP_RULES_TEXT,
  GROUP_TYPE_LABELS,
  MAX_GROUP_DOGS,
  PARENT_ROLES,
  STARTING_DOG_FIELDS,
  groupBookingTitle,
  groupBookingWarnings,
  groupCoatLabel,
  normaliseGroupBooking,
  type GroupBookingDetails,
  type GroupCoat,
  type GroupType,
  type ParentRole,
} from '@/lib/group-bookings';

export type GroupFormValue = {
  kennelName: string;
  coat: GroupCoat | null;
  parentRole: ParentRole | null;
  parentName: string;
  dogs: string[];
};

export function emptyGroupForm(groupType: GroupType): GroupFormValue {
  return {
    kennelName: '',
    coat: null,
    parentRole: null,
    parentName: '',
    dogs: Array.from({ length: STARTING_DOG_FIELDS[groupType] }, () => ''),
  };
}

export function groupFormFromDetails(details: GroupBookingDetails): GroupFormValue {
  const dogs = details.dogs.map((d) => d.name);
  return details.groupType === 'kennel'
    ? { kennelName: details.kennelName, coat: details.coat, parentRole: null, parentName: '', dogs: dogs.length ? dogs : [''] }
    : { kennelName: '', coat: null, parentRole: details.parentRole, parentName: details.parentName, dogs: dogs.length ? dogs : [''] };
}

/** The form as group details, or what is still to choose. The name rule is
 *  the server's own (normaliseGroupBooking); the form adds only the two
 *  choices a box can't leave blank. The number of dogs never stops anyone. */
function readGroupForm(
  groupType: GroupType,
  v: GroupFormValue,
): { ok: true; details: GroupBookingDetails } | { ok: false; message: string } {
  if (groupType === 'kennel' && !v.coat) return { ok: false, message: 'Please choose Long Coat or Short Coat.' };
  if (groupType === 'progeny' && !v.parentRole) {
    return { ok: false, message: 'Please choose whether this is a sire group or a dam group.' };
  }
  const dogs = v.dogs.map((name) => ({ name }));
  const details: GroupBookingDetails =
    groupType === 'kennel'
      ? { groupType: 'kennel', kennelName: v.kennelName, coat: v.coat!, dogs }
      : { groupType: 'progeny', parentRole: v.parentRole!, parentName: v.parentName, dogs };
  const normal = normaliseGroupBooking(details);
  if (!normal.ok) return normal;
  const r = normal.record;
  return {
    ok: true,
    details:
      r.groupType === 'kennel'
        ? { groupType: 'kennel', kennelName: r.kennelName!, coat: r.coat!, dogs: r.dogs }
        : { groupType: 'progeny', parentRole: r.parentRole!, parentName: r.parentName!, dogs: r.dogs },
  };
}

const PARENT_ROLE_CHOICE: Record<ParentRole, string> = {
  sire: 'Sire (the father)',
  dam: 'Dam (the mother)',
};

function ChoiceButtons<T extends string>({
  name,
  options,
  value,
  onChange,
}: {
  name: string;
  options: Array<{ value: T; label: string }>;
  value: T | null;
  onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={name} className="grid grid-cols-2 gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'min-h-[2.75rem] rounded-[12px] border px-3 py-2 text-base font-medium',
            value === o.value
              ? 'border-se-fresh-deep bg-se-fresh-soft text-se-fresh-deep'
              : 'border-se-line bg-se-surface text-se-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function GroupBookingForm({
  groupType,
  value,
  onChange,
  idPrefix,
}: {
  groupType: GroupType;
  value: GroupFormValue;
  onChange: (v: GroupFormValue) => void;
  idPrefix: string;
}) {
  const set = (patch: Partial<GroupFormValue>) => onChange({ ...value, ...patch });
  const warnings = groupBookingWarnings({ groupType, dogs: value.dogs.map((name) => ({ name })) });
  const named = value.dogs.filter((d) => d.trim()).length;

  return (
    <div className="space-y-4">
      <div className="rounded-[12px] border border-se-line bg-se-paper2 p-3 text-sm leading-relaxed text-se-ink2">
        {GROUP_RULES_TEXT[groupType]}
      </div>

      {groupType === 'kennel' ? (
        <>
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-kennel`} className="text-base">Kennel name</Label>
            <Input
              id={`${idPrefix}-kennel`}
              className="h-11 text-base"
              autoComplete="off"
              value={value.kennelName}
              onChange={(e) => set({ kennelName: e.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <p className="text-base font-medium text-se-ink">Coat</p>
            <ChoiceButtons
              name="Coat"
              options={GROUP_COATS.map((c) => ({ value: c, label: groupCoatLabel(c) ?? c }))}
              value={value.coat}
              onChange={(coat) => set({ coat })}
            />
          </div>
        </>
      ) : (
        <>
          <div className="space-y-1.5">
            <p className="text-base font-medium text-se-ink">Is this group for a sire or a dam?</p>
            <ChoiceButtons
              name="Sire or dam"
              options={PARENT_ROLES.map((r) => ({ value: r, label: PARENT_ROLE_CHOICE[r] }))}
              value={value.parentRole}
              onChange={(parentRole) => set({ parentRole })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-parent`} className="text-base">
              {value.parentRole === 'dam' ? "Dam's registered name" : value.parentRole === 'sire' ? "Sire's registered name" : 'Registered name of the sire or dam'}
            </Label>
            <Input
              id={`${idPrefix}-parent`}
              className="h-11 text-base"
              autoComplete="off"
              value={value.parentName}
              onChange={(e) => set({ parentName: e.target.value })}
            />
          </div>
        </>
      )}

      <div className="space-y-2">
        <p className="text-base font-medium text-se-ink">
          {groupType === 'kennel' ? "The dogs' registered names" : "The offspring's registered names"}
        </p>
        {value.dogs.map((name, i) => (
          <div key={i} className="flex items-center gap-2">
            <Label htmlFor={`${idPrefix}-dog-${i}`} className="w-6 shrink-0 text-right text-sm text-se-ink3">
              {i + 1}.
            </Label>
            <Input
              id={`${idPrefix}-dog-${i}`}
              className="h-11 flex-1 text-base"
              autoComplete="off"
              value={name}
              onChange={(e) => set({ dogs: value.dogs.map((d, j) => (j === i ? e.target.value : d)) })}
            />
            {value.dogs.length > 1 && (
              <button
                type="button"
                aria-label={`Remove dog ${i + 1}`}
                className="flex size-11 shrink-0 items-center justify-center rounded-full text-se-ink3 shadow-[inset_0_0_0_1px_#d7cfba]"
                onClick={() => set({ dogs: value.dogs.filter((_, j) => j !== i) })}
              >
                <X className="size-4" />
              </button>
            )}
          </div>
        ))}
        {value.dogs.length < MAX_GROUP_DOGS && (
          <Button
            type="button"
            variant="outline"
            className="min-h-[2.75rem] w-full text-base"
            onClick={() => set({ dogs: [...value.dogs, ''] })}
          >
            <Plus className="size-4" />
            Add another dog
          </Button>
        )}
        <p className="text-sm text-se-ink3">
          {named === 1 ? '1 dog named' : `${named} dogs named`}
        </p>
      </div>

      {warnings.length > 0 && (
        <div className="rounded-[12px] border border-se-honey-line bg-se-honey-soft p-3 text-sm text-se-honey-ink">
          {warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
          <p className="mt-1 text-se-honey-deep">You can still book - this is just a reminder of the rules.</p>
        </div>
      )}
    </div>
  );
}

/**
 * The form in a dialog: "Add a Kennel Group", "Change this group" (basket)
 * and the secretary's correction all open this.
 */
export function GroupBookingDialog({
  open,
  onOpenChange,
  groupType,
  initial,
  title,
  description,
  submitLabel,
  pending,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupType: GroupType;
  initial: GroupFormValue;
  title: string;
  description?: string;
  submitLabel: string;
  pending?: boolean;
  onSubmit: (details: GroupBookingDetails) => void;
}) {
  // The parent remounts this (key) per group, so the initial value is read once.
  const [value, setValue] = useState<GroupFormValue>(initial);
  const [problem, setProblem] = useState<string | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <GroupBookingForm
          groupType={groupType}
          value={value}
          onChange={(v) => {
            setValue(v);
            setProblem(null);
          }}
          idPrefix={`group-${groupType}`}
        />
        {problem && (
          <p role="alert" className="text-base font-medium text-destructive">
            {problem}
          </p>
        )}
        <DialogFooter className="gap-2">
          <Button variant="outline" className="min-h-[2.75rem] text-base" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            className="min-h-[2.75rem] text-base"
            disabled={pending}
            onClick={() => {
              const read = readGroupForm(groupType, value);
              if (!read.ok) {
                setProblem(read.message);
                return;
              }
              onSubmit(read.details);
            }}
          >
            {pending && <Loader2 className="size-4 animate-spin" />}
            {submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A group as a basket / report line: its title and its dogs. */
export function GroupBookingSummary({
  details,
  className,
}: {
  details: Pick<GroupBookingDetails, 'groupType' | 'dogs'> & {
    coat?: GroupCoat | null;
    kennelName?: string | null;
    parentRole?: ParentRole | null;
    parentName?: string | null;
  };
  className?: string;
}) {
  const title = groupBookingTitle({
    groupType: details.groupType,
    coat: details.coat ?? null,
    kennelName: details.kennelName ?? null,
    parentRole: details.parentRole ?? null,
    parentName: details.parentName ?? null,
  });
  return (
    <div className={cn('min-w-0', className)}>
      <p className="text-sm font-medium text-se-ink">{title}</p>
      {details.dogs.length > 0 ? (
        <ol className="mt-0.5 list-decimal pl-5 text-sm text-se-ink2">
          {details.dogs.map((d, i) => (
            <li key={i}>{d.name}</li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-se-ink3">No dogs named yet</p>
      )}
    </div>
  );
}

export { GROUP_TYPE_LABELS };
