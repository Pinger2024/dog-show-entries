/**
 * Reads the CLASSIFICATION out of a printed show schedule: which breeds, which
 * classes each one has, and the group, stakes and handling classes (Mandy
 * 8462, 8 Dec 2026: "upload a previous schedule with classifications and we
 * can mirror"). Judges, dates, times and fees are read past, never kept.
 *
 * Layouts it knows, from real 2026 schedules:
 *   Higham      BREED <tab> Judge …          /  43 VD 44 MPD 45 PD 46 OD/B
 *   Fosse Data  BREED <tab> 125. Puppy <tab> 127. Post Graduate
 *   MBJ         57. <tab> Dachshund (Smooth Haired) <tab> Graduate
 *
 * The schedule checks itself: class numbers run 1..N and N is on the cover
 * ("Schedule of 373 Class"). A number we did not read is reported, a heading
 * we do not know is kept as `unknown` for the secretary to settle, and a class
 * Remi cannot set up goes in `notCopied`. Nothing is dropped quietly.
 *
 * Pure (no db imports).
 */
import { BREED_GROUPS } from '../breed-groups';
import { VARIETY_LEVELS, varietyClassName, type VarietyKind, type VarietyLevel } from '../variety-class';
import { breedMatcher, type ImportBreed } from './match-breed';

export type ClassSex = 'dog' | 'bitch' | null;

export interface ReadClass {
  number: number;
  /** A class definition name: "Post Graduate", "AVNSC Puppy", "JHA Handling (6-11)". */
  name: string;
  sex: ClassSex;
}

export type ReadBlock =
  | { kind: 'breed'; breedId: string; cc: boolean; classes: ReadClass[] }
  | { kind: 'group'; groupName: string; classes: ReadClass[] }
  | { kind: 'show'; classes: ReadClass[] }
  | { kind: 'unknown'; heading: string; cc: boolean; classes: ReadClass[] };

export interface ReadSchedule {
  blocks: ReadBlock[];
  /** Classes the schedule has that Remi has no class for, as printed. */
  notCopied: { number: number; text: string }[];
  /** Class numbers that should be there but were not found. */
  missing: number[];
  /** "Schedule of N Class" from the cover, when printed. */
  statedTotal: number | null;
  /** The highest class number read. */
  highest: number;
}

const LEVEL_BY_CODE: Record<string, VarietyLevel> = {
  SB: 'Special Beginners',
  SpB: 'Special Beginners',
  MP: 'Minor Puppy',
  P: 'Puppy',
  J: 'Junior',
  Y: 'Yearling',
  M: 'Maiden',
  N: 'Novice',
  UG: 'Undergraduate',
  G: 'Graduate',
  PG: 'Post Graduate',
  MdL: 'Mid Limit',
  MidL: 'Mid Limit',
  ML: 'Mid Limit',
  L: 'Limit',
  O: 'Open',
  V: 'Veteran',
  GC: 'Good Citizen Dog Scheme',
};

const LEVEL_WORDS = [...VARIETY_LEVELS].sort((a, b) => b.length - a.length);
const LEVEL_PATTERN = LEVEL_WORDS.map((l) => l.replace(/ /g, '\\s?')).join('|');
const levelFrom = (text: string): VarietyLevel | null => {
  const key = text.toLowerCase().replace(/\s/g, '');
  return LEVEL_WORDS.find((l) => l.toLowerCase().replace(/\s/g, '') === key) ?? null;
};

const CODED = /(?<![\d£.:/-])(\d{1,4})\.?\s?([A-Z][A-Za-z]{0,6}?)\s?(D\/B|D|B)(?![A-Za-z/])/g;
const NAMED = new RegExp(`(?<![\\d£.:/-])(\\d{1,4})\\.\\s?(${LEVEL_PATTERN})(?:\\s+(Dog or Bitch|D/B|Dog|Bitch))?(?=\\t|$)`, 'gi');
/** A club's own typing, no full stop: "1 Puppy Dog or Bitch". Only under a breed or group heading. */
const UNDOTTED = new RegExp(`(?<=^|\\t)(\\d{1,4}) (${LEVEL_PATTERN})(?:\\s+(Dog or Bitch|D/B|Dog|Bitch))?(?=\\t|$)`, 'gi');
/** MBJ: one class a row, the breed in the middle. */
const ROW = new RegExp(`^(\\d{1,4})\\.\\t(.+?)[\\t ](${LEVEL_PATTERN})(?: (Dog or Bitch|Dog|Bitch))?$`, 'i');
/** "884 AV Toy Open" / "885 6-11 years" / "Class S727 Any Variety Puppy Dog". */
const NUMBERED = /^(?:Class\s+)?[A-Z]?(\d{1,4})[.\t ]+((?:\d{1,2}\s?[-–]\s?\d{1,2}\b|\D).*)$/;

const GROUP_HEADING = new RegExp(`^(?:.*[-–—:] ?)?(${BREED_GROUPS.join('|')}) GROUP\\b`, 'i');
const groupIn = (text: string) => BREED_GROUPS.find((g) => new RegExp(`\\b${g}\\b`, 'i').test(text)) ?? null;

/** A class number may run ahead of the last one by this much (a misprint or a class we could not read). */
const MAX_GAP = 15;

const sexFrom = (text: string | undefined): ClassSex => {
  const s = (text ?? '').toLowerCase();
  return s === 'd' || s === 'dog' ? 'dog' : s === 'b' || s === 'bitch' ? 'bitch' : null;
};

/** The heading cell of a line, without its judge, ring time and fee. */
function headingText(line: string): string {
  return line
    .split('\t')[0]!
    .replace(/\s*\b(Judges?\b|First Entry\b|£\d).*$/i, '')
    .replace(/\s*\(Ring .*$/i, '')
    .trim();
}

type Variety = { kind: VarietyKind; groupName: string | null };

/** "AV HOUND NOT SEPARATELY CLASSIFIED" / "A.V.N.S.C. HOUND" / "ANY VARIETY HOUND" / "AV VETERAN (HOUND)". */
function varietyHeading(text: string, currentGroup: string | null): Variety | null {
  const t = text.replace(/\./g, '').replace(/\s+/g, ' ').trim();
  if (!/^(AV|AVNSC|AVIBR|ANY VARIETY)\b/i.test(t)) return null;
  const groupName = groupIn(t) ?? currentGroup;
  if (/NSC\b|NOT SEPARATELY/i.test(t)) return { kind: 'nsc', groupName };
  if (/AVIBR|IMPORT/i.test(t)) return { kind: 'imported', groupName };
  if (/RARE BREED/i.test(t)) return { kind: 'rare', groupName };
  const rest = t
    .replace(/^(AV|ANY VARIETY)\b/i, '')
    .replace(new RegExp(`\\b(${BREED_GROUPS.join('|')}|GROUP|VETERAN|CLASSES|BREEDS)\\b`, 'gi'), '')
    .replace(/[()\s]/g, '');
  return rest === '' && groupIn(t) ? { kind: 'any', groupName } : null;
}

type Handling = 'YKC' | 'JHA' | null;

/** A numbered stakes or handling line → a class Remi has, or null. `groupName` when it is for one group's dogs. */
function showLevelClass(text: string, inStakes: boolean, handling: Handling): { name: string; groupName: string | null } | null {
  const t = text.replace(/\s+/g, ' ').trim();
  if (/\badult\b|\bAH\b/i.test(t)) return null;
  const ages = t.match(/(?:^|[^\d])(\d{1,2})\s?(?:-|–|to)\s?(\d{1,2})\b/);
  if (ages && (/handl|JHA|YKC/i.test(t) || /^\d/.test(t)) && !/stakes|groom|clip/i.test(t)) {
    const band = `${ages[1]}-${ages[2]}`;
    const body: Handling = /YKC|young kennel club/i.test(t) ? 'YKC' : /JHA|junior handling association/i.test(t) ? 'JHA' : /^\d/.test(t) ? handling : null;
    if (body === 'YKC') return ['6-11', '12-17', '18-24'].includes(band) ? { name: `YKC Handling (${band})`, groupName: null } : null;
    if (body === 'JHA') return ['6-11', '12-16', '17-24'].includes(band) ? { name: `JHA Handling (${band})`, groupName: null } : null;
    return !/^\d/.test(t) && ['6-11', '12-16'].includes(band) ? { name: `Junior Handler (${band})`, groupName: null } : null;
  }
  if (/breeders|champion|brace|team|YKC|young kennel|handl|native/i.test(t)) return null;
  // Open to one group's dogs = that group's Any Variety class. Open to two or
  // more groups is something Remi has no class for: the secretary adds those.
  const groups = BREED_GROUPS.filter((g) => new RegExp(`\\b${g}\\b`, 'i').test(t));
  if (groups.length > 1) return null;
  if (!inStakes && !/stakes?\b/i.test(t) && groups.length === 0) {
    // "AV Puppy Dog or Bitch" at a limited show: open to every breed. Anything
    // else in the name ("AV Dachshund Puppy") is a class Remi does not have.
    const plain = t.replace(/^(AV|A\.V\.?|any variety)\b/i, '').replace(/\b(dog or bitch|dog|bitch|d\/b)$/i, '').trim();
    const only = plain !== t ? levelFrom(plain) : null;
    return only ? { name: varietyClassName('any', only), groupName: null } : null;
  }
  const level = LEVEL_WORDS.find((l) => new RegExp(`\\b${l.replace(/ /g, '\\s').replace(/s( Scheme)?$/, 's?').replace('Good\\sCitizen\\sDog\\sScheme', 'Good\\sCitizen')}\\b`, 'i').test(t));
  if (!level) return null;
  return { name: varietyClassName(groups.length ? 'any' : 'stakes', level), groupName: groups[0] ?? null };
}

/** A numbered line that reads like a class: "3 AV Puppy Dog", never "3 Judging will start at 9.00am". */
const WRITTEN_CLASS = new RegExp(`^(?:AV|A\\.V\\.?|any variety)\\b.*\\b(${LEVEL_PATTERN})\\b`, 'i');

/** The class numbers a line prints, told from the class beside each one. */
function classNumbersOn(line: string): number[] {
  const coded = [...line.matchAll(CODED)].filter((m) => LEVEL_BY_CODE[m[2]!]).map((m) => Number(m[1]));
  if (coded.length > 0) return coded;
  const written = [...line.matchAll(NAMED), ...line.matchAll(UNDOTTED)].map((m) => Number(m[1]));
  const row = line.match(ROW);
  if (row) written.push(Number(row[1]));
  for (const cell of numberedCells(line)) if (WRITTEN_CLASS.test(cell.text)) written.push(cell.number);
  return written;
}

/**
 * The line the classes start on: class 1, with class 2 beside it or just below.
 * Everything before that is the front of the schedule, where a postcode ("HD1
 * 6ND" = class 6, Novice Dog), a ring list or the rules can look like classes
 * and use up their numbers. 0 when the classes do not start at 1.
 */
function firstClassLine(lines: readonly string[]): number {
  const found = lines.map(classNumbersOn);
  for (let i = 0; i < lines.length; i++) {
    if (found[i]!.includes(1) && found.slice(i, i + 8).some((numbers) => numbers.includes(2))) return i;
  }
  return 0;
}

/** "374 AV Puppy Dog 375 AV Puppy Bitch" → both. Only ever splits at the very next number. */
function numberedCells(line: string): { number: number; text: string }[] {
  const cells = line.split('\t');
  const joined = cells.length > 1 && /^\d{1,4}\.?$/.test(cells[0]!) ? [cells.join(' ')] : cells;
  return joined.flatMap((cell) => {
    const out: { number: number; text: string }[] = [];
    let rest = cell;
    for (;;) {
      const m = rest.match(NUMBERED);
      if (!m) return out;
      const number = Number(m[1]);
      const next = m[2]!.search(new RegExp(`\\s${number + 1}\\.?\\s(?=[A-Z]|\\d{1,2}\\s?[-–]\\s?\\d{1,2}\\b)`));
      out.push({ number, text: next < 0 ? m[2]! : m[2]!.slice(0, next) });
      if (next < 0) return out;
      rest = m[2]!.slice(next).trim();
    }
  });
}

export function readSchedule(lines: readonly string[], breeds: readonly ImportBreed[]): ReadSchedule {
  const matchBreed = breedMatcher(breeds);
  const blocks: ReadBlock[] = [];
  const notCopied: ReadSchedule['notCopied'] = [];
  const seen = new Set<number>();

  const stated = lines.join(' ').match(/\b(\d{1,2},?\d{3}|\d{2,3})\s+Class(?:es)?\s+(?:Un)?bench/i);
  const statedTotal = stated ? Number(stated[1]!.replace(',', '')) : null;

  let highest = 0;
  let group: string | null = null;
  let stakes = false;
  let handling: Handling = null;
  /** The line above, when it was not a class line: a long name can start there. */
  let above: string | null = null;
  let cc = false;
  let current: { heading: Heading; block: ReadBlock } | null = null;
  type Heading =
    | { kind: 'breed'; breed: ImportBreed }
    | { kind: 'variety'; variety: Variety }
    | { kind: 'unknown'; text: string };
  /** Headings since the last class, the latest of each sort. */
  let known: Heading | null = null;
  let unknown: Heading | null = null;

  const read = (text: string): Heading | null => {
    const breed = matchBreed(text);
    if (breed) return { kind: 'breed', breed };
    const variety = varietyHeading(text, group);
    return variety ? { kind: 'variety', variety } : null;
  };
  const sameHeading = (a: Heading, b: Heading) =>
    (a.kind === 'breed' && b.kind === 'breed' && a.breed.id === b.breed.id) ||
    (a.kind === 'variety' && b.kind === 'variety' && a.variety.kind === b.variety.kind && a.variety.groupName === b.variety.groupName) ||
    (a.kind === 'unknown' && b.kind === 'unknown' && a.text === b.text);

  const openBlock = (heading: Heading) => {
    if (current && sameHeading(current.heading, heading)) return current;
    let block: ReadBlock;
    if (heading.kind === 'breed') block = { kind: 'breed', breedId: heading.breed.id, cc, classes: [] };
    else if (heading.kind === 'variety' && heading.variety.groupName) {
      block = { kind: 'group', groupName: heading.variety.groupName, classes: [] };
    } else block = { kind: 'unknown', heading: heading.kind === 'unknown' ? heading.text : 'Any Variety', cc, classes: [] };
    blocks.push(block);
    current = { heading, block };
    return current;
  };
  /** False until the classes start: headings are still read, so the first breed has its name. */
  let started = false;
  const accept = (n: number) => started && n > 0 && !seen.has(n) && n > highest - 4 && n <= highest + MAX_GAP;
  const take = (n: number) => {
    seen.add(n);
    highest = Math.max(highest, n);
  };
  const addTo = (heading: Heading, number: number, level: VarietyLevel, sex: ClassSex) => {
    const { block } = openBlock(heading);
    const name = heading.kind === 'variety' && heading.variety.groupName ? varietyClassName(heading.variety.kind, level) : level;
    block.classes.push({ number, name, sex });
    take(number);
  };

  const start = firstClassLine(lines);
  for (let i = 0; i < lines.length; i++) {
    started ||= i >= start;
    const line = lines[i]!;
    const groupLine = line.match(GROUP_HEADING);
    if (groupLine && !/best .*group/i.test(line)) {
      group = groupIn(groupLine[1]!)!;
      stakes = false;
    }

    // MBJ rows: number, breed, class.
    const row = line.match(ROW);
    if (row && accept(Number(row[1]))) {
      const cell = row[2]!.trim();
      // A long breed name runs on to the next line: "Dachshund (Smooth" / "Haired)".
      const next = lines[i + 1] && !/^\d/.test(lines[i + 1]!) ? `${cell} ${lines[i + 1]!.split('\t')[0]}` : null;
      const heading = read(cell) ?? (next ? read(next) : null);
      if (heading || !/^AV|^any variety/i.test(cell)) {
        addTo(heading ?? { kind: 'unknown', text: cell }, Number(row[1]), levelFrom(row[3]!)!, sexFrom(row[4]));
        known = unknown = null;
        continue;
      }
    }

    const tokens: { at: number; number: number; level: VarietyLevel | null; sex: ClassSex; text: string }[] = [];
    for (const m of line.matchAll(CODED)) {
      tokens.push({ at: m.index, number: Number(m[1]), level: LEVEL_BY_CODE[m[2]!] ?? null, sex: sexFrom(m[3]), text: m[0] });
    }
    // A code we do not know only counts beside ones we do ("120 OD 121 SpRLCOD").
    const coded = tokens.filter((t) => t.level || (/[a-z]/.test(t.text) && t.number > highest) || tokens.some((o) => o !== t && o.level));
    tokens.length = 0;
    tokens.push(...coded);
    if (tokens.length === 0) {
      const dotted = [...line.matchAll(NAMED)];
      const underHeading = !stakes && (known ?? unknown ?? current) != null;
      for (const m of dotted.length > 0 || !underHeading ? dotted : line.matchAll(UNDOTTED)) {
        tokens.push({ at: m.index, number: Number(m[1]), level: levelFrom(m[2]!), sex: sexFrom(m[3]), text: m[0] });
      }
    }

    if (tokens.length > 0) {
      above = null;
      const before = headingText(line.slice(0, tokens[0]!.at));
      const inline = before && !/^judge/i.test(before) ? (read(before) ?? { kind: 'unknown' as const, text: before }) : null;
      const usable = tokens.filter((t) => accept(t.number));
      if (usable.length > 0) {
        const heading: Heading | null = inline ?? known ?? unknown ?? (current as { heading: Heading } | null)?.heading ?? null;
        if (heading) {
          for (const [j, t] of usable.entries()) {
            // Re-checked one by one: each class read moves `highest` on.
            if (!accept(t.number)) continue;
            // A mixed class is printed again at the start of the bitches' line,
            // sometimes with the wrong number ("124 SBD/B 114 PB 115 JB"): when
            // the class after it is the one that comes next, it is the repeat.
            if (t.number > highest + 1 && usable[j + 1]?.number === highest + 1) continue;
            if (t.level) addTo(heading, t.number, t.level, t.sex);
            else {
              openBlock(heading);
              take(t.number);
              const of = heading.kind === 'breed' ? heading.breed.name : heading.kind === 'unknown' ? heading.text : 'Any Variety';
              notCopied.push({ number: t.number, text: `${of}: ${t.text.replace(/^\d+\.?\s?/, '')}` });
            }
          }
          known = unknown = null;
          cc = false;
        }
      }
      continue;
    }

    // Stakes and handling: numbered lines with the class written out.
    let numbered = false;
    for (const cell of numberedCells(line)) {
      if ((highest === 0 && !WRITTEN_CLASS.test(cell.text)) || !accept(cell.number)) continue;
      const text = cell.text.replace(/\s*[-–—]?\s*Judge\b.*$/i, '').trim();
      const found = showLevelClass(text, stakes, handling);
      take(cell.number);
      numbered = true;
      if (found) {
        const sex: ClassSex = /dog or bitch|d\/b/i.test(text) ? null : /\bdog\b(?! scheme)/i.test(text) ? 'dog' : /\bbitch\b/i.test(text) ? 'bitch' : null;
        const last = blocks[blocks.length - 1];
        const block: ReadBlock = found.groupName
          ? { kind: 'group', groupName: found.groupName, classes: [] }
          : last?.kind === 'show' ? last : { kind: 'show', classes: [] };
        if (block !== last) blocks.push(block);
        block.classes.push({ number: cell.number, name: found.name, sex });
      } else notCopied.push({ number: cell.number, text });
    }
    if (numbered) {
      current = null;
      known = unknown = null;
      continue;
    }

    if (/challenge certificate/i.test(line)) {
      cc = true;
      continue;
    }
    if (/\bSTAKES\b/.test(line)) stakes = true;
    if (/stakes|groom|clip/i.test(line)) handling = null;
    else if (/handl/i.test(line)) handling = /YKC|young kennel club/i.test(line) ? 'YKC' : /JHA|junior handling association/i.test(line) ? 'JHA' : handling;

    const text = headingText(line);
    if (!text) continue;
    // A long name over two lines: "RETRIEVER (NOVA SCOTIA DUCK" / "TOLLING)",
    // "BELGIAN SHEPHERD DOG" / "(GROENENDAEL)".
    const whole: Heading | null = above && /^\(|\)$/.test(text) ? read(`${above} ${text}`) : null;
    const heading = whole ?? read(text);
    above = text;
    if (heading) {
      // "(THIS BREED WILL BE MEASURED)" under the CC line is still the same breed.
      if (!known || !sameHeading(known, heading)) cc = false;
      known = heading;
      unknown = null;
    } else if (!known && looksLikeHeading(text)) unknown = { kind: 'unknown', text };
  }

  for (const block of blocks) block.classes.sort((a, b) => a.number - b.number);
  const missing: number[] = [];
  const end = statedTotal && statedTotal >= highest && statedTotal - highest < 50 ? statedTotal : highest;
  for (let n = 1; n <= end; n++) if (!seen.has(n)) missing.push(n);
  return { blocks: blocks.filter((b) => b.classes.length > 0), notCopied, missing, statedTotal, highest };
}

/** Capitals, short, and not one of the notices printed between breeds. */
function looksLikeHeading(text: string): boolean {
  const letters = text.replace(/[^A-Za-z]/g, '');
  if (letters.length < 3 || text.length > 60) return false;
  if (/\b(GROUP|JUDGE|JUDGED|JUDGING|BEST|RING|DAY|SHOW|CLASSES|STAKES|CLASSIFICATION|CLASSIFIED|PRIZE|ENTRY|PLEASE|NOTE|SPONSOR)/i.test(text)) return false;
  return letters.replace(/[^A-Z]/g, '').length / letters.length > 0.8;
}
