/**
 * Class-label formatting for show_classes.
 *
 * RKC show licences count only breed classes, not Junior Handler. So the
 * numbered sequence is reserved for breed classes (1, 2, 3, …) and JH
 * classes get alphanumeric identifiers (JHA, JHB, JHC, …) that sit
 * outside the licensed count.
 *
 * Implementation:
 *   - `autoAssignClassNumbers` gives each non-JH class a sequential
 *     `classNumber`; JH classes keep `classNumber = null`.
 *   - Display code calls `buildClassLabelMap(classes)` once per show
 *     context, then reads `map.get(cls.id)` per class to get the
 *     user-facing label ("1" / "JHA" / etc.).
 *
 * `buildClassLabelMap` accepts any list that looks class-shaped — tRPC
 * responses, PDF-render inputs, plain schema rows — as long as each
 * entry exposes `id`, `classNumber`, `sortOrder`, and the relation
 * to its `classDefinition.type`.
 */

type ClassLike = {
  id: string;
  classNumber: number | null;
  sortOrder?: number | null;
  sex?: string | null;
  svCoatType?: 'stock' | 'long_stock' | null;
  classDefinition?: { type?: string | null; name?: string | null } | null;
};

/**
 * Minimal shape needed to tell whether a class is Junior Handling or a
 * Special Award Class — deliberately looser than {@link ClassLike} (no `id`
 * required, and no requirement that classDefinition be nested) so callers
 * whose row shape doesn't carry an id, or flattens the definition's type/name
 * onto the class itself (e.g. a catalogue `ClassGroup`, a schedule
 * `ScheduleClass`), can still use the ONE canonical check instead of a local
 * regex or flat-field copy. Every existing `ClassLike`-shaped caller already
 * satisfies this structurally, so widening these two predicates' parameter
 * type is backwards compatible.
 */
export type ClassKindInput = {
  classDefinition?: { type?: string | null; name?: string | null } | null;
  /** Flat fallback for callers whose class rows carry the definition's
   *  type/name directly rather than nested under `classDefinition`. */
  classType?: string | null;
  className?: string | null;
};

export function isJuniorHandler(cls: ClassKindInput): boolean {
  return (cls.classDefinition?.type ?? cls.classType ?? null) === 'junior_handler';
}

/**
 * Does a class NAME read as Junior Handling, whatever its type?
 *
 * {@link isJuniorHandler} goes by type, which is what every entry, fee and
 * catalogue path uses. A secretary-made class called "Junior Handling 6-11yrs"
 * is type 'special', so Remi would treat it as an ordinary dog class (National
 * Longcoat, Mandy 8581, 15 Dec 2026). This catches such names so the secretary
 * is sent to the standard Junior Handling classes instead.
 */
/** What a secretary is told when she tries to make her own Junior Handling class. */
export const JUNIOR_HANDLING_USE_STANDARD_MESSAGE =
  "Remi already has Junior Handling classes, so there's no need to make your own. On a regional show, tick them on the SV Classes page. On other shows, pick a Junior Handling class from the class list. Their price is the Junior Handling fee in the show's fees.";

export function looksLikeJuniorHandlingName(name: string | null | undefined): boolean {
  if (!name) return false;
  return /\bjunior\s*handl|\b(jha|ykc)\s*handl|^\s*jh\b/i.test(name);
}

/**
 * Canonical SV/WUSV age order. Baby Puppy FIRST and INCLUDED in the numbered
 * set (Amanda 2026-05-28 — a club that runs Baby Puppy wants it as class 1/2;
 * a club that doesn't simply deletes it and Minor Puppy becomes class 1).
 *
 * This is the single source of truth for SV age ordering — the schedule
 * classification (`groupSvClasses`) and the catalogue classification page
 * (`buildSvClassification`) both import it so all three numbering paths agree.
 */
export const SV_AGE_ORDER = [
  'Baby Puppy',
  'Minor Puppy',
  'Puppy',
  'Junior',
  'Yearling',
  'Adult',
  'Working',
];

/**
 * Per-age (sex × coat) combination order used when auto-creating a wusv
 * show's SV age classes (`shows.create`, `secretary.setupWusvClasses`):
 * within each age, bitch before dog; Long Coat before Short/Stock Coat —
 * the same convention {@link canonicalSvClassOrder} enforces, kept as a
 * single shared constant so the two auto-create call sites can't drift out
 * of canonical order from each other (they used to each hand-roll an
 * identical literal). Iterating `SV_AGE_ORDER` outer, this inner, produces
 * an already-canonical class list — see the auto-create invariant test in
 * `sv-class-numbering.test.ts`.
 */
export const SV_CLASS_AUTO_CREATE_COMBOS: Array<{ sex: 'bitch' | 'dog'; coat: 'stock' | 'long_stock' }> = [
  { sex: 'bitch', coat: 'long_stock' },
  { sex: 'bitch', coat: 'stock' },
  { sex: 'dog', coat: 'long_stock' },
  { sex: 'dog', coat: 'stock' },
];

/** How many classes each age gets on a new regional show (Dog and Bitch, each
 *  in both coats) - for telling the secretary how many are coming. */
export const SV_CLASSES_PER_AGE = SV_CLASS_AUTO_CREATE_COMBOS.length;

/** Strip the "SV " disambiguation prefix the DB carries on some age defs. */
export function svDisplayAge(name: string | null | undefined): string {
  return (name ?? '').replace(/^SV\s+/, '');
}

export interface SvClassNumber {
  /** The (age × sex) class number — both coats of one age/sex share it. */
  number: number;
  /** 'a' = Long Coat, 'b' = Short (Stock) Coat. Null when the show offers
   *  only one coat for this age/sex (then the label is just the number). */
  coatLetter: 'a' | 'b' | null;
  /** Display label, e.g. "1a", "1b", or "1" for a single-coat class. */
  label: string;
}

/**
 * Single source of truth for SV/WUSV class NUMBERING.
 *
 * The DB stores up to four rows per age (sex × coat). The GSDL/BRG display
 * convention is: each (age × sex) is ONE numbered class, with the two coat
 * types shown as sub-letters a (Long Coat) and b (Short/Stock Coat) — the
 * regional groups flipped long-before-short 2026-08-11 (previously stock
 * was 'a'):
 *
 *   1a  Baby Puppy Bitch · Long          1b  Baby Puppy Bitch · Short
 *   2a  Baby Puppy Dog   · Long          2b  Baby Puppy Dog   · Short
 *   3a  Minor Puppy Bitch · Long         …
 *
 * Numbering is DERIVED from the rows present (not the stored classNumber), so
 * deleting an age automatically renumbers everything below it. `classNumber`
 * is left untouched as the ordering key used by catalogue numbering + every
 * sorted PDF output.
 *
 * SV numbering only applies to shows actually run under WUSV rules
 * (`showRuleset === 'wusv'`). There is exactly ONE `sv_age`-typed "Baby
 * Puppy" class definition in the DB and it's shared by both RKC and WUSV
 * shows — an RKC show that happens to offer Baby Puppy must keep its stored
 * `classNumber`, not get relabelled with the SV bitch-before-dog convention
 * (Mandy, South Western GSD, 2026-07-27). Pass `showRuleset` from the show
 * record; any value other than `'wusv'` (including `null`/`undefined`)
 * returns an empty map so those classes fall through to their stored number.
 *
 * Returns a map keyed by show-class id. Only `sv_age` rows appear.
 */
export function buildSvClassNumbering(
  classes: ClassLike[],
  showRuleset?: string | null,
): Map<string, SvClassNumber> {
  if (showRuleset !== 'wusv') return new Map();

  const svRows = classes.filter(
    (c) =>
      c.classDefinition?.type === 'sv_age' &&
      (c.sex === 'dog' || c.sex === 'bitch'),
  );

  type Bucket = { age: string; sex: 'dog' | 'bitch'; rows: ClassLike[] };
  const buckets = new Map<string, Bucket>();
  for (const c of svRows) {
    const age = svDisplayAge(c.classDefinition?.name);
    const sex = c.sex as 'dog' | 'bitch';
    const key = `${age}|${sex}`;
    const bucket = buckets.get(key) ?? { age, sex, rows: [] };
    bucket.rows.push(c);
    buckets.set(key, bucket);
  }

  const ordered = Array.from(buckets.values()).sort((a, b) => {
    const ai = SV_AGE_ORDER.indexOf(a.age);
    const bi = SV_AGE_ORDER.indexOf(b.age);
    if (ai !== bi) {
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    }
    // Same age — bitch before dog (Amanda 2026-05-28).
    if (a.sex !== b.sex) return a.sex === 'bitch' ? -1 : 1;
    return 0;
  });

  const map = new Map<string, SvClassNumber>();
  ordered.forEach((bucket, i) => {
    const number = i + 1;
    const hasStock = bucket.rows.some((r) => r.svCoatType === 'stock');
    const hasLong = bucket.rows.some((r) => r.svCoatType === 'long_stock');
    const splitByCoat = hasStock && hasLong;
    for (const r of bucket.rows) {
      // Long coat is 'a', short/stock coat is 'b' — regional groups' decision
      // 2026-08-11, flipping the earlier stock='a' convention (Amanda,
      // regional-group meeting).
      const coatLetter: 'a' | 'b' | null = !splitByCoat
        ? null
        : r.svCoatType === 'long_stock'
          ? 'a'
          : 'b';
      const label = coatLetter ? `${number}${coatLetter}` : String(number);
      map.set(r.id, { number, coatLetter, label });
    }
  });
  return map;
}

/** Minimal shape {@link canonicalSvClassOrder} needs from each row — a
 *  looser cousin of {@link ClassLike} (only what the comparator reads). */
export type SvOrderableClass = {
  sex?: string | null;
  svCoatType?: 'stock' | 'long_stock' | null;
  classDefinition?: { type?: string | null; name?: string | null } | null;
};

/**
 * Canonical SV/WUSV class order for a whole show: sexed breed (`sv_age`)
 * classes ordered bitch-before-dog within each {@link SV_AGE_ORDER} age band,
 * long coat (`long_stock`) before stock coat within an age×sex, then every
 * other class (Junior Handling, Special Awards, anything not `sv_age`
 * dog/bitch) appended afterwards in its original relative order.
 *
 * This is the repair-tool half of `buildSvClassNumbering`'s numbering logic:
 * that function derives class NUMBERS/labels from whatever order the rows
 * are already in; this function derives the ROW ORDER itself, for shows
 * whose stored `sort_order`/`class_number` were never set to the canonical
 * sequence in the first place (a show created before the 11 Aug 2026 cutover
 * — see `scripts/resort-sv-show-classes.ts`). Every sorted PDF and the
 * catalogue numbering both honour the stored `sort_order`/`class_number`
 * directly and deliberately do NOT re-derive it — this function is what
 * fixes the stored order, not a replacement for reading it.
 */
export function canonicalSvClassOrder<T extends SvOrderableClass>(rows: T[]): T[] {
  const isSexedSvAge = (r: T) =>
    r.classDefinition?.type === 'sv_age' && (r.sex === 'dog' || r.sex === 'bitch');

  const sexed = rows.filter(isSexedSvAge);
  const rest = rows.filter((r) => !isSexedSvAge(r));

  const coatRank = (r: T): number => (r.svCoatType === 'long_stock' ? 0 : r.svCoatType === 'stock' ? 1 : 2);

  const sortedSexed = [...sexed].sort((a, b) => {
    const ai = SV_AGE_ORDER.indexOf(svDisplayAge(a.classDefinition?.name));
    const bi = SV_AGE_ORDER.indexOf(svDisplayAge(b.classDefinition?.name));
    if (ai !== bi) {
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    }
    // Same age — bitch before dog (Amanda 2026-05-28).
    if (a.sex !== b.sex) return a.sex === 'bitch' ? -1 : 1;
    // Same age × sex — long coat before stock (regional groups 2026-08-11).
    return coatRank(a) - coatRank(b);
  });

  return [...sortedSexed, ...rest];
}

/** Special Award Classes sit outside the RKC-licensed class count too — the
 *  schedule renders them as A, B, C, … in their own dedicated section (judged
 *  in the lunch break). Amanda 2026-05-19.
 *
 *  Widened to {@link ClassKindInput} (same as `isJuniorHandler`) so callers
 *  whose row shape flattens `classDefinition.type`/`.name` onto the class
 *  itself (a catalogue `ClassGroup`, a schedule `ScheduleClass`) can use this
 *  ONE canonical check via `sectionClasses` instead of a local regex or
 *  flat-field copy — this predicate never used `id`/`classNumber` anyway, so
 *  the widening is backwards compatible with every existing caller. */
export function isSpecialAwardClass(cls: ClassKindInput): boolean {
  const type = cls.classDefinition?.type ?? cls.classType ?? null;
  const name = cls.classDefinition?.name ?? cls.className ?? null;
  return type === 'special' && (name?.startsWith('Special Award Class') ?? false);
}

/**
 * ONE owner for "which class definitions carry no printed class number"
 * (bug-hunt #5, CLAUDE.md "One owner per rule"): RKC show licences count only
 * breed classes, so Junior Handler classes (rendered JHA, JHB, …) and Special
 * Award Classes (rendered A, B, C, …) both sit outside the licensed count and
 * must carry `classNumber = null`. Built on {@link isJuniorHandler} and
 * {@link isSpecialAwardClass} rather than re-testing `type === 'junior_handler'`
 * or the `'Special Award Class'` name prefix inline, so every numbering path
 * — `autoAssignClassNumbers`, `reorderClasses`/`resortShowClasses`, secretary
 * `bulkCreateClasses`, and `shows.create`'s at-creation numbering — agrees
 * with the label map above on what counts as unnumbered. Accepts the same
 * loose `{ type, name }` shape the class-numbering call sites already pass
 * (a `classDefinition` row, not a full `ClassKindInput`-shaped class).
 */
export function isUnnumberedClassDef(
  cd?: { type?: string | null; name?: string | null } | null
): boolean {
  const input: ClassKindInput = { classType: cd?.type ?? null, className: cd?.name ?? null };
  return isJuniorHandler(input) || isSpecialAwardClass(input);
}

/** {@link ClassKindInput} plus the class's own entry fee — the shape every
 *  fee-charging call site needs to price a class. */
export type ClassFeeInput = ClassKindInput & { entryFee: number };

/**
 * ONE owner for "which classes charge their own flat fee instead of the
 * first/subsequent tier" (co-founder ruling 2026-07-19): Special Award
 * Classes charge their own entry fee and do NOT count as a paying class for
 * the tier / multi-dog package.
 *
 * Returns the class's own fee when {@link isSpecialAwardClass} is true, else
 * `null` (meaning: price this class on the normal tier/package rules).
 *
 * Why not `classDefinition.type === 'special'` alone: `type: 'special'` is a
 * broader bucket than Special Award Classes — production carries nine other
 * `type: 'special'` definitions (Special Beginners, Any Variety Not
 * Separately Classified, Variety Class, Good Citizen Dog Scheme, Rare
 * Breeds, …) that are ORDINARY classes for pricing purposes. Testing type
 * alone would flat-price every one of them at its own class fee instead of
 * the tier — nobody has been mischarged yet only because none of those nine
 * is on a live show. Every fee path (checkout, manual entry, entry edit, the
 * client fee preview) must call this helper rather than re-testing
 * `type === 'special'` inline.
 */
export function specialAwardClassFee(cls: ClassFeeInput): number | null {
  return isSpecialAwardClass(cls) ? cls.entryFee : null;
}

export type ClassSectionKey = 'mixed' | 'dog' | 'bitch' | 'special' | 'jh';

/** The running order of a show's sections — Mandy, 2026-07-28: Mixed → Dog →
 *  Bitch → Special Awards → Junior Handling. The ONLY copy: `sectionClasses`
 *  returns its sections in this order, and a document that must visit every
 *  slot even when a section is empty (the Judge's Book anchors its Dog and
 *  Bitch awards pages there) walks this list. */
export const CLASS_RUNNING_ORDER: readonly ClassSectionKey[] = ['mixed', 'dog', 'bitch', 'special', 'jh'];

export interface ClassSection<T> {
  key: ClassSectionKey;
  classes: T[];
}

/** Section headings on the secretary's SCREENS (class manager, sponsors). The
 *  printed catalogues keep their own print-proofed wording ("Dogs", "Mixed
 *  Classes"…) — a different job, not a second copy of the order. */
export const CLASS_SECTION_SCREEN_TITLES: Record<ClassSectionKey, string> = {
  mixed: 'Mixed Classes',
  dog: 'Dog Classes',
  bitch: 'Bitch Classes',
  special: 'Special Award Classes',
  jh: 'Junior Handling',
};

/** Minimal shape `sectionClasses` needs from each item's adapter — the same
 *  loose {@link ClassKindInput} the predicates accept, plus `sex` for the
 *  Dog/Bitch fallback. */
export type SectionableClass = ClassKindInput & { sex?: string | null };

/**
 * Which running-order section ONE class belongs to — the decision
 * `sectionClasses` makes for each class, exposed so the class order owner
 * (lib/class-order.ts) ranks classes by exactly the same rule rather than a
 * copy of it. Special Award is tested before Junior Handling, and both before
 * the sex fallback (see the TRAP note on `sectionClasses`).
 */
export function classSectionKey(like: SectionableClass): ClassSectionKey {
  if (isSpecialAwardClass(like)) return 'special';
  if (isJuniorHandler(like)) return 'jh';
  if (like.sex === 'dog') return 'dog';
  if (like.sex === 'bitch') return 'bitch';
  return 'mixed';
}

/**
 * Single source of truth for BUCKETING a show's classes into display bands —
 * Dog, Bitch, Special Awards, Junior Handling — for any document that groups
 * classes under section headings with their own judge line. The Standard
 * Catalogue and Stewards' Catalogue used to hand-roll this split
 * independently, and one of them matched a `/special award/i` regex against
 * the class NAME instead of the real `isSpecialAwardClass`/`isJuniorHandler`
 * predicates — a club naming a class differently would silently break
 * bucketing. That's the defect this removes: one bucketing decision, driven
 * by the real predicates, reused by every consumer.
 *
 * It also owns the RUNNING ORDER: sections come back in the order the day
 * runs, and every document lays them out in the order it is given — never a
 * local order list. Mandy, asked directly (2026-07-28): Mixed → Dog → Bitch
 * → Special Awards → Junior Handling. That order was once written in four
 * places (this function, the Standard catalogue, the Judge's Book, the
 * Schedule) and they disagreed: North Eastern 2026's Veteran — a mixed
 * class, class 1, judged first — printed LAST in the Standard and Steward's
 * catalogues and the Judge's Book (Mandy, 30 Sept 2026).
 *
 * `mixed` is any class for dogs AND bitches together (sex=null) that is not a
 * Special Award or Junior Handling class — Veteran, AV classes, and the like.
 * Every class lands in exactly one section, so nothing is ever dropped.
 *
 * TRAP this exists to avoid: Special Award classes are `sex: null` AND
 * unnumbered; Junior Handling is `sex: null` AND numbered. Never bucket on
 * null-ness — always the explicit predicate. Order matters too: SAC is
 * checked before JH so a special-award class can never be misread as JH
 * (both have sex=null), and both are checked before the sex fallback so
 * neither is ever swallowed by Dog/Bitch.
 *
 * `classes` must already be in persisted/display order (the order every
 * reader sorts by — `sortOrder`/`classNumber`) — this function buckets by a
 * single stable pass and never re-sorts, so that order is preserved within
 * each returned section.
 *
 * `toClassLike` adapts the caller's item shape to the minimal shape the
 * predicates need — callers whose items already carry a nested
 * `classDefinition: {type, name}` and `sex` can pass the identity function.
 *
 * Returns only the sections that have classes, in the running order
 * Mixed → Dog → Bitch → Special Awards → Junior Handling — Special Awards
 * before Junior Handling is the show secretary's judging-day convention
 * (Special Awards run in the lunch break ahead of the Junior Handling
 * classes).
 */
export function sectionClasses<T>(
  classes: T[],
  toClassLike: (item: T) => SectionableClass,
): ClassSection<T>[] {
  const buckets: Record<ClassSectionKey, T[]> = {
    mixed: [],
    dog: [],
    bitch: [],
    special: [],
    jh: [],
  };

  for (const item of classes) {
    buckets[classSectionKey(toClassLike(item))].push(item);
  }

  return CLASS_RUNNING_ORDER
    .filter((key) => buckets[key].length > 0)
    .map((key) => ({ key, classes: buckets[key] }));
}

/**
 * Build a `{classId → display label}` map for every class in a show.
 * JH classes are labelled JHA, JHB, … and SAC classes A, B, C, … both in
 * their natural (sortOrder) order — this lettering is ruleset-independent.
 * Non-JH/non-SAC classes display their stored `classNumber`, UNLESS the show
 * runs under WUSV rules (`showRuleset === 'wusv'`), in which case `sv_age`
 * classes get the SV 1a/1b age×sex+coat labelling instead. Always pass the
 * show's `showRuleset` — omitting it is only correct for RKC/non-regional
 * shows (see `buildSvClassNumbering` for why this gate exists).
 */
export function buildClassLabelMap(
  classes: ClassLike[],
  showRuleset?: string | null,
): Map<string, string> {
  const map = new Map<string, string>();

  const jhOrdered = classes
    .filter(isJuniorHandler)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  for (const [i, cls] of jhOrdered.entries()) {
    map.set(cls.id, `JH${String.fromCharCode(65 + i)}`);
  }

  const sacOrdered = classes
    .filter(isSpecialAwardClass)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  for (const [i, cls] of sacOrdered.entries()) {
    map.set(cls.id, String.fromCharCode(65 + i));
  }

  // SV/WUSV age classes get the 1a/1b age×sex+coat labelling — the single
  // source of truth shared with the schedule + catalogue classification
  // pages (Amanda 2026-05-28). Gated on showRuleset === 'wusv' so an RKC
  // show's shared sv_age Baby Puppy definition keeps its stored classNumber.
  const svNumbering = buildSvClassNumbering(classes, showRuleset);
  for (const [id, info] of svNumbering) {
    map.set(id, info.label);
  }

  for (const cls of classes) {
    if (isJuniorHandler(cls) || isSpecialAwardClass(cls)) continue;
    if (map.has(cls.id)) continue; // already labelled (SV age class)
    if (cls.classNumber != null) map.set(cls.id, String(cls.classNumber));
  }
  return map;
}

/**
 * Build the deduplicated Definitions-of-Classes list for the catalogue front
 * matter, with Junior Handling floated to the END (after Veteran) — Mandy
 * 2026-06-16. Shared by both catalogue render paths (HTTP route + print
 * pipeline) so the Definitions page can't drift between them (Michael
 * 2026-06-19). Stable: keeps insertion order within each group.
 */
export function buildCatalogueClassDefinitions(
  classes: Iterable<{
    classDefinition?: {
      id?: string | null;
      name?: string | null;
      description?: string | null;
      type?: string | null;
    } | null;
  }>,
): { name: string; description: string | null }[] {
  const seen = new Set<string>();
  const defs: { name: string; description: string | null; isJh: boolean }[] = [];
  for (const sc of classes) {
    const cd = sc.classDefinition;
    if (cd?.id && !seen.has(cd.id)) {
      seen.add(cd.id);
      defs.push({
        name: cd.name ?? '',
        description: cd.description ?? null,
        isJh: cd.type === 'junior_handler',
      });
    }
  }
  return defs
    .map((d, i) => ({ d, i }))
    .sort((a, b) => (a.d.isJh === b.d.isJh ? a.i - b.i : a.d.isJh ? 1 : -1))
    .map(({ d }) => ({ name: d.name, description: d.description }));
}

/**
 * Pull the label for a single class out of a pre-computed map, falling
 * back to the raw `classNumber` when no map entry exists (e.g. a class
 * the map doesn't know about, or a context that didn't build a map).
 * Returns an empty string if nothing is available.
 */
export function getClassLabel(
  cls: ClassLike,
  labelMap: Map<string, string> | null | undefined,
): string {
  const mapped = labelMap?.get(cls.id);
  if (mapped) return mapped;
  if (isJuniorHandler(cls)) return 'JH';
  if (isSpecialAwardClass(cls)) return '';
  return cls.classNumber != null ? String(cls.classNumber) : '';
}

/**
 * Single source of truth for the regional coat-type DISPLAY WORDING —
 * "Long Coat" / "Short Coat". The DB enum values ('stock' / 'long_stock')
 * never change; this is only ever the user-facing label.
 *
 * Regional groups' decision 2026-08-11 (via Amanda): the wording used to be
 * "Stock Coat" / "Long Stock Coat" on regional/SV screens (RKC screens
 * already said "Long Coat"). It's now "Long Coat" / "Short Coat"
 * everywhere a coat type is shown on a show class, RKC or regional alike.
 * Every call site should go through this helper rather than its own
 * stock/long_stock → string mapping.
 */
export function svCoatDisplayName(
  coatType: 'stock' | 'long_stock' | null | undefined,
): string | null {
  if (coatType === 'stock') return 'Short Coat';
  if (coatType === 'long_stock') return 'Long Coat';
  return null;
}

/**
 * Two-letter coat code — "LC" Long Coat, "SC" Short (stock) Coat, '' when the
 * class has no coat. The League's SV results sheet writes it inside the Class
 * column ("Adult LCB", "Working SCD" — Shirley, GSDL BRG, 24 Sept 2026).
 */
export function svCoatCode(coatType: 'stock' | 'long_stock' | null | undefined): string {
  if (coatType === 'stock') return 'SC';
  if (coatType === 'long_stock') return 'LC';
  return '';
}

/**
 * One-letter sex code — "D" dog, "B" bitch, '' for a class with no sex (Junior
 * Handling, Special Awards). Used wherever a class is abbreviated: the
 * Challenge Register ("MPD"), the SV results sheet ("Adult LCB"), the
 * absentee and judging catalogues and the ring board.
 */
export function sexLetter(sex: string | null | undefined): string {
  if (sex === 'dog') return 'D';
  if (sex === 'bitch') return 'B';
  return '';
}

/**
 * Abbreviate a breed class name for the Challenge Register (steward
 * catalogue's final page) — e.g. "Minor Puppy" (dog) → "MPD", "Post
 * Graduate" (bitch) → "PGB". Strips a trailing " Dog"/" Bitch" word first so
 * a class already named for its sex (e.g. "Veteran Dog") doesn't double the
 * letter ("VD", not "VDD"). Takes the first letter of each remaining
 * word — words that don't start with a letter (numbers, punctuation) are
 * skipped rather than crashing — then appends 'D' for dog / 'B' for bitch.
 * Total function: a missing name or sex never throws, just returns as much
 * of the abbreviation as it can build (possibly '').
 */
export function classNameAbbreviation(
  className: string | null | undefined,
  sex: 'dog' | 'bitch' | null,
): string {
  if (!className) return '';
  const stripped = className.replace(/\s+(dog|bitch)$/i, '');
  const initials = stripped
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => (/^[a-zA-Z]/.test(word) ? word[0]!.toUpperCase() : ''))
    .join('');
  return `${initials}${sexLetter(sex)}`;
}

/**
 * Format a class name for SV/WUSV-aware display.
 *
 *   "SV Junior" + svCoatType='long_stock' → "Junior — Long Coat"
 *   "SV Junior" + svCoatType='stock'      → "Junior — Short Coat"
 *   "SV Junior" + svCoatType=null         → "Junior"
 *   "Working"   + svCoatType=null         → "Working"
 *
 * Amanda 2026-05-23: every SV screen — entry picker, financial report,
 * sponsor assignment, catalogue header — was rendering same-named Stock
 * Coat / Long Stock Coat classes as visually identical rows. This helper
 * is the single source of truth for the user-facing name so all four
 * screens stay in lockstep.
 */
export function formatSvClassName(
  rawName: string | null | undefined,
  svCoatType: 'stock' | 'long_stock' | null | undefined,
): string {
  const base = (rawName ?? 'Unknown Class').replace(/^SV\s+/, '');
  const coat = svCoatDisplayName(svCoatType);
  return coat ? `${base} — ${coat}` : base;
}

/**
 * The class heading a regional (WUSV) catalogue prints over each class:
 * "Class 1a  ·  Minor Puppy Bitch  ·  Long Coat" (Amanda 2026-05-23; wording
 * and a/b lettering per the regional groups' 2026-08-11 decision). ONE owner —
 * the catalogue and the Results Sheet band both call it, so the sheet the
 * steward fills in always reads exactly like the catalogue the judge holds.
 *
 * Coat comes from `show_classes.sv_coat_type`; a class with none falls back to
 * its label's a/b sub-letter (some demos use sequential labels).
 */
export function svClassHeading(opts: {
  classLabel?: string | null;
  className: string;
  sex?: string | null;
  svCoatType?: 'stock' | 'long_stock' | null;
}): string {
  const { classLabel, className, sex, svCoatType } = opts;
  const cleanName = className.replace(/^SV\s+/, '');
  const sexWord = sex === 'dog' ? 'Dog' : sex === 'bitch' ? 'Bitch' : null;
  const coatLabel = svCoatDisplayName(svCoatType)
    ?? (classLabel?.endsWith('a')
      ? 'Long Coat'
      : classLabel?.endsWith('b')
        ? 'Short Coat'
        : null);
  return [
    classLabel ? `Class ${classLabel}` : null,
    sexWord ? `${cleanName} ${sexWord}` : cleanName,
    coatLabel,
  ].filter(Boolean).join('  ·  ');
}

// ── Deterministic ordering for a single entry's OWN classes ────────────────

/** The minimum shape sortEntryClassesByShowClassOrder needs from a fetched
 *  entry_classes row: the joined show_class's own running-order columns. */
export interface EntryClassWithShowClassOrder {
  showClass: { sortOrder?: number | null; classNumber?: number | null; id: string } | null;
}

/**
 * Sort a dog's OWN entry_classes rows (a dog entered in a breed class AND a
 * Special Award Class, say) into the show's running order — by
 * show_classes.sortOrder, then classNumber, then id as a final stable
 * tiebreak.
 *
 * Why this exists: Drizzle's relational query API (`db.query.entries.findMany({
 * with: { entryClasses: { with: { showClass: true } } } })`) has no way to
 * order the `entryClasses` relation by a column on the JOINED `showClass`
 * table — only by entryClasses' own columns, none of which reflect show
 * running order. Postgres itself gives no ordering guarantee for a relation
 * fetched without ORDER BY. Confirmed empirically (2026-09-01): the exact
 * same fixture, queried twice, returned a multi-class dog's entryClasses in
 * different orders across runs — src/__tests__/integration/
 * report-entry-classes-order.test.ts reproduces this deterministically by
 * inserting the later-running class first.
 *
 * Every report loader that joins a dog's classes into one string MUST sort
 * with this immediately after the query resolves, before any row-builder
 * (report-rows.ts's buildCatalogueOrderRows / buildAbsenteeRow /
 * buildFinancialStatementRow) touches the data — see
 * src/app/api/reports/[showId]/[type]/route.ts and
 * src/server/services/report-queries.ts's loadAbsenteeLikeEntries /
 * loadEntryReportEntries, the three call sites this was fixed at.
 *
 * catalogue-snapshot.ts does NOT need this: it never sorts entryClasses at
 * the query level either, but nothing there joins them into a single
 * string from DB order — catalogue-ringside.tsx's per-dog "Class X, Y" line
 * already re-sorts locally (by classNumber, then classLabel) before
 * joining. This helper gives the report loaders that same guarantee,
 * keyed on the show's own class order rather than duplicating that
 * component's classLabel-based comparator (which needs label-formatting
 * context the report loaders don't have).
 */
export function sortEntryClassesByShowClassOrder<T extends EntryClassWithShowClassOrder>(
  entryClasses: T[],
): T[] {
  return entryClasses.slice().sort((a, b) => compareShowClassRunningOrder(a.showClass, b.showClass));
}

/** The running-order columns {@link compareShowClassRunningOrder} reads. */
export type ShowClassRunningOrder = {
  sortOrder?: number | null;
  classNumber?: number | null;
  id: string;
} | null | undefined;

/**
 * THE show's class running order — `show_classes.sortOrder`, then
 * `classNumber`, then id as a final stable tiebreak (a missing class sorts
 * last). Every output that lists a show's classes in schedule order sorts
 * with this: a dog's own classes ({@link sortEntryClassesByShowClassOrder})
 * and the SV results sheet (Shirley, GSDL BRG, 24 Sept 2026: "ordered in
 * placing order" — class by class in schedule order).
 */
export function compareShowClassRunningOrder(a: ShowClassRunningOrder, b: ShowClassRunningOrder): number {
  const aSort = a?.sortOrder ?? Number.MAX_SAFE_INTEGER;
  const bSort = b?.sortOrder ?? Number.MAX_SAFE_INTEGER;
  if (aSort !== bSort) return aSort - bSort;
  const aNum = a?.classNumber ?? Number.MAX_SAFE_INTEGER;
  const bNum = b?.classNumber ?? Number.MAX_SAFE_INTEGER;
  if (aNum !== bNum) return aNum - bNum;
  return (a?.id ?? '').localeCompare(b?.id ?? '');
}
