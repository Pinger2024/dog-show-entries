/**
 * `judgesForShow(show, rows, classes)` — THE roster of a show's judges: each
 * person once, with a line per role they hold (judge-assignment redesign,
 * slice 2). Read through adapters, one per kind of page:
 *
 *   - `toScheduleJudges`  the ScheduleJudge list the catalogue, the schedule
 *                         and the print pipeline render. Its output is part of
 *                         the catalogue snapshot hash (the identity of a stored
 *                         catalogue), so for a single-breed show it must stay
 *                         byte-identical to what lib/schedule-judges.ts built
 *                         before the kind existed — goldens hold it;
 *   - `toPanelJudges`     the BIS & Group panel (group and show-level roles);
 *   - `reportJudgeNames`  the breed and Junior Handling names on results
 *                         sheets and the SV results report.
 *
 * A role is read from the row's kind, never guessed from its shape: before,
 * three copies of this roll-up each decided "Junior Handling" from "no sex,
 * and the show has Junior Handling classes", and disagreed with each other.
 * Names come from `judgeDisplayName`, the only naming owner.
 *
 * Pure: no db imports.
 */
import { classNameWithGroup } from '../variety-class';
import type { ScheduleJudge, SchedulePanelJudge } from '@/components/schedule/shared/types';
import { judgeDisplayName } from './display-name';
import { KIND_META, isJudgeAssignmentKind, type JudgeAssignmentKind } from './kinds';

/** A judge-assignment row as the roster reads it (a subset of
 *  `db.query.judgeAssignments.findMany({ with: { judge, breed, … } })`). */
export interface RosterRow {
  id?: string;
  kind: JudgeAssignmentKind | string;
  judge?: {
    id?: string | null;
    name?: string | null;
    kennelClubAffix?: string | null;
  } | null;
  breed?: { id?: string | null; name?: string | null } | null;
  sex?: string | null;
  showClassId?: string | null;
  breedGroup?: { name?: string | null; sortOrder?: number | null } | null;
  /** Only a `custom` role is named by its judge_roles row. */
  judgeRole?: { name: string; shortLabel?: string | null; sortOrder?: number | null } | null;
  ring?: { number?: number | null } | null;
  subjectToRkcApproval?: boolean | null;
}

/** A class as the roster reads it: to name a `class` judge's class, and to
 *  know whether the show runs Junior Handling at all. */
export interface RosterClass {
  classGroup?: string | null;
  id: string;
  classDefinition?: { type?: string | null; name?: string | null } | null;
}

export interface RosterLine {
  assignmentId: string | null;
  judgeId: string;
  kind: JudgeAssignmentKind;
  breedId: string | null;
  breedName: string | null;
  sex: 'dog' | 'bitch' | null;
  showClassId: string | null;
  className: string | null;
  groupName: string | null;
  groupSortOrder: number | null;
  /** A custom role's own name, short label and sort order. */
  customRole: { name: string; shortLabel: string | null; sortOrder: number | null } | null;
  ringNumber: number | null;
  subjectToRkcApproval: boolean;
}

export interface RosterJudge {
  judgeId: string;
  name: string;
  affix: string | null;
  /** Any of the person's rows is subject to RKC approval. */
  subjectToRkcApproval: boolean;
  lines: RosterLine[];
}

export interface ShowRoster {
  /** Each person once, in the order of their first line. */
  judges: RosterJudge[];
  /** Every line, in roster order (the adapters' order rules start from it). */
  lines: RosterLine[];
  hasJuniorHandlerClasses: boolean;
}

const SEX_ORDER: Record<string, number> = { dog: 1, bitch: 2 };

/** The order every list starts from: role, then group, then breed A to Z, the
 *  dog judge before the bitch judge, then name. Decided here, not by the
 *  query: rows come back in whatever order they sit on disk, and any edit
 *  moves one, so names on a results sheet could swap round by themselves. */
function inRosterOrder(rows: Iterable<RosterRow>): RosterRow[] {
  const kindOrder = (r: RosterRow) =>
    !isJudgeAssignmentKind(r.kind) ? 0 : ((r.kind === 'custom' ? r.judgeRole?.sortOrder : null) ?? KIND_META[r.kind].sortOrder);
  const text = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').localeCompare(b ?? '');
  return [...rows].sort(
    (a, b) =>
      kindOrder(a) - kindOrder(b) ||
      (a.breedGroup?.sortOrder ?? 0) - (b.breedGroup?.sortOrder ?? 0) ||
      text(a.breed?.name, b.breed?.name) ||
      (SEX_ORDER[a.sex ?? ''] ?? 0) - (SEX_ORDER[b.sex ?? ''] ?? 0) ||
      text(a.judge?.name, b.judge?.name) ||
      text(a.id, b.id),
  );
}

/** The roster. A row with no named judge, or no known kind, is left out. */
export function judgesForShow(
  rows: Iterable<RosterRow>,
  classes: readonly RosterClass[],
): ShowRoster {
  const className = new Map(classes.map((c) => [c.id, classNameWithGroup(c)]));
  const judges = new Map<string, RosterJudge>();
  const lines: RosterLine[] = [];
  for (const row of inRosterOrder(rows)) {
    const judgeId = row.judge?.id;
    const name = row.judge?.name;
    if (!judgeId || !name || !isJudgeAssignmentKind(row.kind)) continue;
    const line: RosterLine = {
      assignmentId: row.id ?? null,
      judgeId,
      kind: row.kind,
      breedId: row.breed?.id ?? null,
      breedName: row.breed?.name ?? null,
      sex: row.sex === 'dog' || row.sex === 'bitch' ? row.sex : null,
      showClassId: row.showClassId ?? null,
      className: row.showClassId ? (className.get(row.showClassId) ?? null) : null,
      groupName: row.breedGroup?.name ?? null,
      groupSortOrder: row.breedGroup?.sortOrder ?? null,
      customRole: row.kind === 'custom' && row.judgeRole
        ? { name: row.judgeRole.name, shortLabel: row.judgeRole.shortLabel ?? null, sortOrder: row.judgeRole.sortOrder ?? null }
        : null,
      ringNumber: row.ring?.number ?? null,
      subjectToRkcApproval: row.subjectToRkcApproval === true,
    };
    lines.push(line);
    const person = judges.get(judgeId);
    if (person) {
      person.lines.push(line);
      if (line.subjectToRkcApproval) person.subjectToRkcApproval = true;
    } else {
      judges.set(judgeId, {
        judgeId,
        name,
        affix: row.judge?.kennelClubAffix ?? null,
        subjectToRkcApproval: line.subjectToRkcApproval,
        lines: [line],
      });
    }
  }
  return {
    judges: [...judges.values()],
    lines,
    hasJuniorHandlerClasses: classes.some((c) => c.classDefinition?.type === 'junior_handler'),
  };
}

const levelOf = (kind: JudgeAssignmentKind) => KIND_META[kind].level;

// ── toScheduleJudges ────────────────────────────────────────────────────────

const ROLE_JH = 'Junior Handling';
const ROLE_SAC = 'Special Awards Classes';
const ROLE_REFEREE = 'Referee';

/** The breed-level lines that make a person a breed (or Junior Handling)
 *  judge on the schedule: their breed and Junior Handling rows. A referee and
 *  a class judge get lines of their own (below). */
const isAggregatedKind = (kind: JudgeAssignmentKind) => kind === 'breed' || kind === 'junior_handling';

/**
 * The schedule/catalogue judge list. The rules, unchanged for single-breed
 * shows (Mandy 2026-06-14, 3 Nov 2026):
 *   - one entry per person for their breed judging, its role from the sexes
 *     they judge ("Dogs & Bitches", "Dogs", "Bitches"; none for a both-sexes
 *     row on its own), or "Junior Handling" when that is all they do;
 *   - breed judges first, then referees and class judges (multi-breed), then
 *     Special Awards Classes (one entry per row), then the Junior-Handling-only
 *     judges, then — at a show with Junior Handling classes — an extra
 *     "Junior Handling" entry for anyone who judges breed classes as well, so
 *     the Junior Handling block never prints "TBC". Alphabetical in each tier.
 */
export function toScheduleJudges(roster: ShowRoster): ScheduleJudge[] {
  type Agg = {
    name: string;
    affix: string | null;
    breeds: Set<string>;
    sexes: Set<string>;
    hasJh: boolean;
    hasBreed: boolean;
    subjectToRkcApproval: boolean;
  };
  const people = new Map(roster.judges.map((j) => [j.judgeId, j]));
  const entries = new Map<string, Agg>();
  const sacJudges: ScheduleJudge[] = [];
  const otherRoles: ScheduleJudge[] = [];
  for (const line of roster.lines) {
    const person = people.get(line.judgeId)!;
    if (line.kind === 'special_awards_classes') {
      sacJudges.push({
        name: person.name,
        affix: person.affix ?? null,
        breeds: [],
        sex: null,
        role: ROLE_SAC,
        displayLabel: `${ROLE_SAC} — ${judgeDisplayName({ ...person, subjectToRkcApproval: line.subjectToRkcApproval })}`,
      });
      continue;
    }
    if (levelOf(line.kind) !== 'breed') continue; // the panel: toPanelJudges
    if (line.kind === 'referee' || line.kind === 'class') {
      const role = line.kind === 'referee' ? ROLE_REFEREE : (line.className ?? KIND_META.class.label);
      otherRoles.push({
        name: person.name,
        affix: person.affix,
        breeds: line.breedName ? [line.breedName] : [],
        sex: null,
        role,
        displayLabel: `${role} — ${judgeDisplayName({ ...person, subjectToRkcApproval: line.subjectToRkcApproval })}`,
      });
      continue;
    }
    if (!isAggregatedKind(line.kind)) continue;
    const agg = entries.get(line.judgeId) ?? {
      name: person.name,
      affix: person.affix,
      breeds: new Set<string>(),
      sexes: new Set<string>(),
      hasJh: false,
      hasBreed: false,
      subjectToRkcApproval: false,
    };
    entries.set(line.judgeId, agg);
    if (line.breedName) agg.breeds.add(line.breedName);
    if (line.sex) agg.sexes.add(line.sex);
    if (line.kind === 'junior_handling') agg.hasJh = true;
    else agg.hasBreed = true;
    if (line.subjectToRkcApproval) agg.subjectToRkcApproval = true;
  }

  const breedJudges: ScheduleJudge[] = [];
  const jhJudges: ScheduleJudge[] = [];
  for (const j of entries.values()) {
    const jhOnly = j.hasJh && !j.hasBreed;
    const role = jhOnly
      ? ROLE_JH
      : j.sexes.has('dog') && j.sexes.has('bitch')
        ? 'Dogs & Bitches'
        : j.sexes.has('dog')
          ? 'Dogs'
          : j.sexes.has('bitch')
            ? 'Bitches'
            : null;
    const namePart = judgeDisplayName(j);
    const judge: ScheduleJudge = {
      name: j.name,
      affix: j.affix,
      breeds: Array.from(j.breeds),
      sex: j.sexes.size === 1 ? (Array.from(j.sexes)[0] as 'dog' | 'bitch') : null,
      role: role ?? undefined,
      displayLabel: role ? `${role} — ${namePart}` : namePart,
    };
    (jhOnly ? jhJudges : breedJudges).push(judge);
  }

  const byName = (a: ScheduleJudge, b: ScheduleJudge) => a.name.localeCompare(b.name);
  const judges: ScheduleJudge[] = [...breedJudges.sort(byName), ...otherRoles.sort(byName), ...sacJudges];
  judges.push(...jhJudges.sort(byName));

  if (roster.hasJuniorHandlerClasses) {
    const alreadyJh = new Set(judges.filter((j) => j.role === ROLE_JH).map((j) => j.name));
    for (const j of entries.values()) {
      if (!j.hasJh || alreadyJh.has(j.name)) continue;
      judges.push({
        name: j.name,
        affix: j.affix,
        breeds: [],
        sex: null,
        role: ROLE_JH,
        displayLabel: `${ROLE_JH} — ${judgeDisplayName(j)}`,
      });
    }
  }
  return judges;
}

// ── A show of more than one breed ───────────────────────────────────────────

/** "The judge" of each breed is its breed judge, by kind — never a Junior
 *  Handling, Special Awards or referee row that happens to name the breed. At
 *  a show of more than one breed it can be one for dogs and one for bitches. */
export function breedJudgeNames(
  roster: ShowRoster,
  multiBreed: boolean,
  nameOf: (judge: RosterJudge) => string = (judge) => judge.name,
): Record<string, string> {
  const names = new Map(roster.judges.map((j) => [j.judgeId, nameOf(j)]));
  const out: Record<string, string> = {};
  for (const line of roster.lines) {
    if (line.kind !== 'breed' || !line.breedName) continue;
    const name = names.get(line.judgeId)!;
    const already = out[line.breedName];
    out[line.breedName] = multiBreed && already && already !== name ? `${already} & ${name}` : name;
  }
  return out;
}

/** The list of judges when there is more than one breed: each person once, by
 *  name, with the breeds they judge. It used to say only "Dogs" for somebody
 *  judging the dogs of one breed in a hundred. The schedule has a page of its
 *  own for the group and Best in Show judges; the show's web page has not, so it
 *  asks for `panel`, and for a long run of breeds to be counted (`mostBreeds`). */
export function judgesWithTheirBreeds(
  roster: ShowRoster,
  breedsInShow: number,
  { panel = false, mostBreeds = Infinity }: { panel?: boolean; mostBreeds?: number } = {},
): ScheduleJudge[] {
  const SEX = { dog: 'Dogs', bitch: 'Bitches' } as const;
  return roster.judges
    .flatMap((judge): ScheduleJudge[] => {
      const breeds = new Map<string, Set<'dog' | 'bitch' | 'both'>>();
      const others = new Set<string>();
      const classes = new Set<string>();
      for (const line of judge.lines) {
        if (levelOf(line.kind) !== 'breed') {
          // The panel's own list: toPanelJudges.
          if (panel) others.add([line.groupName, line.customRole?.name ?? KIND_META[line.kind].label].filter(Boolean).join(' '));
          continue;
        }
        if (line.kind === 'breed') {
          const name = line.breedName ?? '';
          breeds.set(name, (breeds.get(name) ?? new Set()).add(line.sex ?? 'both'));
        } else if (line.kind === 'class') classes.add(line.className ?? KIND_META.class.label);
        else others.add([line.breedName, line.kind === 'referee' ? ROLE_REFEREE : KIND_META[line.kind].label].filter(Boolean).join(' '));
      }
      // The class list names the judge beside each class: a long run of them is only counted here.
      for (const name of classes.size > 3 ? [`${classes.size} variety classes`] : classes) others.add(name);
      if (breeds.size === 0 && others.size === 0) return [];
      const sexOf = (sexes: Set<string>) => (sexes.has('both') || sexes.size === 2 ? null : sexes.has('dog') ? SEX.dog : SEX.bitch);
      const sexes = new Set([...breeds.values()].map(sexOf));
      // One person across the whole show: one line, not a list of every breed.
      const everyBreed = breeds.has('') || (breedsInShow > 1 && breeds.size === breedsInShow);
      const judged = everyBreed && sexes.size === 1
        ? [[...sexes][0] ? `${[...sexes][0]} of every breed` : 'Every breed']
        : breeds.size > mostBreeds
          ? [`${breeds.size} breeds`]
          : [...breeds].filter(([name]) => name).map(([name, of]) => (sexOf(of) ? `${name} (${sexOf(of)})` : name));
      return [{
        name: judge.name,
        affix: judge.affix,
        breeds: [...breeds.keys()].filter(Boolean),
        sex: null,
        role: [...judged, ...others].join(', '),
        displayLabel: judgeDisplayName(judge),
      }];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ── toPanelJudges ───────────────────────────────────────────────────────────

/** The BIS & Group panel: every group, show-level and custom role. Labels,
 *  short labels and order come from KIND_META; a custom role from its own
 *  judge_roles row. */
export function toPanelJudges(roster: ShowRoster): SchedulePanelJudge[] {
  const people = new Map(roster.judges.map((j) => [j.judgeId, j]));
  const out: SchedulePanelJudge[] = [];
  for (const line of roster.lines) {
    const level = levelOf(line.kind);
    if (level === 'breed') continue;
    const meta = KIND_META[line.kind];
    if (line.kind === 'custom' && !line.customRole) continue;
    const person = people.get(line.judgeId)!;
    out.push({
      displayLabel: judgeDisplayName({ ...person, subjectToRkcApproval: line.subjectToRkcApproval }),
      roleName: line.customRole?.name ?? meta.stockRoleName ?? meta.label,
      roleShortLabel: line.customRole ? line.customRole.shortLabel : meta.shortLabel,
      roleSortOrder: line.customRole?.sortOrder ?? meta.sortOrder,
      isGroupLevel: level === 'group' || (level === 'custom' && line.groupName !== null),
      groupName: line.groupName,
      groupSortOrder: line.groupSortOrder,
    });
  }
  return out;
}

// ── reportJudgeNames ────────────────────────────────────────────────────────

/** The names on a results sheet: who judged the dogs (breed, referee and
 *  class judges) and who judged Junior Handling — each person once, in the
 *  order their first such row comes. Special Awards and panel roles are
 *  reported elsewhere. */
export function reportJudgeNames(roster: ShowRoster): { breed: string[]; jh: string[] } {
  const breed = new Map<string, string>();
  const jh = new Map<string, string>();
  const people = new Map(roster.judges.map((j) => [j.judgeId, j]));
  for (const line of roster.lines) {
    if (line.kind === 'special_awards_classes' || levelOf(line.kind) !== 'breed') continue;
    const name = people.get(line.judgeId)!.name;
    if (line.kind === 'junior_handling') jh.set(line.judgeId, name);
    else breed.set(line.judgeId, name);
  }
  return { breed: [...breed.values()], jh: [...jh.values()] };
}
