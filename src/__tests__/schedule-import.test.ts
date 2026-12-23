/**
 * Reading a previous show's schedule (Mandy 8462, 8 Dec 2026). The lines below
 * are the layouts of real 2026 schedules from three printers, with the judges
 * changed: only the classification matters.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { planChanges, planCounts, planFromSchedule, removeClass, addClass, usualClasses } from '@/lib/classification';
import { readSchedule } from '@/lib/schedule-import/read-schedule';
import { scheduleDefinitionsFor } from '@/lib/rkc-class-definitions';
import { varietyClassOpenToDog, varietyKind } from '@/lib/variety-class';

const breed = (name: string, groupName: string) => ({ id: name, name, groupName });
const BREEDS = [
  breed('Golden Retriever', 'Gundog'),
  breed('Hungarian Wirehaired Vizsla', 'Gundog'),
  breed('Retriever (Nova Scotia Duck Tolling)', 'Gundog'),
  breed('Beagle', 'Hound'),
  breed('Whippet', 'Hound'),
  breed('Dachshund (Smooth Haired)', 'Hound'),
  breed('Lowchen', 'Toy'),
];
const read = (text: string) => readSchedule(text.trim().split('\n'), BREEDS);
const short = (text: string) =>
  read(text).blocks.map((b) => [
    b.kind === 'breed' ? b.breedId : b.kind === 'group' ? b.groupName : b.kind === 'unknown' ? `?${b.heading}` : 'show',
    b.classes.map((c) => `${c.number} ${c.name}${c.sex ? ` ${c.sex}` : ''}`),
  ]);

describe('readSchedule', () => {
  it('reads coded classes, the group classes, stakes and handling (Higham)', () => {
    expect(short(`
Schedule of 11 Class Unbenched Open Show
HOUND GROUP
BEAGLE\tJudge A Person
1 PD/B 2 PGD/B 3 OD/B
WHIPPET\tJudge A Person
4 PD 5 OD 6 PB 7 OB
AV HOUND NOT SEPARATELY CLASSIFIED\tJudge A Person
8 PD/B 9 OD/B
STAKES CLASSES
10 AV Puppy Stakes Dog or Bitch
11 JHA Handling 6-11 years`)).toEqual([
      ['Beagle', ['1 Puppy', '2 Post Graduate', '3 Open']],
      ['Whippet', ['4 Puppy dog', '5 Open dog', '6 Puppy bitch', '7 Open bitch']],
      ['Hound', ['8 AVNSC Puppy', '9 AVNSC Open']],
      ['show', ['10 AV Puppy Stakes', '11 JHA Handling (6-11)']],
    ]);
  });

  it('reads written-out classes whose numbers run across two rows (Fosse Data)', () => {
    expect(short(`
WHIPPET\t1. Puppy\t3. Post Graduate
Judge: A Person\t2. Junior\t4. Open`)).toEqual([['Whippet', ['1 Puppy', '2 Junior', '3 Post Graduate', '4 Open']]]);
  });

  it('reads one class a row, with a long breed name running on (MBJ)', () => {
    expect(short(`
1.\tWhippet\tPuppy
2.\tWhippet\tOpen
3.\tDachshund (Smooth\tGraduate
Haired)
4.\tDachshund (Smooth\tOpen
Haired)`)).toEqual([
      ['Whippet', ['1 Puppy', '2 Open']],
      ['Dachshund (Smooth Haired)', ['3 Graduate', '4 Open']],
    ]);
  });

  it('keeps the CC mark with its breed, and reads a name split over two lines', () => {
    const { blocks, missing } = read(`
GOLDEN RETRIEVER\tJudge A Person
1 OD 2 OB
RETRIEVER (NOVA SCOTIA DUCK\tFirst Entry £32 Judge A Person
TOLLING)
Kennel Club Challenge Certificate—Dog\tKennel Club Challenge Certificate—Bitch
3 OD 4 OB`);
    expect(blocks.map((b) => b.kind === 'breed' && [b.breedId, b.cc])).toEqual([
      ['Golden Retriever', false],
      ['Retriever (Nova Scotia Duck Tolling)', true],
    ]);
    expect(missing).toEqual([]);
  });

  it('a mixed class printed again with the wrong number does not swallow the real one (Leeds)', () => {
    expect(short(`
HUNGARIAN WIREHAIRED VIZSLA\tJudge A Person
1 SBD/B 2 PD 3 OD
9 SBD/B 4 PB 5 OB
BEAGLE\tJudge A Person
6 PD 7 OD 8 PB 9 OB`)).toEqual([
      ['Hungarian Wirehaired Vizsla', ['1 Special Beginners', '2 Puppy dog', '3 Open dog', '4 Puppy bitch', '5 Open bitch']],
      ['Beagle', ['6 Puppy dog', '7 Open dog', '8 Puppy bitch', '9 Open bitch']],
    ]);
  });

  it('never guesses or drops: unknown breeds, unknown classes and gaps are all reported', () => {
    const result = read(`
SNOW LEOPARD HOUND\tJudge A Person
1 PD/B 2 OD/B
BEAGLE\tJudge A Person
3 PD/B 5 OD/B
6 Adult Handling 17-30 years`);
    expect(result.blocks[0]).toMatchObject({ kind: 'unknown', heading: 'SNOW LEOPARD HOUND' });
    expect(result.missing).toEqual([4]);
    expect(result.notCopied).toEqual([{ number: 6, text: 'Adult Handling 17-30 years' }]);
    expect(planCounts(planFromSchedule(result).plan)).toEqual({ breeds: 1, classes: 2 });
    expect(planCounts(planFromSchedule(result, { 'SNOW LEOPARD HOUND': 'Whippet' }).plan)).toEqual({ breeds: 2, classes: 4 });
  });
});

describe('readSchedule — what real group and limited schedules showed (Mandy 8681, 22 Dec 2026)', () => {
  it('is not woken early: a ring list and a postcode before the classes are not classes', () => {
    const result = read(`
A Practice, Retail Park, Townsville TV1 6ND
Provisional Ring allocation and order of judging
Ring\tBreed\tJudge
1\tWhippet\tMr A Person
2\tBeagle\tMrs B Person
3\tLowchen\tMr C Person
7. No modifications will be made to the schedule
CLASSIFICATION
BEAGLE\tJudge Mr A Person
Kennel Club Challenge Certificate—Dog\tKennel Club Challenge Certificate—Bitch
1 VD/B 2 MPD 3 PD 4 OD
1 VD/B 5 MPB 6 PB 7 OB
WHIPPET\tJudge Mr A Person
8 PD/B 9 OD/B`);
    expect(result.missing).toEqual([]);
    expect(result.notCopied).toEqual([]);
    expect(result.blocks.map((b) => [b.kind === 'breed' && b.breedId, b.classes.map((c) => c.number)])).toEqual([
      ['Beagle', [1, 2, 3, 4, 5, 6, 7]],
      ['Whippet', [8, 9]],
    ]);
  });

  it('several written-out classes on one line are each read', () => {
    expect(short(`
BEAGLE\tJudge A Person
1 PD/B 2 OD/B
VARIETY & STAKES CLASSES
3 AV Minor Puppy Dog 4 AV Puppy Dog 5 AV Minor Puppy Bitch 6 AV Puppy Bitch`)[1]).toEqual(
      ['show', ['3 AV Minor Puppy Stakes dog', '4 AV Puppy Stakes dog', '5 AV Minor Puppy Stakes bitch', '6 AV Puppy Stakes bitch']],
    );
  });

  it('a limited show: Any Variety classes open to every breed, then a class for each group', () => {
    const result = read(`
Schedule of 6 Class Unbenched Limited Show
ANY VARIETY CLASSES
1 AV Puppy Dog or Bitch
2 AV Junior Dog or Bitch
3 AV Open Dog or Bitch
ANY VARIETY HOUND
4 Open Dog or Bitch
5 AV Dachshund Dog or Bitch
ANY VARIETY TOY
6 Open Dog or Bitch
1. The show will open at 7.00pm.
2. Dogs will be received at any time.`);
    expect(result.missing).toEqual([]);
    // One breed family's own class: Remi has none, so it is listed, not guessed.
    expect(result.notCopied).toEqual([{ number: 5, text: 'AV Dachshund Dog or Bitch' }]);
    expect(planFromSchedule(result).plan).toEqual({
      breeds: [],
      groups: [
        { groupName: 'Hound', classes: [{ name: 'AV Open', sex: null }] },
        { groupName: 'Toy', classes: [{ name: 'AV Open', sex: null }] },
      ],
      show: [{ name: 'AV Puppy', sex: null }, { name: 'AV Junior', sex: null }, { name: 'AV Open', sex: null }],
    });
  });
});

describe('the plan', () => {
  const { plan } = planFromSchedule(read(`
BEAGLE\tJudge A Person
1 PD/B 2 OD/B
WHIPPET\tJudge A Person
3 PD/B 4 OD/B`));

  it('sends only what an edit changed, and a breed with no classes leaves the show', () => {
    const open = { name: 'Open', sex: null };
    const puppy = { name: 'Puppy', sex: null };
    const veteran = { name: 'Veteran', sex: null };
    let next = addClass(plan, { breedId: 'Whippet' }, veteran);
    next = removeClass(removeClass(next, { breedId: 'Beagle' }, open), { breedId: 'Beagle' }, puppy);
    expect(next.breeds.map((b) => b.breedId)).toEqual(['Whippet']);
    const changes = planChanges(plan, next);
    expect(changes.add).toEqual([{ place: { breedId: 'Whippet' }, cls: veteran }]);
    expect(changes.remove).toHaveLength(2);
  });

  it('a new breed starts with the classes most of its group has', () => {
    expect(usualClasses(plan, new Set(['Beagle', 'Whippet'])).map((c) => c.name)).toEqual(['Puppy', 'Open']);
  });
});

describe('group classes', () => {
  it('are open to their own group only, and AVNSC only to a breed with no classes', () => {
    const cls = { className: 'AVNSC Puppy', classGroup: 'Hound' };
    expect(varietyClassOpenToDog(cls, { breedGroupName: 'Hound', breedHasOwnClasses: false })).toBe(true);
    expect(varietyClassOpenToDog(cls, { breedGroupName: 'Hound', breedHasOwnClasses: true })).toBe(false);
    expect(varietyClassOpenToDog(cls, { breedGroupName: 'Toy', breedHasOwnClasses: false })).toBe(false);
    expect(varietyClassOpenToDog({ className: 'AV Open', classGroup: 'Hound' }, { breedGroupName: 'Hound', breedHasOwnClasses: true })).toBe(true);
  });

  it('the older level-less names still count', () => {
    for (const name of ['AVNSC', 'Any Variety Not Separately Classified', 'A.V Not Separately Classified']) expect(varietyKind(name)).toBe('nsc');
    for (const name of ['AVIBR', 'Any Variety Imported Breed Register', 'A.V Imported Breed Register (Gundog)']) expect(varietyKind(name)).toBe('imported');
    for (const name of ['Open', 'Variety Class', 'Special Beginners']) expect(varietyKind(name)).toBeNull();
  });

  it('print both definitions in the schedule: what AVNSC means and what Puppy means', () => {
    expect(scheduleDefinitionsFor({ className: 'AVNSC Puppy' }).map((d) => d.label)).toEqual(['ANY VARIETY NOT SEPARATELY CLASSIFIED', 'PUPPY']);
    expect(scheduleDefinitionsFor({ className: 'AV Special Beginners Stakes', classDescription: 'For beginners' })[1]).toMatchObject({ label: 'SPECIAL BEGINNERS', text: 'For beginners' });
  });

  it('which classes are AVNSC is decided in one place (lib/variety-class.ts)', () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
      const path = join(dir, f);
      if (statSync(path).isDirectory()) return f === '__tests__' ? [] : files(path);
      return /\.tsx?$/.test(f) ? [path] : [];
    });
    const copies = files(join(process.cwd(), 'src')).filter((f) =>
      !/lib\/(variety-class|schedule-import\/read-schedule)\.ts$/.test(f) &&
      /\/[^/\n]*(avnsc|not separately classified)[^/\n]*\/i?\.test\(|isNamed\([^)]*AVNSC/i.test(readFileSync(f, 'utf8')));
    expect(copies).toEqual([]);
  });
});
