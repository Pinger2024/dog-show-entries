/**
 * The public schedule page's classes (given in show order), by breed, each breed split into the
 * show's running-order sections (Mixed → Dog → Bitch → Junior Handling) by
 * THE owner of that split, `sectionClasses` (lib/class-labels.ts).
 *
 * The page used to split them itself by reading `sex` off the class definition — a
 * column class_definitions does not have (sex lives on show_classes) — so
 * every class fell into one unheaded list and Dog/Bitch never rendered
 * (found by tsc 1 Nov 2026, fixed 3 Nov; schedule-page-breed-groups.test.ts).
 *
 * Special Award classes are left out: the page gives them their own section.
 */
import { sectionClasses, type ClassSection, type SectionableClass } from '@/lib/class-labels';
import type { JudgedClass } from '@/lib/judging/class-judge';
import { classBreedHeading } from '@/lib/show-class-breed';

const NO_GROUP = 999;

export type BreedGroupClass = SectionableClass & {
  id: string;
  breed?: { name: string; group?: { sortOrder: number } | null } | null;
};

export interface BreedClassGroup<T> {
  breedName: string;
  groupSortOrder: number;
  sections: ClassSection<T>[];
}

export function breedClassGroups<T extends BreedGroupClass>(
  show: Parameters<typeof classBreedHeading>[0],
  classes: T[],
  specialAwardClassIds: Set<string>,
): BreedClassGroup<T>[] {
  const byBreed = new Map<string, { groupSortOrder: number; classes: T[] }>();
  for (const sc of classes) {
    if (specialAwardClassIds.has(sc.id)) continue;
    const breedName = classBreedHeading(show, sc);
    const entry = byBreed.get(breedName) ?? { groupSortOrder: sc.breed?.group?.sortOrder ?? NO_GROUP, classes: [] };
    entry.classes.push(sc);
    byBreed.set(breedName, entry);
  }
  return [...byBreed.entries()]
    .map(([breedName, { groupSortOrder, classes: breedClasses }]) => ({
      breedName,
      groupSortOrder,
      sections: sectionClasses(breedClasses, (c) => c),
    }))
    // Breeds stay as the classes arrive, which is the show's own order (lib/class-order.ts); classes with no breed come last.
    .sort((a, b) => Number(a.groupSortOrder === NO_GROUP) - Number(b.groupSortOrder === NO_GROUP));
}

/**
 * A breed group's "Judge:" line: whoever judges its classes, in running
 * order, each person once — the one matcher (judgeForClass). The page used to
 * add every row naming the breed, and every row naming NO breed to every
 * breed, so on a multi-breed show a stakes or group judge read as every
 * breed's judge.
 */
export function breedGroupJudgeNames<T extends BreedGroupClass & JudgedClass>(
  group: BreedClassGroup<T>,
  whoJudges: (cls: T) => { name: string } | null,
): string[] {
  const names: string[] = [];
  for (const section of group.sections) {
    for (const sc of section.classes) {
      const name = whoJudges(sc)?.name;
      if (name && !names.includes(name)) names.push(name);
    }
  }
  return names;
}
