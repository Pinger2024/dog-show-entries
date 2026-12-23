/**
 * The judge's book has a tear-off award slip for each breed. A long breed was cut
 * short on it: a Dachshund show's six all read "DACHSHUND (…" (23 Dec 2026).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import React from 'react';
import { Document, renderToBuffer } from '@react-pdf/renderer';
import { expect, it } from 'vitest';
import { AwardsPage } from '@/components/judges-book/judges-book';
import type { JudgesBookShowInfo } from '@/app/api/judges-book/[showId]/route';

const show: JudgesBookShowInfo = { name: 'Test Show', showType: 'championship', date: '2027-05-16', organisation: 'Test Club', bestAwards: [] };

it.each(['Dachshund (Miniature Smooth Haired)', 'Retriever (Nova Scotia Duck Tolling)', 'Pomeranian'])('all three copies name %s in full', async (breed) => {
  const pdf = await renderToBuffer(
    <Document><AwardsPage show={show} showDate="16 May 2027" section="overall" awards={['Best of Breed']} title={breed} /></Document>,
  );
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'slip-')), 'slip.pdf');
  writeFileSync(file, pdf);
  // Letters only: the name is letter-spaced, and GitHub's older pdftotext puts
  // spaces inside its words (it failed there on 23 Dec, on a slip that was right).
  const letters = (s: string) => s.replace(/\s+/g, '').toUpperCase();
  const slip = letters(execFileSync('pdftotext', ['-raw', file, '-']).toString('utf8'));
  expect(slip.split(letters(breed)).length - 1, slip).toBe(3);
});
