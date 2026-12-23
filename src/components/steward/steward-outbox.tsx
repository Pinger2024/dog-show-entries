'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { CloudOff, X } from 'lucide-react';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/utils';
import {
  StewardOutbox,
  applyStewardSave,
  outboxKey,
  type OutboxState,
  type StewardSave,
  type WaitingSave,
} from '@/lib/steward-outbox';
import {
  classesToKeep,
  forgetKept,
  forgetPages,
  isShowOn,
  keepAnswers,
  keepPages,
  restoreKept,
} from '@/lib/steward-kept';

const NOTHING: OutboxState = { waiting: [], refused: [], stuck: null };
/** A request on a dying signal can hang for minutes. */
const GIVE_UP_AFTER_MS = 15_000;
const TRY_AGAIN_EVERY_MS = 8_000;

const OutboxContext = createContext<StewardOutbox | null>(null);

function phoneStore(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Holds the steward's waiting saves for every steward page, and sends them. */
export function StewardOutboxProvider({ userId, children }: { userId: string; children: React.ReactNode }) {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const [outbox, setOutbox] = useState<StewardOutbox | null>(null);

  useEffect(() => {
    const store = phoneStore();
    const call = utils.client.steward;
    const box = new StewardOutbox({
      userId,
      store,
      send: async ({ save, showClassId }) => {
        const stop = new AbortController();
        const timer = setTimeout(() => stop.abort(), GIVE_UP_AFTER_MS);
        const opts = { signal: stop.signal };
        try {
          switch (save.kind) {
            case 'result': {
              const { kind: _kind, ...input } = save;
              return await call.recordResult.mutate(input, opts);
            }
            case 'clear':
              return await call.removeResult.mutate({ entryClassId: save.entryClassId }, opts);
            case 'absent':
              return await call.markAbsent.mutate({ entryClassId: save.entryClassId, absent: save.absent }, opts);
            case 'grade-all':
              return await call.setClassGrades.mutate({ showClassId, svGrade: save.svGrade }, opts);
            case 'measure':
              return await call.recordSvMeasurement.mutate(
                { entryClassId: save.entryClassId, heightCm: save.heightCm, depthCm: save.depthCm },
                opts,
              );
          }
        } finally {
          clearTimeout(timer);
        }
      },
      onSent: async ({ showClassId, save }) => {
        // A copy asked for before this save would put the dog back.
        await utils.steward.getClassEntries.cancel({ showClassId });
        utils.steward.getClassEntries.setData({ showClassId }, (d) => (d ? applyStewardSave(d, save) : d));
        await new Promise((r) => setTimeout(r, 0));
      },
      onSettled: (done) => {
        for (const showClassId of new Set(done.map((d) => d.showClassId))) {
          void utils.steward.getClassEntries.invalidate({ showClassId });
        }
        for (const showId of new Set(done.map((d) => d.showId))) {
          void utils.steward.getShowClasses.invalidate({ showId });
          void utils.steward.getResultsSummary.invalidate({ showId });
        }
      },
    });
    setOutbox(box);

    let stopKeeping = () => {};
    if (store) {
      forgetKept(store, userId);
      restoreKept(queryClient, store, userId);
      stopKeeping = keepAnswers(queryClient, store, userId);
    }

    const send = () => void box.flush();
    const onVisible = () => document.visibilityState === 'visible' && send();
    const onStorage = (e: StorageEvent) => e.key === outboxKey(userId) && box.reload();
    const timer = setInterval(send, TRY_AGAIN_EVERY_MS);
    window.addEventListener('online', send);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisible);
    send();
    return () => {
      stopKeeping();
      clearInterval(timer);
      window.removeEventListener('online', send);
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId, utils, queryClient]);

  return <OutboxContext.Provider value={outbox}>{children}</OutboxContext.Provider>;
}

const noSubscription = () => () => {};

export function useStewardOutbox(): OutboxState & { box: StewardOutbox | null } {
  const box = useContext(OutboxContext);
  const state = useSyncExternalStore(box?.subscribe ?? noSubscription, box?.getState ?? (() => NOTHING), () => NOTHING);
  return { ...state, box };
}

/** One class, with this phone's waiting saves already in it, and the way to add one. */
export function useClassSaves<D extends Parameters<typeof applyStewardSave>[0]>(
  data: D | undefined,
  { showId, classId }: { showId: string; classId: string },
) {
  const { box, waiting } = useStewardOutbox();
  const mine = useMemo(() => waiting.filter((w: WaitingSave) => w.showClassId === classId), [waiting, classId]);
  const shown = useMemo(() => (data ? mine.reduce((d, w) => applyStewardSave(d, w.save), data) : data), [data, mine]);
  const save = useCallback(
    (item: StewardSave, about: string) => box?.add({ showId, showClassId: classId, about, save: item }),
    [box, showId, classId],
  );
  return { shown, save, waitingHere: mine.length };
}

function subscribeToSignal(cb: () => void) {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

/** False when the phone itself says it has no connection, or Remi stopped answering. */
export function useHasSignal(): boolean {
  const { stuck } = useStewardOutbox();
  const online = useSyncExternalStore(subscribeToSignal, () => navigator.onLine, () => true);
  return online && stuck !== 'unreachable';
}

const changes = (n: number) => (n === 1 ? '1 change is' : `${n} changes are`);

/** The strip under the header: only there when something needs saying. */
export function StewardSignalStrip() {
  const { box, waiting, refused, stuck } = useStewardOutbox();
  const signal = useHasSignal();
  const n = waiting.length;
  const message =
    stuck === 'signed-out' && n > 0
      ? `You've been signed out. ${changes(n)} saved on this phone and will be sent when you sign in again.`
      : !signal
        ? n > 0
          ? `No signal. ${changes(n)} saved on this phone and will be sent when it comes back.`
          : 'No signal. Carry on: your results will be saved on this phone.'
        : stuck === 'broken' && n > 0
          ? `Remi is having trouble. ${changes(n)} saved on this phone and will be sent as soon as it can take them.`
          : null;
  if (!message && refused.length === 0) return null;
  return (
    <div className="sticky top-0 z-40" role="status" aria-live="polite">
      {message && (
        <div className="flex items-start gap-2 border-b border-se-honey-line bg-se-honey-soft px-3 py-2.5 text-sm text-se-honey-ink">
          <CloudOff className="mt-0.5 size-4 shrink-0" />
          <p className="min-w-0 flex-1">
            {message}
            {stuck === 'signed-out' && n > 0 && (
              <>
                {' '}
                <Link href="/login?callbackUrl=/steward" className="inline-flex min-h-11 items-center font-semibold underline">
                  Sign in
                </Link>
              </>
            )}
          </p>
        </div>
      )}
      {refused.map((r) => (
        <div key={r.id} className="flex items-start gap-2 border-b border-destructive/30 bg-red-50 px-3 py-2 text-sm text-red-900">
          <p className="min-w-0 flex-1 py-1">
            <strong>{r.about} wasn&apos;t saved.</strong> {r.reason}
          </p>
          <button
            type="button"
            onClick={() => box?.dismiss(r.id)}
            aria-label={`OK, I've read that about ${r.about}`}
            className="flex size-11 shrink-0 items-center justify-center rounded-lg hover:bg-red-100"
          >
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

/** Said on a class, so the steward can see which ones Remi hasn't got yet. */
export function WaitingToSend({ classId, className }: { classId: string; className?: string }) {
  const { waiting } = useStewardOutbox();
  const signal = useHasSignal();
  if (signal || !waiting.some((w) => w.showClassId === classId)) return null;
  return (
    <span className={cn('rounded-full bg-se-honey-soft px-2 py-0.5 text-[10px] font-semibold text-se-honey-deep', className)}>
      Waiting for signal
    </span>
  );
}

const keptThisVisit = new Set<string>();

/** From show day, gets the classes ready on the phone while there is signal. */
export function useKeepClasses(
  showId: string,
  classes: readonly { id: string; sortOrder: number }[] | undefined,
  { startDate, currentId }: { startDate: string | null | undefined; currentId?: string },
) {
  const utils = trpc.useUtils();
  const today = !!startDate && isShowOn(startDate);
  useEffect(() => {
    if (!today || !classes?.length || !navigator.onLine) return;
    let stop = false;
    const inOrder = [...classes].sort((a, b) => a.sortOrder - b.sortOrder);
    const todo = classesToKeep(inOrder, currentId).filter((c) => !keptThisVisit.has(c.id));
    // Let the page the steward is looking at finish first.
    const timer = setTimeout(async () => {
      try {
        if (!keptThisVisit.has(showId)) {
          await keepPages(['/steward', `/steward/shows/${showId}`], window.location.origin);
          keptThisVisit.add(showId);
        }
        for (const c of todo) {
          if (stop) return;
          await utils.steward.getClassEntries.prefetch({ showClassId: c.id });
          await keepPages([`/steward/shows/${showId}/classes/${c.id}`], window.location.origin);
          keptThisVisit.add(c.id);
        }
      } catch {
        // Lost the signal part way: the rest is kept next time a page opens with some.
      }
    }, 1500);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [today, classes, currentId, showId, utils]);
}

/** Nothing of the show stays on the phone after sign-out, except saves Remi
 *  hasn't got: they go when this person next signs in here. */
export async function forgetStewardPhone() {
  const store = phoneStore();
  if (store) forgetKept(store);
  await forgetPages().catch(() => {});
}
