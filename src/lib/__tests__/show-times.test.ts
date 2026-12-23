import { describe, expect, it } from 'vitest';
import { arrivalAfterJudging } from '../show-times';

describe('arrivalAfterJudging', () => {
  it('warns only when dogs can arrive after judging has started', () => {
    expect(arrivalAfterJudging('11:30', '09:30')).toBe(true);
    expect(arrivalAfterJudging('11:30', '11:30')).toBe(false);
    expect(arrivalAfterJudging('09:00', '09:30')).toBe(false);
    expect(arrivalAfterJudging('', '09:30')).toBe(false);
    expect(arrivalAfterJudging('11:30', null)).toBe(false);
  });
});
