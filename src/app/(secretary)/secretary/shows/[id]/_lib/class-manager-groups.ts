/**
 * How the secretary's class manager groups a show's classes into collapsible
 * sections. The order is THE show's class order (lib/class-order.ts) — the
 * same order Auto-number numbers down — never a local one: a local
 * dog-bitch-then-the-rest order once put a mixed Veteran last (CI guard, 30
 * Sept 2026), and "three or more breeds means multi-breed" guessed wrong for
 * a general show with two breeds.
 *
 *  - Single-breed show: one section per running-order section (Mixed, Dog,
 *    Bitch, Special Awards, Junior Handling — sectionClasses). The whole show is
 *    one breed, whichever rows carry its breed_id (the fold).
 *  - Multi-breed show: one section per block — each breed, each group's own
 *    variety classes (AVNSC, AV Imported Register), then variety and stakes,
 *    Special Award Classes and Junior Handling — with an RKC group heading
 *    before each group's first block.
 *
 * Sections cannot be dragged: THE order fixes where each one runs. Classes can
 * be dragged within a section, and that order is kept (orderAfterDrag).
 */
import { CLASS_SECTION_SCREEN_TITLES, sectionClasses } from '@/lib/class-labels';
import {
  orderShowClasses,
  showClassBlocks,
  type ClassBlock,
  type ClassOrderContext,
} from '@/lib/class-order';

export type ClassManagerClass = {
  id: string;
  sex: 'dog' | 'bitch' | null;
  sortOrder: number;
  classNumber?: number | null;
  breedId?: string | null;
  classGroup?: string | null;
  classDefinition?: { name: string; type: string; sortOrder?: number | null } | null;
  breed?: { name: string; group?: { name: string; sortOrder: number } | null } | null;
};

export type ClassManagerGroup<T> = { key: string; label: string; classes: T[] };

function blockLabel(block: ClassBlock): string {
  switch (block.kind) {
    case 'breed':
      return block.breedName ?? 'Breed classes';
    case 'group_variety':
      return `${block.groupName} Group — Any Variety classes`;
    case 'variety':
      return 'Variety & Stakes Classes';
    case 'special':
      return CLASS_SECTION_SCREEN_TITLES.special;
    case 'jh':
      return CLASS_SECTION_SCREEN_TITLES.jh;
    default:
      return 'Classes';
  }
}

export function buildClassManagerGroups<T extends ClassManagerClass>(
  classes: T[],
  ctx: ClassOrderContext,
): {
  isMultiBreed: boolean;
  grouped: ClassManagerGroup<T>[];
  breedGroupHeaders: Map<number, { name: string; breedCount: number }>;
} {
  const groups: ClassManagerGroup<T>[] = [];
  // Maps group index → RKC breed group heading to show before that section.
  const breedGroupHeaders = new Map<number, { name: string; breedCount: number }>();

  if (!ctx.multiBreed) {
    for (const section of sectionClasses(orderShowClasses(classes, ctx), (c) => c)) {
      groups.push({ key: section.key, label: CLASS_SECTION_SCREEN_TITLES[section.key], classes: section.classes });
    }
    return { isMultiBreed: false, grouped: groups, breedGroupHeaders };
  }

  const blocks = showClassBlocks(classes, ctx);
  const breedsInGroup = new Map<string, number>();
  for (const { block } of blocks) {
    if (block.kind === 'breed' && block.groupName) {
      breedsInGroup.set(block.groupName, (breedsInGroup.get(block.groupName) ?? 0) + 1);
    }
  }
  let lastGroupName: string | null = null;
  for (const { block, classes: blockClasses } of blocks) {
    const inGroup = block.kind === 'breed' || block.kind === 'group_variety';
    if (inGroup && block.groupName && block.groupName !== lastGroupName) {
      breedGroupHeaders.set(groups.length, { name: block.groupName, breedCount: breedsInGroup.get(block.groupName) ?? 0 });
    }
    lastGroupName = inGroup ? block.groupName : null;
    groups.push({ key: block.key, label: blockLabel(block), classes: blockClasses });
  }
  return { isMultiBreed: true, grouped: groups, breedGroupHeaders };
}
