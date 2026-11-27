import { NextRequest, NextResponse } from 'next/server';
import { publicOrgColumns } from '@/server/trpc/public-org-columns';
import { db } from '@/server/db';
import { eq } from 'drizzle-orm';
import * as schema from '@/server/db/schema';
import { renderToBuffer } from '@react-pdf/renderer';
import {
  PrizeCardOverprint,
  type OverprintShowInfo,
} from '@/components/prize-cards/prize-card-overprint';
import React from 'react';
import { sanitizeFilename } from '@/lib/slugify';
import {
  authenticatePdfRequest,
  validateRasterLogoUrl,
  makePdfResponse,
} from '@/lib/pdf-utils';
import { setSimplexViewerPreference } from '@/lib/pdf-pad';
import { isBreedRow } from '@/lib/judging/kinds';

/**
 * Prize Card Overprint PDF endpoint.
 *
 * Generates a 5-page PDF where each page carries ONLY the show-specific
 * text/logo, positioned to land on the cream middle zone of the Mixam
 * bulk-printed blank prize cards. The user feeds a stack of coloured
 * blanks into their laser printer and prints N copies of the matching
 * page (red blanks → page 1, blue → page 2, etc).
 *
 * Admin-only for now — Amanda + Michael are the only users fulfilling
 * Print Shop orders. When the customer-facing Print Shop flow lands,
 * this same endpoint will be called server-side to produce the overprint
 * that accompanies each order.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ showId: string }> },
) {
  const { showId } = await params;

  if (!db) {
    return NextResponse.json({ error: 'Database not available' }, { status: 500 });
  }

  const show = await db.query.shows.findFirst({
    where: eq(schema.shows.id, showId),
    with: {
      organisation: { columns: publicOrgColumns },
      judgeAssignments: {
        with: { judge: true },
      },
    },
  });

  if (!show) {
    return NextResponse.json({ error: 'Show not found' }, { status: 404 });
  }

  // Admin-only (see the doc comment above): the Mixam Overprint card in the
  // secretary Documents page is gated on role === 'admin', so enforce it here
  // rather than trusting the client gate.
  const authResult = await authenticatePdfRequest(show.organisationId, { requireAdmin: true });
  if (authResult instanceof NextResponse) return authResult;

  const safeLogoUrl = await validateRasterLogoUrl(show.organisation?.logoUrl);

  // Pick the "main" judges for the overprint: the breed judges (kind
  // 'breed', src/lib/judging/kinds.ts) of the show's breed — or naming no
  // breed, which on a single-breed show is the show's breed. Junior Handling,
  // Special Awards Classes and panel judges are never on the main cards.
  // (This used to be read from the row's shape: breed=null AND sex=null was
  // taken for the Junior Handling judge and skipped — which also skipped a
  // both-sexes breed judge saved with no breed — and a Junior Handling judge
  // saved WITH the breed was printed.)
  const mainAssignments = show.judgeAssignments.filter((a) => {
    if (!a.judge || !isBreedRow(a)) return false;
    return a.breedId === null || (show.breedId !== null && a.breedId === show.breedId);
  });

  // Each unique judge becomes one variant. The PDF then renders
  // 5 placements × N variants pages, grouped by placement, so the
  // operator can print every judge's 1st card on red blanks before
  // swapping to blue. Dedupe by judgeId (a single judge assigned to
  // both dog and bitch only needs one variant).
  const seen = new Set<string>();
  const breedJudges: { name: string; sex: 'dog' | 'bitch' | null; affix: string | null }[] = [];
  for (const a of mainAssignments) {
    if (seen.has(a.judge!.id)) continue;
    seen.add(a.judge!.id);
    breedJudges.push({
      name: a.judge!.name,
      sex: null,
      affix: a.judge!.kennelClubAffix,
    });
  }

  const showInfo: OverprintShowInfo = {
    clubName: show.organisation?.name ?? 'Unknown Club',
    showName: show.name,
    showType: show.showType,
    showRuleset: show.showRuleset,
    date: show.startDate,
    logoUrl: safeLogoUrl,
    judges: breedJudges,
  };

  try {
    const pdfDocument = React.createElement(PrizeCardOverprint, { show: showInfo });
    const rawBuffer = await renderToBuffer(pdfDocument);
    // Same single-sided viewer preference as the composite prize cards route
    // (see its doc comment) — one card variant per page, never meant to be
    // printed duplex.
    const buffer = Buffer.from(await setSimplexViewerPreference(rawBuffer));
    const filename = `${sanitizeFilename(show.name)}-Prize-Card-Overprint.pdf`;
    const isPreview = request.nextUrl.searchParams.has('preview');
    return makePdfResponse(buffer, filename, isPreview);
  } catch (err) {
    console.error('Prize card overprint PDF generation failed:', err);
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: 'PDF generation failed', detail: message },
      { status: 500 },
    );
  }
}
