import { describe, expect, it, vi } from 'vitest';
import { MAX_TRIES, StewardOutbox, applyStewardSave, outboxKey, type WaitingSave } from '../steward-outbox';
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
    expect(again.getState()).toEqual({ waiting: [], refused: [], stuck: null });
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
    expect(box.getState().refused).toMatchObject([{ about: '#a', reason: '1st is already taken by #5 — clear it first.' }]);
    box.dismiss(box.getState().refused[0]!.id);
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

describe('saveTrouble', () => {
  it('tells no signal from no', () => {
    expect(saveTrouble(noAnswer()).kind).toBe('unreachable');
    expect(saveTrouble(new TypeError('Load failed')).message).toMatch(/^No signal/);
    expect(saveTrouble(refused('Results are published and locked.'))).toEqual({ kind: 'refused', message: 'Results are published and locked.' });
    expect(saveTrouble(fellOver()).message).not.toContain('boom');
    expect(saveTrouble(refused('[ { "code": "invalid_type" } ]'))).toEqual({ kind: 'refused', message: "Remi couldn't save that. Please try again." });
  });
});
