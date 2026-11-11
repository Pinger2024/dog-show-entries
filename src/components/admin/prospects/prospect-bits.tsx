import { cn } from '@/lib/utils';
import { PROSPECT_STAGE_LABELS, type ProspectStage } from '@/lib/prospect-stage';

/** Badge colours per stage: Show Experience tokens only (no legacy colour families). */
const STAGE_STYLES: Record<ProspectStage, string> = {
  not_contacted: 'bg-muted text-muted-foreground',
  contacted: 'bg-se-fresh-soft text-se-deep',
  replied: 'bg-se-fresh-line text-se-deep',
  interested: 'bg-se-fresh-deep text-white',
  not_now: 'bg-se-honey-soft text-se-honey-ink',
  not_interested: 'bg-se-paper2 text-se-ink2',
  on_remi: 'bg-se-deep text-se-cream',
  do_not_contact: 'bg-destructive text-white',
};

export function StageBadge({ stage, className }: { stage: ProspectStage; className?: string }) {
  return (
    <span className={cn('inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap', STAGE_STYLES[stage], className)}>
      {PROSPECT_STAGE_LABELS[stage]}
    </span>
  );
}

/** Breeds joined with " · ". On a phone: the first two and "+N more". */
export function BreedsLine({ names, className }: { names: string[]; className?: string }) {
  if (names.length === 0) return null;
  const extra = names.length - 2;
  return (
    <span className={className}>
      <span className="sm:hidden">
        {names.slice(0, 2).join(' · ')}
        {extra > 0 ? ` · +${extra} more` : ''}
      </span>
      <span className="hidden sm:inline">{names.join(' · ')}</span>
    </span>
  );
}
