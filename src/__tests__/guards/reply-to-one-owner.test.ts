import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import { findFiles, scanFiles, PROJECT_ROOT } from '../helpers/static-scan';

/**
 * Who a reply goes to is decided in ONE place, src/lib/email-reply-to.ts.
 * Thirty senders each typed Remi's own inbox, so a judge's or an exhibitor's
 * question never reached the club that could answer it (15 Dec 2026).
 */
const OWNERS = new Set(['src/lib/email-reply-to.ts', 'src/lib/email-addresses.ts']);
const MSG = 'use replyToClub, replyToPerson or REPLY_TO_REMI (src/lib/email-reply-to.ts)';

const files = () =>
  findFiles('src', ['.ts', '.tsx'])
    .map((abs) => path.relative(PROJECT_ROOT, abs))
    .filter((f) => !f.includes('__tests__') && !OWNERS.has(f));

describe('reply address — one owner', () => {
  it("nothing else names Remi's inbox", () => {
    const found = scanFiles(['src'], ['.ts', '.tsx'], /\bFEEDBACK_REPLY_TO\b/).filter(
      (m) => !OWNERS.has(m.file) && !m.file.includes('__tests__'),
    );
    expect(found.map((m) => `${m.file}:${m.line}  ${m.content}`), MSG).toEqual([]);
  });

  it('every reply address comes from the owner', () => {
    const wrong: string[] = [];
    for (const file of files()) {
      const text = fs.readFileSync(path.join(PROJECT_ROOT, file), 'utf8');
      for (const m of text.matchAll(/\b(?:replyTo|reply_to):\s*([^,\n]+)/g)) {
        if (!/^(replyToClub\(|replyToPerson\(|REPLY_TO_REMI\b|string\[\])/.test(m[1]!)) wrong.push(`${file}  ${m[0]}`);
      }
    }
    expect(wrong, MSG).toEqual([]);
  });

  it('every email says where a reply goes', () => {
    const missing: string[] = [];
    let sends = 0;
    for (const file of files()) {
      const text = fs.readFileSync(path.join(PROJECT_ROOT, file), 'utf8');
      for (const m of text.matchAll(/\.send\(\{\s*from:/g)) {
        sends++;
        // The address fields come before the body in every sender.
        const head = text.slice(m.index, m.index + 700).split(/\bhtml\b/)[0]!;
        if (!/\breplyTo:/.test(head)) missing.push(`${file}:${text.slice(0, m.index).split('\n').length}`);
      }
    }
    expect(sends).toBeGreaterThan(25);
    expect(missing, MSG).toEqual([]);
  });

  it("no second copy of \"the show's secretary, else the club's contact\"", () => {
    const found = scanFiles(['src'], ['.ts', '.tsx'], /secretaryEmail\s*(\|\||\?\?)\s*[\w.?]*contactEmail/).filter(
      (m) => !m.file.includes('__tests__') && !OWNERS.has(m.file),
    );
    expect(found.map((m) => `${m.file}:${m.line}`), 'use clubAddress (src/lib/email-reply-to.ts)').toEqual([]);
  });
});
