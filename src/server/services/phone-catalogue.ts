/**
 * The catalogue to read on a phone: the same dogs, in the same order and with
 * the same names as the printed one (catalogue-snapshot.ts, catalogue-blocks.ts),
 * without anybody's home address. Who may have it: catalogue-access.ts.
 *
 * The dogs and the results are asked for apart: the dogs once, the results
 * every minute, over a showground's signal.
 */
import { eq } from 'drizzle-orm';
import type { Database } from '@/server/db';
import { catalogueEntriesWhere, shows } from '@/server/db/schema';
import { catalogueBlocks } from '@/components/catalogue/catalogue-blocks';
import type { CatalogueEntry } from '@/components/catalogue/catalogue-types';
import { compareClassesAsPrinted, displayEntryName, formatDobKC, formatOwnerKC, smartOwnerTitleCase, titleCase } from '@/components/catalogue/catalogue-utils';
import {
  buildClassLabelMap,
  CLASS_SECTION_SCREEN_TITLES,
  compareShowClassRunningOrder,
  sectionClasses,
  svClassHeading,
  type SectionableClass,
  type ShowClassRunningOrder,
} from '@/lib/class-labels';
import { isLiveEntry } from '@/lib/entry-counts';
import { judgeForClass } from '@/lib/judging/class-judge';
import { isShowOver } from '@/lib/public-dog-history';
import { buildCatalogueSnapshot, materializeCatalogueEntries } from './catalogue-snapshot';
import { publishedOutcomes } from './show-day';

export interface PhoneDog {
  /** The dog's own id (a handler's is the entry's). Never the number: a late
   *  entry can renumber the show while somebody has the catalogue open. */
  key: string;
  kind: 'dog' | 'handler';
  number: string | null;
  name: string;
  /** A junior handler's dog. */
  handling: string | null;
  sex: 'dog' | 'bitch' | null;
  born: string | null;
  sire: string | null;
  dam: string | null;
  breeder: string | null;
  owner: string | null;
}

export interface PhoneClass {
  id: string;
  title: string;
  /** Named here only when the section's classes have different judges. */
  judge: string | null;
  /** Keys into `dogs`, in catalogue order. */
  dogs: string[];
}

export interface PhoneSection {
  key: string;
  /** The group, at a show with groups. */
  band: string | null;
  title: string;
  judge: string | null;
  classes: PhoneClass[];
}

export interface PhoneCatalogue {
  /** Breed by breed, or one breed class by class. */
  byBreed: boolean;
  sections: PhoneSection[];
  dogs: PhoneDog[];
}

/** One dog, however many entries it is on. */
const keyOf = (e: { id: string; dogId: string | null; entryType: string }) => (e.entryType === 'junior_handler' ? e.id : (e.dogId ?? e.id));

/** How the snapshot's entries, which carry no ids, are matched to their dogs. */
const numberOf = (e: { entryType: string; catalogueNumber: string | null }) => `${e.entryType === 'junior_handler' ? 'handler' : 'dog'} ${e.catalogueNumber ?? ''}`;

/** Everybody at the show asks for the same thing, most of them at nine in the morning. */
const held = new Map<string, { until: number; answer: Promise<unknown> }>();
function oncePer<T>(ms: number, key: string, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  for (const [k, v] of held) if (v.until <= now) held.delete(k);
  const known = held.get(key);
  if (known) return known.answer as Promise<T>;
  const answer = load();
  held.set(key, { until: now + ms, answer });
  answer.catch(() => held.delete(key));
  return answer;
}
/** Tests change a show and ask again at once. */
export const forgetHeldCatalogues = () => held.clear();

function loadShow(db: Database, showId: string) {
  return db.query.shows.findFirst({
    where: eq(shows.id, showId),
    columns: { id: true, status: true, startDate: true, endDate: true, entryCloseDate: true, showScope: true, showRuleset: true, breedId: true },
    with: {
      judgeAssignments: { with: { judge: { columns: { id: true, name: true } }, ring: { columns: { number: true } } } },
      showClasses: { with: { classDefinition: { columns: { name: true, type: true } } } },
    },
  });
}

/** A one-breed show's classes as its printed catalogue runs them: dogs, then
 *  bitches; at a regional straight through by class number, handlers last. */
function printedSections<C extends SectionableClass & ShowClassRunningOrder & { id: string }>(showClasses: readonly C[], labels: ReadonlyMap<string, string>, isRegional: boolean) {
  const asPrinted = (c: C) => ({ classNumber: c.classNumber, sortOrder: c.sortOrder, classLabel: labels.get(c.id) });
  const byPrint = (a: C, b: C) => compareClassesAsPrinted(asPrinted(a), asPrinted(b)) || compareShowClassRunningOrder(a, b);
  const sections = sectionClasses([...showClasses].sort(byPrint), (c) => c).map((s) => ({ key: s.key as string, title: CLASS_SECTION_SCREEN_TITLES[s.key], classes: s.classes }));
  if (!isRegional) return sections;
  const handlers = sections.filter((s) => s.key === 'jh');
  const rest = sections.filter((s) => s.key !== 'jh').flatMap((s) => s.classes);
  return [{ key: 'classes', title: 'Classes', classes: rest.sort(byPrint) }, ...handlers];
}

function toPhoneDog(entry: CatalogueEntry, key: string): PhoneDog {
  const handler = entry.entryType === 'junior_handler';
  const owners = entry.owners.map((o) => ({ ...o, address: null }));
  return {
    key,
    kind: handler ? 'handler' : 'dog',
    number: entry.catalogueNumber,
    name: handler ? smartOwnerTitleCase(displayEntryName(entry)) : displayEntryName(entry),
    handling: handler ? entry.dogName : null,
    sex: entry.sex === 'dog' || entry.sex === 'bitch' ? entry.sex : null,
    born: handler ? null : formatDobKC(entry.dateOfBirth) || null,
    sire: handler ? null : (entry.sire ?? null),
    dam: handler ? null : (entry.dam ?? null),
    breeder: handler ? null : titleCase(entry.breeder) || null,
    // Never an address, withheld or not: nobody needs one ringside.
    owner: formatOwnerKC(owners, owners.length === 0 && entry.withholdFromPublication) || null,
  };
}

async function build(db: Database, showId: string) {
  const [snapshot, show] = await Promise.all([buildCatalogueSnapshot(db, showId), loadShow(db, showId)]);
  if (!show) throw new Error(`Show ${showId} not found`);
  const { showInfo, entries } = materializeCatalogueEntries(snapshot, 'standard');
  // After the snapshot, which numbers any entry that had none.
  const ids = await db.query.entries.findMany({
    where: catalogueEntriesWhere(showId),
    columns: { id: true, dogId: true, entryType: true, catalogueNumber: true },
  });
  const keys = new Map(ids.map((e) => [numberOf(e), keyOf(e)]));
  const dogKey = (e: CatalogueEntry) => keys.get(numberOf(e)) ?? numberOf(e);
  const byBreed = !!showInfo.allShowClasses?.some((c) => c.block);

  const labels = buildClassLabelMap(show.showClasses, show.showRuleset);
  const judgeOf = judgeForClass(show, show.judgeAssignments);
  const byId = new Map(show.showClasses.map((c) => [c.id, c]));
  const toClass = (id: string, inClass: readonly CatalogueEntry[]): PhoneClass => {
    const c = byId.get(id)!;
    const judge = judgeOf(c);
    return {
      id,
      title: svClassHeading({ classLabel: labels.get(id) || null, className: c.classDefinition.name, sex: c.sex, svCoatType: c.svCoatType }),
      judge: judge ? `${judge.name}${judge.ring != null ? `, Ring ${judge.ring}` : ''}` : null,
      dogs: [...new Set(inClass.map(dogKey))],
    };
  };
  const toSection = (key: string, band: string | null, title: string, classes: PhoneClass[]): PhoneSection => {
    const judges = new Set(classes.map((c) => c.judge));
    const [judge] = judges.size === 1 ? judges : [null];
    return { key, band, title, judge: judge ?? null, classes: judge ? classes.map((c) => ({ ...c, judge: null })) : classes };
  };

  const byNumber = (a: CatalogueEntry, b: CatalogueEntry) => (a.catalogueNumber ?? '').localeCompare(b.catalogueNumber ?? '', 'en', { numeric: true });
  const sections = byBreed
    ? catalogueBlocks(showInfo, entries)
        .filter((b) => b.classes.some((c) => c.entries.length))
        .map((b) =>
          toSection(b.key, b.heading ? b.band : null, b.heading ?? b.band, b.classes.flatMap((c) => (c.showClassId && byId.has(c.showClassId) ? [toClass(c.showClassId, c.entries)] : []))),
        )
    : printedSections(show.showClasses, labels, show.showRuleset === 'wusv').map((s) =>
        toSection(
          s.key,
          null,
          s.title,
          s.classes.map((c) => toClass(c.id, entries.filter((e) => e.classes.some((ec) => ec.showClassId === c.id)).sort(byNumber))),
        ),
      );
  const nfc = entries.filter((e) => e.isNfc).sort(byNumber);
  if (nfc.length) {
    const title = 'Not for competition';
    sections.push({ key: 'nfc', band: null, title, judge: null, classes: [{ id: 'nfc', title, judge: null, dogs: [...new Set(nfc.map(dogKey))] }] });
  }

  const dogs = new Map<string, PhoneDog>();
  const enteredBy = new Map<string, Set<string>>();
  for (const e of [...entries].sort(byNumber)) {
    const dog = toPhoneDog(e, dogKey(e));
    if (!dogs.has(dog.key)) dogs.set(dog.key, dog);
    if (e.exhibitorId) enteredBy.set(e.exhibitorId, (enteredBy.get(e.exhibitorId) ?? new Set()).add(dog.key));
  }
  return { catalogue: { byBreed, sections, dogs: [...dogs.values()] } satisfies PhoneCatalogue, enteredBy };
}

/** The whole catalogue, and which of its dogs are this person's. */
export async function getPhoneCatalogue(db: Database, showId: string, userId: string): Promise<PhoneCatalogue & { mine: string[] }> {
  const { catalogue, enteredBy } = await oncePer(60_000, `catalogue ${showId}`, () => build(db, showId));
  return { ...catalogue, mine: [...(enteredBy.get(userId) ?? [])] };
}

export type PhoneResult = { result: string; placement: number | null; specialAward: string | null };

/** The published results: class id, then dog. A class with none out isn't there. */
export function getPhoneCatalogueResults(db: Database, showId: string): Promise<Record<string, Record<string, PhoneResult>>> {
  return oncePer(20_000, `results ${showId}`, async () => {
    const show = await db.query.shows.findFirst({
      where: eq(shows.id, showId),
      columns: { status: true, startDate: true, endDate: true, showRuleset: true, resultsPublishedAt: true },
      with: {
        showClasses: {
          columns: { id: true },
          with: {
            entryClasses: {
              columns: { id: true, absent: true },
              with: {
                result: true,
                entry: { columns: { id: true, dogId: true, status: true, deletedAt: true, entryType: true } },
              },
            },
          },
        },
      },
    });
    const out: Record<string, Record<string, PhoneResult>> = {};
    for (const cls of show?.showClasses ?? []) {
      const live = cls.entryClasses.filter((ec) => isLiveEntry(ec.entry));
      const outcomes = publishedOutcomes(show!, live);
      // Nothing is said of a class, not even who was away, until its results are
      // out. One where nobody came has none: that is known once the show's are.
      const nobodyCame = live.length > 0 && live.every((ec) => ec.absent) && (show!.resultsPublishedAt != null || isShowOver(show!));
      if (!nobodyCame && ![...outcomes.values()].some((o) => o.published)) continue;
      out[cls.id] = Object.fromEntries(
        live.flatMap((ec) => {
          const o = outcomes.get(ec.id)!;
          return o.result && (o.published || o.outcome === 'absent')
            ? [[keyOf(ec.entry), { result: o.result, placement: o.placement, specialAward: o.specialAward }]]
            : [];
        }),
      );
    }
    return out;
  });
}
