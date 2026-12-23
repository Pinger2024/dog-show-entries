'use client';

/**
 * The Kennel Group form - the exhibitor's booking form (entry
 * page, add-extras page) and the secretary's "correct the details" dialog use
 * this one component, so both ask the same questions in the same words.
 * Rules, warnings and words come from src/lib/group-bookings.ts.
 *
 * Built for a phone and for people who don't like forms: big boxes, one
 * question at a time, the schedule's rules shown as guidance, and warnings
 * that never stop anyone booking (Mandy, Dec 2026).
 */
import { useState, type ReactNode } from 'react';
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
  KENNEL_GROUP_RULES_TEXT,
  MAX_GROUP_DOGS,
  STARTING_DOG_FIELDS,
  groupBookingTitle,
  groupBookingWarnings,
  groupCoatLabel,
  normaliseGroupBooking,
  type GroupBookingDetails,
  type GroupCoat,
} from '@/lib/group-bookings';

export type GroupFormValue = {
  kennelName: string;
  coat: GroupCoat | null;
  dogs: string[];
};

export function emptyGroupForm(): GroupFormValue {
  return {
    kennelName: '',
    coat: null,
    dogs: Array.from({ length: STARTING_DOG_FIELDS }, () => ''),
  };
}

export function groupFormFromDetails(details: GroupBookingDetails): GroupFormValue {
  const dogs = details.dogs.map((d) => d.name);
  return { kennelName: details.kennelName, coat: details.coat, dogs: dogs.length ? dogs : [''] };
}

/** The form as group details, or what is still to choose. The name rule is
 *  the server's own (normaliseGroupBooking); the form adds only the one
 *  choice a box can't leave blank (the coat). The number of dogs never stops
 *  anyone. */
function readGroupForm(v: GroupFormValue): { ok: true; details: GroupBookingDetails } | { ok: false; message: string } {
  if (!v.coat) return { ok: false, message: 'Please choose Long Coat or Short Coat.' };
  const normal = normaliseGroupBooking({ kennelName: v.kennelName, coat: v.coat, dogs: v.dogs.map((name) => ({ name })) });
  if (!normal.ok) return normal;
  const r = normal.record;
  return { ok: true, details: { kennelName: r.kennelName, coat: r.coat, dogs: r.dogs } };
}

export function ChoiceButtons<T extends string>({
  name,
  options,
  value,
  onChange,
  className,
}: {
  name: string;
  className?: string;
  options: Array<{ value: T; label: string }>;
  value: T | null;
  onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={name} className={cn('grid grid-cols-2 gap-2', className)}>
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
  value,
  onChange,
  idPrefix,
  reminder = 'You can still book - this is just a reminder of the rules.',
}: {
  value: GroupFormValue;
  onChange: (v: GroupFormValue) => void;
  idPrefix: string;
  /** Under the warnings: they never stop anyone. */
  reminder?: string;
}) {
  const set = (patch: Partial<GroupFormValue>) => onChange({ ...value, ...patch });
  const warnings = groupBookingWarnings({ dogs: value.dogs.map((name) => ({ name })) });
  const named = value.dogs.filter((d) => d.trim()).length;

  return (
    <div className="space-y-4">
      <div className="rounded-[12px] border border-se-line bg-se-paper2 p-3 text-sm leading-relaxed text-se-ink2">
        {KENNEL_GROUP_RULES_TEXT}
      </div>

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

      <div className="space-y-2">
        <p className="text-base font-medium text-se-ink">The dogs&apos; registered names</p>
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
          <p className="mt-1 text-se-honey-deep">{reminder}</p>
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
  initial,
  title,
  description,
  submitLabel,
  pending,
  onSubmit,
  before,
  checkBefore,
  reminder,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: GroupFormValue;
  title: string;
  description?: string;
  submitLabel: string;
  pending?: boolean;
  onSubmit: (details: GroupBookingDetails) => void;
  /** Questions asked above the group's own (the secretary's paper form). */
  before?: ReactNode;
  /** What is still missing from `before`, in plain words; null when nothing. */
  checkBefore?: () => string | null;
  reminder?: string;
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
        {before}
        <GroupBookingForm
          reminder={reminder}
          value={value}
          onChange={(v) => {
            setValue(v);
            setProblem(null);
          }}
          idPrefix="group-kennel"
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
              const missing = checkBefore?.();
              if (missing) {
                setProblem(missing);
                return;
              }
              const read = readGroupForm(value);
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
  details: Pick<GroupBookingDetails, 'coat' | 'kennelName'> & { dogs: ReadonlyArray<{ name: string }> };
  className?: string;
}) {
  const title = groupBookingTitle(details);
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

