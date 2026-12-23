'use client';

import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, CloudOff, Loader2, Search } from 'lucide-react';
import { SE_H } from '@/components/show-experience/tokens';
import { Input } from '@/components/ui/input';
import { placementColors } from '@/lib/placements';
import { trpc } from '@/lib/trpc';
import { usePhoneOnline } from '@/lib/use-signal';
import { cn } from '@/lib/utils';
import type { PhoneClass, PhoneDog, PhoneResult, PhoneSection } from '@/server/services/phone-catalogue';

/** Typed without its accents, a name is still found. */
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** More than this and it is quicker to type another letter. */
const MOST_FOUND = 40;
const NFC = 'Not for competition';
const NO_RESULTS: Record<string, Record<string, PhoneResult>> = {};

function ResultPill({ result }: { result: PhoneResult | undefined }) {
  if (!result) return null;
  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <span
        className={cn(
          'rounded-full border px-3 py-1 text-sm font-bold',
          (result.placement != null && placementColors[result.placement]) || 'bg-muted text-foreground',
        )}
      >
        {result.result}
      </span>
      {result.specialAward && <span className="max-w-28 text-right text-xs font-semibold text-primary">{result.specialAward}</span>}
    </span>
  );
}

function DogRow({ dog, mine, result, children }: { dog: PhoneDog; mine: boolean; result?: PhoneResult; children?: React.ReactNode }) {
  const born = [dog.sex === 'dog' ? 'Dog' : dog.sex === 'bitch' ? 'Bitch' : null, dog.born && `born ${dog.born}`].filter(Boolean).join(', ');
  const parents = dog.sire && dog.dam ? `By ${dog.sire} out of ${dog.dam}` : dog.sire ? `By ${dog.sire}` : dog.dam ? `Out of ${dog.dam}` : null;
  return (
    <li className={cn('px-4 py-3.5', mine && 'bg-primary/5')}>
      <div className="flex items-start gap-3">
        <span className="flex h-11 min-w-11 shrink-0 items-center justify-center rounded-lg bg-primary px-2 text-lg font-bold tabular-nums text-primary-foreground">
          <span className="sr-only">Number </span>
          {dog.number ?? '–'}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold leading-snug [overflow-wrap:anywhere]">{dog.name}</p>
          {mine && <p className="text-sm font-semibold text-primary">Your entry</p>}
          <div className="mt-0.5 space-y-0.5 text-sm leading-snug text-muted-foreground [overflow-wrap:anywhere]">
            {dog.handling && <p>Handling {dog.handling}</p>}
            {born && <p>{born}</p>}
            {parents && <p>{parents}</p>}
            {dog.breeder && <p>Breeder: {dog.breeder}</p>}
            {dog.owner && <p>Owner: {dog.owner}</p>}
          </div>
        </div>
        <ResultPill result={result} />
      </div>
      {children}
    </li>
  );
}

/** A heading to tap, with what is under it. */
function Fold({ title, line, tag, children }: { title: string; line: string; tag?: string | null; children: () => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left">
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold leading-snug">{title}</span>
          <span className="block text-sm text-muted-foreground">{line}</span>
        </span>
        {tag && <span className="shrink-0 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">{tag}</span>}
        <ChevronDown className={cn('size-5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open && <div className="border-t">{children()}</div>}
    </div>
  );
}

/**
 * The show's catalogue, to read on a phone: breed by breed at a show of many,
 * class by class at a breed club's. Same dogs and order as the printed one
 * (services/phone-catalogue.ts), with the results as they are published.
 */
export function PhoneCatalogue({ showId, live }: { showId: string; live: boolean }) {
  // Entries and numbers can still change on the day.
  const { data, error, refetch } = trpc.shows.getPhoneCatalogue.useQuery({ showId }, { staleTime: 4 * 60_000, refetchInterval: live ? 5 * 60_000 : false });
  const { data: results = NO_RESULTS, isError: resultsStuck } = trpc.shows.getPhoneCatalogueResults.useQuery({ showId }, { refetchInterval: live ? 60_000 : false });
  const [find, setFind] = useState('');
  const [onlyMine, setOnlyMine] = useState(false);
  const signal = usePhoneOnline();

  const about = useMemo(() => {
    const dogs = new Map((data?.dogs ?? []).map((d) => [d.key, d]));
    // What each dog is in, as its own row says it when it has been searched for.
    const classes = new Map<string, { id: string; title: string; line: string }[]>();
    const isIn = (key: string, row: { id: string; title: string; line: string }) => classes.set(key, [...(classes.get(key) ?? []), row]);
    for (const { title, judge, classes: inSection } of data?.sections ?? []) {
      for (const cls of inSection) {
        const by = cls.judge ?? judge;
        const line = [data?.byBreed && title !== cls.title && title, by && `Judge: ${by}`].filter(Boolean).join(' · ');
        for (const key of cls.dogs) isIn(key, { id: cls.id, title: cls.title, line });
      }
    }
    for (const key of data?.notForCompetition ?? []) isIn(key, { id: NFC, title: NFC, line: '' });
    const words = new Map((data?.dogs ?? []).map((d) => [d.key, plain([d.name, d.handling, d.owner, d.breeder].filter(Boolean).join(' '))]));
    return { dogs, classes, words, mine: new Set(data?.mine ?? []) };
  }, [data]);

  // A result for a dog that isn't in that class here: it was entered late, or moved.
  const isBehind = useMemo(
    () => !!data && Object.entries(results).some(([id, dogs]) => Object.keys(dogs).some((key) => !about.classes.get(key)?.some((c) => c.id === id))),
    [data, results, about],
  );
  useEffect(() => {
    if (isBehind) void refetch();
  }, [isBehind, results, refetch]);

  if (!data) {
    return error || !signal ? (
      <div className="rounded-xl border bg-card p-6 text-center">
        <p className="text-base">{signal ? 'The catalogue could not be opened.' : 'No signal, so the catalogue can’t be opened yet.'}</p>
        <button type="button" onClick={() => void refetch()} className="mt-3 inline-flex min-h-11 items-center font-semibold text-primary underline">
          Try again
        </button>
      </div>
    ) : (
      <p className="flex items-center justify-center gap-2 py-12 text-muted-foreground">
        <Loader2 className="size-5 animate-spin" aria-hidden="true" /> Opening the catalogue…
      </p>
    );
  }

  const { sections, byBreed } = data;
  const { dogs, mine } = about;
  const asked = plain(find.trim());
  const matches = (d: PhoneDog) =>
    /^\d+$/.test(asked) ? (d.number ?? '').startsWith(asked) : asked.split(/\s+/).every((w) => about.words.get(d.key)!.includes(w));
  const found = asked ? data.dogs.filter(matches) : onlyMine ? data.dogs.filter((d) => mine.has(d.key)) : null;
  const breedsFound = asked && byBreed ? sections.filter((s) => plain(s.title).includes(asked)) : [];

  const count = (keys: Iterable<string>) => {
    const all = [...new Set(keys)];
    const what = all.every((k) => dogs.get(k)!.kind === 'handler') ? 'handler' : 'dog';
    return `${all.length} ${what}${all.length === 1 ? '' : 's'}`;
  };
  const rows = (cls: Pick<PhoneClass, 'id' | 'dogs'>) => (
    <ul className="divide-y">
      {cls.dogs.map((key) => (
        <DogRow key={key} dog={dogs.get(key)!} mine={mine.has(key)} result={results[cls.id]?.[key]} />
      ))}
    </ul>
  );
  const hasMine = (list: readonly Pick<PhoneClass, 'dogs'>[]) => list.some((c) => c.dogs.some((k) => mine.has(k)));
  const isOut = (list: readonly PhoneClass[]) => {
    const entered = list.filter((c) => c.dogs.length > 0);
    return entered.length > 0 && entered.every((c) => results[c.id]);
  };
  const tag = (list: readonly PhoneClass[]) => (isOut(list) ? (hasMine(list) ? 'Your result is out' : 'Results out') : hasMine(list) ? 'You’re in this' : null);

  const breedFold = (s: PhoneSection) => (
    <Fold key={s.key} title={s.title} line={[count(s.classes.flatMap((c) => c.dogs)), s.judge && `Judge: ${s.judge}`].filter(Boolean).join(' · ')} tag={tag(s.classes)}>
      {() =>
        s.classes.filter((c) => c.dogs.length > 0).map((cls) => (
          <div key={cls.id} className="border-b last:border-b-0">
            {(s.classes.length > 1 || cls.title !== s.title) && (
              <div className="bg-muted/50 px-4 py-2.5">
                <h4 className="text-[0.95rem] font-semibold leading-snug">{cls.title}</h4>
                {cls.judge && <p className="text-sm text-muted-foreground">Judge: {cls.judge}</p>}
              </div>
            )}
            {rows(cls)}
          </div>
        ))
      }
    </Fold>
  );

  return (
    <div className="space-y-4">
      {(!signal || resultsStuck) && (
        <p role="status" className="flex items-start gap-2 rounded-xl border border-se-honey-line bg-se-honey-soft px-3 py-2.5 text-sm text-se-honey-ink">
          <CloudOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {signal
            ? 'The latest results aren’t coming through. You can still read the catalogue.'
            : 'No signal. You can still read the catalogue. New results will show when it comes back.'}
        </p>
      )}
      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          type="search"
          value={find}
          onChange={(e) => setFind(e.target.value)}
          placeholder={byBreed ? 'Breed, dog, owner or number' : 'Dog, owner or number'}
          aria-label="Find in the catalogue"
          className="h-12 bg-card pl-11 text-base"
        />
      </div>
      {mine.size > 0 && !asked && (
        <button
          type="button"
          aria-pressed={onlyMine}
          onClick={() => setOnlyMine(!onlyMine)}
          className="min-h-11 w-full rounded-xl border border-primary bg-card px-4 text-base font-semibold text-primary"
        >
          {onlyMine ? 'Show the whole catalogue' : mine.size === 1 ? 'Show my entry' : `Show my ${mine.size} entries`}
        </button>
      )}

      {found ? (
        <div className="space-y-3">
          {breedsFound.map(breedFold)}
          {found.length > 0 && (
            <ul className="divide-y overflow-hidden rounded-xl border bg-card shadow-sm">
              {found.slice(0, MOST_FOUND).map((dog) => (
                <DogRow key={dog.key} dog={dog} mine={mine.has(dog.key)}>
                  {(about.classes.get(dog.key) ?? []).map(({ id, title, line }) => (
                    <div key={id} className="mt-3 flex items-start justify-between gap-3 border-l-2 border-primary/20 pl-3">
                      <div className="min-w-0">
                        <p className="text-[0.95rem] font-medium leading-snug">{title}</p>
                        {line && <p className="text-sm text-muted-foreground">{line}</p>}
                      </div>
                      <ResultPill result={results[id]?.[dog.key]} />
                    </div>
                  ))}
                </DogRow>
              ))}
            </ul>
          )}
          {found.length > MOST_FOUND && (
            <p className="text-center text-sm text-muted-foreground">
              Showing the first {MOST_FOUND} of {found.length}. Type a little more to find the one you want.
            </p>
          )}
          {found.length === 0 && breedsFound.length === 0 && <p className="py-6 text-center text-muted-foreground">Nothing in the catalogue matches that.</p>}
        </div>
      ) : byBreed ? (
        <div className="space-y-3">
          {sections.map((s, i) => (
            <div key={s.key} className="space-y-3">
              {s.band && s.band !== sections[i - 1]?.band && <h3 className={cn(SE_H, 'pt-3 text-lg')}>{s.band}</h3>}
              {breedFold(s)}
            </div>
          ))}
        </div>
      ) : (
        sections.map((s) => (
          <section key={s.key} className="space-y-3">
            <div className="pt-2">
              <h3 className={cn(SE_H, 'text-lg')}>{s.title}</h3>
              {s.judge && <p className="text-sm text-muted-foreground">Judge: {s.judge}</p>}
            </div>
            {s.classes.map((cls) => (
              <Fold key={cls.id} title={cls.title} line={[cls.dogs.length ? count(cls.dogs) : 'No entries', cls.judge && `Judge: ${cls.judge}`].filter(Boolean).join(' · ')} tag={tag([cls])}>
                {() => (cls.dogs.length ? rows(cls) : <p className="px-4 py-3 text-sm text-muted-foreground">Nobody entered this class.</p>)}
              </Fold>
            ))}
          </section>
        ))
      )}
      {!found && data.notForCompetition.length > 0 && (
        <Fold title={NFC} line={count(data.notForCompetition)} tag={hasMine([{ dogs: data.notForCompetition }]) ? 'You’re in this' : null}>
          {() => rows({ id: NFC, dogs: data.notForCompetition })}
        </Fold>
      )}
    </div>
  );
}
