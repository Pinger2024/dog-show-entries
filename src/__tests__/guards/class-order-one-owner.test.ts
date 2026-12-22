import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import { findFiles, scanFiles, PROJECT_ROOT, type Match } from '../helpers/static-scan';

/**
 * A show's class ORDER, its class NUMBERS, "is this a multi-breed show" and
 * the RKC group order each have ONE owner: src/lib/class-order.ts (pure) and
 * src/server/services/class-order.ts (the one batched write).
 *
 * Five sort routines once disagreed: the renumber put a mixed Veteran first
 * and the resort put it last (SW Open, Nov 2026); bulk-add, resort and a drag
 * each moved BAGSD's Veteran from class 1 to class 19. Multi-breed shows were
 * guessed from "three or more breeds", and the RKC group order was typed out
 * by hand three times.
 */

const OWNERS = new Set(['src/lib/class-order.ts', 'src/server/services/class-order.ts']);
const MSG = 'use the class order owner (src/lib/class-order.ts, src/server/services/class-order.ts)';

const sourceMatches = (pattern: RegExp): Match[] =>
  scanFiles(['src'], ['.ts', '.tsx'], pattern).filter((m) => !OWNERS.has(m.file) && !m.file.includes('__tests__'));
const show = (matches: Match[]) => matches.map((m) => `  ${m.file}:${m.line}  ${m.content}`).join('\n');

const RKC_GROUPS = ['Gundog', 'Hound', 'Pastoral', 'Terrier', 'Toy', 'Utility', 'Working'];

/**
 * Files allowed to name three or more RKC groups:
 *  - seed.ts IS the breed_groups table's source (name + sortOrder);
 *  - lib/breed-groups.ts is the club-application form's list of group names
 *    (a vocabulary for a form, not an order anything sorts by).
 */
const GROUP_NAME_LISTS_ALLOWED = new Set(['src/server/db/seed.ts', 'src/lib/breed-groups.ts']);

describe('class order — one owner', () => {
  it('no hand-typed RKC group list: the order is breed_groups.sortOrder', () => {
    const offenders: string[] = [];
    for (const abs of findFiles('src', ['.ts', '.tsx'])) {
      const file = path.relative(PROJECT_ROOT, abs);
      if (file.includes('__tests__') || GROUP_NAME_LISTS_ALLOWED.has(file)) continue;
      const text = fs.readFileSync(abs, 'utf8');
      const named = RKC_GROUPS.filter((g) => new RegExp(`['"\`]${g}['"\`]`).test(text));
      if (named.length >= 3) offenders.push(`  ${file}  (${named.join(', ')})`);
    }
    expect(offenders, `a hand-typed RKC group list; read breed_groups.sortOrder via breedGroupOrder / compareBreedGroups / loadBreedGroupOrder (${MSG}):\n${offenders.join('\n')}`).toEqual([]);
  });

  it('no breed-count guess for "multi-breed": the show scope decides (isMultiBreedShow)', () => {
    const found = [
      ...sourceMatches(/\bdistinctBreeds\b/),
      ...sourceMatches(/breed\w*\.size\s*>=\s*[2-9]/i),
    ];
    expect(found, `guessing multi-breed from a breed count; use isMultiBreedShow (${MSG}):\n${show(found)}`).toEqual([]);
  });

  it('no second class-order comparator', () => {
    const found = [
      // The old routines' rank tables and fallbacks.
      ...sourceMatches(/\b(sexTier|sexRank|classTypeRank|typeOrder)\b/),
      ...sourceMatches(/'ZZZ'/),
      // Sorting classes by their breed's group inline.
      ...sourceMatches(/\b[ab]\.breed\??\.group\??\.(sortOrder|name)\b/),
    ];
    expect(found, `a class sort of its own; use orderShowClasses / showClassBlocks (${MSG}):\n${show(found)}`).toEqual([]);
  });

  it('one writer for a show’s breeds and their order (addShowBreeds); the CC tick writes only the tick', () => {
    const found = sourceMatches(/\binsert\((schema\.)?showBreeds\)/);
    expect(found.map((m) => m.file), MSG).toEqual(['src/server/trpc/routers/secretary.ts']);
    const router = fs.readFileSync(path.join(PROJECT_ROOT, found[0]!.file), 'utf8');
    expect(router.slice(router.indexOf('insert(showBreeds)'), router.indexOf('insert(showBreeds)') + 400)).not.toMatch(/displayOrder/);
  });

  it('no per-class renumber loop: order and numbers are written in one statement (writeClassOrder)', () => {
    const found = sourceMatches(/\.set\(\{\s*(sortOrder|classNumber)\b/);
    expect(found, `an UPDATE per class; use applyShowClassOrder / insertClassesInOrder (${MSG}):\n${show(found)}`).toEqual([]);
  });

  it('no hand-rolled class numbering: numbers come from numberShowClasses', () => {
    // `++numbered` / `++classNumber` counters and `classNumber: base + idx + 1`
    // were each path's own numbering (the regional class editor numbered
    // Junior Handling that way until 27 Nov 2026).
    const found = [
      ...sourceMatches(/\+\+(numbered|classNumber)\b/),
      ...sourceMatches(/classNumber:\s*\w+\s*\+/),
    ];
    expect(found, `a class-number counter of its own; use numberShowClasses (${MSG}):\n${show(found)}`).toEqual([]);
  });

  it('no NEW "Any Breed" grouping: a class’s breed comes from showBreedFold', () => {
    // Known copies still standing (not yet routed through showBreedFold): each
    // groups a single-breed show's breed-less classes under "Any Breed" and its
    // Veteran / Special Award Classes under the breed. Remove a line when it is
    // routed; never add one.
    const KNOWN = [
      'src/app/(shows)/shows/[id]/schedule/_lib/breed-class-groups.ts',
      'src/app/(steward)/steward/shows/[id]/page.tsx',
      'src/app/api/results-approval/[token]/route.ts',
      'src/server/trpc/routers/steward.ts',
    ];
    const files = [...new Set(sourceMatches(/\?\?\s*['"]Any Breed['"]/).map((m) => m.file))].sort();
    expect(files, `a breed fold of its own; use showBreedFold (${MSG})`).toEqual(KNOWN);
  });
});
