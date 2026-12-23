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
import { gradedByGradeAll, settleResultWrite, type SvGradeCode } from '@/lib/sv-grading';
import { formatSvMeasurement } from '@/lib/sv-measurement';
import { saveTrouble } from '@/lib/save-problem';

export type StewardSave =
  | {
      kind: 'result';
      entryClassId: string;
      placement: number | null;
      placementStatus?: 'withheld' | 'unplaced' | null;
      specialAward?: string | null;
      svGrade?: SvGradeCode | null;
    }
  | { kind: 'clear'; entryClassId: string }
  | { kind: 'absent'; entryClassId: string; absent: boolean }
  | { kind: 'grade-all'; svGrade: Exclude<SvGradeCode, 'disqualified'> | null }
  | { kind: 'measure'; entryClassId: string; heightCm: number | null; depthCm: number | null };

export type WaitingSave = {
  id: string;
  showId: string;
  showClassId: string;
  /** Who it is about, for the message if Remi refuses it: "#12 Bramble". */
  about: string;
  save: StewardSave;
  /** Times Remi fell over on it. */
  tries: number;
};

export type RefusedSave = { id: string; showClassId: string; about: string; reason: string };

export type OutboxState = {
  waiting: readonly WaitingSave[];
  refused: readonly RefusedSave[];
  /** Why the last try to send stopped, or null when nothing is in the way. */
  stuck: 'unreachable' | 'signed-out' | 'broken' | null;
};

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
            placement: settled.placement,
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
        svHeightCm: formatSvMeasurement(save.heightCm),
        svDepthCm: formatSvMeasurement(save.depthCm),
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

/** After this many falls the save is handed back to the steward, so one bad
 *  save can't hold up everything behind it. */
export const MAX_TRIES = 5;

export type OutboxStore = Pick<Storage, 'getItem' | 'setItem'>;

type Options = {
  /** Whose saves these are: another person signing in on the phone never sends them. */
  userId: string;
  /** Null when the phone won't keep anything (private browsing): held in memory. */
  store: OutboxStore | null;
  send: (item: WaitingSave) => Promise<unknown>;
  /** Remi has this one. Finish updating the page before resolving: it leaves the list next. */
  onSent?: (item: WaitingSave) => Promise<unknown> | void;
  /** Sending has stopped, for now or because the list is empty. */
  onSettled?: (done: WaitingSave[]) => void;
};

export const outboxKey = (userId: string) => `remi-steward-saves:${userId}`;

export class StewardOutbox {
  private state: OutboxState;
  private listeners = new Set<() => void>();
  private sending = false;

  constructor(private readonly o: Options) {
    this.state = { ...this.stored(), stuck: null };
  }

  private stored(): Pick<OutboxState, 'waiting' | 'refused'> {
    try {
      const kept = JSON.parse(this.o.store?.getItem(outboxKey(this.o.userId)) ?? 'null') as Partial<OutboxState> | null;
      if (kept) return { waiting: kept.waiting ?? [], refused: kept.refused ?? [] };
    } catch {
      // Unreadable: carry on with what this page holds.
    }
    return this.state ?? { waiting: [], refused: [] };
  }

  private put(next: Partial<OutboxState>) {
    this.state = { ...this.state, ...next };
    if (next.waiting || next.refused) {
      const { waiting, refused } = this.state;
      try {
        this.o.store?.setItem(outboxKey(this.o.userId), JSON.stringify({ waiting, refused }));
      } catch {
        // Full or blocked: still held by this page, and still sent from here.
      }
    }
    for (const l of this.listeners) l();
  }

  getState = (): OutboxState => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Another tab changed the list. */
  reload = () => {
    this.state = { ...this.state, ...this.stored() };
    for (const l of this.listeners) l();
  };

  add(item: Omit<WaitingSave, 'id' | 'tries'>) {
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    this.put({ waiting: [...this.state.waiting, { ...item, id, tries: 0 }] });
    void this.flush();
  }

  dismiss(id: string) {
    this.put({ refused: this.state.refused.filter((r) => r.id !== id) });
  }

  private drop(item: WaitingSave, reason?: string) {
    this.put({
      waiting: this.state.waiting.filter((w) => w.id !== item.id),
      ...(reason
        ? {
            refused: [
              ...this.state.refused,
              { id: item.id, showClassId: item.showClassId, about: item.about, reason },
            ],
          }
        : {}),
    });
  }

  /** Send what is waiting, oldest first, stopping at the first that can't go. */
  async flush(): Promise<void> {
    if (this.sending || this.state.waiting.length === 0) return;
    this.sending = true;
    const done: WaitingSave[] = [];
    try {
      for (let item = this.state.waiting[0]; item; item = this.state.waiting[0]) {
        try {
          await this.o.send(item);
        } catch (error) {
          const problem = saveTrouble(error);
          const tries = item.tries + (problem.kind === 'broken' ? 1 : 0);
          if (problem.kind === 'refused' || tries >= MAX_TRIES) {
            this.drop(item, problem.message);
            this.put({ stuck: null });
            done.push(item);
            continue;
          }
          const { id } = item;
          this.put({
            stuck: problem.kind,
            ...(tries > item.tries
              ? { waiting: this.state.waiting.map((w) => (w.id === id ? { ...w, tries } : w)) }
              : {}),
          });
          return;
        }
        // The page takes the change in before the save leaves the list, so the
        // dog never flickers back to where it was.
        await this.o.onSent?.(item);
        done.push(item);
        this.drop(item);
        if (this.state.stuck) this.put({ stuck: null });
      }
    } finally {
      this.sending = false;
      if (done.length > 0) this.o.onSettled?.(done);
    }
  }
}
