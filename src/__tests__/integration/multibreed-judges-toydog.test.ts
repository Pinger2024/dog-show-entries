/**
 * Who judges what on a multi-breed show (judge-assignment redesign, slice 2,
 * 27 Nov 2026), on a Toydog-shaped group championship show:
 *
 *   Pug           Dog judge + Bitch judge + a referee
 *   Cavalier      one judge, both sexes
 *   Pomeranian    one judge, both sexes
 *   Russian Toy   NO judge (must read "TBC", never borrow another breed's)
 *   Puppy Stakes  its own class judge;  Champion Stakes  no judge (TBC)
 *   YKC handling  a Junior Handling judge
 *   Toy Group     a group judge
 *   BIS, BPIS, BVIS  one person (Wildman)
 *
 * Every output that names judges reads the same owners: the judges' book
 * (route), the schedule/catalogue judge list (catalogue snapshot), the panel,
 * coverage, the public schedule page's per-breed "Judge:" line and the ring
 * plan.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@react-pdf/renderer', () => ({
  renderToBuffer: vi.fn(async () => Buffer.from('%PDF-1.4 stub')),
  Document: ({ children }: { children?: unknown }) => children,
  Page: ({ children }: { children?: unknown }) => children,
  View: ({ children }: { children?: unknown }) => children,
  Text: ({ children }: { children?: unknown }) => children,
  Image: () => null,
  Link: ({ children }: { children?: unknown }) => children,
  StyleSheet: { create: <T>(s: T) => s },
  Font: { register: vi.fn(), registerHyphenationCallback: vi.fn(), registerEmojiSource: vi.fn() },
}));
vi.mock('@/lib/impersonation', () => ({ getImpersonatedUserId: vi.fn(async () => null) }));
vi.mock('@/lib/pdf-pad', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/pdf-pad')>();
  return { ...actual, stripUnembeddedBase14Fonts: vi.fn(async (buf: Buffer) => buf) };
});

import { eq } from 'drizzle-orm';
import { renderToBuffer } from '@react-pdf/renderer';
import { NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { judgeAssignments, rings } from '@/server/db/schema';
import { assignmentValues, type AssignmentInput } from '@/lib/judging/assignment-values';
import { judgeForClass } from '@/lib/judging/class-judge';
import { judgesForShow, toScheduleJudges, toPanelJudges, reportJudgeNames } from '@/lib/judging/roster';
import { ringBoardRings } from '@/lib/judging/ring-board';
import { computeJudgeCoverage } from '@/server/services/judge-coverage';
import { breedClassGroups, breedGroupJudgeNames } from '@/app/(shows)/shows/[id]/schedule/_lib/breed-class-groups';
import { GET as judgesBookGET, type JudgesBookClass } from '@/app/api/judges-book/[showId]/route';
import { testDb } from '../helpers/db';
import { makeJudge, makeUser, makeDog, makeEntry, makeEntryClass } from '../helpers/factories';
import { makeToydogShapedShow, type MultiBreedShowFixture } from '../fixtures/multibreed-show';

const PUG = 'Pug';
const CAV = 'Cavalier King Charles Spaniel';
const POM = 'Pomeranian';
const RUS = 'Russian Toy';

async function loadRows(showId: string) {
  return testDb.query.judgeAssignments.findMany({
    where: eq(judgeAssignments.showId, showId),
    with: { judge: true, breed: true, breedGroup: true, judgeRole: true, ring: true },
  });
}

async function loadClasses(showId: string) {
  return testDb.query.showClasses.findMany({
    where: (sc, { eq: e }) => e(sc.showId, showId),
    with: { classDefinition: true, breed: { with: { group: true } } },
  });
}

let fx: MultiBreedShowFixture;
const people: Record<string, string> = {};

describe('multi-breed (Toydog shape): who judges what', () => {
  // The test DB is wiped before each test, so each builds the show afresh.
  beforeEach(async () => {
    fx = await makeToydogShapedShow();
    const showId = fx.show.id;
    const [ring1, ring2] = await testDb.insert(rings).values([{ showId, number: 1 }, { showId, number: 2 }]).returning();
    for (const name of ['Ann Dogs', 'Bea Bitches', 'Rea Referee', 'Cal Both', 'Pom Judge', 'Stu Stakes', 'Hal Handler', 'Gail Group', 'Wildman']) {
      people[name] = (await makeJudge({ name })).id;
    }
    const toy = fx.groups.Toy!.id;
    const rows: AssignmentInput[] = [
      { showId, judgeId: people['Ann Dogs']!, kind: 'breed', breedId: fx.breeds[PUG]!.breed.id, sex: 'dog', ringId: ring1!.id },
      { showId, judgeId: people['Bea Bitches']!, kind: 'breed', breedId: fx.breeds[PUG]!.breed.id, sex: 'bitch', ringId: ring1!.id },
      { showId, judgeId: people['Rea Referee']!, kind: 'referee', breedId: fx.breeds[PUG]!.breed.id },
      { showId, judgeId: people['Cal Both']!, kind: 'breed', breedId: fx.breeds[CAV]!.breed.id, ringId: ring2!.id },
      { showId, judgeId: people['Pom Judge']!, kind: 'breed', breedId: fx.breeds[POM]!.breed.id, ringId: ring2!.id },
      { showId, judgeId: people['Stu Stakes']!, kind: 'class', showClassId: fx.stakes.find((c) => c.className === 'Puppy Stakes')!.id },
      { showId, judgeId: people['Hal Handler']!, kind: 'junior_handling' },
      { showId, judgeId: people['Gail Group']!, kind: 'group', breedGroupId: toy },
      { showId, judgeId: people['Wildman']!, kind: 'best_in_show' },
      { showId, judgeId: people['Wildman']!, kind: 'best_puppy_in_show' },
      { showId, judgeId: people['Wildman']!, kind: 'best_veteran_in_show' },
    ];
    await testDb.insert(judgeAssignments).values(rows.map((r) => assignmentValues(r)));
  });

  it('each class has its own judge; a breed or stakes with nobody assigned is TBC', async () => {
    const whoJudges = judgeForClass(fx.show, await loadRows(fx.show.id));
    const classes = await loadClasses(fx.show.id);
    const judgeOf = (id: string) => whoJudges(classes.find((c) => c.id === id)!)?.name ?? null;

    expect(judgeOf(fx.breedClass(PUG, 'Open', 'dog').id)).toBe('Ann Dogs');
    expect(judgeOf(fx.breedClass(PUG, 'Open', 'bitch').id)).toBe('Bea Bitches');
    expect(judgeOf(fx.breedClass(CAV, 'Open', 'dog').id)).toBe('Cal Both');
    expect(judgeOf(fx.breedClass(POM, 'Puppy', 'bitch').id)).toBe('Pom Judge');
    // Russian Toy has nobody — never the Pug or Cavalier judge.
    for (const c of fx.breeds[RUS]!.classes) expect(judgeOf(c.id)).toBeNull();
    expect(judgeOf(fx.stakes.find((c) => c.className === 'Puppy Stakes')!.id)).toBe('Stu Stakes');
    expect(judgeOf(fx.stakes.find((c) => c.className === 'Champion Stakes')!.id)).toBeNull();
    expect(judgeOf(fx.handling[0]!.id)).toBe('Hal Handler');
  });

  it("the judges' book prints each class's own judge, TBC where there is none", async () => {
    const owner = await makeUser({ role: 'exhibitor' });
    // One entry in every class so every class gets a book page.
    for (const c of fx.allClasses) {
      const dog = await makeDog({ ownerId: owner.id, breedId: c.breedId ?? fx.breeds[PUG]!.breed.id });
      const entry = await makeEntry({ showId: fx.show.id, dogId: dog.id, exhibitorId: owner.id, status: 'confirmed' });
      await makeEntryClass({ entryId: entry.id, showClassId: c.id });
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.mocked(auth).mockResolvedValue({ user: { id: fx.secretary.id, email: fx.secretary.email, name: fx.secretary.name, role: 'secretary' } } as any);
    vi.mocked(renderToBuffer).mockClear();
    const res = await judgesBookGET(new NextRequest(`http://localhost/api/judges-book/${fx.show.id}`), {
      params: Promise.resolve({ showId: fx.show.id }),
    });
    expect(res.status).toBe(200);
    const el = vi.mocked(renderToBuffer).mock.calls[0]![0] as unknown as { props: { classes: JudgesBookClass[] } };
    const book = el.props.classes;
    const judgesFor = (breedName: string | null, className: string, sex: string | null) =>
      book.filter((c) => c.breedName === breedName && c.className === className && c.sex === sex).map((c) => c.judgeName);

    expect(judgesFor(PUG, 'Open', 'dog')).toEqual(['Ann Dogs']);
    expect(judgesFor(PUG, 'Open', 'bitch')).toEqual(['Bea Bitches']);
    expect(judgesFor(CAV, 'Junior', 'bitch')).toEqual(['Cal Both']);
    expect(judgesFor(RUS, 'Open', 'dog')).toEqual([null]);
    expect(judgesFor(null, 'Puppy Stakes', null)).toEqual(['Stu Stakes']);
    expect(judgesFor(null, 'Champion Stakes', null)).toEqual([null]);
    expect(book.filter((c) => c.isJh).map((c) => c.judgeName)).toEqual(['Hal Handler']);
    // The referee and the panel judge no class.
    for (const who of ['Rea Referee', 'Gail Group', 'Wildman']) {
      expect(book.some((c) => c.judgeName === who)).toBe(false);
    }
  });

  it('the schedule/catalogue judge list: breed judges, the referee, the stakes judge, then Junior Handling', async () => {
    const roster = judgesForShow(await loadRows(fx.show.id), await loadClasses(fx.show.id));
    expect(toScheduleJudges(roster).map((j) => j.displayLabel)).toEqual([
      `Dogs — Ann Dogs`,
      `Bitches — Bea Bitches`,
      'Cal Both',
      'Pom Judge',
      'Referee — Rea Referee',
      'Puppy Stakes — Stu Stakes',
      'Junior Handling — Hal Handler',
    ]);
    // The results reports: breed-level people, and the Junior Handling judge.
    expect(reportJudgeNames(roster)).toEqual({
      breed: ['Cal Both', 'Pom Judge', 'Ann Dogs', 'Bea Bitches', 'Rea Referee', 'Stu Stakes'],
      jh: ['Hal Handler'],
    });
  });

  it('the panel: the Toy group judge, and Wildman for Best in Show, Best Puppy and Best Veteran', async () => {
    const roster = judgesForShow(await loadRows(fx.show.id), await loadClasses(fx.show.id));
    const panel = toPanelJudges(roster).map((p) => [p.roleShortLabel, p.groupName, p.isGroupLevel, p.displayLabel]);
    expect(panel).toEqual([
      ['Group', 'Toy', true, 'Gail Group'],
      ['BIS', null, false, 'Wildman'],
      ['BPIS', null, false, 'Wildman'],
      ['BVIS', null, false, 'Wildman'],
    ]);
  });

  it('coverage: Pug, Cavalier, Pomeranian, the Puppy Stakes and handling are covered; Russian Toy and the Champion Stakes are not', async () => {
    const { coverage } = await computeJudgeCoverage(testDb, fx.show.id);
    const line = (pred: (c: (typeof coverage)[number]) => boolean) => coverage.filter(pred);
    expect(line((c) => c.breedName === PUG).every((c) => c.covered)).toBe(true);
    expect(line((c) => c.breedName === CAV).every((c) => c.covered)).toBe(true);
    expect(line((c) => c.breedName === POM).every((c) => c.covered)).toBe(true);
    const rus = line((c) => c.breedName === RUS);
    expect(rus.length).toBeGreaterThan(0);
    expect(rus.every((c) => !c.covered)).toBe(true);
    const stakes = line((c) => c.need === 'class');
    expect(stakes.map((c) => [c.label, c.covered])).toEqual(
      expect.arrayContaining([[expect.stringContaining('Puppy Stakes'), true], [expect.stringContaining('Champion Stakes'), false]]),
    );
    expect(line((c) => c.need === 'junior_handling').every((c) => c.covered)).toBe(true);
  });

  it("the public schedule page's per-breed Judge line and the ring plan", async () => {
    const rows = await loadRows(fx.show.id);
    const classes = await loadClasses(fx.show.id);
    const whoJudges = judgeForClass(fx.show, rows);
    const groups = breedClassGroups(fx.show, classes, new Set());
    const judgeLine = (breed: string) => breedGroupJudgeNames(groups.find((g) => g.breedName === breed)!, whoJudges);
    expect(judgeLine(PUG)).toEqual(['Ann Dogs', 'Bea Bitches']);
    expect(judgeLine(CAV)).toEqual(['Cal Both']);
    expect(judgeLine(RUS)).toEqual([]);

    const showRings = await testDb.query.rings.findMany({ where: eq(rings.showId, fx.show.id) });
    const plan = ringBoardRings(fx.show, showRings, rows, classes, () => '', () => 0);
    expect(plan.map((r) => [r.ringNumber, r.judgeName, r.breeds.map((b) => b.breedName)])).toEqual([
      [1, 'Ann Dogs & Bea Bitches', [PUG]],
      [2, 'Cal Both & Pom Judge', [CAV, POM]],
    ]);
  });
});
