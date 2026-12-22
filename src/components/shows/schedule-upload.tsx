'use client';

import { useEffect, useMemo, useState } from 'react';
import { FileUp, Loader2 } from 'lucide-react';
import { trpc } from '@/lib/trpc';
import { BREED_GROUPS } from '@/lib/breed-groups';
import { planCounts, planFromSchedule, type ClassificationPlan } from '@/lib/classification';
import type { ReadSchedule } from '@/lib/schedule-import/read-schedule';
import { Button } from '@/components/ui/button';

const LEAVE_OUT = 'leave-out';

/**
 * Upload a previous schedule, then check what Remi found before using it
 * (Mandy 8462, 8 Dec 2026). Anything Remi was not sure of is asked about or
 * listed here: nothing is guessed and nothing is dropped quietly.
 */
export function ScheduleUpload({
  onUse,
  onBack,
  onWaiting,
}: {
  onUse: (result: { plan: ClassificationPlan; ccBreedIds: string[]; sourceName: string }) => void;
  onBack: () => void;
  onWaiting: (waiting: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<{ read: ReadSchedule; fileName: string } | null>(null);
  /** Unknown heading → breed id, or LEAVE_OUT. */
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const { data: breeds } = trpc.breeds.list.useQuery();

  useEffect(() => {
    onWaiting(found != null);
    return () => onWaiting(false);
  }, [found, onWaiting]);

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const res = await fetch('/api/schedule-import', { method: 'POST', body });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setAnswers({});
      setFound({ read: json, fileName: file.name });
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'That did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const result = useMemo(() => {
    if (!found) return null;
    const settled = Object.fromEntries(Object.entries(answers).map(([h, a]) => [h, a === LEAVE_OUT ? null : a]));
    return planFromSchedule(found.read, settled);
  }, [found, answers]);

  if (!found || !result) {
    return (
      <div className="space-y-4">
        <p className="text-sm">
          Choose the schedule from a show you have run before. Remi reads the breeds and classes from it.
          Judges, dates and fees are not copied.
        </p>
        <label className="flex min-h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 text-center hover:bg-muted/50 focus-within:ring-2 focus-within:ring-ring">
          {busy ? <Loader2 className="size-6 animate-spin text-primary" /> : <FileUp className="size-6 text-primary" />}
          <span className="font-medium">{busy ? 'Reading your schedule' : 'Choose your schedule'}</span>
          <span className="text-sm text-muted-foreground">PDF or Word</span>
          <input
            type="file"
            className="sr-only"
            disabled={busy}
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void upload(file);
            }}
          />
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="button" variant="ghost" className="min-h-11" onClick={onBack}>Back</Button>
      </div>
    );
  }

  const { read } = found;
  const counts = planCounts(result.plan);
  const groupOf = new Map((breeds ?? []).map((b) => [b.id, b.group?.name]));
  const unknown = read.blocks.flatMap((b) => (b.kind === 'unknown' ? [b] : []));
  const headings = [...new Set(unknown.map((b) => b.heading))];
  const unanswered = headings.filter((h) => !answers[h]);
  const notCopied = [...read.notCopied, ...result.repeats].sort((a, b) => a.number - b.number);

  return (
    <div className="space-y-5">
      <div>
        <p className="text-lg font-semibold">
          Remi found {counts.breeds} breeds and {counts.classes.toLocaleString('en-GB')} classes
        </p>
        <p className="text-sm text-muted-foreground">in {found.fileName}</p>
      </div>

      <ul className="divide-y rounded-lg border text-sm">
        {BREED_GROUPS.map((group) => {
          const here = result.plan.breeds.filter((b) => groupOf.get(b.breedId) === group);
          const own = result.plan.groups.find((g) => g.groupName === group)?.classes.length ?? 0;
          const classes = own + here.reduce((n, b) => n + b.classes.length, 0);
          if (classes === 0) return null;
          return (
            <li key={group} className="flex justify-between gap-3 px-3 py-2.5">
              <span className="font-medium">{group}</span>
              <span className="text-muted-foreground">{here.length} breeds, {classes} classes</span>
            </li>
          );
        })}
        {result.plan.show.length > 0 && (
          <li className="flex justify-between gap-3 px-3 py-2.5">
            <span className="font-medium">Any Variety, stakes and handling</span>
            <span className="text-muted-foreground">{result.plan.show.length} classes</span>
          </li>
        )}
      </ul>

      {headings.length > 0 && (
        <div className="space-y-3 rounded-lg border border-se-honey-line bg-se-honey-soft p-4">
          <p className="text-sm font-medium">Remi was not sure about {headings.length === 1 ? 'this one' : 'these'}. Which breed is it?</p>
          {headings.map((heading) => (
            <label key={heading} className="block space-y-1 text-sm">
              <span>
                &ldquo;{heading}&rdquo; ({unknown.filter((b) => b.heading === heading).reduce((n, b) => n + b.classes.length, 0)} classes)
              </span>
              <select
                className="h-12 w-full rounded-md border bg-background px-3 text-base"
                value={answers[heading] ?? ''}
                onChange={(e) => setAnswers((now) => ({ ...now, [heading]: e.target.value }))}
              >
                <option value="" disabled>Choose</option>
                <option value={LEAVE_OUT}>Leave it out</option>
                {[...(breeds ?? [])].sort((a, b) => a.name.localeCompare(b.name)).map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}

      {read.missing.length > 0 && (
        <div className="rounded-lg border border-se-honey-line bg-se-honey-soft p-4 text-sm">
          <p className="font-medium">Remi could not read {read.missing.length === 1 ? 'one class' : `${read.missing.length} classes`}</p>
          <p className="mt-1">
            Please look at class {read.missing.slice(0, 30).join(', ')}
            {read.missing.length > 30 ? ` and ${read.missing.length - 30} more` : ''} in your old schedule. You can add {read.missing.length === 1 ? 'it' : 'them'} on the next screen.
          </p>
        </div>
      )}

      {notCopied.length > 0 && (
        <details className="rounded-lg border p-4 text-sm">
          <summary className="min-h-6 cursor-pointer font-medium">
            {notCopied.length === 1 ? 'One class was' : `${notCopied.length} classes were`} not copied
          </summary>
          <p className="mt-2 text-muted-foreground">
            Remi does not have these classes yet, or they were printed a second time.
          </p>
          <ul className="mt-2 space-y-1">
            {notCopied.map((c) => <li key={c.number}>{c.number}: {c.text}</li>)}
          </ul>
        </details>
      )}

      <div className="flex flex-col gap-2 sm:flex-row-reverse sm:justify-between">
        <Button
          type="button"
          className="min-h-12"
          disabled={unanswered.length > 0}
          onClick={() => onUse({ plan: result.plan, ccBreedIds: result.ccBreedIds, sourceName: found.fileName })}
        >
          Use these classes
        </Button>
        <Button type="button" variant="outline" className="min-h-12" onClick={() => setFound(null)}>Choose a different file</Button>
      </div>
      {unanswered.length > 0 && <p className="text-sm text-muted-foreground">Answer the question above first.</p>}
    </div>
  );
}
