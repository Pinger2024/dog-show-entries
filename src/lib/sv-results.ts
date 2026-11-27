/**
 * SV / WUSV graded RESULTS report — pure data-shaping logic.
 *
 * Produces the two regional-club deliverables from a show's results:
 *   1. `buildSvResultsReport` — the structured tree the PDF renders
 *      (Short Coat / Long Coats → class → graded rows + absentees, with a
 *      Best/Most-Promising + Junior Handling footer).
 *   2. `buildSvResultsXlsxRows` — the flat one-row-per-dog table the
 *      spreadsheet export writes.
 *
 * This module is DB- and React-free so the ordering, grading and absentee
 * numbering can be unit-tested in isolation. Both surfaces consume the same
 * per-class computation (`computeClassMembers`) so the PDF and the .xlsx can
 * never disagree about a dog's grade or placing.
 *
 * SV conventions baked in here (source: GSDL British Regional Group Spring
 * Show 2026 results sheet — see research/regional-reports/):
 *   - The results PDF runs OLDEST class first (Working → Minor Puppy),
 *     MALE before female — the reverse of the schedule/catalogue, which runs
 *     youngest-first, bitch-first. We key off the shared SV_AGE_ORDER and flip.
 *   - The results SPREADSHEET runs the other way: class by class in the
 *     show's own schedule order, each class in placing order, and its Class
 *     column reads age + coat + sex ("6-9 months SCB", "Adult LCB") — the
 *     League re-sorted our NE Regional sheet into exactly that before sending
 *     it to the SV and Win-sys (Shirley, GSDL BRG, 24 Sept 2026). Their own
 *     sample sheet only said "Minor Puppy" / "Adult", which we had copied.
 *   - Within a class, dogs are ranked WITHIN their grade and the count
 *     restarts per grade (V1, V2, then G1…) — `rankWithinGrades` in
 *     sv-grading.ts. Absentees stay in the list, shown as `Abs` with placing
 *     90, 91, 92… in ring-number order.
 *   - Grade tiers, best-of awards and the age bands all match the SV rulebook.
 */

import { formatSvMeasurement } from './sv-measurement';
import {
  SV_AGE_ORDER,
  svDisplayAge,
  svCoatCode,
  svCoatDisplayName,
  sexLetter,
  compareShowClassRunningOrder,
} from './class-labels';
import { rankWithinGrades, isPlacedWithoutSvGrade, formatSvGradeBare, isSvDisqualified } from './sv-grading';
import { comparePlacing } from './placements';
import { formatRegNumber } from '@/components/catalogue/catalogue-utils';
import { REGIONAL_BEST_AWARDS } from './best-awards';
import { awardNameToType } from './top-awards';
import { isJuniorHandlingRow, isPanelRow, isSpecialAwardsClassesRow, type JudgeAssignmentKind } from './judging/kinds';

export type SvCoat = 'stock' | 'long_stock';

// ── Input shapes (minimal, decoupled from Drizzle rows) ─────────────

export interface SvResultInput {
  svGrade: string | null;
  placement: number | null;
  placementStatus: string | null;
}

export interface SvEntryClassInput {
  showClassId: string;
  /** `entry_classes.absent` — authoritative PER CLASS (Mandy 2026-08-12).
   *  There is deliberately no entry-level absent flag on these inputs: the
   *  `entries.absent` roll-up is true only when EVERY class is absent, so a
   *  dog absent from her graded class but shown in a Special Award class
   *  would otherwise be graded and ranked here (register §4, 2026-09-11). */
  absent: boolean;
  result: SvResultInput | null;
}

/** One entry's standing in one show-class, with that class's absent flag. */
export interface SvClassMember {
  entry: SvEntryInput;
  result: SvResultInput | null;
  absent: boolean;
}

export interface SvOwnerInput {
  ownerName: string;
  ownerAddress: string | null;
  isPrimary: boolean;
  sortOrder: number;
}

export interface SvDogInput {
  registeredName: string;
  sex: 'dog' | 'bitch' | null;
  coatType: SvCoat | null;
  dateOfBirth: string | null;
  microchipNumber: string | null;
  registrationBody: string | null;
  registrationBodyOther: string | null;
  kcRegNumber: string | null;
  sireName: string | null;
  sireRegistrationBody: string | null;
  sireRegistrationNumber: string | null;
  damName: string | null;
  damRegistrationBody: string | null;
  damRegistrationNumber: string | null;
  breederName: string | null;
  breederCity: string | null;
  breederPostcode: string | null;
  breederCountry: string | null;
  owners: SvOwnerInput[];
}

export interface SvEntryInput {
  id: string;
  catalogueNumber: string | null;
  /** Height / chest depth in cm (Junior upwards) — lib/sv-measurement.ts.
   *  Postgres numeric arrives as a string. */
  svHeightCm?: number | string | null;
  svDepthCm?: number | string | null;
  entryType: 'standard' | 'junior_handler';
  dog: SvDogInput | null;
  juniorHandler: { handlerName: string; dateOfBirth: string } | null;
  entryClasses: SvEntryClassInput[];
}

export interface SvShowClassInput {
  id: string;
  sex: 'dog' | 'bitch' | null;
  svCoatType: SvCoat | null;
  classNumber: number | null;
  sortOrder: number | null;
  classDefinition: { type: string | null; name: string | null } | null;
}

export interface SvAchievementInput {
  type: string;
  dog: { registeredName: string } | null;
}

export interface SvJudgeRowInput {
  judge?: { id?: string | null; name?: string | null } | null;
  breed?: { name?: string | null } | null;
  sex?: string | null;
  /** What the row is (src/lib/judging/kinds.ts). */
  kind: JudgeAssignmentKind;
  subjectToRkcApproval?: boolean | null;
}

export interface SvResultsReportInput {
  showClasses: SvShowClassInput[];
  entries: SvEntryInput[];
  achievements: SvAchievementInput[];
  judges: SvJudgeRowInput[];
}

// ── Output shapes ───────────────────────────────────────────────────

export interface SvDogRow {
  /** Grade code for display — 'V' / 'SG' / 'G' / 'VP' …, 'Abs' for an
   *  absentee, 'Disqualified' for a DQ, or '' when no grade is recorded. */
  grade: string;
  /** Within-grade rank ('1', '2' …) or absentee marker ('90', '91' …). */
  placement: string;
  name: string;
  sire: string;
  dam: string;
  absent: boolean;
}

export interface SvResultsClass {
  /** e.g. "Working Male (2 years +)". */
  label: string;
  rows: SvDogRow[];
}

export interface SvResultsCoatSection {
  coat: SvCoat | null;
  /** "Short Coat" / "Long Coats", or null for a single-coat (un-split) show. */
  title: string | null;
  classes: SvResultsClass[];
}

export interface SvFooterAward {
  label: string;
  dogName: string;
}

export interface SvJhGroup {
  label: string;
  rows: { placement: string; handler: string }[];
}

export interface SvResultsReportData {
  entered: number;
  present: number;
  absent: number;
  absenteePct: number;
  judgeName: string | null;
  coatSections: SvResultsCoatSection[];
  awards: SvFooterAward[];
  jhJudgeName: string | null;
  jhGroups: SvJhGroup[];
}

// ── Constants ───────────────────────────────────────────────────────

/** SV age bands (months) — differ from RKC. Source: reference_sv_schedule. */
const AGE_RANGE: Record<string, string> = {
  'Baby Puppy': '4-6 months',
  'Minor Puppy': '6-9 months',
  Puppy: '9-12 months',
  Junior: '12-18 months',
  Yearling: '18-24 months',
  Adult: '2 years +',
  Working: '2 years +',
};

/** Coat-section ordering + headings for the PDF — Long Coats first, matching
 *  the 1a Long / 1b Short class convention the regional groups adopted
 *  2026-08-11 (Mandy: "flip the results page too so everything matches";
 *  previously Short-first, mirroring the League's old results sheet). */
const COAT_ORDER: { coat: SvCoat | null; title: string | null }[] = [
  { coat: 'long_stock', title: 'Long Coats' },
  { coat: 'stock', title: 'Short Coat' },
  { coat: null, title: null },
];

/**
 * SV's print labels for the footer's four regional Best Awards — "Male/
 * Female" rather than the recordable "Dog/Bitch" names. Kept as a label-only
 * override so the vocabulary itself has exactly one owner: `best-awards.ts`
 * `REGIONAL_BEST_AWARDS`. A name here with no entry keeps its recordable
 * name as the printed label.
 */
const REGIONAL_FOOTER_LABELS: Record<string, string> = {
  'Best Dog': 'Best Male',
  'Best Bitch': 'Best Female',
  'Most Promising Dog': 'Most Promising Male',
  'Most Promising Bitch': 'Most Promising Female',
};

/** The printed label for a regional Best Award ("Best Dog" prints "Best Male").
 *  ONE owner: the SV results footer and the Results Sheet both read it. */
export function regionalAwardLabel(name: string): string {
  return REGIONAL_FOOTER_LABELS[name] ?? name;
}

/**
 * Footer best-of awards in their printed order, mapped to achievement types.
 * Derived from `REGIONAL_BEST_AWARDS` (best-awards.ts) — the SAME list the
 * Sponsors page's Awards Picker offers a regional show — so the printed
 * footer and the recordable/pickable vocabulary can never drift apart again
 * (they were two literal lists of the same four awards until 21 Sept 2026).
 */
export const FOOTER_AWARDS: { type: string; label: string }[] = REGIONAL_BEST_AWARDS.map((name) => {
  const type = awardNameToType(name);
  if (!type) {
    throw new Error(
      `REGIONAL_BEST_AWARDS entry "${name}" has no recordable achievement type — check top-awards.ts NAME_TO_TYPE`,
    );
  }
  return { type, label: regionalAwardLabel(name) };
});

// ── Small helpers ───────────────────────────────────────────────────

/** SV uses "Male/Female" for the older classes and "Dog/Bitch" for puppies. */
export function svSexWord(age: string, sex: 'dog' | 'bitch'): string {
  const isPuppy = age === 'Puppy' || age === 'Minor Puppy' || age === 'Baby Puppy';
  if (sex === 'dog') return isPuppy ? 'Dog' : 'Male';
  return isPuppy ? 'Bitch' : 'Female';
}

/** "Working Male" / "Minor Puppy Bitch" — the class without its age band. */
export function svClassBaseLabel(age: string, sex: 'dog' | 'bitch' | null): string {
  return sex ? `${age} ${svSexWord(age, sex)}` : age;
}

/** "Working Male (2 years +)" / "Minor Puppy Bitch (6-9 months)". */
export function svClassLabel(age: string, sex: 'dog' | 'bitch' | null): string {
  const range = AGE_RANGE[age];
  const base = svClassBaseLabel(age, sex);
  return range ? `${base} (${range})` : base;
}

/**
 * The Class column of the SV results spreadsheet — age, coat and sex, written
 * the way the League writes it: "4-6 months LCB", "12-18 months SCD",
 * "Adult LCB", "Working SCD" (Shirley, GSDL BRG, 24 Sept 2026). The puppy to
 * yearling classes go by their age band; Adult and Working share "2 years +"
 * so they keep their names. Takes the stored class name, "SV " prefix or not.
 */
export function svResultsSheetClassName(
  className: string | null | undefined,
  coat: SvCoat | null | undefined,
  sex: 'dog' | 'bitch' | null | undefined,
): string {
  const age = svDisplayAge(className);
  const ageText = age === 'Adult' || age === 'Working' ? age : (AGE_RANGE[age] ?? age);
  const code = `${svCoatCode(coat)}${sexLetter(sex)}`;
  return code ? `${ageText} ${code}` : ageText;
}

/** "Anton x Bailey" — the pedigree line. Blank halves are tolerated. */
export function formatSireDam(sire: string | null, dam: string | null): { sire: string; dam: string } {
  return { sire: (sire ?? '').trim(), dam: (dam ?? '').trim() };
}

/** Ring numbers sort numerically when they're numeric, else lexically. */
export function ringSort(a: string | null, b: string | null): number {
  const an = parseInt(a ?? '', 10);
  const bn = parseInt(b ?? '', 10);
  if (!Number.isNaN(an) && !Number.isNaN(bn)) return an - bn;
  return (a ?? '').localeCompare(b ?? '');
}

// ── Per-class computation (shared by PDF + xlsx) ────────────────────

/** One dog's computed standing in a class, carrying both display strings
 *  and the source entry so the xlsx can read every pedigree field. */
export interface SvComputedRow {
  entry: SvEntryInput;
  showClass: SvShowClassInput;
  gradeCode: string | null; // lower-case enum value, null if ungraded
  gradeDisplay: string; // 'V' / 'SG' / 'Abs' / 'Disqualified' / ''
  placementDisplay: string; // '1' / '90' / ''
  placementNumber: number | null; // numeric placing for the xlsx
  absent: boolean;
}

/**
 * Rank every dog in one show-class. Present, placed dogs are grouped by grade
 * (best first) and numbered 1..n within each grade, in the steward's placing
 * order (`rankWithinGrades`); Disqualified, ungraded and unplaced dogs follow;
 * absentees come last, numbered 90, 91… in ring-number order. A dog with no
 * placing carries no rank and no grade here even if one was stored — the
 * steward's "Grade all as V" once landed on an unplaced dog and would have
 * sent it to the League as V3 (Mandy, 16 Nov 2026).
 */
export function computeClassMembers(
  showClass: SvShowClassInput,
  members: SvClassMember[],
): SvComputedRow[] {
  const present = members.filter((m) => !m.absent);
  const absent = members.filter((m) => m.absent);
  const out: SvComputedRow[] = [];

  // Present dogs, grade by grade — rankWithinGrades is the one SV ranking.
  const ranked = rankWithinGrades(
    present.map((m) => ({ m, svGrade: m.result?.svGrade ?? null, placement: m.result?.placement ?? null })),
  );
  for (const { item, grade, rank } of ranked) {
    out.push({
      entry: item.m.entry,
      showClass,
      gradeCode: grade,
      gradeDisplay: formatSvGradeBare(grade),
      placementDisplay: String(rank),
      placementNumber: rank,
      absent: false,
    });
  }
  const rankedMembers = new Set(ranked.map((r) => r.item.m));
  const ungraded = present
    .filter((m) => !rankedMembers.has(m))
    .sort((a, b) => comparePlacing(a.result?.placement, b.result?.placement));

  // Disqualified, ungraded-but-placed and unplaced dogs after the graded
  // block, in placing order.
  for (const m of ungraded) {
    if (isSvDisqualified(m.result)) {
      out.push({
        entry: m.entry,
        showClass,
        gradeCode: 'disqualified',
        gradeDisplay: formatSvGradeBare('disqualified'),
        placementDisplay: '',
        placementNumber: null,
        absent: false,
      });
    } else {
      const placement = m.result?.placement ?? null;
      out.push({
        entry: m.entry,
        showClass,
        gradeCode: null,
        gradeDisplay: '',
        placementDisplay: placement != null ? String(placement) : '',
        placementNumber: placement,
        absent: false,
      });
    }
  }

  // Absentees: kept in the list, numbered 90+ in ring-number order.
  absent.sort((a, b) => ringSort(a.entry.catalogueNumber, b.entry.catalogueNumber));
  absent.forEach((m, i) => {
    out.push({
      entry: m.entry,
      showClass,
      gradeCode: null,
      gradeDisplay: 'Abs',
      placementDisplay: String(90 + i),
      placementNumber: 90 + i,
      absent: true,
    });
  });

  return out;
}

// ── Class / coat ordering ───────────────────────────────────────────

function ageIndex(name: string | null | undefined): number {
  const idx = SV_AGE_ORDER.indexOf(svDisplayAge(name));
  return idx === -1 ? SV_AGE_ORDER.length : idx;
}

/** Map showClassId → its members ({entry, result}). A standard entry's
 *  entryClasses point at the SV age class it ran in. */
function membersByShowClass(
  entries: SvEntryInput[],
): Map<string, SvClassMember[]> {
  const map = new Map<string, SvClassMember[]>();
  for (const entry of entries) {
    if (entry.entryType !== 'standard') continue;
    for (const ec of entry.entryClasses) {
      const list = map.get(ec.showClassId) ?? [];
      list.push({ entry, result: ec.result, absent: ec.absent });
      map.set(ec.showClassId, list);
    }
  }
  return map;
}

/** One SV age class with every dog in it ranked by `computeClassMembers`. */
interface SvComputedClass {
  showClass: SvShowClassInput;
  rows: SvComputedRow[];
}

/**
 * Every SV age class that has at least one dog, ranked, in the show's own
 * class running order (`compareShowClassRunningOrder`). The one place the
 * results code works out each class — the PDF, the spreadsheet and the
 * ungraded-placings warning all read from it.
 */
function computeSvAgeClasses(input: SvResultsReportInput): SvComputedClass[] {
  const memberMap = membersByShowClass(input.entries);
  return input.showClasses
    .filter((c) => c.classDefinition?.type === 'sv_age')
    .sort(compareShowClassRunningOrder)
    .flatMap((showClass) => {
      const members = memberMap.get(showClass.id) ?? [];
      return members.length > 0 ? [{ showClass, rows: computeClassMembers(showClass, members) }] : [];
    });
}

export function judgeNames(judges: SvJudgeRowInput[]): { breed: string[]; jh: string[] } {
  const breed = new Map<string, string>();
  const jh = new Map<string, string>();
  for (const ja of judges) {
    const id = ja.judge?.id;
    const name = ja.judge?.name;
    if (!id || !name) continue;
    if (isSpecialAwardsClassesRow(ja)) continue;
    if (isPanelRow(ja)) continue; // panel/group judges handled elsewhere
    const isJh = isJuniorHandlingRow(ja);
    if (isJh) jh.set(id, name);
    else breed.set(id, name);
  }
  return { breed: [...breed.values()], jh: [...jh.values()] };
}

// ── Public builders ─────────────────────────────────────────────────

/** Build the structured tree the PDF renders. */
export function buildSvResultsReport(input: SvResultsReportInput): SvResultsReportData {
  const { showClasses, entries, achievements, judges } = input;
  const memberMap = membersByShowClass(entries);

  const svAgeClasses = showClasses.filter((c) => c.classDefinition?.type === 'sv_age');
  const computedClasses = computeSvAgeClasses(input);

  // Coat sections in fixed order; within each, oldest class first then
  // male-before-female. Only classes with at least one dog appear.
  const coatSections: SvResultsCoatSection[] = [];
  for (const { coat, title } of COAT_ORDER) {
    const classesForCoat = computedClasses
      .filter(({ showClass: c }) => (c.svCoatType ?? null) === coat)
      .sort(({ showClass: a }, { showClass: b }) => {
        const ai = ageIndex(a.classDefinition?.name);
        const bi = ageIndex(b.classDefinition?.name);
        if (ai !== bi) return bi - ai; // OLDEST first (reverse age order)
        // Male (dog) before Female (bitch).
        if (a.sex !== b.sex) return a.sex === 'dog' ? -1 : 1;
        return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      });

    const classes: SvResultsClass[] = [];
    for (const { showClass: sc, rows: computed } of classesForCoat) {
      const age = svDisplayAge(sc.classDefinition?.name);
      classes.push({
        label: svClassLabel(age, sc.sex),
        rows: computed.map((r) => {
          const { sire, dam } = formatSireDam(r.entry.dog?.sireName ?? null, r.entry.dog?.damName ?? null);
          return {
            grade: r.gradeDisplay,
            placement: r.placementDisplay,
            name: r.entry.dog?.registeredName ?? '',
            sire,
            dam,
            absent: r.absent,
          };
        }),
      });
    }

    if (classes.length > 0) coatSections.push({ coat, title, classes });
  }

  // Header counts — over the standard (non-JH) entries that ran an SV class.
  // Absent = absent from every SV age class it ran in (SV is one class per
  // dog, so in practice: absent from its graded class). A Special Award
  // class the dog WAS shown in does not make it present here.
  const svAgeClassIds = new Set(svAgeClasses.map((c) => c.id));
  const standardEntries = entries.filter(
    (e) => e.entryType === 'standard' && e.entryClasses.some((ec) => svAgeClassIds.has(ec.showClassId)),
  );
  const entered = standardEntries.length;
  const absent = standardEntries.filter((e) =>
    e.entryClasses.filter((ec) => svAgeClassIds.has(ec.showClassId)).every((ec) => ec.absent),
  ).length;
  const present = entered - absent;
  const absenteePct = entered > 0 ? Math.round((absent / entered) * 100) : 0;

  // Footer awards from the canonical achievements store.
  const awards: SvFooterAward[] = [];
  for (const fa of FOOTER_AWARDS) {
    const ach = achievements.find((a) => a.type === fa.type && a.dog?.registeredName);
    if (ach?.dog?.registeredName) awards.push({ label: fa.label, dogName: ach.dog.registeredName });
  }

  // Junior Handling groups (each JH class is an age group with its own list).
  const jhClasses = showClasses
    .filter((c) => c.classDefinition?.type === 'junior_handler')
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const jhGroups: SvJhGroup[] = [];
  for (const jc of jhClasses) {
    const members = memberMap.get(jc.id) ?? entries
      .filter((e) => e.entryType === 'junior_handler' && e.entryClasses.some((ec) => ec.showClassId === jc.id))
      .map((e): SvClassMember => {
        const ec = e.entryClasses.find((x) => x.showClassId === jc.id);
        return { entry: e, result: ec?.result ?? null, absent: ec?.absent ?? false };
      });
    const placed = members
      .filter((m) => !m.absent && m.result?.placement != null)
      .sort((a, b) => comparePlacing(a.result?.placement, b.result?.placement));
    if (placed.length === 0) continue;
    jhGroups.push({
      label: svDisplayAge(jc.classDefinition?.name) || 'Junior Handling',
      rows: placed.map((m) => ({
        placement: String(m.result?.placement ?? ''),
        handler: m.entry.juniorHandler?.handlerName ?? '',
      })),
    });
  }

  const names = judgeNames(judges);
  return {
    entered,
    present,
    absent,
    absenteePct,
    judgeName: names.breed.length > 0 ? names.breed.join(' & ') : null,
    coatSections,
    awards,
    jhJudgeName: names.jh.length > 0 ? names.jh.join(' & ') : null,
    jhGroups,
  };
}

// ── XLSX flat rows ──────────────────────────────────────────────────

/** Column order matches the GSDL "Results for SV" spreadsheet exactly. */
export const SV_XLSX_COLUMNS = [
  'Venue',
  'Date',
  'Class',
  'Judge',
  'Ring Number',
  "Dog's Name",
  'Additional Affix',
  'Affix',
  'Registration Body',
  'Registration Number',
  'Date Birth',
  'Micro-chip Number',
  'Registered Name of Sire',
  "Sire's Additional Affix",
  'Affix2',
  "Sire's Registration Body",
  "Sire's Registration Number",
  'Registered Name of Dam',
  "Dam's Additional Affix",
  "Dam's Affix",
  "Dam's Registration Body",
  "Dam's Registration Number",
  "Breeder's First Name",
  "Breeder's Surname",
  "Breeder's City and Postcode",
  "Breeder's Country",
  "Owner's First Name",
  "Owner's Surname",
  "Owner's City and Postcode",
  "Owner's Country",
  'Grading',
  'Placing',
  'Height',
  'Depth',
] as const;

export interface SvXlsxRow {
  venue: string;
  date: string;
  className: string;
  judge: string;
  ringNumber: string;
  dogName: string;
  dogAdditionalAffix: string;
  dogAffix: string;
  registrationBody: string;
  registrationNumber: string;
  dateOfBirth: string;
  microchip: string;
  sireName: string;
  sireAdditionalAffix: string;
  sireAffix: string;
  sireRegistrationBody: string;
  sireRegistrationNumber: string;
  damName: string;
  damAdditionalAffix: string;
  damAffix: string;
  damRegistrationBody: string;
  damRegistrationNumber: string;
  breederFirstName: string;
  breederSurname: string;
  breederCityPostcode: string;
  breederCountry: string;
  ownerFirstName: string;
  ownerSurname: string;
  ownerCityPostcode: string;
  ownerCountry: string;
  grading: string;
  placing: number | string;
  /** cm, "" when not measured — formatSvMeasurement. */
  height: string;
  depth: string;
}

/** Display form of a registration body enum value. */
function regBody(body: string | null, other?: string | null): string {
  if (!body) return '';
  if (body === 'other') return (other ?? '').trim() || 'Other';
  return body.toUpperCase();
}

/** Split a single stored name into first-names + surname on the last space —
 *  Remi stores names as one string; the SV sheet wants them split. A
 *  single-word name lands entirely in the first-name column. */
export function splitPersonName(full: string | null): { first: string; surname: string } {
  const name = (full ?? '').trim();
  if (!name) return { first: '', surname: '' };
  const lastSpace = name.lastIndexOf(' ');
  if (lastSpace === -1) return { first: name, surname: '' };
  return { first: name.slice(0, lastSpace).trim(), surname: name.slice(lastSpace + 1).trim() };
}

function joinCityPostcode(city: string | null, postcode: string | null): string {
  return [city, postcode].map((s) => (s ?? '').trim()).filter(Boolean).join(', ');
}

/** Connector words that begin a suffix affix ("vom Falkenhorst", "at Howlinwolf"). */
const AFFIX_CONNECTORS = new Set([
  'vom', 'von', 'aus', 'zu', 'zur', 'zum', 'auf', 'im', 'v.',
  'at', 'of', 'with', 'from', 'ex', 'avec',
]);

/**
 * Best-effort split of a registered name into given name + up to two affixes
 * for the SV "Results" sheet. Handles the two common patterns:
 *   "Stern vom Falkenhorst"       -> name "Stern", affix "vom Falkenhorst"
 *   "Mascani Milan at Howlinwolf" -> name "Milan", affix "Mascani",
 *                                    additionalAffix "at Howlinwolf"
 * A suffix affix starts at a connector word; any leading word(s) before the
 * given name are treated as a prefix (kennel) affix. Unusual names may need a
 * manual tweak in the sheet.
 */
export function splitAffix(full: string | null): { name: string; affix: string; additionalAffix: string } {
  const tokens = (full ?? '').trim().split(/\s+/).filter(Boolean);
  if (tokens.length <= 1) return { name: tokens[0] ?? '', affix: '', additionalAffix: '' };

  let suffix = '';
  let core = tokens;
  for (let i = 1; i < tokens.length; i++) {
    if (AFFIX_CONNECTORS.has(tokens[i].toLowerCase())) {
      suffix = tokens.slice(i).join(' ');
      core = tokens.slice(0, i);
      break;
    }
  }
  // UK convention (Mandy 2026-07-23): the kennel affix is the FIRST word;
  // everything after it (before any at/of/with clause) is the dog's name.
  const name = core.slice(1).join(' ') || core[0];
  const prefix = core.length > 1 ? core[0] : '';
  return prefix
    ? { name, affix: prefix, additionalAffix: suffix }
    : { name, affix: suffix, additionalAffix: '' };
}

/** UK city + postcode from a free-text address — drops the street, keeps just
 *  the town and postcode ("1 Birmingham Road, Solihull, B91 2AA" ->
 *  "Solihull, B91 2AA"). Best-effort; unusual addresses may need a tweak. */
const UK_POSTCODE = /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i;
function cityAndPostcode(address: string | null): string {
  const addr = (address ?? '').trim();
  if (!addr) return '';
  const parts = addr.split(',').map((p) => p.trim()).filter(Boolean);
  // Already just town + postcode (no street to drop), e.g. "Preston PR5 4DB".
  if (parts.length <= 1) return addr;
  const pcIdx = parts.findIndex((p) => UK_POSTCODE.test(p));
  if (pcIdx === -1) return parts[parts.length - 1];
  const postcode = (parts[pcIdx].match(UK_POSTCODE)?.[0] ?? parts[pcIdx]).toUpperCase();
  const city = pcIdx > 0 ? parts[pcIdx - 1] : '';
  return [city, postcode].filter(Boolean).join(', ');
}

function primaryOwner(owners: SvOwnerInput[]): SvOwnerInput | null {
  if (owners.length === 0) return null;
  return (
    owners.find((o) => o.isPrimary) ??
    [...owners].sort((a, b) => a.sortOrder - b.sortOrder)[0] ??
    null
  );
}

/**
 * Build the flat one-row-per-dog spreadsheet rows: class by class in the
 * show's own schedule order, each class in placing order (graded dogs by
 * grade, then ungraded, then absentees 90, 91…), with the Class column as
 * age + coat + sex. That is how the League re-sorted our NE Regional sheet
 * before sending it to the SV and Win-sys (Shirley, GSDL BRG, 24 Sept 2026);
 * it used to run in plain ring-number order, which scrambles the placings
 * inside a class.
 *
 * Height and Depth come from the steward's / secretary's measurements
 * (Junior upwards — lib/sv-measurement.ts), blank when not measured. Columns
 * Remi doesn't store granularly (affix splits) are left blank — the data Remi
 * holds always lands in the right column.
 */
export function buildSvResultsXlsxRows(
  input: SvResultsReportInput,
  context: { venue: string; date: string },
): SvXlsxRow[] {
  const judge = judgeNames(input.judges).breed.join(' & ');

  const rows: SvXlsxRow[] = [];
  for (const { showClass: sc, rows: computed } of computeSvAgeClasses(input)) {
    const className = svResultsSheetClassName(sc.classDefinition?.name, sc.svCoatType, sc.sex);
    for (const r of computed) {
      const dog = r.entry.dog;
      const owner = primaryOwner(dog?.owners ?? []);
      const ownerName = splitPersonName(owner?.ownerName ?? null);
      const breeder = splitPersonName(dog?.breederName ?? null);
      const dogNm = splitAffix(dog?.registeredName ?? null);
      const sireNm = splitAffix(dog?.sireName ?? null);
      const damNm = splitAffix(dog?.damName ?? null);
      rows.push({
        venue: context.venue,
        date: context.date,
        className,
        judge,
        ringNumber: r.entry.catalogueNumber ?? '',
        dogName: dogNm.name,
        dogAdditionalAffix: dogNm.additionalAffix,
        dogAffix: dogNm.affix,
        registrationBody: regBody(dog?.registrationBody ?? null, dog?.registrationBodyOther ?? null),
        registrationNumber: formatRegNumber(dog?.kcRegNumber),
        dateOfBirth: dog?.dateOfBirth ?? '',
        microchip: dog?.microchipNumber ?? '',
        sireName: sireNm.name,
        sireAdditionalAffix: sireNm.additionalAffix,
        sireAffix: sireNm.affix,
        sireRegistrationBody: regBody(dog?.sireRegistrationBody ?? null),
        sireRegistrationNumber: dog?.sireRegistrationNumber ?? '',
        damName: damNm.name,
        damAdditionalAffix: damNm.additionalAffix,
        damAffix: damNm.affix,
        damRegistrationBody: regBody(dog?.damRegistrationBody ?? null),
        damRegistrationNumber: dog?.damRegistrationNumber ?? '',
        breederFirstName: breeder.first,
        breederSurname: breeder.surname,
        breederCityPostcode: joinCityPostcode(dog?.breederCity ?? null, dog?.breederPostcode ?? null),
        breederCountry: dog?.breederCountry ?? '',
        ownerFirstName: ownerName.first,
        ownerSurname: ownerName.surname,
        ownerCityPostcode: cityAndPostcode(owner?.ownerAddress ?? null),
        ownerCountry: owner ? 'UK' : '',
        grading: r.gradeDisplay,
        placing: r.placementNumber ?? '',
        height: formatSvMeasurement(r.entry.svHeightCm),
        depth: formatSvMeasurement(r.entry.svDepthCm),
      });
    }
  }
  return rows;
}

/** A placed dog with no grade, for the secretary's warning. */
export interface SvGradeGap {
  catalogueNumber: string | null;
  dogName: string;
  /** e.g. "Minor Puppy Dog, Long Coat". */
  className: string;
}

/**
 * Every dog that was placed but has no grade, in class order — what the
 * secretary is warned about before sending the results to the League
 * (`isPlacedWithoutSvGrade` is the rule; NE Regional no. 11, 5 Sept 2026).
 * Absent dogs are never listed.
 */
export function findPlacedWithoutGrade(input: SvResultsReportInput): SvGradeGap[] {
  return computeSvAgeClasses(input).flatMap(({ showClass: sc, rows }) =>
    rows
      .filter((r) => !r.absent && isPlacedWithoutSvGrade({ placement: r.placementNumber, svGrade: r.gradeCode }))
      .map((r) => ({
        catalogueNumber: r.entry.catalogueNumber,
        dogName: r.entry.dog?.registeredName ?? '',
        className: [svClassBaseLabel(svDisplayAge(sc.classDefinition?.name), sc.sex), svCoatDisplayName(sc.svCoatType)]
          .filter(Boolean)
          .join(', '),
      })),
  );
}

/**
 * The secretary's warning for placed dogs with no grade, grouped by class —
 * "3 placed dogs have no grade — Minor Puppy Bitch, Long Coat: No. 25 …,
 * No. 66 …. Ask your steward to add the grades …". Undefined when there is
 * nothing to say. Shown on both SV rows of the documents page.
 */
export function svGradeGapsWarning(gaps: SvGradeGap[]): string | undefined {
  if (gaps.length === 0) return undefined;
  const byClass = new Map<string, string[]>();
  for (const g of gaps) {
    byClass.set(g.className, [...(byClass.get(g.className) ?? []), `No. ${g.catalogueNumber ?? '—'} ${g.dogName}`]);
  }
  const one = gaps.length === 1;
  const dogs = [...byClass].map(([cls, list]) => `${cls}: ${list.join(', ')}`).join('. ');
  return (
    `${one ? '1 placed dog has' : `${gaps.length} placed dogs have`} no grade — ${dogs}. ` +
    `Ask your steward to add ${one ? 'the grade' : 'the grades'} on the steward screen before you send these to the League.`
  );
}
