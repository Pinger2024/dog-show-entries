'use client';

import { useState } from 'react';
import type { Control, FieldPath, FieldValues } from 'react-hook-form';
import { format } from 'date-fns';
import { CalendarIcon } from 'lucide-react';
import { parseLocalDate } from '@/lib/date-utils';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/** A calendar button holding a bare YYYY-MM-DD date. */
export function DatePickerField<V extends FieldValues>({
  control,
  name,
  label,
  placeholder,
  disablePast,
  disableAfter,
  disableBefore,
}: {
  control: Control<V>;
  name: FieldPath<V>;
  label: string;
  placeholder: string;
  disablePast?: boolean;
  /** Disable dates after this date (inclusive — the date itself IS selectable) */
  disableAfter?: Date;
  /** Disable dates before this date (inclusive — the date itself IS selectable) */
  disableBefore?: Date;
}) {
  const [open, setOpen] = useState(false);
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <FormControl>
                <Button
                  variant="outline"
                  className={cn(
                    'w-full justify-start text-left font-normal',
                    !field.value && 'text-muted-foreground'
                  )}
                >
                  <CalendarIcon className="size-4" />
                  {field.value
                    ? format(parseLocalDate(field.value), 'd MMM yyyy')
                    : placeholder}
                </Button>
              </FormControl>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <Calendar
                mode="single"
                // Open on the date already picked, not on this month.
                defaultMonth={field.value ? parseLocalDate(field.value) : undefined}
                selected={
                  field.value ? parseLocalDate(field.value) : undefined
                }
                onSelect={(date) => {
                  field.onChange(
                    date ? format(date, 'yyyy-MM-dd') : ''
                  );
                  setOpen(false);
                }}
                disabled={(date) => {
                  if (disablePast && date < new Date()) return true;
                  if (disableAfter && date > disableAfter) return true;
                  if (disableBefore && date < disableBefore) return true;
                  return false;
                }}
              />
            </PopoverContent>
          </Popover>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
