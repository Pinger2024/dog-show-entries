import { describe, expect, it } from 'vitest';
import { turnOf, turnWords, type ShowDayClass } from '../show-day';

const live = { status: 'confirmed', deletedAt: null };
type C = ShowDayClass & { judge: string | null };
const ec = (o: { absent?: boolean; result?: { publishedAt: Date | null } | null; entry?: typeof live } = {}) => ({ absent: false, result: null, entry: live, ...o });
const recorded = { publishedAt: null };
const published = { publishedAt: new Date() };
const cls = (n: number, o: Partial<C> = {}): C => ({ id: `c${n}`, sortOrder: n, classNumber: n, judge: 'jane', entryClasses: [ec()], classDefinition: { name: 'Junior', type: 'age' }, ...o });
const says = (mine: number, classes: C[]) => turnWords(turnOf(classes[mine - 1]!, classes, (c) => c.judge, (c) => String(c.classNumber)));

describe('how long until my class', () => {
  it('before judging starts, counts the classes that judge has first', () => {
    const day = [cls(1), cls(2), cls(3, { judge: 'john' }), cls(4)];
    expect(says(1, day)).toBe('First class for this judge');
    expect(says(2, day)).toBe('1 class before yours with this judge');
    // Class 3 is another judge's, in another ring.
    expect(says(4, day)).toBe('2 classes before yours with this judge');
  });

  it('counts down as classes are judged', () => {
    const day = [cls(1, { entryClasses: [ec({ result: published })] }), cls(2), cls(3), cls(4)];
    expect(says(2, day)).toBe('Class 1 has been judged. Yours is next.');
    expect(says(4, day)).toBe('Class 1 has been judged. 2 more before yours.');
  });

  it('leaves out classes with nobody in them', () => {
    const gone = { status: 'withdrawn', deletedAt: null };
    const day = [cls(1, { entryClasses: [ec({ result: recorded })] }), cls(2, { entryClasses: [] }), cls(3, { entryClasses: [ec({ absent: true })] }), cls(4, { entryClasses: [ec({ entry: gone })] }), cls(5)];
    expect(says(5, day)).toBe('Class 1 has been judged. Yours is next.');
  });

  it('a class the steward never keyed in does not hold the count up', () => {
    const day = [cls(1), cls(2, { entryClasses: [ec({ result: recorded })] }), cls(3)];
    expect(says(3, day)).toBe('Class 2 has been judged. Yours is next.');
    // The judge is past class 1 and nothing is down for it: don't guess.
    expect(says(1, day)).toBeNull();
  });

  it('says when it is happening, and when the results are out', () => {
    expect(says(1, [cls(1, { entryClasses: [ec(), ec({ result: recorded })] })])).toMatch(/^Being judged, or just finished/);
    expect(says(1, [cls(1, { entryClasses: [ec(), ec({ result: published })] })])).toBe('The results for this class are out.');
  });

  it('gives no count for Junior Handling, Special Award Classes or a class with no judge', () => {
    const jh = cls(3, { classDefinition: { name: 'Junior Handling 6-11', type: 'junior_handler' } });
    const day = [cls(1), jh, cls(4)].map((c, i) => ({ ...c, id: `c${i}` }));
    expect(says(2, day)).toBeNull();
    expect(says(3, day)).toBe('1 class before yours with this judge');
    expect(says(1, [cls(1, { judge: null })])).toBeNull();
  });
});
