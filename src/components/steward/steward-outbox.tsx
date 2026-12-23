'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { onlineManager, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { CloudOff, X } from 'lucide-react';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/utils';
import { saveTrouble } from '@/lib/save-problem';
import {
  EMPTY_OUTBOX,
  StewardOutbox,
  applyStewardSave,
  outboxKey,
  type OutboxState,
  type StewardSave,
} from '@/lib/steward-outbox';
import { SAVED_BY_HEADER } from '@/lib/steward-page-stores';
import {
  claimPhone,
  classesToKeep,
  forgetKept,
  isKeptAnswer,
  isShowOn,
  keepAnswers,
  keepPages,
  restoreKept,
} from '@/lib/steward-kept';

/** A request on a dying signal can hang for minutes. */
const GIVE_UP_AFTER_MS = 15_000;
const TRY_AGAIN_EVERY_MS = 8_000;

type Utils = ReturnType<typeof trpc.useUtils>;

const OutboxContext = createContext<StewardOutbox | null>(null);

function phoneStore(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Only one tab sends at a time, so a save can't be overtaken by an older one. */
function oneTabAtATime(userId: string) {
  return async (run: () => Promise<void>, takeOver: boolean): Promise<boolean> => {
    if (!navigator.locks) {
      await run();
      return true;
    }
    try {
      return await navigator.locks.request(
        `remi-steward-send:${userId}`,
        takeOver ? { steal: true } : { ifAvailable: true },
        async (lock) => {
          if (!lock) return false;
          await run();
          return true;
        },
      );
    } catch (e) {
      // Another tab took over while this one was asleep.
      if ((e as Error).name === 'AbortError') return false;
      throw e;
    }
  };
}

/** `live.utils` is the page as it is now: after an error screen the whole page is
 *  built again, and updating the old one would put a sent dog back. */
function makeOutbox(userId: string, live: { utils: Utils }): StewardOutbox {
  const store = phoneStore();
  return new StewardOutbox({
    userId,
    store,
    makeRoom: () => store && forgetKept(store),
    oneAtATime: oneTabAtATime(userId),
    answering: () =>
      givingUp((signal) => live.utils.client.steward.getMyShows.query(undefined, { signal })).then(
        () => true,
        (e) => saveTrouble(e).kind === 'refused',
      ),
    send: ({ save, showClassId }) =>
      givingUp<unknown>(async (signal) => {
        const call = live.utils.client.steward;
        const opts = { signal, context: { [SAVED_BY_HEADER]: userId } };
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
          case 'measure': {
            const { kind: _kind, ...input } = save;
            return await call.recordSvMeasurement.mutate(input, opts);
          }
        }
      }),
    onSent: async ({ showClassId, save }) => {
      const { utils } = live;
      // A copy asked for before this save would put the dog back.
      await utils.steward.getClassEntries.cancel({ showClassId });
      utils.steward.getClassEntries.setData({ showClassId }, (d) => (d ? applyStewardSave(d, save) : d));
      await new Promise((r) => setTimeout(r, 0));
    },
    onSettled: (done) => {
      const { utils } = live;
      for (const showClassId of new Set(done.map((d) => d.showClassId))) {
        void utils.steward.getClassEntries.invalidate({ showClassId });
      }
      for (const showId of new Set(done.map((d) => d.showId))) {
        void utils.steward.getShowClasses.invalidate({ showId });
        void utils.steward.getResultsSummary.invalidate({ showId });
      }
    },
  });
}

/** One list per steward for as long as the page is open, however many times its
 *  screens come and go: two would each send their own old copy. */
const outboxes = new Map<string, { box: StewardOutbox; live: { utils: Utils } }>();

async function givingUp<T>(ask: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), GIVE_UP_AFTER_MS);
  try {
    return await ask(stop.signal);
  } finally {
    clearTimeout(timer);
  }
}

/** Sends what is waiting for this steward while the page using it is open. */
export function useOutboxFor(userId: string | null): StewardOutbox | null {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const [box, setBox] = useState<StewardOutbox | null>(null);
  useEffect(() => {
    if (!userId) {
      setBox(null);
      return;
    }
    let held = outboxes.get(userId);
    if (!held) {
      const live = { utils };
      held = { box: makeOutbox(userId, live), live };
      outboxes.set(userId, held);
    }
    held.live.utils = utils;
    const mine = held.box;
    setBox(mine);

    // React Query takes it that a page opens with signal. One opened from the
    // phone's own copy would then never ask Remi for a newer one.
    onlineManager.setOnline(navigator.onLine);

    const send = () => void mine.flush();
    const tick = () => {
      if (mine.getState().waiting.length > 0) send();
      // Bars but no answer, and nothing to send: ask for the page again instead.
      else if (mine.getState().stuck === 'unreachable') void refreshKept(queryClient);
    };
    const onVisible = () => document.visibilityState === 'visible' && tick();
    const onStorage = (e: StorageEvent) => e.key === outboxKey(userId) && void mine.reload();
    const timer = setInterval(tick, TRY_AGAIN_EVERY_MS);
    // The page may have been opened from the phone's copy: whatever its age, ask again.
    const signalBack = () => {
      send();
      void refreshKept(queryClient, { startAgain: true });
    };
    // The same when saves start going again without the phone ever noticing it
    // had lost its signal: another class may have failed to load meanwhile.
    let wasStuck = mine.getState().stuck !== null;
    const stopWatching = mine.subscribe(() => {
      const isStuck = mine.getState().stuck !== null;
      if (wasStuck && !isStuck) void refreshKept(queryClient);
      wasStuck = isStuck;
    });
    window.addEventListener('online', signalBack);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisible);
    send();
    return () => {
      clearInterval(timer);
      stopWatching();
      window.removeEventListener('online', signalBack);
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId, utils, queryClient]);
  return box;
}

let lastAsked = 0;

/** Asks Remi again for what is on screen. One already on its way is left to
 *  arrive, unless it has had as long as any request gets. */
function refreshKept(client: QueryClient, { startAgain = false } = {}) {
  const cancelRefetch = startAgain || Date.now() - lastAsked > GIVE_UP_AFTER_MS;
  if (cancelRefetch) lastAsked = Date.now();
  return client.refetchQueries({ type: 'active', predicate: (q) => isKeptAnswer(q.queryKey) }, { cancelRefetch });
}

/** Holds the steward's waiting saves for every steward page, and what the phone keeps. */
export function StewardOutboxProvider({ userId, children }: { userId: string; children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const box = useOutboxFor(userId);

  useEffect(() => {
    const store = phoneStore();
    if (!store || !box) return;
    void claimPhone(store, userId).catch(() => {});
    restoreKept(queryClient, store, userId);
    const stopKeeping = keepAnswers(queryClient, store, userId);
    const stopWatching = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || !isKeptAnswer(event.query.queryKey)) return;
      const { action } = event;
      // `manual` is this page changing its own copy, not an answer.
      if (action.type === 'success' && !action.manual) box.setReachable(true);
      if (action.type === 'error' && saveTrouble(action.error).kind === 'unreachable') box.setReachable(false);
    });
    return () => {
      stopKeeping();
      stopWatching();
    };
  }, [box, userId, queryClient]);

  return <OutboxContext.Provider value={box}>{children}</OutboxContext.Provider>;
}

const noSubscription = () => () => {};

function useOutboxState(box: StewardOutbox | null): OutboxState {
  return useSyncExternalStore(
    box?.subscribe ?? noSubscription,
    box?.getState ?? (() => EMPTY_OUTBOX),
    () => EMPTY_OUTBOX,
  );
}

/** One class, with this phone's waiting saves already in it, and the way to add one. */
export function useClassSaves<D extends Parameters<typeof applyStewardSave>[0]>(
  data: D | undefined,
  { showId, classId }: { showId: string; classId: string },
) {
  const box = useContext(OutboxContext);
  const { waiting } = useOutboxState(box);
  const mine = useMemo(() => waiting.filter((w) => w.showClassId === classId), [waiting, classId]);
  const shown = useMemo(() => (data ? mine.reduce((d, w) => applyStewardSave(d, w.save), data) : data), [data, mine]);
  /** Resolves true once Remi has it, false if Remi refused it. */
  const save = useCallback(
    async (item: StewardSave, about: string): Promise<boolean> =>
      box ? box.add({ showId, showClassId: classId, about, save: item }) : false,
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

function useSignal({ stuck }: OutboxState): boolean {
  const online = useSyncExternalStore(subscribeToSignal, () => navigator.onLine, () => true);
  return online && stuck !== 'unreachable';
}

/** False when the phone itself says it has no connection, or Remi stopped answering. */
export function useHasSignal(): boolean {
  return useSignal(useOutboxState(useContext(OutboxContext)));
}

const changes = (n: number) => (n === 1 ? '1 change' : `${n} changes`);

function stripMessage({ waiting, stuck, onPhone, slow }: OutboxState, signal: boolean): string | null {
  const n = waiting.length;
  const them = n === 1 ? 'It' : 'They';
  if (n === 0) return signal ? null : 'No signal. Carry on: your results will be saved on this phone.';
  const kept = `${changes(n)} saved on this phone.`;
  if (stuck === 'signed-out') return `You've been signed out. ${kept} ${them}'ll be sent when you sign in again.`;
  if (signal && stuck !== 'broken') return slow ? `Sending ${changes(n)}…` : null;
  if (!onPhone) return `${signal ? 'Remi is having trouble' : 'No signal'}. ${changes(n)} waiting. Keep this page open until ${n === 1 ? 'it has' : 'they have'} been sent.`;
  return signal
    ? `Remi is having trouble. ${kept} ${them}'ll be sent as soon as it's better.`
    : `No signal. ${kept} ${them}'ll be sent when it's back and Remi is open.`;
}

/** The strip under the header: only there when something needs saying. */
export function StewardSignalStrip() {
  const box = useContext(OutboxContext);
  const state = useOutboxState(box);
  const { refused, stuck } = state;
  const message = stripMessage(state, useSignal(state));
  if (!message && refused.length === 0) return null;
  return (
    <div className="sticky top-0 z-40" role="status" aria-live="polite">
      {message && (
        <div className="flex items-start gap-2 border-b border-se-honey-line bg-se-honey-soft px-3 py-2.5 text-sm text-se-honey-ink">
          <CloudOff className="mt-0.5 size-4 shrink-0" />
          <p className="min-w-0 flex-1">
            {message}
            {stuck === 'signed-out' && (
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
      <RefusedSaves box={box} state={state} />
    </div>
  );
}

/** Saves Remi said no to: what each was, so it can be put in again. */
export function RefusedSaves({ box, state: { refused } }: { box: StewardOutbox | null; state: OutboxState }) {
  if (refused.length === 0) return null;
  return (
    <div className="border-b border-destructive/30 bg-red-50 text-sm text-red-900">
      <ul className="max-h-[35dvh] overflow-y-auto">
        {refused.map((r) => (
          <li key={r.id} className="flex items-start gap-2 px-3 py-1.5">
            <p className="min-w-0 flex-1 py-1">
              <strong>
                {r.what} for {r.about} wasn&apos;t saved.
              </strong>{' '}
              {r.reason}
            </p>
            <button
              type="button"
              onClick={() => box?.dismiss([r.id])}
              aria-label={`OK, I've read that about ${r.about}`}
              className="flex size-11 shrink-0 items-center justify-center rounded-lg hover:bg-red-100"
            >
              <X className="size-4" />
            </button>
          </li>
        ))}
      </ul>
      {refused.length > 1 && (
        <button
          type="button"
          onClick={() => box?.dismiss(refused.map((r) => r.id))}
          className="flex min-h-11 w-full items-center justify-center border-t border-destructive/20 px-3 font-semibold"
        >
          I&apos;ve read all {refused.length}
        </button>
      )}
    </div>
  );
}

/** On a page that isn't the steward's: sends what is left, and says so. */
export function LeftoverSaves({ userId }: { userId: string }) {
  const box = useOutboxFor(userId);
  const state = useOutboxState(box);
  const n = state.waiting.length;
  const signal = useSignal(state);
  if (n === 0 && state.refused.length === 0) return null;
  return (
    <div className="sticky top-0 z-[60]" role="status" aria-live="polite">
      {n > 0 && state.stuck && (
        <p className="border-b border-se-honey-line bg-se-honey-soft px-3 py-2.5 text-sm text-se-honey-ink">
          {state.stuck === 'signed-out'
            ? `${changes(n)} recorded by a steward on this phone ${n === 1 ? "hasn't" : "haven't"} been sent. ${n === 1 ? 'It' : 'They'}'ll go when that steward signs in here.`
            : stripMessage(state, signal)}
        </p>
      )}
      <RefusedSaves box={box} state={state} />
    </div>
  );
}

/** Said on a class, so the steward can see which ones Remi hasn't got yet. */
export function WaitingToSend({ classId, className }: { classId: string; className?: string }) {
  const { waiting } = useOutboxState(useContext(OutboxContext));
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
  // The list is a new one after every save. Starting again each time, a steward
  // tapping steadily would never get the next class onto the phone.
  const order = classes && [...classes].sort((a, b) => a.sortOrder - b.sortOrder).map((c) => c.id).join();
  useEffect(() => {
    if (!today || !order || !navigator.onLine) return;
    const stop = new AbortController();
    const inOrder = order.split(',').map((id) => ({ id }));
    const todo = classesToKeep(inOrder, currentId).filter((c) => !keptThisVisit.has(c.id));
    const { origin } = window.location;
    // Let the page the steward is looking at finish first.
    const timer = setTimeout(async () => {
      try {
        if (!keptThisVisit.has(showId)) {
          await keepPages(['/steward', `/steward/shows/${showId}`], origin, stop.signal);
          keptThisVisit.add(showId);
        }
        for (const c of todo) {
          if (stop.signal.aborted) return;
          await utils.steward.getClassEntries.fetch({ showClassId: c.id });
          await keepPages([`/steward/shows/${showId}/classes/${c.id}`], origin, stop.signal);
          keptThisVisit.add(c.id);
        }
      } catch {
        // Lost the signal part way: the rest is kept next time a page opens with some.
      }
    }, 1500);
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [today, order, currentId, showId, utils]);
}
