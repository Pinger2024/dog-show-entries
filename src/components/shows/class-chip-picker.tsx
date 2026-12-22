'use client';

import { Plus, X } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * The "Classes included" box of the new-show wizard: every class of the chosen
 * template, tapped off and on. Shared by the single-breed and all-breed
 * screens, so one can't lose what the other has (Mandy 8446, 7 Dec 2026).
 */
export function ClassChipPicker({
  classes,
  selectedIds,
  onChange,
}: {
  classes: { id: string; name: string }[];
  selectedIds: string[];
  onChange: (selectedIds: string[]) => void;
}) {
  const selected = new Set(selectedIds);
  return (
    <div className="rounded-lg border p-3 space-y-2">
      <p className="text-sm font-medium">
        Classes included ({classes.filter((c) => selected.has(c.id)).length})
      </p>
      <p className="text-sm text-muted-foreground">
        Tap a class to remove it. Tap it again to put it back.
      </p>
      <div className="flex flex-wrap gap-2">
        {classes.map((c) => {
          const isSelected = selected.has(c.id);
          return (
            <button
              key={c.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() =>
                onChange(
                  isSelected ? selectedIds.filter((id) => id !== c.id) : [...selectedIds, c.id],
                )
              }
              className={cn(
                'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition-colors',
                isSelected
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-dashed bg-background text-muted-foreground line-through',
              )}
            >
              {c.name}
              {isSelected ? <X className="size-3.5" /> : <Plus className="size-3.5" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
