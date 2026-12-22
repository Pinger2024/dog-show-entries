import { describe, it, expect } from 'vitest';
import { visibleStages } from '@/components/admin/prospects/prospect-bits';
import { PROSPECT_STAGES } from '@/lib/prospect-stage';

const counts = (o: Partial<Record<(typeof PROSPECT_STAGES)[number], number>>) =>
  Object.fromEntries(PROSPECT_STAGES.map((s) => [s, o[s] ?? 0])) as Record<(typeof PROSPECT_STAGES)[number], number>;

describe('visibleStages (which stage chips to show)', () => {
  it('while loading: no stage chips (only "All" is shown by the page)', () => {
    expect(visibleStages(undefined, undefined)).toEqual([]);
  });
  it('only stages with a count, in the usual order', () => {
    expect(visibleStages(counts({ interested: 2, not_contacted: 5 }), undefined)).toEqual(['not_contacted', 'interested']);
  });
  it('the selected stage stays even at zero', () => {
    expect(visibleStages(counts({ contacted: 1 }), 'on_remi')).toEqual(['contacted', 'on_remi']);
    expect(visibleStages(counts({}), 'not_now')).toEqual(['not_now']);
  });
  it('nothing counted and nothing selected: just "All"', () => {
    expect(visibleStages(counts({}), undefined)).toEqual([]);
  });
});
