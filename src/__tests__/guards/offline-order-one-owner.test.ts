import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findFiles } from '../helpers/static-scan';

// GUARD (22 Dec 2026): money the club took itself is stored in ONE place,
// src/server/services/offline-order.ts - a paid order with no Stripe id, which
// is how the settlement knows Remi doesn't owe it. Orders are created there
// and at the online checkout (routers/orders.ts), nowhere else. If this
// fails, call createOfflineOrder / recordOfflinePayment instead.
const ALLOWED = [
  path.join('server', 'services', 'offline-order.ts'),
  path.join('server', 'trpc', 'routers', 'orders.ts'),
];

describe('orders are created in two places only', () => {
  it('nothing else inserts an order', () => {
    const hits = findFiles('src', ['.ts', '.tsx'])
      .filter((f) => !f.includes(`${path.sep}__tests__${path.sep}`) && !/\.test\.(ts|tsx)$/.test(f))
      .filter((f) => !ALLOWED.some((a) => f.endsWith(a)))
      .filter((f) => /\.insert\(\s*orders\s*\)/.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });

  it('an offline order is never given a Stripe id', () => {
    const src = readFileSync(path.join('src', 'server', 'services', 'offline-order.ts'), 'utf8');
    expect(src.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/stripe\w*\s*:/i);
  });
});
