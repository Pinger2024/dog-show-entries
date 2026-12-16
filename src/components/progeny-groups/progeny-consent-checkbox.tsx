'use client';

/**
 * The Progeny Group tickbox (regional shows; Mandy, 16 Dec 2026) - the ONE
 * control for it, used by the entry basket, the exhibitor's own entry page,
 * the secretary's Add Entry dialog and her entries list, so the words are
 * the same everywhere. The words live in lib/progeny-groups.ts. A native
 * checkbox with the whole row as the tap target: big enough on a phone.
 */
import { Loader2 } from 'lucide-react';
import { PROGENY_CONSENT_HELP, PROGENY_CONSENT_LABEL } from '@/lib/progeny-groups';
import { cn } from '@/lib/utils';

export function ProgenyConsentCheckbox({
  id,
  checked,
  onChange,
  disabled,
  pending,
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
  showHelp?: boolean;
  /** The secretary's list uses a shorter label about the dog, not "my dog". */
  label?: string;
  className?: string;
}) {
  return (
    <label
      htmlFor={id}
      className={cn(
        'flex min-h-[2.75rem] cursor-pointer items-start gap-3 rounded-lg border border-se-line bg-se-paper2/50 p-3',
        (disabled || pending) && 'cursor-default opacity-70',
        className,
      )}
    >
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
    </label>
  );
}
