/**
 * A breed name as a printed schedule writes it → Remi's breed. Exact once both
 * are written the same way; never a guess. "SPANIEL (COCKER)" and "Cocker
 * Spaniel" are the same words in another order, so a name is compared as its
 * set of words. A name that still matches nothing is for the secretary to
 * choose — putting Puppy and Open under the wrong breed is worse than asking.
 */
export interface ImportBreed {
  id: string;
  name: string;
  groupName: string;
}

const WORD_FIXES: [RegExp, string][] = [
  [/(wire|long|short|smooth|rough|curly|flat|soft)[ -]?(haired|coated|coat|faced)/g, '$1 $2'],
  [/\bmin(i)?\b/g, 'miniature'],
  [/\bst\b/g, 'saint'],
  [/\bstd\b/g, 'standard'],
  [/\bint\b/g, 'intermediate'],
  [/\bd ?ell ?etna\b/g, 'delletna'],
];

/** Names that use different WORDS for one breed. Key and value are breedKey'd. */
const ALIASES: [string, string][] = [
  ['Lowchen (Little Lion Dog)', 'Lowchen'],
  ['Little Lion Dog', 'Lowchen'],
  ["Catalan Sheepdog (Gos D'Atura)", 'Catalan Sheepdog'],
  ['Xoloitzcuintle (Standard)', 'Mexican Hairless (Standard)'],
  ['Xoloitzcuintle (Intermediate)', 'Mexican Hairless (Intermediate)'],
  ['Xoloitzcuintle (Miniature)', 'Mexican Hairless (Miniature)'],
  ['Xoloitzcuintle Standard (Mex Hairless)', 'Mexican Hairless (Standard)'],
  ['Xoloitzcuintle Intermediate (Mex Hairless)', 'Mexican Hairless (Intermediate)'],
  ['Xoloitzcuintle Miniature (Mex Hairless)', 'Mexican Hairless (Miniature)'],
];

export function breedKey(name: string): string {
  let s = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[’'`.]/g, '')
    .replace(/[^a-z]+/g, ' ')
    .trim();
  for (const [from, to] of WORD_FIXES) s = s.replace(from, to);
  return s.split(' ').filter(Boolean).sort().join(' ');
}

export function breedMatcher(breeds: readonly ImportBreed[]): (text: string) => ImportBreed | null {
  const byKey = new Map(breeds.map((b) => [breedKey(b.name), b]));
  for (const [alias, name] of ALIASES) {
    const breed = byKey.get(breedKey(name));
    if (breed && !byKey.has(breedKey(alias))) byKey.set(breedKey(alias), breed);
  }
  return (text) => {
    // "GERMAN SPITZ (KLEIN) (This breed will be measured)": drop trailing
    // brackets one at a time until the name is one we know.
    let name = text.trim();
    for (;;) {
      const hit = byKey.get(breedKey(name));
      if (hit) return hit;
      const shorter = name.replace(/\s*\([^()]*\)?\s*$/, '');
      // Never drop the bracket that IS the variety: "DACHSHUND (X)" has no
      // plain "Dachshund" to fall back to, but "BULL TERRIER (X)" does.
      if (shorter === name || !/\([^()]*\).*\(|\((ring|this|supported|judg|not before|first|size|height|measur)/i.test(name)) return null;
      name = shorter;
    }
  };
}
