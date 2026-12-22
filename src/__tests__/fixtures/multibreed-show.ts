/**
 * Multi-breed (group / general) show fixtures, built in the real schema:
 * breed groups → breeds → show_breeds (with `ccOffered`) → show_classes, with
 * continuous class numbers across breeds, then the variety classes, stakes and
 * handling classes after the breeds — the shape real one-day group and
 * general shows schedule (remi-prospects/stage1-schedules/FINDINGS.md).
 *
 * Two shapes, each modelled on a real 2026/27 schedule:
 *
 *  - `makeClevelandShapedShow` — Cleveland Dog Society Open Show 2027: a
 *    general open show, breeds in several RKC groups, mixed Dog-or-Bitch
 *    classes (PD/B, PGD/B, OD/B), an AVNSC and an AV Imported Register class
 *    per group, then AV stakes and handling classes. Fees: first entry £6 per
 *    dog, subsequent £1, NFC £1, handling £2 per handler.
 *
 *  - `makeToydogShapedShow` — UK Toydog Society Championship Show 2026: a
 *    one-day group Championship show, Toy group only, Dog/Bitch split classes,
 *    CCs for most breeds but not all, then stakes and YKC handling. Fees: first
 *    class £31 (CC breeds) / £19 (non-CC breeds), subsequent £5, NFC £10, YKC
 *    handling £5, "five or more dogs for a flat fee of £130 — first entry only".
 *
 * Uses the schema exactly as it is — no columns are added for this. Where the
 * real schedule says something the schema can't hold yet, the builder stores
 * the nearest thing the schema allows and says so (see NOT REPRESENTABLE YET
 * on each builder). Later slices (fee tiers) close those gaps; the comments
 * are the to-do list.
 *
 * Every test starts from an empty DB (cleanDb in helpers/setup.ts), but a test
 * may build BOTH shows — and `breed_groups.name`, `breeds(name, group)` and
 * `class_definitions.name` are unique — so groups, breeds and class
 * definitions are found-or-created, never blindly inserted.
 */
import { and, eq } from 'drizzle-orm';
import { testDb } from '../helpers/db';
import { makeSecretaryWithOrg, makeShow } from '../helpers/factories';
import {
  breedGroups,
  breeds,
  classDefinitions,
  showBreeds,
  showClasses,
  type shows,
} from '@/server/db/schema';

type ClassType = 'age' | 'achievement' | 'special' | 'junior_handler';
type Sex = 'dog' | 'bitch' | null;
type ShowRow = typeof shows.$inferSelect;
type ShowClassRow = typeof showClasses.$inferSelect;
type BreedRow = typeof breeds.$inferSelect;
type BreedGroupRow = typeof breedGroups.$inferSelect;

/** The RKC's seven groups, in the order the RKC fixes (breed_groups.sortOrder). */
const RKC_GROUP_ORDER = ['Gundog', 'Hound', 'Pastoral', 'Terrier', 'Toy', 'Utility', 'Working'] as const;
type RkcGroup = (typeof RKC_GROUP_ORDER)[number];

/** Class definitions by their real names and types — the names
 *  `lib/rkc-class-definitions.ts` keys on and `scripts/seed-variety-class-defs.ts`
 *  seeds for the variety classes. */
const CLASS_DEFS: Record<string, { type: ClassType; sortOrder: number }> = {
  Puppy: { type: 'age', sortOrder: 30 },
  Junior: { type: 'age', sortOrder: 40 },
  Graduate: { type: 'achievement', sortOrder: 120 },
  'Post Graduate': { type: 'achievement', sortOrder: 130 },
  Limit: { type: 'achievement', sortOrder: 160 },
  Open: { type: 'achievement', sortOrder: 170 },
  Veteran: { type: 'age', sortOrder: 180 },
  'Any Variety Not Separately Classified': { type: 'special', sortOrder: 310 },
  'Any Variety Imported Breed Register': { type: 'special', sortOrder: 320 },
  'Variety Class': { type: 'special', sortOrder: 330 },
  'Puppy Stakes': { type: 'special', sortOrder: 400 },
  'Champion Stakes': { type: 'special', sortOrder: 410 },
  'Handling (6-11)': { type: 'junior_handler', sortOrder: 500 },
  'Handling (12-17)': { type: 'junior_handler', sortOrder: 510 },
  'YKC Junior Handling (6-24)': { type: 'junior_handler', sortOrder: 520 },
};
type ClassName = keyof typeof CLASS_DEFS;

async function findOrCreateGroup(name: RkcGroup): Promise<BreedGroupRow> {
  const existing = await testDb.query.breedGroups.findFirst({ where: eq(breedGroups.name, name) });
  if (existing) return existing;
  const [row] = await testDb
    .insert(breedGroups)
    .values({ name, sortOrder: RKC_GROUP_ORDER.indexOf(name) + 1 })
    .returning();
  return row!;
}

async function findOrCreateBreed(name: string, groupId: string): Promise<BreedRow> {
  const existing = await testDb.query.breeds.findFirst({
    where: and(eq(breeds.name, name), eq(breeds.groupId, groupId)),
  });
  if (existing) return existing;
  const [row] = await testDb.insert(breeds).values({ name, groupId }).returning();
  return row!;
}

async function findOrCreateClassDef(name: ClassName): Promise<string> {
  const existing = await testDb.query.classDefinitions.findFirst({
    where: eq(classDefinitions.name, name),
    columns: { id: true },
  });
  if (existing) return existing.id;
  const def = CLASS_DEFS[name]!;
  const [row] = await testDb
    .insert(classDefinitions)
    .values({ name, type: def.type, sortOrder: def.sortOrder })
    .returning({ id: classDefinitions.id });
  return row!.id;
}

/** One scheduled class, as a test will look it up. */
export type FixtureClass = ShowClassRow & {
  className: ClassName;
  /** The breed's name, or null for a variety / stakes / handling class. */
  breedName: string | null;
};

export type FixtureBreed = {
  breed: BreedRow;
  group: RkcGroup;
  ccOffered: boolean;
  classes: FixtureClass[];
};

export type MultiBreedShowFixture = {
  show: ShowRow;
  secretary: Awaited<ReturnType<typeof makeSecretaryWithOrg>>['user'];
  org: Awaited<ReturnType<typeof makeSecretaryWithOrg>>['org'];
  groups: Partial<Record<RkcGroup, BreedGroupRow>>;
  /** Keyed by breed name. */
  breeds: Record<string, FixtureBreed>;
  /** Per-group AVNSC / AV Imported Register classes (breed-less, classGroup set). */
  varietyClasses: FixtureClass[];
  stakes: FixtureClass[];
  handling: FixtureClass[];
  /** Every class in schedule order. */
  allClasses: FixtureClass[];
  /** A breed class by breed, class name and sex (null = Dog or Bitch). Throws if absent. */
  breedClass: (breedName: string, className: ClassName, sex?: Sex) => FixtureClass;
};

type BreedSpec = { name: string; group: RkcGroup; ccOffered: boolean };
type VarietySpec = { className: ClassName; group: RkcGroup };

/**
 * Lays the classes out the way a printed schedule does: each breed's classes in
 * turn (dogs then bitches when split), then each group's variety classes, then
 * stakes, then handling. Breed, variety and stakes classes number continuously
 * from 1; handling classes are numbered on after them (Cleveland prints 367-369)
 * — junior-handler classes carry no number in Remi (isUnnumberedClassDef), so
 * they stay null here, as autoAssignClassNumbers would leave them.
 */
async function buildMultiBreedShow(opts: {
  show: Omit<Parameters<typeof makeShow>[0], 'organisationId'>;
  breedSpecs: BreedSpec[];
  breedClassNames: ClassName[];
  splitBySex: boolean;
  variety: VarietySpec[];
  stakes: ClassName[];
  handling: ClassName[];
  firstEntryFee: number;
  handlingFee: number;
}): Promise<MultiBreedShowFixture> {
  const { user: secretary, org } = await makeSecretaryWithOrg();
  const show = await makeShow({ organisationId: org.id, ...opts.show });

  const groups: Partial<Record<RkcGroup, BreedGroupRow>> = {};
  for (const g of new Set([...opts.breedSpecs.map((b) => b.group), ...opts.variety.map((v) => v.group)])) {
    groups[g] = await findOrCreateGroup(g);
  }

  const defIds = new Map<ClassName, string>();
  for (const name of new Set([...opts.breedClassNames, ...opts.variety.map((v) => v.className), ...opts.stakes, ...opts.handling])) {
    defIds.set(name, await findOrCreateClassDef(name));
  }

  let sortOrder = 0;
  let classNumber = 0;
  const allClasses: FixtureClass[] = [];
  const insertClass = async (
    className: ClassName,
    fields: { breedId: string | null; breedName: string | null; sex: Sex; classGroup?: string | null; isBreedSpecific: boolean },
  ): Promise<FixtureClass> => {
    const isHandling = CLASS_DEFS[className]!.type === 'junior_handler';
    const [row] = await testDb
      .insert(showClasses)
      .values({
        showId: show.id,
        classDefinitionId: defIds.get(className)!,
        breedId: fields.breedId,
        sex: fields.sex,
        classGroup: fields.classGroup ?? null,
        isBreedSpecific: fields.isBreedSpecific,
        // show_classes.entryFee is seeded to the first-entry fee (shows.create
        // does the same); the engine prices from the show-level fees. A JH
        // class takes the handling fee.
        entryFee: isHandling ? opts.handlingFee : opts.firstEntryFee,
        sortOrder: sortOrder++,
        classNumber: isHandling ? null : ++classNumber,
      })
      .returning();
    const fc: FixtureClass = { ...row!, className, breedName: fields.breedName };
    allClasses.push(fc);
    return fc;
  };

  const breedMap: Record<string, FixtureBreed> = {};
  for (const spec of opts.breedSpecs) {
    const breed = await findOrCreateBreed(spec.name, groups[spec.group]!.id);
    await testDb.insert(showBreeds).values({
      showId: show.id,
      breedId: breed.id,
      ccOffered: spec.ccOffered,
      displayOrder: 0, // set up by hand, so its breeds go by name
    });
    const classes: FixtureClass[] = [];
    const sexes: Sex[] = opts.splitBySex ? ['dog', 'bitch'] : [null];
    for (const sex of sexes) {
      for (const className of opts.breedClassNames) {
        classes.push(
          await insertClass(className, { breedId: breed.id, breedName: spec.name, sex, isBreedSpecific: true }),
        );
      }
    }
    breedMap[spec.name] = { breed, group: spec.group, ccOffered: spec.ccOffered, classes };
  }

  const varietyClasses: FixtureClass[] = [];
  for (const v of opts.variety) {
    varietyClasses.push(
      await insertClass(v.className, { breedId: null, breedName: null, sex: null, classGroup: v.group, isBreedSpecific: false }),
    );
  }
  const stakes: FixtureClass[] = [];
  for (const name of opts.stakes) {
    stakes.push(await insertClass(name, { breedId: null, breedName: null, sex: null, isBreedSpecific: false }));
  }
  const handling: FixtureClass[] = [];
  for (const name of opts.handling) {
    handling.push(await insertClass(name, { breedId: null, breedName: null, sex: null, isBreedSpecific: false }));
  }

  const breedClass = (breedName: string, className: ClassName, sex: Sex = null): FixtureClass => {
    const found = breedMap[breedName]?.classes.find((c) => c.className === className && c.sex === sex);
    if (!found) throw new Error(`fixture: no ${className} ${sex ?? 'D/B'} class for ${breedName}`);
    return found;
  };

  return { show, secretary, org, groups, breeds: breedMap, varietyClasses, stakes, handling, allClasses, breedClass };
}

/**
 * Cleveland Dog Society Open Show 2027, cut down to three of its seven groups
 * (three breeds each). Every breed: Puppy, Post Graduate and Open, Dog or Bitch.
 * Each group: AVNSC and AV Imported Register. Then AV stakes and handling.
 *
 * NOT REPRESENTABLE YET (schema as of this slice):
 *  - The schedule's AVNSC heading has three classes per group (PD/B, PGD/B,
 *    OD/B). In Remi "Any Variety Not Separately Classified" is itself the
 *    class definition, so a show class cannot be both AVNSC and Puppy /
 *    Post Graduate / Open — there is nowhere to say "AVNSC Puppy". One AVNSC
 *    class per group here, not three.
 *  - The AV stakes are "AV Puppy / Junior / Graduate / Limit / Open Dog or
 *    Bitch" — the same problem: a stake is a variety class AND an age /
 *    achievement class. Stored as one "Puppy Stakes" + one "Variety Class"
 *    (type 'special').
 *  - Adult Handling (AH 17-30 … 60+) has no class type of its own; only the
 *    junior handling classes are scheduled.
 *  - Membership fees (Single 75p, Joint £1) and the £3 pre-paid catalogue
 *    are sundry items, not entry fees — not built here.
 */
export async function makeClevelandShapedShow(
  overrides: Partial<Parameters<typeof makeShow>[0]> = {},
): Promise<MultiBreedShowFixture> {
  return buildMultiBreedShow({
    show: {
      name: 'Cleveland-shaped General Open Show',
      showType: 'open',
      showScope: 'general',
      status: 'entries_open',
      classSexArrangement: 'combined_sex',
      firstEntryFee: 600,
      subsequentEntryFee: 100,
      nfcEntryFee: 100,
      juniorHandlerFee: 200,
      multiDogThreshold: null,
      multiDogPackagePence: null,
      ...overrides,
    },
    breedSpecs: [
      { name: 'Labrador Retriever', group: 'Gundog', ccOffered: false },
      { name: 'Cocker Spaniel', group: 'Gundog', ccOffered: false },
      { name: 'Golden Retriever', group: 'Gundog', ccOffered: false },
      { name: 'Border Terrier', group: 'Terrier', ccOffered: false },
      { name: 'Staffordshire Bull Terrier', group: 'Terrier', ccOffered: false },
      { name: 'West Highland White Terrier', group: 'Terrier', ccOffered: false },
      { name: 'Cavalier King Charles Spaniel', group: 'Toy', ccOffered: false },
      { name: 'Chihuahua (Long Coat)', group: 'Toy', ccOffered: false },
      { name: 'Yorkshire Terrier', group: 'Toy', ccOffered: false },
    ],
    breedClassNames: ['Puppy', 'Post Graduate', 'Open'],
    splitBySex: false,
    variety: (['Gundog', 'Terrier', 'Toy'] as const).flatMap((group) => [
      { className: 'Any Variety Not Separately Classified' as const, group },
      { className: 'Any Variety Imported Breed Register' as const, group },
    ]),
    stakes: ['Puppy Stakes', 'Variety Class'],
    handling: ['Handling (6-11)', 'Handling (12-17)'],
    firstEntryFee: overrides.firstEntryFee ?? 600,
    handlingFee: overrides.juniorHandlerFee ?? 200,
  });
}

/**
 * UK Toydog Society Championship Show 2026, cut down to four Toy breeds, one
 * of them without CCs (the real show has 24 breeds, two without CCs:
 * Australian Silky Terrier and Russian Toy). Every breed: Puppy, Junior, Post
 * Graduate and Open, Dog and Bitch separately. Then Puppy and Champion Stakes
 * and YKC Junior Handling.
 *
 * Fees (fee bands, 27 Nov 2026): `firstEntryFee` £19 is the base and the
 * non-CC breed price, `firstEntryFeeCc` £31 the CC breed price; the stakes
 * (breed-less) are the `variety` band, left blank so a stakes-only dog pays
 * the £19 base and a dog also in its breed pays the £5 subsequent rate —
 * exactly the schedule's "stakes not entered in breed £19 (£5 if entered in
 * breed)". `show_breeds.ccOffered` decides which breeds are CC breeds.
 *
 * NOT REPRESENTABLE YET (schema as of this slice):
 *  - Breeders' Competition £19: not scheduled.
 *  - "Five or more dogs for a flat fee of £130 — first entry only": stored as
 *    multiDogThreshold 5 / multiDogPackagePence 13000, which IS the engine's
 *    package rule (it replaces first-class fees only). A basket of five
 *    non-CC dogs (5 × £19 = £95) must never be charged £130 — the package
 *    is capped at the dogs' own first fees in lib/fee-calc.ts.
 *  - £2 surcharge per dog for online entries after the postal close: no
 *    column for it.
 */
export async function makeToydogShapedShow(
  overrides: Partial<Parameters<typeof makeShow>[0]> = {},
): Promise<MultiBreedShowFixture> {
  return buildMultiBreedShow({
    show: {
      name: 'Toydog-shaped Group Championship Show',
      showType: 'championship',
      showScope: 'group',
      status: 'entries_open',
      classSexArrangement: 'separate_sex',
      // First class £19, CC breeds £31; stakes-only £19 (the base) —
      // fee bands, lib/fee-calc.ts.
      firstEntryFee: 1900,
      firstEntryFeeCc: 3100,
      firstEntryFeeVariety: null,
      subsequentEntryFee: 500,
      nfcEntryFee: 1000,
      juniorHandlerFee: 500,
      multiDogThreshold: 5,
      multiDogPackagePence: 13000,
      ...overrides,
    },
    breedSpecs: [
      { name: 'Cavalier King Charles Spaniel', group: 'Toy', ccOffered: true },
      { name: 'Pomeranian', group: 'Toy', ccOffered: true },
      { name: 'Pug', group: 'Toy', ccOffered: true },
      { name: 'Russian Toy', group: 'Toy', ccOffered: false },
    ],
    breedClassNames: ['Puppy', 'Junior', 'Post Graduate', 'Open'],
    splitBySex: true,
    variety: [],
    stakes: ['Puppy Stakes', 'Champion Stakes'],
    handling: ['YKC Junior Handling (6-24)'],
    firstEntryFee: overrides.firstEntryFee ?? 1900,
    handlingFee: overrides.juniorHandlerFee ?? 500,
  });
}
