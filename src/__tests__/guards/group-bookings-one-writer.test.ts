import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findFiles } from '../helpers/static-scan';

// GUARD (16 Dec 2026, British Sieger): an order's sundry lines and the
// Kennel / Progeny Group details that belong to them are written by ONE
// module, src/server/services/group-bookings.ts. A second writer of
// order_sundry_items could sell a group with no details (nothing would
// print in the catalogue); a second writer of order_group_bookings could
// store details that disagree with what was paid for. If this fails, call
// writeOrderSundryLines / stageGroupBookings / updateGroupBooking instead.

const SRC = path.join(__dirname, '..', '..');
const OWNER = path.join('server', 'services', 'group-bookings.ts');

const FORBIDDEN: Array<{ label: string; re: RegExp }> = [
  { label: 'insert(orderSundryItems)', re: /\.insert\(\s*orderSundryItems\s*\)/ },
  { label: 'insert(orderGroupBookings)', re: /\.insert\(\s*orderGroupBookings\s*\)/ },
  { label: 'update(orderGroupBookings)', re: /\.update\(\s*orderGroupBookings\s*\)/ },
  { label: 'update(orderSundryItems)', re: /\.update\(\s*orderSundryItems\s*\)/ },
  { label: 'INSERT INTO order_sundry_items', re: /insert\s+into\s+order_sundry_items/i },
  { label: 'INSERT INTO order_group_bookings', re: /insert\s+into\s+order_group_bookings/i },
  { label: 'UPDATE order_group_bookings', re: /update\s+order_group_bookings/i },
];

export function findSecondWriters(files: Array<{ file: string; text: string }>): string[] {
  const hits: string[] = [];
  for (const { file, text } of files) {
    if (file.endsWith(OWNER)) continue;
    text.split('\n').forEach((line, i) => {
      for (const { label, re } of FORBIDDEN) {
        if (re.test(line)) hits.push(`${path.relative(SRC, file)}:${i + 1}  ${label}`);
      }
    });
  }
  return hits;
}

function sourceFiles(): string[] {
  return findFiles('src', ['.ts', '.tsx']).filter(
    (f) => !f.includes(`${path.sep}__tests__${path.sep}`) && !/\.test\.(ts|tsx)$/.test(f),
  );
}

describe('order sundry lines + group details have one writer', () => {
  it('nothing outside services/group-bookings.ts writes order_sundry_items or order_group_bookings', () => {
    const files = sourceFiles().map((file) => ({ file, text: readFileSync(file, 'utf8') }));
    expect(findSecondWriters(files)).toEqual([]);
  });

  it('the scanner itself catches each forbidden pattern, and spares the owner', () => {
    const bad = [
      'await db.insert(orderSundryItems).values(x)',
      'await tx.insert( orderGroupBookings ).values(x)',
      'await db.update(orderGroupBookings).set({})',
      'await db.update(orderSundryItems).set({})',
      'sql`INSERT INTO order_sundry_items (id) VALUES (1)`',
      'sql`insert into order_group_bookings (id) values (1)`',
      'sql`UPDATE order_group_bookings SET dogs = 1`',
    ];
    for (const text of bad) {
      expect(findSecondWriters([{ file: path.join(SRC, 'x.ts'), text }]), text).not.toEqual([]);
    }
    expect(findSecondWriters([{ file: path.join(SRC, OWNER), text: bad[0]! }])).toEqual([]);
  });
});
