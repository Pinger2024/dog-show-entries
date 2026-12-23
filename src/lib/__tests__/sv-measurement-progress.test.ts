import { describe, it, expect } from 'vitest';
import { svMeasurementGapsNote, svMeasurementProgress, boxAfterNews } from '@/lib/sv-measurement';

describe('height and depth progress — the page count and the documents reminder', () => {
  const rows = [
    { svHeightCm: '61.5', svDepthCm: '25.5' },
    { svHeightCm: '62', svDepthCm: '' }, // half done is not measured
    { svHeightCm: '', svDepthCm: '' },
  ];

  it('counts a dog as measured only with BOTH a height and a depth', () => {
    expect(svMeasurementProgress(rows)).toEqual({ measured: 1, total: 3 });
  });

  const started = { showStarted: true };

  it('says how many are missing and where to add them — nothing once all are done', () => {
    expect(svMeasurementGapsNote({ measured: 1, total: 3 }, started)).toBe(
      '2 of 3 dogs have no height and depth yet. Add them under Results → Height and depth before you send this to the League.',
    );
    expect(svMeasurementGapsNote({ measured: 0, total: 1 }, started)).toMatch(/^1 of 1 dog has /);
    expect(svMeasurementGapsNote({ measured: 3, total: 3 }, started)).toBeUndefined();
    expect(svMeasurementGapsNote({ measured: 0, total: 0 }, started)).toBeUndefined();
  });

  it('says nothing before the show — every dog is unmeasured then, and nothing can be done yet', () => {
    // Midland's secretary printing catalogues the week before must not be
    // told 74 dogs are "missing" measurements.
    expect(svMeasurementGapsNote({ measured: 0, total: 74 }, { showStarted: false })).toBeUndefined();
  });
});

describe('boxAfterNews: a height or depth box when somebody else has measured the dog', () => {
  it('shows the new figure, unless it has been typed in since', () => {
    expect(boxAfterNews('', '', '61.5')).toBe('61.5');
    expect(boxAfterNews('60', '60', '61.5')).toBe('61.5');
    expect(boxAfterNews('62', '', '61.5')).toBe('62');
  });
});
