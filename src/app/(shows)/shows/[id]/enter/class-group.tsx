'use client';

/**
 * The class picker — one for entering a dog and for changing an entry's
 * classes, so both show the same names, the same coats and the same reasons a
 * class is locked. WHICH classes to pass in is lib/class-eligibility.ts'.
 */
import { useState } from 'react';
import { differenceInMonths } from 'date-fns';
import { Lock, Star } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { SE_CHECKED_CHECKBOX_CLASS } from '@/components/show-experience/tokens';
import { svCoatDisplayName } from '@/lib/class-labels';
import { formatCurrency, getAgeEligibilityDetail, isAgeRestrictedClass } from '@/lib/date-utils';
import { regionalClassFlatFee, type RegionalFeeTier } from '@/lib/regional-fee-calc';
import { cn } from '@/lib/utils';

/**
 * Age eligibility for one dog on show day — date-anchored, so a dog whose 1st
 * birthday IS the show day is still eligible for Puppy (Amanda 2026-05-28).
 * Null when the dog has no date of birth.
 */
export function ageChecker(dateOfBirth: string | Date | null | undefined, showDate: string | Date | null | undefined) {
  if (!dateOfBirth) return null;
  const showDay = showDate ? new Date(showDate) : new Date();
  const dob = new Date(dateOfBirth);
  return (minMonths: number | null, maxMonths: number | null) => ({
    ageMonths: differenceInMonths(showDay, dob),
    ...getAgeEligibilityDetail(dob, showDay, minMonths, maxMonths),
  });
}

export interface ShowClassItem {
  id: string;
  entryFee: number;
  sex: 'dog' | 'bitch' | null;
  breedId: string | null;
  svCoatType?: 'stock' | 'long_stock' | null;
  classDefinition: {
    name: string;
    type: string;
    sortOrder: number;
    description: string | null;
    minAgeMonths: number | null;
    maxAgeMonths: number | null;
  };
}

/** Humanizes a class age-bound (in months) for the ineligible-reason pill.
 *  Round multiples of a year — e.g. Veteran's 84-month minimum — read far
 *  more naturally as "7 years" than "84 months". Anything not year-aligned
 *  (Puppy/Junior/etc. bounds) stays in months. */
function formatAgeBoundForReason(months: number): string {
  if (months >= 24 && months % 12 === 0) {
    return `${months / 12} years`;
  }
  return `${months} months`;
}

export function ClassGroup({
  title,
  classes,
  selectedIds,
  onToggle,
  getAgeEligibility,
  eligibleClassNames,
  suggestedClassName,
  feeOverride,
  feeFor,
  dogName,
  hideFee,
  regionalTiers,
  heldIds,
}: {
  title: string;
  classes: ShowClassItem[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  /** REQUIRED (nullable): the dog's age-eligibility checker. Pass null ONLY
   *  when age cannot apply (e.g. Junior Handler classes, which gate on the
   *  HANDLER'S age upstream). Optional would let a section silently skip the
   *  age lock — that is exactly the bug the secretary caught on the Special
   *  Classes section, so every ClassGroup must now state its choice. */
  getAgeEligibility: ((
    min: number | null,
    max: number | null
  ) => { ageMonths: number; eligible: boolean; failedBound: 'min' | 'max' | null } | null) | null;
  eligibleClassNames?: string[];
  suggestedClassName?: string | null;
  feeOverride?: number | null;
  /** What a class costs this dog when that is not simply the class's own
   *  price — first-entry fee bands (classCardFeePence). */
  feeFor?: (sc: ShowClassItem) => number;
  dogName?: string | null;
  /** Hide the per-class price — regional shows charge a tiered per-dog fee, not
   *  a per-class one, so a per-class amount here is misleading (Mandy 2026-07-05).
   *  Flat-priced special classes (Baby Puppy) are the exception — their price
   *  still shows when `regionalTiers` is provided (Mandy 2026-07-10). */
  hideFee?: boolean;
  regionalTiers?: RegionalFeeTier[] | null;
  /** Edit Classes: the classes the entry is in now. Marked, and never locked —
   *  the exhibitor must always be able to take the dog out of one. */
  heldIds?: readonly string[];
}) {
  const [showAllLocked, setShowAllLocked] = useState(false);

  // Split age-restricted classes into ones the dog is age-eligible for
  // (selectable, as before) and ones it isn't (shown locked-with-reason
  // rather than silently hidden). Any class carrying a min/max age band is
  // age-restricted regardless of type — a banded Special Award class (e.g.
  // "Special Yearling") is just as restricted as an 'age'/'sv_age' class
  // (see isAgeRestrictedClass). Sex/coat/AVNSC/JH-age filtering all happen
  // upstream (groupedClasses / availableClasses) before classes ever reach
  // this component, so those stay completely hidden — only age-based
  // ineligibility becomes a visible locked row here.
  const unlockedClasses: ShowClassItem[] = [];
  const lockedClasses: Array<{ sc: ShowClassItem; reason: string }> = [];
  for (const sc of classes) {
    const isAgeType = isAgeRestrictedClass(sc.classDefinition);
    const elig = isAgeType && getAgeEligibility
      ? getAgeEligibility(sc.classDefinition.minAgeMonths, sc.classDefinition.maxAgeMonths)
      : null;
    if (!elig || elig.eligible || heldIds?.includes(sc.id)) {
      unlockedClasses.push(sc);
      continue;
    }
    const { minAgeMonths, maxAgeMonths } = sc.classDefinition;
    const reason = elig.failedBound === 'min'
      ? `Under ${formatAgeBoundForReason(minAgeMonths ?? 0)} on show day`
      : `Over ${formatAgeBoundForReason(maxAgeMonths ?? 0)} on show day`;
    lockedClasses.push({ sc, reason });
  }

  if (unlockedClasses.length === 0 && lockedClasses.length === 0) return null;

  const LOCKED_COLLAPSE_THRESHOLD = 4;
  const shouldCollapseLocked = lockedClasses.length > LOCKED_COLLAPSE_THRESHOLD;
  const visibleLocked = shouldCollapseLocked && !showAllLocked ? [] : lockedClasses;

  return (
    <div>
      <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-se-ink3">
        {title}
      </h3>
      <div className="rounded-[14px] border border-se-line bg-se-surface px-3.5 py-0.5">
        {unlockedClasses.map((sc, i) => {
          const isSelected = selectedIds.includes(sc.id);
          const isSuggested = suggestedClassName === sc.classDefinition.name;
          const isIneligible = eligibleClassNames && !eligibleClassNames.includes(sc.classDefinition.name);
          // A flat-priced special class (Baby Puppy) shows its price even on
          // regional shows where scale-priced classes hide theirs.
          const regionalFlatFee =
            hideFee && regionalTiers
              ? regionalClassFlatFee(
                  {
                    className: sc.classDefinition.name,
                    classType: sc.classDefinition.type,
                    entryFee: sc.entryFee,
                  },
                  regionalTiers,
                )
              : null;
          return (
            <label
              key={sc.id}
              className={cn(
                'flex cursor-pointer items-center gap-3 py-[11px]',
                i > 0 && 'border-t border-se-line',
                isIneligible && 'opacity-50',
              )}
            >
              <Checkbox
                checked={isSelected}
                onCheckedChange={() => onToggle(sc.id)}
                className={cn(
                  'size-6 sm:size-6 shrink-0 rounded-[7px] border-0 shadow-[inset_0_0_0_1.5px_var(--color-se-line2)] data-[state=checked]:shadow-none [&_svg]:size-[15px]',
                  SE_CHECKED_CHECKBOX_CLASS,
                )}
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <span className={cn('text-[14.5px]', isSelected ? 'font-semibold text-se-ink' : 'font-medium text-se-ink')}>
                    {sc.classDefinition.name.replace(/^SV\s+/, '')}
                    {sc.sex && (
                      <span className="ml-1">
                        {sc.sex === 'dog' ? 'Dog' : 'Bitch'}
                      </span>
                    )}
                    {/* Surface coat type on SV classes so secretaries +
                        exhibitors can distinguish the otherwise-identical
                        Adult Bitch (stock) and Adult Bitch (long_stock)
                        rows. Amanda 2026-05-20. */}
                    {sc.svCoatType && (
                      <span className="ml-1 text-se-ink3">
                        — {svCoatDisplayName(sc.svCoatType)}
                      </span>
                    )}
                  </span>
                  {heldIds && (isSelected || heldIds.includes(sc.id)) && (
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[11px] font-semibold',
                        !isSelected ? 'bg-destructive/10 text-destructive' : heldIds.includes(sc.id) ? 'bg-se-paper2 text-se-ink3' : 'bg-se-fresh-soft text-se-fresh-deep',
                      )}
                    >
                      {!isSelected ? 'Coming out' : heldIds.includes(sc.id) ? 'Entered now' : 'Going in'}
                    </span>
                  )}
                  {isIneligible && (
                    <span className="rounded-full px-2 py-0.5 text-[10.5px] text-se-ink3 shadow-[inset_0_0_0_1px_#e7e1d3]">
                      May not be eligible
                    </span>
                  )}
                </div>
                {isSuggested && (
                  <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-se-honey-soft px-2 py-0.5 text-[10.5px] font-bold text-se-honey-deep">
                    <Star className="size-[11px]" />
                    Recommended
                  </span>
                )}
                {sc.classDefinition.description && (
                  <p className="text-sm text-se-ink3">
                    {sc.classDefinition.description}
                  </p>
                )}
              </div>
              {(!hideFee || regionalFlatFee != null) && (
                <span className={cn('shrink-0 text-[14.5px] font-bold transition-colors duration-150', isSelected ? 'text-se-fresh-deep' : 'text-se-ink3')}>
                  {formatCurrency(regionalFlatFee ?? feeOverride ?? feeFor?.(sc) ?? sc.entryFee)}
                </span>
              )}
            </label>
          );
        })}

        {/* Age-ineligible classes: locked-with-reason rather than hidden,
            so exhibitors can see why a class is missing. Never selectable,
            never priced, never counted toward the total. */}
        {shouldCollapseLocked && (
          <button
            type="button"
            onClick={() => setShowAllLocked((v) => !v)}
            className={cn(
              'w-full py-2.5 text-left text-[12.5px] font-semibold text-se-ink3 underline underline-offset-2',
              unlockedClasses.length > 0 && 'border-t border-se-line',
            )}
          >
            {showAllLocked
              ? 'Hide'
              : `Show ${lockedClasses.length} classes ${dogName ?? 'this dog'} isn't eligible for`}
          </button>
        )}
        {visibleLocked.map(({ sc, reason }, i) => (
          <div
            key={sc.id}
            className={cn(
              'flex items-center gap-3 py-[11px] opacity-50',
              (i > 0 || unlockedClasses.length > 0 || (shouldCollapseLocked && showAllLocked)) &&
                'border-t border-se-line',
            )}
          >
            <div className="flex size-6 shrink-0 items-center justify-center rounded-[7px] shadow-[inset_0_0_0_1.5px_var(--color-se-line2)]">
              <Lock className="size-3 text-se-ink3" />
            </div>
            <div className="min-w-0 flex-1">
              <span className="text-[14.5px] font-medium text-se-ink3">
                {sc.classDefinition.name.replace(/^SV\s+/, '')}
                {sc.sex && <span className="ml-1">{sc.sex === 'dog' ? 'Dog' : 'Bitch'}</span>}
              </span>
            </div>
            <span className="shrink-0 whitespace-nowrap rounded-full bg-se-paper2 px-2.5 py-0.5 text-[11px] font-semibold text-se-ink3">
              {reason}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
