'use client';

import { useMemo, useState } from 'react';
import { Check, ChevronsUpDown, Plus, X } from 'lucide-react';
import { trpc } from '@/lib/trpc/client';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';

/**
 * Pick breeds from the RKC breed register (same list and look as the dog form's
 * breed box). `multiple`: a club can cover several breeds or varieties, shown as
 * removable chips with an "Add another breed" button. Single mode: a searchable
 * filter with "Any breed".
 */
export function BreedPicker({
  value,
  onChange,
  multiple = false,
  placeholder = 'Search for a breed...',
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  multiple?: boolean;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const { data: breeds, isLoading } = trpc.breeds.list.useQuery();

  const byGroup = useMemo(() => {
    const groups: Record<string, NonNullable<typeof breeds>> = {};
    for (const b of breeds ?? []) {
      const g = b.group?.name ?? 'Other';
      (groups[g] ??= []).push(b);
    }
    return groups;
  }, [breeds]);
  const nameOf = (id: string) => breeds?.find((b) => b.id === id)?.name ?? '...';

  function pick(id: string) {
    if (multiple) {
      onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
    } else {
      onChange(value[0] === id ? [] : [id]);
    }
    // Close after every pick, in both modes: the chosen breed shows as a chip
    // and "Add another breed" opens a fresh, unfiltered list.
    setOpen(false);
  }

  const list = (
    <Command>
      <CommandInput placeholder="Type to search breeds..." />
      <CommandList className="max-h-[50dvh] sm:max-h-[300px]">
        <CommandEmpty>{isLoading ? 'Loading breeds...' : 'No breed found.'}</CommandEmpty>
        {Object.entries(byGroup).map(([group, items]) => (
          <CommandGroup key={group} heading={group}>
            {items.map((b) => (
              <CommandItem key={b.id} value={`${b.name} ${group}`} onSelect={() => pick(b.id)} className="min-h-11">
                <Check className={cn('mr-2 size-4', value.includes(b.id) ? 'opacity-100' : 'opacity-0')} />
                {b.name}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );

  if (!multiple) {
    return (
      <div className="flex gap-2">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button variant="outline" role="combobox" aria-expanded={open} className={cn('h-11 min-w-0 flex-1 justify-between font-normal', !value[0] && 'text-muted-foreground')}>
              <span className="truncate">{value[0] ? nameOf(value[0]) : 'Any breed'}</span>
              <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">{list}</PopoverContent>
        </Popover>
        {value[0] && (
          <Button type="button" variant="outline" size="icon-lg" onClick={() => onChange([])} aria-label="Clear breed">
            <X />
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {value.map((id) => (
            <li key={id} className="flex min-h-11 items-center gap-1 rounded-full bg-se-fresh-soft pl-3 text-sm text-se-deep">
              <span>{nameOf(id)}</span>
              <button type="button" onClick={() => onChange(value.filter((v) => v !== id))} className="flex size-11 items-center justify-center rounded-full" aria-label={`Remove ${nameOf(id)}`}>
                <X className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" className="h-11 w-full justify-start font-normal">
            <Plus className="size-4" />
            {value.length === 0 ? placeholder : 'Add another breed'}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">{list}</PopoverContent>
      </Popover>
    </div>
  );
}
