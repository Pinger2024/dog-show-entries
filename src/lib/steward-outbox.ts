/**
 * The steward's saves, kept on the phone until Remi has them.
 *
 * Showgrounds have poor signal. A tap used to go straight to the server: with
 * no signal it span for ever, nothing said so, no other dog could be placed,
 * and it was lost if the page closed. Now every save on the class page goes
 * into this list first, shows at once ({@link applyStewardSave}), and is sent
 * in the order it was made. All of them are safe to send twice: each says how
 * the dog should end up, not what to add.
 *
 * No React in here, so the rules can be tested on their own. The page's side is
 * components/steward/steward-outbox.tsx.
 */
import {
  gradedByGradeAll,
  isSvDisqualified,
  settleResultWrite,
  type SvGradeCode,
  type SvRankedGradeCode,
} from '@/lib/sv-grading';
import { formatSvMeasurement } from '@/lib/sv-measurement';
import { getPlacementLabel } from '@/lib/placements';
import { saveTrouble } from '@/lib/save-problem';

export type StewardSave =
  | {
      kind: 'result';
      entryClassId: string;
      /** A field left out stays as Remi has it: an award or a grade is sent on
       *  its own, so an old copy on the phone can't undo somebody else's placing. */
      placement?: number | null;
      placementStatus?: 'withheld' | 'unplaced' | null;
      specialAward?: string | null;
      svGrade?: SvGradeCode | null;
    }
  | { kind: 'clear'; entryClassId: string }
  | { kind: 'absent'; entryClassId: string; absent: boolean }
  | { kind: 'grade-all'; svGrade: SvRankedGradeCode | null }
  | { kind: 'measure'; entryClassId: string; heightCm?: number | null; depthCm?: number | null };

export type WaitingSave = {
  id: string;
  showId: string;
  showClassId: string;
  /** The dog and class, for the message if Remi refuses it: "#12 Bramble (Puppy Dog)". */
  about: string;
  save: StewardSave;
  /** Times Remi fell over on it. */
  tries: number;
};

/** `what` is what the steward recorded, so it can be put in again: "2nd". */
export type RefusedSave = { id: string; showClassId: string; about: string; what: string; reason: string };

type Kept = { waiting: readonly WaitingSave[]; refused: readonly RefusedSave[] };

export type OutboxState = Kept & {
  /** What is in the way of sending, or null when nothing is. */
  stuck: 'unreachable' | 'signed-out' | 'broken' | null;
  /** False when the phone won't hold the list: it lasts only while this page is open. */
  onPhone: boolean;
  /** Sending, and taking a while. */
  slow: boolean;
};

export const EMPTY_OUTBOX: OutboxState = { waiting: [], refused: [], stuck: null, onPhone: true, slow: false };

/** What a save recorded, in the steward's words. */
export function describeSave(save: StewardSave): string {
  switch (save.kind) {
    case 'clear':
      return 'Clearing the result';
    case 'absent':
      return save.absent ? 'Absent' : 'Present';
    case 'grade-all':
      return save.svGrade ? `${save.svGrade.toUpperCase()} for every placed dog` : 'Clearing the grades';
    case 'measure':
      return [
        ...(save.heightCm !== undefined ? [`Height ${formatSvMeasurement(save.heightCm) || 'blank'}`] : []),
        ...(save.depthCm !== undefined ? [`Depth ${formatSvMeasurement(save.depthCm) || 'blank'}`] : []),
      ].join(', ');
    case 'result': {
      const parts: string[] = [];
      if (isSvDisqualified(save)) parts.push('Disqualified');
      else if (save.placement != null) parts.push(getPlacementLabel(save.placement));
      else if (save.placementStatus) parts.push(save.placementStatus === 'withheld' ? 'Withheld' : 'Unplaced');
      if (save.svGrade && !isSvDisqualified(save)) parts.push(save.svGrade.toUpperCase());
      if (save.specialAward) parts.push(save.specialAward);
      return parts.join(', ') || (save.specialAward === null ? 'Removing the award' : 'Clearing the grade');
    }
  }
}

type ClassEntry = {
  entryClassId: string;
  absent: boolean;
  svHeightCm: string;
  svDepthCm: string;
  result: {
    id: string;
    placement: number | null;
    placementStatus: string | null;
    specialAward: string | null;
    critiqueText: string | null;
    svGrade: string | null;
  } | null;
};

/**
 * The class as it will be once this save reaches Remi. Uses the server's own
 * rules (`settleResultWrite`, `gradedByGradeAll`) so the phone and Remi cannot
 * disagree. Doing it twice changes nothing.
 */
export function applyStewardSave<D extends { entries: readonly ClassEntry[] }>(data: D, save: StewardSave): D {
  const change = (entryClassId: string, to: (e: D['entries'][number]) => Partial<ClassEntry>) => ({
    ...data,
    entries: data.entries.map((e) => (e.entryClassId === entryClassId ? { ...e, ...to(e) } : e)),
  });
  switch (save.kind) {
    case 'result':
      return change(save.entryClassId, (e) => {
        const settled = settleResultWrite(save, e.result);
        const before = e.result ?? {
          id: `waiting-${e.entryClassId}`,
          placement: null,
          placementStatus: null,
          specialAward: null,
          critiqueText: null,
          svGrade: null,
        };
        return {
          result: {
            ...before,
            ...(settled.placement !== undefined ? { placement: settled.placement } : {}),
            ...(settled.placementStatus !== undefined ? { placementStatus: settled.placementStatus } : {}),
            ...(save.specialAward !== undefined ? { specialAward: save.specialAward } : {}),
            ...(settled.svGrade !== undefined ? { svGrade: settled.svGrade } : {}),
          },
        };
      });
    case 'clear':
      return change(save.entryClassId, () => ({ result: null }));
    case 'absent':
      return change(save.entryClassId, () => ({ absent: save.absent }));
    case 'measure':
      return change(save.entryClassId, () => ({
        ...(save.heightCm !== undefined ? { svHeightCm: formatSvMeasurement(save.heightCm) } : {}),
        ...(save.depthCm !== undefined ? { svDepthCm: formatSvMeasurement(save.depthCm) } : {}),
      }));
    case 'grade-all':
      return {
        ...data,
        entries: data.entries.map((e) =>
          e.result && gradedByGradeAll(e) ? { ...e, result: { ...e.result, svGrade: save.svGrade } } : e,
        ),
      };
  }
}

/** After this many falls, if Remi is answering everything else, the save is
 *  handed back to the steward, so one bad save can't hold up all behind it. */
export const MAX_TRIES = 5;
const SLOW_AFTER_MS = 3_000;
/** A tab that has the sending but has got nowhere for this long has been put to
 *  sleep by the phone. Longer than any one request is given. */
export const TAKE_OVER_AFTER_MS = 20_000;

export type OutboxStore = Pick<Storage, 'getItem' | 'setItem'>;

const beenAsleep = (began: number) => Date.now() - began >= TAKE_OVER_AFTER_MS;

type Options = {
  /** Whose saves these are: another person signing in on the phone never sends them. */
  userId: string;
  /** Null when the phone won't keep anything (private browsing): held in memory. */
  store: OutboxStore | null;
  send: (item: WaitingSave) => Promise<unknown>;
  /** Is Remi answering at all? Tells one bad save from Remi being down. */
  answering?: () => Promise<boolean>;
  /** Runs one sender at a time across every open tab. False: another has it.
   *  `takeOver`: have it anyway, the other tab is asleep. */
  oneAtATime?: (run: () => Promise<void>, takeOver: boolean) => Promise<boolean>;
  /** The phone is full: throw away what can be spared. */
  makeRoom?: () => void;
  /** Remi has this one. Finish updating the page before resolving: it leaves the list next. */
  onSent?: (item: WaitingSave) => Promise<unknown> | void;
  /** These have gone, sent or refused: ask Remi how the classes stand. */
  onSettled?: (done: WaitingSave[]) => void;
};

const KEY = 'remi-steward-saves:';
export const outboxKey = (userId: string) => `${KEY}${userId}`;

/** Whose saves are still waiting on this phone, and how many. */
export function waitingOnPhone(store: Pick<Storage, 'getItem' | 'key' | 'length'>): { userId: string; count: number }[] {
  const out: { userId: string; count: number }[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (!k?.startsWith(KEY)) continue;
    try {
      const count = (JSON.parse(store.getItem(k) ?? '{}') as Partial<Kept>).waiting?.length ?? 0;
      if (count > 0) out.push({ userId: k.slice(KEY.length), count });
    } catch {
      // Unreadable: nothing to send.
    }
  }
  return out;
}

export class StewardOutbox {
  private state: OutboxState = EMPTY_OUTBOX;
  private listeners = new Set<() => void>();
  private outcomes = new Map<string, (sent: boolean) => void>();
  private sending = false;
  /** Since when another tab has had the sending without the list moving. */
  private heldUpSince: number | null = null;

  constructor(private readonly o: Options) {
    this.state = { ...EMPTY_OUTBOX, ...this.read() };
  }

  /** The list as the phone has it, which another tab may have changed. */
  private read(): Kept {
    if (this.state.onPhone) {
      try {
        const kept = JSON.parse(this.o.store?.getItem(outboxKey(this.o.userId)) ?? 'null') as Partial<Kept> | null;
        if (kept) return { waiting: kept.waiting ?? [], refused: kept.refused ?? [] };
      } catch {
        // Unreadable: carry on with what this page holds.
      }
    }
    return { waiting: this.state.waiting, refused: this.state.refused };
  }

  private write(kept: Kept): boolean {
    const { store, userId, makeRoom } = this.o;
    if (!store) return false;
    const text = JSON.stringify(kept);
    for (const again of [true, false]) {
      try {
        store.setItem(outboxKey(userId), text);
        return true;
      } catch {
        if (again) makeRoom?.();
      }
    }
    return false;
  }

  private show(next: Partial<OutboxState>) {
    this.state = { ...this.state, ...next };
    for (const l of this.listeners) l();
  }

  /** Every change starts from the phone's own list, so two tabs can't undo each other. */
  private change(to: (now: Kept) => Partial<Kept>) {
    const now = this.read();
    const next = { ...now, ...to(now) };
    this.show({ ...next, onPhone: this.write(next) });
  }

  getState = (): OutboxState => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** True once Remi has it, false if Remi refused it. */
  add(item: Omit<WaitingSave, 'id' | 'tries'>): Promise<boolean> {
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const outcome = new Promise<boolean>((done) => this.outcomes.set(id, done));
    this.change(({ waiting }) => ({ waiting: [...waiting, { ...item, id, tries: 0 }] }));
    // While Remi is falling over, the timer decides when to try again. A try for
    // every tap would use them all up in a second and give up on a good save.
    if (this.state.stuck !== 'broken') void this.flush();
    return outcome;
  }

  dismiss(ids: readonly string[]) {
    this.change(({ refused }) => ({ refused: refused.filter((r) => !ids.includes(r.id)) }));
  }

  /** Something else on the page heard from Remi, or failed to. */
  setReachable(reachable: boolean) {
    if (!reachable && !this.state.stuck) this.show({ stuck: 'unreachable' });
    if (reachable && this.state.stuck === 'unreachable') {
      this.show({ stuck: null });
      void this.flush();
    }
  }

  /** Another tab changed the list. */
  async reload(): Promise<void> {
    if (this.heldUpSince !== null) this.heldUpSince = Date.now();
    const before = this.state.waiting;
    const next = this.read();
    const waiting = new Set(next.waiting.map((w) => w.id));
    const refused = new Set(next.refused.map((r) => r.id));
    const gone = before.filter((w) => !waiting.has(w.id));
    for (const item of gone) if (!refused.has(item.id)) await this.o.onSent?.(item);
    const now = this.read();
    this.show({ ...now, ...(now.waiting.length === 0 ? { stuck: null, slow: false } : {}) });
    for (const item of gone) this.settle(item.id, !refused.has(item.id));
    if (gone.length > 0) this.o.onSettled?.(gone);
  }

  private settle(id: string, sent: boolean) {
    this.outcomes.get(id)?.(sent);
    this.outcomes.delete(id);
  }

  private drop(item: WaitingSave, reason?: string) {
    this.change(({ waiting, refused }) => ({
      waiting: waiting.filter((w) => w.id !== item.id),
      ...(reason
        ? {
            refused: [
              ...refused,
              { id: item.id, showClassId: item.showClassId, about: item.about, what: describeSave(item.save), reason },
            ],
          }
        : {}),
    }));
    this.settle(item.id, !reason);
  }

  /** Send what is waiting, oldest first, stopping at the first that can't go. */
  async flush(): Promise<void> {
    if (this.sending || this.read().waiting.length === 0) return;
    this.sending = true;
    let ran = true;
    try {
      const takeOver = this.heldUpSince !== null && Date.now() - this.heldUpSince >= TAKE_OVER_AFTER_MS;
      if (this.o.oneAtATime) ran = await this.o.oneAtATime(() => this.sendAll(), takeOver);
      else await this.sendAll();
    } finally {
      this.sending = false;
    }
    if (ran) this.heldUpSince = null;
    else if (this.heldUpSince === null) this.heldUpSince = Date.now();
    // Asked twice and another tab still has it: say it is on its way.
    else if (!this.state.slow) this.show({ slow: true });
    // One added in the moment between the last look and here.
    if (ran && !this.state.stuck && this.read().waiting.length > 0) void this.flush();
  }

  private async sendAll(): Promise<void> {
    const done: WaitingSave[] = [];
    const slow = setTimeout(() => this.show({ slow: true }), SLOW_AFTER_MS);
    try {
      for (let item = this.read().waiting[0]; item; item = this.read().waiting[0]) {
        const began = Date.now();
        try {
          await this.o.send(item);
        } catch (error) {
          const { kind, message } = saveTrouble(error);
          const { id } = item;
          const tries = item.tries + (kind === 'broken' ? 1 : 0);
          const badSave = kind === 'broken' && tries >= MAX_TRIES && (await (this.o.answering?.() ?? true));
          if (kind === 'refused' || badSave) {
            this.drop(item, message);
            this.show({ stuck: null });
            done.push(item);
            if (beenAsleep(began)) return;
            continue;
          }
          if (tries > item.tries) {
            this.change(({ waiting }) => ({ waiting: waiting.map((w) => (w.id === id ? { ...w, tries } : w)) }));
          }
          this.show({ stuck: kind });
          return;
        }
        // The page takes the change in before the save leaves the list, so the
        // dog never flickers back to where it was.
        await this.o.onSent?.(item);
        done.push(item);
        this.drop(item);
        if (this.state.stuck) this.show({ stuck: null });
        // This tab has been asleep, and another may have the sending by now. A
        // second sender could put an older save on top of a newer one.
        if (beenAsleep(began)) return;
      }
    } finally {
      clearTimeout(slow);
      if (this.state.slow) this.show({ slow: false });
      if (done.length > 0) this.o.onSettled?.(done);
    }
  }
}
