/**
 * The all-breed "Classes" step of the new-show wizard (Mandy 8446, 7 Dec 2026:
 * "it doesn't allow you to deselect classes"). It also offered the single-breed
 * lists, so her general show was saved with Baby Puppy for every breed.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ClassChipPicker } from '@/components/shows/class-chip-picker';
import { getPerBreedTemplates, getRelevantTemplates, perBreedClassTotal } from '@/lib/class-templates';

const classes = [{ id: 'mp', name: 'Minor Puppy' }, { id: 'p', name: 'Puppy' }, { id: 'o', name: 'Open' }];

function buttons(node: ReactNode, out: ReactElement<{ onClick: () => void }>[] = []) {
  if (Array.isArray(node)) node.forEach((n) => buttons(n, out));
  else if (isValidElement(node)) {
    if (node.type === 'button') out.push(node as ReactElement<{ onClick: () => void }>);
    buttons((node.props as { children?: ReactNode }).children, out);
  }
  return out;
}

describe('ClassChipPicker', () => {
  it('tapping a class removes it, and tapping a removed one puts it back', () => {
    const onChange = vi.fn();
    const tap = (selectedIds: string[], i: number) =>
      buttons(ClassChipPicker({ classes, selectedIds, onChange }))[i]!.props.onClick();
    tap(['mp', 'p', 'o'], 0);
    expect(onChange).toHaveBeenLastCalledWith(['p', 'o']);
    tap(['p', 'o'], 0);
    expect(onChange).toHaveBeenLastCalledWith(['p', 'o', 'mp']);
  });

  it('keeps a removed class on screen and counts only the ones left in', () => {
    const html = renderToStaticMarkup(<ClassChipPicker classes={classes} selectedIds={['p', 'o']} onChange={() => {}} />);
    expect(html).toContain('Minor Puppy');
    expect(html.replace(/<!-- -->/g, '')).toContain('Classes included (2)');
  });

  it('is what both wizard screens use', () => {
    for (const f of ['app/(secretary)/secretary/shows/new/page.tsx', 'components/shows/all-breed-class-setup.tsx']) {
      expect(readFileSync(join(process.cwd(), 'src', f), 'utf8')).toContain('<ClassChipPicker');
    }
  });
});

describe('getPerBreedTemplates', () => {
  it.each([
    ['open', ['open_multibreed_standard']],
    ['premier_open', ['open_multibreed_standard']],
    ['championship', ['championship_multibreed_standard']],
    ['limited', ['limited_multibreed_basic']],
    ['companion', ['companion']],
  ])('a general %s show is offered only its own list, never single-breed or handling', (type, ids) => {
    expect(getPerBreedTemplates(type, 'general').map((t) => t.id)).toEqual(ids);
  });

  it('no list offered to a multi-breed show contains Baby Puppy; single-breed lists keep it', () => {
    for (const type of ['open', 'premier_open', 'championship', 'limited', 'primary', 'companion']) {
      for (const scope of ['general', 'group']) {
        for (const t of getRelevantTemplates(type, scope, 'rkc')) expect(t.classNames).not.toContain('Baby Puppy');
      }
    }
    expect(getRelevantTemplates('open', 'single_breed', 'rkc').find((t) => t.id === 'open_standard')!.classNames).toContain('Baby Puppy');
  });
});

it('the class total counts Dog and Bitch classes separately', () => {
  expect(perBreedClassTotal(24, 9, true)).toBe(432);
  expect(perBreedClassTotal(24, 9, false)).toBe(216);
});

it('the Baby Puppy name test has one owner (lib/baby-puppy-rule.ts)', () => {
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = join(d, n);
      if (statSync(p).isDirectory()) return n === '__tests__' ? [] : walk(p);
      return /\.tsx?$/.test(n) ? [p] : [];
    });
  // sv-results.ts words an SV class "Dog"/"Male" by age; it decides nothing
  // about what may be scheduled.
  const copies = walk(join(process.cwd(), 'src')).filter(
    (p) => !/(baby-puppy-rule|sv-results)\.ts$/.test(p) && /[!=]==\s*'baby puppy'/i.test(readFileSync(p, 'utf8')),
  );
  expect(copies).toEqual([]);
});
