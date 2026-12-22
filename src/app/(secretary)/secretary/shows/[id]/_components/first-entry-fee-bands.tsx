'use client';

/**
 * The extra first-entry prices a group or general show can charge (fee
 * bands, 27 Nov 2026) — UK Toydog: £31 for breeds with CCs, £19 for a dog
 * only in stakes. Hidden behind one plain question so a secretary who never
 * needs it never sees two more boxes; on a single-breed show (every live
 * GSD show) nothing at all is drawn (`firstEntryBandBoxes`). Used by the
 * show's fee settings, the setup wizard and the discount-group dialog, so
 * the three can never word or show it differently.
 */
import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { trpc } from '@/lib/trpc';
import { firstEntryBandBoxes } from '@/lib/fee-calc';

export type BandBoxes = { cc: boolean; variety: boolean };

/** The boxes this show offers, from its scheduled breeds and their CCs —
 *  the ONE rule, `firstEntryBandBoxes`. */
export function useFirstEntryBandBoxes(
  showId: string,
  show: { showType: string | null; showScope: string | null; showRuleset?: string | null },
): BandBoxes {
  const { data: breeds = [] } = trpc.secretary.getShowBreedCcSettings.useQuery({ showId });
  return firstEntryBandBoxes(show, breeds);
}

/** Pounds as typed → pence, '' → null. */
export function poundsInputToPence(value: string): number | null {
  const n = parseFloat(value);
  return value.trim() !== '' && Number.isFinite(n) ? Math.round(n * 100) : null;
}

/** Pence → pounds for an input, null → ''. */
export function penceToPoundsInput(pence: number | null | undefined): string {
  return pence != null ? (pence / 100).toFixed(2) : '';
}

export function FirstEntryFeeBands({
  idPrefix,
  boxes,
  cc,
  variety,
  onCcChange,
  onVarietyChange,
  ccHelp,
  varietyHelp,
}: {
  idPrefix: string;
  /** Which boxes this show offers — `firstEntryBandBoxes` (lib/fee-calc). */
  boxes: BandBoxes;
  /** Pounds, as typed ('' = blank). */
  cc: string;
  variety: string;
  onCcChange: (value: string) => void;
  onVarietyChange: (value: string) => void;
  /** What leaving each box blank charges — `bandBlankHelp` (lib/fee-wording). */
  ccHelp: string;
  varietyHelp: string;
}) {
  // A box with a price already saved is always shown, so it can be cleared.
  const showCc = boxes.cc || cc.trim() !== '';
  const showVariety = boxes.variety || variety.trim() !== '';
  const hasPrice = cc.trim() !== '' || variety.trim() !== '';
  const [open, setOpen] = useState(hasPrice);
  // A saved price that arrives after mount (a dialog re-seeding its boxes
  // when it opens) opens the boxes too, so it is never hidden.
  useEffect(() => {
    if (hasPrice) setOpen(true);
  }, [hasPrice]);
  if (!showCc && !showVariety) return null;

  const question = showCc
    ? 'Different first entry price for breeds with CCs, or for stakes?'
    : 'Different first entry price for stakes or Any Variety classes?';

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-[2.75rem] w-full items-center gap-2 text-left text-sm font-medium text-se-fresh-deep"
      >
        {open ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
        <span className="min-w-0">{question}</span>
      </button>
      {open && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {showCc && (
            <BandInput
              id={`${idPrefix}-cc`}
              label="First entry for breeds with CCs"
              value={cc}
              onChange={onCcChange}
              help={ccHelp}
            />
          )}
          {showVariety && (
            <BandInput
              id={`${idPrefix}-variety`}
              label="First entry if a dog is only entered in stakes or Any Variety classes"
              value={variety}
              onChange={onVarietyChange}
              help={varietyHelp}
            />
          )}
        </div>
      )}
    </div>
  );
}

function BandInput({
  id,
  label,
  value,
  onChange,
  help,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  help: string;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">£</span>
        <Input
          id={id}
          type="number"
          min={0}
          step={0.01}
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Leave blank"
          className="min-h-[2.75rem] pl-7"
          aria-describedby={`${id}-help`}
        />
      </div>
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {help}
      </p>
    </div>
  );
}
