'use client';

/**
 * The Progeny Group tickbox (regional shows; Mandy, 16 Dec 2026) - the ONE
 * control for it, used by the entry basket, the exhibitor's own entry page,
 * the secretary's Add Entry dialog and her entries list, so the words are
 * the same everywhere. The words live in lib/progeny-groups.ts. A native
 * checkbox with the whole row as the tap target: big enough on a phone.
 */
import { Loader2, PawPrint } from 'lucide-react';
import { PROGENY_CONSENT_HELP, PROGENY_CONSENT_LABEL, PROGENY_CONSENT_TITLE } from '@/lib/progeny-groups';
import { cn } from '@/lib/utils';

export function ProgenyConsentCheckbox({
  id,
  checked,
  onChange,
  disabled,
  pending,
  showTitle = true,
  showHelp = true,
  label = PROGENY_CONSENT_LABEL,
  className,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Saving - shows a small spinner and stops a second tap. */
  pending?: boolean;
  /** The heading. Off where the box already sits under it, and on the
   *  secretary's list, whose short label names the Progeny Group itself. */
  showTitle?: boolean;
  showHelp?: boolean;
  /** The secretary's list uses a shorter label about the dog, not "my dog". */
  label?: string;
  className?: string;
}) {
  return (
    <label
      htmlFor={id}
      className={cn(
        'block min-h-[2.75rem] cursor-pointer rounded-lg border border-se-line bg-se-paper2/50 p-3',
        (disabled || pending) && 'cursor-default opacity-70',
        className,
      )}
    >
      {showTitle && (
        <span className="mb-2 flex items-center gap-2 text-base font-semibold text-se-ink">
          <PawPrint className="size-4 shrink-0" aria-hidden="true" />
          {PROGENY_CONSENT_TITLE}
        </span>
      )}
      <span className="flex items-start gap-3">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled || pending}
          onChange={(e) => onChange(e.target.checked)}
          className="mt-0.5 size-5 shrink-0 accent-se-green"
        />
        <span className="min-w-0">
          <span className="block text-sm font-medium text-se-ink">
            {label}
            {pending && <Loader2 className="ml-1.5 inline size-3.5 animate-spin align-middle" />}
          </span>
          {showHelp && <span className="mt-0.5 block text-xs text-se-ink3">{PROGENY_CONSENT_HELP}</span>}
        </span>
      </span>
    </label>
  );
}
