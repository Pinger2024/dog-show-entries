'use client';

/**
 * The late online entry surcharge setting (Mandy, 27 Nov 2026): ONE simple
 * setting — "Add £__ per dog for entries made after __". Behind one closed
 * question so a secretary who never needs it never sees two more boxes. Used
 * by the show's fee settings and the setup wizard's fees step, so the two can
 * never word or save it differently.
 *
 * Shown on group and general RKC shows (`lateEntrySurchargeOffered`, the ONE
 * visibility rule), or on any show that already has one saved so it can be
 * cleared. A single-breed show's fee settings are exactly as before.
 * On the demo only until Mandy answers 8408 (lib/demo-features.ts).
 */
import { useId } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { lateEntrySurchargeOffered } from '@/lib/fee-calc';
import { parseLondonDateTimeInput, toLondonDateTimeInput } from '@/lib/date-utils';
import { lateEntrySurchargeSentence } from '@/lib/fee-wording';
import { demoFeatureOn } from '@/lib/demo-features';
import { penceToPoundsInput, poundsInputToPence } from './first-entry-fee-bands';

/** What the two boxes hold. */
export type LateEntrySurchargeForm = {
  on: boolean;
  /** Pounds, as typed. */
  pounds: string;
  /** The picked day, YYYY-MM-DD ('' = none). */
  from: string;
};

/** The boxes, filled from the show as saved. */
export function lateEntrySurchargeFormFromShow(show: {
  lateEntrySurchargePence?: number | null;
  lateEntrySurchargeFrom?: Date | string | null;
}): LateEntrySurchargeForm {
  const from = show.lateEntrySurchargeFrom ? toLondonDateTimeInput(show.lateEntrySurchargeFrom).slice(0, 10) : '';
  const pounds = penceToPoundsInput(show.lateEntrySurchargePence);
  return { on: pounds !== '' || from !== '', pounds, from };
}

/**
 * What Save sends — `lateEntrySurchargePence` and `lateEntrySurchargeFrom`
 * for shows.update, or a plain-words reason it cannot save yet. Unticked:
 * both null (the surcharge is off). Ticked: both boxes are needed — a
 * half-filled setting is refused rather than saved as something the
 * secretary did not mean.
 */
export function lateEntrySurchargeToSave(
  form: LateEntrySurchargeForm,
): { ok: true; lateEntrySurchargePence: number | null; lateEntrySurchargeFrom: string | null } | { ok: false; message: string } {
  if (!form.on) return { ok: true, lateEntrySurchargePence: null, lateEntrySurchargeFrom: null };
  const pence = poundsInputToPence(form.pounds);
  const from = form.from && parseLondonDateTimeInput(form.from) ? form.from : null;
  if (pence == null || pence <= 0 || from == null) {
    return {
      ok: false,
      message: 'Late online entries: please fill in both the amount for each dog and the date — or untick "Charge extra for late online entries?"',
    };
  }
  return { ok: true, lateEntrySurchargePence: pence, lateEntrySurchargeFrom: from };
}

export function LateEntrySurchargeSettings({
  show,
  firstEntryFeePence,
  value,
  onChange,
}: {
  show: {
    showType: string | null;
    showScope: string | null;
    showRuleset?: string | null;
    lateEntrySurchargePence?: number | null;
    lateEntrySurchargeFrom?: Date | string | null;
  };
  /** The first-entry fee as typed in the same form (the engine's switch). */
  firstEntryFeePence: number | null;
  value: LateEntrySurchargeForm;
  onChange: (value: LateEntrySurchargeForm) => void;
}) {
  const id = useId();
  const saved = show.lateEntrySurchargePence != null || show.lateEntrySurchargeFrom != null;
  if (!saved && !value.on && !(lateEntrySurchargeOffered(show) && demoFeatureOn('lateEntryCharge'))) return null;

  const pence = poundsInputToPence(value.pounds);
  const fromIso = value.from ? parseLondonDateTimeInput(value.from) : null;
  // What the schedule and show page will say — from the wording owner.
  const preview =
    pence != null && fromIso
      ? lateEntrySurchargeSentence({
          showRuleset: show.showRuleset,
          firstEntryFee: firstEntryFeePence,
          lateEntrySurchargePence: pence,
          lateEntrySurchargeFrom: fromIso,
        })
      : null;
  const halfFilled = value.on && (pence == null || pence <= 0 || !fromIso);

  return (
    <div className="space-y-3">
      <label
        htmlFor={`${id}-on`}
        className="flex min-h-[2.75rem] cursor-pointer items-center gap-3 rounded-[14px] border border-se-line bg-se-surface p-3"
      >
        <Checkbox
          id={`${id}-on`}
          checked={value.on}
          onCheckedChange={(checked) => onChange({ ...value, on: checked === true })}
        />
        <span className="min-w-0 text-sm font-medium">Charge extra for late online entries?</span>
      </label>
      {value.on && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`${id}-pounds`}>Extra per dog</Label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">£</span>
                <Input
                  id={`${id}-pounds`}
                  type="number"
                  min={0}
                  step={0.01}
                  inputMode="decimal"
                  value={value.pounds}
                  onChange={(e) => onChange({ ...value, pounds: e.target.value })}
                  placeholder="2.00"
                  className="min-h-[2.75rem] pl-7"
                />
              </div>
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`${id}-from`}>From</Label>
              <Input
                id={`${id}-from`}
                type="date"
                value={value.from}
                onChange={(e) => onChange({ ...value, from: e.target.value })}
                className="min-h-[2.75rem]"
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Online entries made on or after this date pay this much extra for each dog. A dog that is already
            entered never pays it again, and postal entries you add yourself are never charged it.
          </p>
          {preview && (
            <p className="text-sm text-foreground">
              Your schedule and show page will say: &ldquo;{preview}&rdquo;
            </p>
          )}
          {firstEntryFeePence == null && (
            <p className="text-sm text-destructive">
              Fill in the first entry fee above — the late entry charge only works on a show with one.
            </p>
          )}
          {halfFilled && (
            <p className="text-sm text-destructive">Please fill in both boxes.</p>
          )}
        </div>
      )}
    </div>
  );
}
