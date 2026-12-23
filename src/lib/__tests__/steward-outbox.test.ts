import { describe, expect, it, vi } from 'vitest';
import { MAX_TRIES, StewardOutbox, TAKE_OVER_AFTER_MS, applyStewardSave, describeSave, outboxKey, waitingOnPhone, type WaitingSave } from '../steward-outbox';
import { saveTrouble } from '../save-problem';

const dog = (id: string, over: Record<string, unknown> = {}) => ({
  entryClassId: id, absent: false, svHeightCm: '', svDepthCm: '', result: null as null | {
    id: string; placement: number | null; placementStatus: string | null; specialAward: string | null; critiqueText: string | null; svGrade: string | null;
  }, ...over,
});
const placed = (placement: number, over: Record<string, unknown> = {}) => ({
  result: { id: 'r', placement, placementStatus: null, specialAward: null, critiqueText: 'lovely mover', svGrade: null, ...over },
});
const place = (entryClassId: string, placement: number) => ({ kind: 'result' as const, entryClassId, placement, placementStatus: null });

function phone() {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), kept };
}
const noAnswer = () => Object.assign(new Error('Failed to fetch'), { data: undefined });
const refused = (message: string) => Object.assign(new Error(message), { data: { code: 'BAD_REQUEST' } });
const fellOver = () => Object.assign(new Error('boom'), { data: { code: 'INTERNAL_SERVER_ERROR' } });
const item = (entryClassId: string, placement: number) => ({ showId: 's', showClassId: 'c', about: `#${entryClassId}`, save: place(entryClassId, placement) });
const settle = () => new Promise((r) => setTimeout(r, 5));

describe("a steward's saves while there is no signal", () => {
  it('keeps every one on the phone, then sends them in the order they were made', async () => {
    let signal = false;
    const sent: string[] = [];
    const store = phone();
    const send = async (i: WaitingSave) => { if (!signal) throw noAnswer(); sent.push((i.save as { entryClassId: string }).entryClassId); };
    const box = new StewardOutbox({ userId: 'u', store, send });
    box.add(item('a', 1)); box.add(item('b', 2)); box.add(item('c', 3));
    await settle();
    expect(box.getState().waiting).toHaveLength(3);
    expect(box.getState().stuck).toBe('unreachable');
    expect(sent).toEqual([]);

    // The phone goes to sleep and the page is opened again.
    const again = new StewardOutbox({ userId: 'u', store, send });
    expect(again.getState().waiting.map((w) => w.about)).toEqual(['#a', '#b', '#c']);
    signal = true;
    await again.flush();
    expect(sent).toEqual(['a', 'b', 'c']);
    expect(again.getState()).toMatchObject({ waiting: [], refused: [], stuck: null });
    expect(JSON.parse(store.kept.get(outboxKey('u'))!).waiting).toEqual([]);
  });

  it("never sends one person's saves as somebody else", async () => {
    const store = phone();
    const mine = new StewardOutbox({ userId: 'u', store, send: async () => { throw noAnswer(); } });
    mine.add(item('a', 1));
    await settle();
    const send = vi.fn(async () => {});
    const theirs = new StewardOutbox({ userId: 'v', store, send });
    await theirs.flush();
    expect(send).not.toHaveBeenCalled();
    expect(theirs.getState().waiting).toEqual([]);
  });

  it('hands back one Remi refuses, with the reason, and carries on with the rest', async () => {
    const sent: string[] = [];
    const box = new StewardOutbox({
      userId: 'u', store: phone(),
      send: async (i) => { if (i.about === '#a') throw refused('1st is already taken by #5 — clear it first.'); sent.push(i.about); },
    });
    box.add(item('a', 1)); box.add(item('b', 2));
    await settle();
    expect(sent).toEqual(['#b']);
    expect(box.getState().waiting).toEqual([]);
    expect(box.getState().refused).toMatchObject([{ about: '#a', what: '1st', reason: '1st is already taken by #5 — clear it first.' }]);
    box.dismiss([box.getState().refused[0]!.id]);
    expect(box.getState().refused).toEqual([]);
  });

  it('one save Remi keeps falling over on cannot hold up the rest', async () => {
    const box = new StewardOutbox({ userId: 'u', store: phone(), send: async (i) => { if (i.about === '#a') throw fellOver(); } });
    box.add(item('a', 1)); box.add(item('b', 2));
    await settle();
    expect(box.getState().stuck).toBe('broken');
    for (let i = 1; i < MAX_TRIES; i++) await box.flush();
    expect(box.getState().waiting).toEqual([]);
    expect(box.getState().refused.map((r) => r.about)).toEqual(['#a']);
  });

  it('a short fault loses nothing, however fast the steward is tapping', async () => {
    let down = true;
    const sent: string[] = [];
    const box = new StewardOutbox({ userId: 'u', store: phone(), send: async (i) => { if (down) throw fellOver(); sent.push(i.about); } });
    for (const [i, id] of ['a', 'b', 'c', 'd', 'e', 'f', 'g'].entries()) { box.add(item(id, i + 1)); await settle(); }
    down = false;
    await box.flush();
    expect(sent).toEqual(['#a', '#b', '#c', '#d', '#e', '#f', '#g']);
    expect(box.getState().refused).toEqual([]);
  });

  it('a long fault loses nothing either: only a save Remi alone chokes on is handed back', async () => {
    let down = true;
    const box = new StewardOutbox({ userId: 'u', store: phone(), send: async () => { if (down) throw fellOver(); }, answering: async () => !down });
    box.add(item('a', 1));
    await settle();
    for (let i = 0; i < 20; i++) await box.flush();
    expect(box.getState().waiting).toHaveLength(1);
    down = false;
    await box.flush();
    expect(box.getState()).toMatchObject({ waiting: [], refused: [], stuck: null });
  });

  it('two tabs share one list: neither can wipe what the other added', async () => {
    const store = phone();
    let signal = false;
    const sent: string[] = [];
    const send = async (i: WaitingSave) => { if (!signal) throw noAnswer(); await settle(); sent.push(i.about); };
    let busy = false;
    const oneAtATime = async (run: () => Promise<void>) => { if (busy) return false; busy = true; try { await run(); } finally { busy = false; } return true; };
    const one = new StewardOutbox({ userId: 'u', store, send, oneAtATime });
    const seen: string[] = [];
    const two = new StewardOutbox({ userId: 'u', store, send, oneAtATime, onSent: (i) => { seen.push(i.about); } });
    one.add(item('a', 1)); await settle();
    two.add(item('b', 2)); await settle();
    signal = true;
    const sending = one.flush();
    const added = two.add(item('c', 3)); // while the first is still sending
    await sending;
    expect(sent).toEqual(['#a', '#b', '#c']);
    expect(waitingOnPhone({ ...store, length: 1, key: () => outboxKey('u') })).toEqual([]);
    // What the browser tells the second tab when the first has changed the list.
    await two.reload();
    expect(two.getState()).toMatchObject({ waiting: [], stuck: null });
    expect(seen).toEqual(['#a', '#b', '#c']);
    await expect(added).resolves.toBe(true);
  });

  it('takes over from a tab the phone has put to sleep part way through a save', async () => {
    vi.useFakeTimers();
    try {
      const store = phone();
      // One lock between two tabs, as the browser gives it: it can be taken from a sleeping tab.
      let holder: object | null = null;
      const lock = () => async (run: () => Promise<void>, takeOver: boolean) => {
        if (holder && !takeOver) return false;
        const me = (holder = {});
        try { await run(); } finally { if (holder === me) holder = null; }
        return true;
      };
      let wake = () => {};
      const slept: string[] = [], sent: string[] = [];
      const one = new StewardOutbox({ userId: 'u', store, oneAtATime: lock(), send: async (i) => { slept.push(i.about); await new Promise<void>((r) => { wake = r; }); } });
      void one.add(item('a', 1));
      await vi.advanceTimersByTimeAsync(0);
      const two = new StewardOutbox({ userId: 'u', store, oneAtATime: lock(), send: async (i) => { sent.push(i.about); if (i.about === '#c') await new Promise(() => {}); } });
      void two.add(item('b', 2));
      await vi.advanceTimersByTimeAsync(8_000);
      await two.flush();
      expect(sent).toEqual([]);
      // It says so rather than sitting there.
      expect(two.getState().slow).toBe(true);
      await vi.advanceTimersByTimeAsync(TAKE_OVER_AFTER_MS);
      await two.flush();
      expect(sent).toEqual(['#a', '#b']);
      expect(two.getState()).toMatchObject({ waiting: [], slow: false });
      // The first wakes with more on the list: it finishes the one it had and leaves the rest.
      void two.add(item('c', 3));
      await vi.advanceTimersByTimeAsync(0);
      expect(sent).toEqual(['#a', '#b', '#c']);
      wake();
      await vi.advanceTimersByTimeAsync(0);
      expect(slept).toEqual(['#a']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says whether each one was taken', async () => {
    const box = new StewardOutbox({ userId: 'u', store: phone(), send: async (i) => { if (i.about === '#b') throw refused('no'); } });
    await expect(box.add(item('a', 1))).resolves.toBe(true);
    await expect(box.add(item('b', 2))).resolves.toBe(false);
  });

  it('makes room on a full phone, and says so if it still cannot be kept', async () => {
    const store = phone();
    let full = true;
    const tight = { getItem: store.getItem, setItem: (k: string, v: string) => { if (full) throw new Error('QuotaExceededError'); store.setItem(k, v); } };
    const box = new StewardOutbox({ userId: 'u', store: tight, send: async () => { throw noAnswer(); }, makeRoom: () => { full = false; } });
    box.add(item('a', 1));
    await settle();
    expect(box.getState().onPhone).toBe(true);
    expect(waitingOnPhone({ ...store, length: 1, key: () => outboxKey('u') })).toEqual([{ userId: 'u', count: 1 }]);
    const none = new StewardOutbox({ userId: 'v', store: { getItem: () => null, setItem: () => { throw new Error('full'); } }, send: async () => { throw noAnswer(); } });
    none.add(item('a', 1)); none.add(item('b', 2));
    await settle();
    expect(none.getState()).toMatchObject({ onPhone: false });
    expect(none.getState().waiting).toHaveLength(2);
  });

  it('knows there is no signal when the page itself gets no answer, and starts again when it does', async () => {
    const send = vi.fn(async () => {});
    const box = new StewardOutbox({ userId: 'u', store: phone(), send });
    box.setReachable(false);
    expect(box.getState().stuck).toBe('unreachable');
    box.setReachable(true);
    expect(box.getState().stuck).toBeNull();
  });

  it('keeps them when the steward has been signed out', async () => {
    const box = new StewardOutbox({ userId: 'u', store: phone(), send: async () => { throw Object.assign(new Error('x'), { data: { code: 'UNAUTHORIZED' } }); } });
    box.add(item('a', 1));
    await settle();
    expect(box.getState().stuck).toBe('signed-out');
    expect(box.getState().waiting).toHaveLength(1);
  });

  it('still sends from a phone that will not keep anything', async () => {
    const send = vi.fn(async () => {});
    const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
    const box = new StewardOutbox({ userId: 'u', store: full, send });
    box.add(item('a', 1)); box.add(item('b', 2));
    await settle();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('updates the page before the save leaves the list, so the dog never jumps back', async () => {
    const seen: number[] = [];
    const box: StewardOutbox = new StewardOutbox({
      userId: 'u', store: phone(), send: async () => {}, onSent: () => { seen.push(box.getState().waiting.length); },
    });
    box.add(item('a', 1));
    await settle();
    expect(seen).toEqual([1]);
    expect(box.getState().waiting).toHaveLength(0);
  });
});

describe('the class as the steward sees it before Remi has the saves', () => {
  const data = { showClass: { id: 'c' }, entries: [dog('a'), dog('b', placed(1)), dog('d', { absent: true })] };
  const at = (d: typeof data, id: string) => d.entries.find((e) => e.entryClassId === id)!;

  it('shows a placing, and shows it the same the second time', () => {
    const once = applyStewardSave(data, place('a', 2));
    expect(at(once, 'a').result).toMatchObject({ placement: 2, placementStatus: null });
    expect(applyStewardSave(once, place('a', 2))).toEqual(once);
    expect(data.entries[0]!.result).toBeNull();
  });
  it('leaves what the save does not mention alone', () => {
    expect(at(applyStewardSave(data, { ...place('b', 1), svGrade: 'sg' }), 'b').result).toMatchObject({ svGrade: 'sg', critiqueText: 'lovely mover' });
  });
  it('a height on its own leaves the depth as it is', () => {
    const both = applyStewardSave(data, { kind: 'measure', entryClassId: 'b', heightCm: 60, depthCm: 27 });
    expect(at(applyStewardSave(both, { kind: 'measure', entryClassId: 'b', heightCm: 61.5 }), 'b')).toMatchObject({ svHeightCm: '61.5', svDepthCm: '27' });
  });
  it('a grade or an award on its own leaves the placing as it is', () => {
    expect(at(applyStewardSave(data, { kind: 'result', entryClassId: 'b', svGrade: 'sg' }), 'b').result).toMatchObject({ placement: 1, svGrade: 'sg' });
    expect(at(applyStewardSave(data, { kind: 'result', entryClassId: 'b', specialAward: 'Best Puppy' }), 'b').result).toMatchObject({ placement: 1, specialAward: 'Best Puppy' });
  });
  it('takes the placing off a dog that is disqualified, as Remi does', () => {
    expect(at(applyStewardSave(data, { ...place('b', 1), svGrade: 'disqualified' }), 'b').result).toMatchObject({ placement: null, placementStatus: 'unplaced', svGrade: 'disqualified' });
  });
  it('clears a result, and marks a dog absent or present', () => {
    expect(at(applyStewardSave(data, { kind: 'clear', entryClassId: 'b' }), 'b').result).toBeNull();
    expect(at(applyStewardSave(data, { kind: 'absent', entryClassId: 'd', absent: false }), 'd').absent).toBe(false);
  });
  it('grades all: only dogs that are here and placed', () => {
    const out = applyStewardSave({ entries: [dog('a'), dog('b', placed(1)), dog('d', { absent: true, ...placed(2) })] }, { kind: 'grade-all', svGrade: 'v' });
    expect(out.entries.map((e) => e.result?.svGrade ?? null)).toEqual([null, 'v', null]);
  });
  it('shows height and depth the way the boxes do', () => {
    expect(at(applyStewardSave(data, { kind: 'measure', entryClassId: 'a', heightCm: 61.5, depthCm: null }), 'a')).toMatchObject({ svHeightCm: '61.5', svDepthCm: '' });
  });
});

describe('what a save recorded, for putting it in again', () => {
  it.each([
    [{ kind: 'result', entryClassId: 'a', placement: 5, placementStatus: null }, 'VHC'],
    [{ kind: 'result', entryClassId: 'a', placement: null, placementStatus: 'withheld', svGrade: null }, 'Withheld'],
    [{ kind: 'result', entryClassId: 'a', placement: null, placementStatus: 'unplaced', svGrade: 'disqualified' }, 'Disqualified'],
    [{ kind: 'result', entryClassId: 'a', svGrade: 'sg' }, 'SG'],
    [{ kind: 'result', entryClassId: 'a', specialAward: 'Best Puppy' }, 'Best Puppy'],
    [{ kind: 'result', entryClassId: 'a', specialAward: null }, 'Removing the award'],
    [{ kind: 'absent', entryClassId: 'a', absent: true }, 'Absent'],
    [{ kind: 'measure', entryClassId: 'a', heightCm: 62.5, depthCm: null }, 'Height 62.5, Depth blank'],
    [{ kind: 'measure', entryClassId: 'a', depthCm: 27 }, 'Depth 27'],
  ] as const)('%j is %s', (save, words) => expect(describeSave(save)).toBe(words));
});

describe('saveTrouble', () => {
  it('tells no signal from no', () => {
    expect(saveTrouble(noAnswer()).kind).toBe('unreachable');
    expect(saveTrouble(new TypeError('Load failed')).message).toMatch(/^No signal/);
    expect(saveTrouble(refused('Results are published and locked.'))).toEqual({ kind: 'refused', message: 'Results are published and locked.' });
    expect(saveTrouble(fellOver()).message).not.toContain('boom');
    expect(saveTrouble(refused('[ { "code": "invalid_type" } ]'))).toEqual({ kind: 'refused', message: "Remi couldn't save that. Please try again." });
  });
});
