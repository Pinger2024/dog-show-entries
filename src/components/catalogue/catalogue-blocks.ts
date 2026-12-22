/**
 * How the catalogue of a show with more than one breed is laid out. ONE owner:
 * every format (standard, by class, stewards', marked) asks here, so they agree.
 *
 * - Groups, breeds and classes in the show's own order (lib/class-order.ts), the
 *   one the schedule prints and the classes are numbered in. Each format used to
 *   sort breeds by name and groups by RKC order, or give no breed at all.
 * - A dog is printed in full once, at its first class, and by number after that.
 * - A class with no breed (variety, stakes, handling) has a heading of its own.
 *   They were listed under each breed that had a dog in them.
 */
import type { CatalogueEntry, CatalogueShowInfo, ShowClassInfo } from './catalogue-types';
import { sortEntries } from './catalogue-utils';

export interface BlockClass<E> {
  key: string;
  label: string;
  name: string;
  sex: string | null;
  /** Named only when the block's classes have different judges. */
  judge: string | null;
  showClassId?: string;
  entries: E[];
}

export interface CatalogueBlock<E = CatalogueEntry> {
  key: string;
  /** The green band: the group, or what the classes are. */
  band: string;
  /** The breed, or "Variety Classes" within a group. Null when the band says it all. */
  heading: string | null;
  breedName: string | null;
  judge: string | null;
  classes: BlockClass<E>[];
  /** The dogs whose first class is here. */
  dogs: E[];
}

const BANDS: Partial<Record<NonNullable<ShowClassInfo['block']>['kind'], string>> = {
  variety: 'Variety and Stakes Classes',
  special: 'Special Award Classes',
  jh: 'Junior Handling',
};

/** "12. Puppy Dog" */
export const blockClassTitle = (cls: Pick<BlockClass<unknown>, 'label' | 'name' | 'sex'>): string =>
  [cls.label && `${cls.label}.`, cls.name, cls.sex === 'dog' ? 'Dog' : cls.sex === 'bitch' ? 'Bitch' : null].filter(Boolean).join(' ');

/** Who judges a block, in one line. Null when nobody is named, or when it takes a name on each class. */
function blockJudge(classes: readonly { sex: string | null; judge: string | null }[]): string | null {
  const names = (of: readonly { judge: string | null }[]) => [...new Set(of.map((c) => c.judge).filter((n): n is string => !!n))];
  const all = names(classes);
  if (all.length <= 1) return all[0] ?? null;
  const [dogs, bitches] = [names(classes.filter((c) => c.sex === 'dog')), names(classes.filter((c) => c.sex === 'bitch'))];
  if (all.length === 2 && dogs.length === 1 && bitches.length === 1) return `${dogs[0]} (Dogs), ${bitches[0]} (Bitches)`;
  return null;
}

export function catalogueBlocks<E extends CatalogueEntry>(
  show: Pick<CatalogueShowInfo, 'allShowClasses'>,
  entries: readonly E[],
): CatalogueBlock<E>[] {
  const infos = show.allShowClasses ?? [];
  const keyOf = (c: { showClassId?: string; classLabel?: string; className?: string; name?: string; sex?: string | null }) =>
    c.showClassId ?? `${c.classLabel ?? ''}|${c.className ?? c.name ?? ''}|${c.sex ?? ''}`;

  const blocks: CatalogueBlock<E>[] = [];
  const classAt = new Map<string, { cls: BlockClass<E>; block: CatalogueBlock<E>; place: number }>();
  infos.forEach((info, place) => {
    const b = info.block ?? { key: 'all', kind: 'show' as const, groupName: null, breedName: null };
    let block = blocks.at(-1);
    if (block?.key !== b.key) {
      block = {
        key: b.key,
        band: BANDS[b.kind] ?? b.groupName ?? 'Classes',
        heading: b.kind === 'group_variety' ? 'Variety Classes' : b.breedName,
        breedName: b.breedName,
        judge: null,
        classes: [],
        dogs: [],
      };
      blocks.push(block);
    }
    const cls: BlockClass<E> = {
      key: keyOf(info),
      label: info.classLabel ?? (info.classNumber != null ? String(info.classNumber) : ''),
      name: info.className,
      sex: info.sex,
      judge: info.judge ?? null,
      showClassId: info.showClassId,
      entries: [],
    };
    block!.classes.push(cls);
    classAt.set(cls.key, { cls, block: block!, place });
  });

  // One dog can be on more than one entry (a class bought later), under one number.
  const dogs = new Map<string, { entry: E; first: { block: CatalogueBlock<E>; place: number } }>();
  entries.forEach((entry, i) => {
    const dogKey = entry.catalogueNumber ?? `no number ${i}`;
    for (const c of entry.classes) {
      const at = classAt.get(keyOf(c));
      if (!at) continue;
      if (!at.cls.entries.some((e) => e.catalogueNumber != null && e.catalogueNumber === entry.catalogueNumber)) at.cls.entries.push(entry);
      const dog = dogs.get(dogKey);
      if (!dog || at.place < dog.first.place) dogs.set(dogKey, { entry, first: at });
    }
  });
  for (const { entry, first } of dogs.values()) first.block.dogs.push(entry);

  for (const block of blocks) {
    block.dogs = sortEntries(block.dogs);
    for (const cls of block.classes) cls.entries = sortEntries(cls.entries);
    block.judge = blockJudge(block.classes);
    if (block.judge) for (const cls of block.classes) cls.judge = null;
  }
  return blocks;
}

/**
 * The blocks cut into runs, one per <Page wrap>. A new band starts a new run,
 * and so does a run that has grown too heavy: pdfkit fails on one long wrapped
 * page (see PAGE_ENTRY_THRESHOLD in catalogue-by-class.tsx).
 */
export function blockRuns<B extends { band: string }>(blocks: readonly B[], weigh: (block: B) => number, limit: number): B[][] {
  const runs: B[][] = [];
  let weight = 0;
  for (const block of blocks) {
    const w = weigh(block);
    const run = runs.at(-1);
    if (!run || run[0]!.band !== block.band || weight + w > limit) {
      runs.push([block]);
      weight = w;
    } else {
      run.push(block);
      weight += w;
    }
  }
  return runs;
}
