'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Check, CopyCheck, Loader2, Pencil } from 'lucide-react';
import { datesLikeLastTime } from '@/lib/copy-show';
import { formatDateRange, todayInLondon } from '@/lib/date-utils';
import { latestPermissibleCloseDate } from '@/lib/entry-close-rules';
import { checkNewShowDates, newShowDatesPayload } from '@/lib/new-show-dates';
import { trpc } from '@/lib/trpc';
import type { RouterOutputs } from '@/server/trpc/router';
import { DatePickerField } from '@/components/shows/date-picker-field';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';

type Source = RouterOutputs['shows']['copySource'];

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const dayOf = (date: string) => formatDateRange(date, date);

/** On Create New Show: the club's earlier shows, one tap to start from. */
export function EarlierShows({ organisationId }: { organisationId: string }) {
  const { data: earlier } = trpc.shows.toCopy.useQuery({ organisationId });
  if (!earlier?.length) return null;
  return (
    <Card className="mb-6 border-primary/30 bg-primary/5">
      <CardHeader>
        <CardTitle className="font-serif text-lg">Same as last time?</CardTitle>
        <CardDescription>
          Start from one of your earlier shows. Remi copies the classes, fees, venue, extras and schedule wording, and you pick the date.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {earlier.slice(0, 3).map((show) => (
          <Link
            key={show.id}
            href={`/secretary/shows/new?from=${show.id}`}
            className="flex min-h-16 w-full items-center gap-4 rounded-lg border bg-background p-4 text-left hover:bg-muted/50"
          >
            <CopyCheck className="size-6 shrink-0 text-primary" />
            <span className="min-w-0">
              <span className="block font-medium">{show.name}</span>
              <span className="block text-sm text-muted-foreground">
                {dayOf(show.startDate)}: {count(show.classes, 'class', 'classes')}
                {show.extras > 0 && `, ${count(show.extras, 'extra')}`}
              </span>
            </span>
          </Link>
        ))}
        <p className="text-sm text-muted-foreground">Or fill in the details below to start a new one.</p>
      </CardContent>
    </Card>
  );
}

export function CopyShowForm({ showId }: { showId: string }) {
  const { data: source, error } = trpc.shows.copySource.useQuery({ showId }, { retry: false });
  if (error) {
    return (
      <div className="space-y-4 pb-16">
        <p>{error.message}</p>
        <Button asChild className="min-h-11"><Link href="/secretary/shows/new">Create a new show</Link></Button>
      </div>
    );
  }
  if (!source) return <Loader2 className="mx-auto mt-12 size-6 animate-spin text-primary" />;
  return <CopyShow source={source} />;
}

const schema = z
  .object({
    name: z.string().trim().min(1, 'Please give the show a name').max(255),
    startDate: z.string().min(1, 'Please pick the show date'),
    endDate: z.string(),
    entriesOpenDate: z.string().optional(),
    entryCloseDate: z.string().optional(),
    postalCloseDate: z.string().optional(),
  })
  .superRefine(checkNewShowDates);
type Values = z.infer<typeof schema>;

function CopyShow({ source }: { source: Source }) {
  const router = useRouter();
  const copy = trpc.shows.copy.useMutation();
  const { gaps, suggested } = source;
  const form = useForm<Values>({
    resolver: zodResolver(schema) as never,
    defaultValues: { name: suggested.name, ...datesLikeLastTime(gaps, suggested.startDate, todayInLondon()) },
  });

  // Picking another show date moves the other dates with it.
  const startDate = form.watch('startDate');
  useEffect(() => {
    if (!startDate) return;
    const dates = datesLikeLastTime(gaps, startDate, todayInLondon());
    for (const key of ['endDate', 'entriesOpenDate', 'entryCloseDate', 'postalCloseDate'] as const) {
      form.setValue(key, dates[key]);
    }
    form.clearErrors();
  }, [startDate, gaps, form]);
  const endDate = form.watch('endDate');
  const latestClose = startDate ? latestPermissibleCloseDate(startDate) : undefined;

  async function create({ name, startDate, endDate, ...dates }: Values) {
    try {
      const show = await copy.mutateAsync({ showId: source.id, name, startDate, endDate, ...newShowDatesPayload(dates) });
      toast.success('Your new show is ready to check');
      router.push(`/secretary/shows/${show.slug ?? show.id}?created=true`);
    } catch (e) {
      toast.error('Could not make the show', { description: e instanceof Error ? e.message : undefined });
    }
  }

  const comesAcross = [
    count(source.classes, 'class', 'classes') + ', in the same order',
    source.discounts > 0 ? `The entry fees and ${count(source.discounts, 'discount')}` : 'The entry fees',
    source.venueName && `The venue: ${source.venueName}`,
    source.secretaryName && `The secretary: ${source.secretaryName}`,
    source.extras > 0 && `${count(source.extras, 'extra')}, such as catalogues`,
    'The schedule wording, officers, guarantors and vet',
  ].filter((line): line is string => !!line);
  const stillToDo = [
    ...(source.venueName ? [] : ['Choose the venue']),
    'Add the judges and stewards',
    ...(source.isRegional ? [] : ['Add the RKC licence number']),
    'Add any sponsors and the catalogue welcome',
    'Read the schedule wording through, in case it mentions last time',
  ];

  return (
    <div className="space-y-6 pb-16 md:pb-0">
      <div>
        <h1 className="font-serif text-2xl font-semibold sm:text-3xl">Same as last time</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Copied from {source.name}, {dayOf(source.startDate)}.
        </p>
      </div>
      <Form {...form}>
        <form onSubmit={form.handleSubmit(create)} className="space-y-6">
          <Card>
            <CardContent className="space-y-5">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Show name</FormLabel>
                    <FormControl><Input {...field} /></FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="space-y-2">
                <DatePickerField control={form.control} name="startDate" label="Show date" placeholder="Pick a date" disablePast />
                {gaps.days > 0 && endDate && <p className="text-sm text-muted-foreground">Ends {dayOf(endDate)}</p>}
              </div>
              <div className="grid gap-5 sm:grid-cols-2">
                <DatePickerField control={form.control} name="entriesOpenDate" label="Entries open" placeholder="Set this later" />
                <DatePickerField control={form.control} name="entryCloseDate" label="Entries close" placeholder="Set this later" disableAfter={latestClose} />
                {gaps.postalBefore !== null && (
                  <DatePickerField control={form.control} name="postalCloseDate" label="Postal entries close" placeholder="Set this later" disableAfter={latestClose} />
                )}
              </div>
              <p className="text-sm text-muted-foreground">
                The name and dates are worked out from last time. Please check them.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="grid gap-6 sm:grid-cols-2">
              <List title="What comes across" icon={Check} lines={comesAcross} />
              <List title="What you'll still need to do" icon={Pencil} lines={stillToDo} />
            </CardContent>
          </Card>

          <div className="space-y-3">
            <Button type="submit" size="lg" className="min-h-12 w-full" disabled={copy.isPending || copy.isSuccess}>
              {(copy.isPending || copy.isSuccess) && <Loader2 className="size-4 animate-spin" />}
              Make the show
            </Button>
            <p className="text-center text-sm text-muted-foreground">
              It starts as a draft. You can change anything before you open entries.
            </p>
            <Button asChild variant="ghost" className="min-h-11 w-full">
              <Link href="/secretary/shows/new">Start a new show instead</Link>
            </Button>
          </div>
        </form>
      </Form>
    </div>
  );
}

function List({ title, icon: Icon, lines }: { title: string; icon: typeof Check; lines: string[] }) {
  return (
    <div>
      <h2 className="font-medium">{title}</h2>
      <ul className="mt-3 space-y-2.5 text-sm">
        {lines.map((line) => (
          <li key={line} className="flex gap-2.5">
            <Icon className="mt-0.5 size-4 shrink-0 text-primary" />
            <span className="min-w-0">{line}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
