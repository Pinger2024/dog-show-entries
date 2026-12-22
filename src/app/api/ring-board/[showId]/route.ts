import { NextRequest, NextResponse } from 'next/server';
import { publicOrgColumns } from '@/server/trpc/public-org-columns';
import { db } from '@/server/db';
import { eq, asc } from 'drizzle-orm';
import * as schema from '@/server/db/schema';
import { renderToBuffer } from '@react-pdf/renderer';
import { RingBoard } from '@/components/ring-board/ring-board';
import type { RingBoardShowInfo, RingBoardRing } from '@/components/ring-board/ring-board';
import React from 'react';
import { idFromLink, sanitizeFilename } from '@/lib/slugify';
import { authenticatePdfRequest, makePdfResponse } from '@/lib/pdf-utils';
import { buildClassLabelMap } from '@/lib/class-labels';
import { isLiveEntry } from '@/lib/entry-counts';
import { ringBoardRings } from '@/lib/judging/ring-board';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ showId: string }> }
) {
  const showId = idFromLink((await params).showId);

  if (!db) {
    return NextResponse.json({ error: 'Database not available' }, { status: 500 });
  }

  const show = await db.query.shows.findFirst({
    where: eq(schema.shows.id, showId),
    with: { organisation: { columns: publicOrgColumns }, venue: true },
  });

  if (!show) {
    return NextResponse.json({ error: 'Show not found' }, { status: 404 });
  }

  const authResult = await authenticatePdfRequest(show.organisationId);
  if (authResult instanceof NextResponse) return authResult;

  // Run independent DB queries in parallel
  const [showRings, judgeAssignments, showClasses] = await Promise.all([
    db.query.rings.findMany({
      where: eq(schema.rings.showId, showId),
      orderBy: [asc(schema.rings.number)],
    }),
    db.query.judgeAssignments.findMany({
      where: eq(schema.judgeAssignments.showId, showId),
      with: { judge: true, breed: true, ring: true },
    }),
    db.query.showClasses.findMany({
      where: eq(schema.showClasses.showId, showId),
      with: {
        classDefinition: true,
        breed: true,
        entryClasses: {
          with: {
            entry: true,
          },
        },
      },
      orderBy: [asc(schema.showClasses.sortOrder), asc(schema.showClasses.classNumber)],
    }),
  ]);

  const classLabelMap = buildClassLabelMap(showClasses, show.showRuleset);
  // Which ring each class is in, and who judges there: the one owner
  // (src/lib/judging/ring-board.ts, through judgeForClass).
  const rings: RingBoardRing[] = ringBoardRings(
    show,
    showRings,
    judgeAssignments,
    showClasses,
    (sc) => classLabelMap.get(sc.id) ?? '',
    (sc) => sc.entryClasses.filter((ec) => isLiveEntry(ec.entry)).length,
  );

  const showInfo: RingBoardShowInfo = {
    name: show.name,
    showType: show.showType,
    showRuleset: show.showRuleset,
    date: show.startDate,
    organisation: show.organisation?.name ?? null,
    venue: show.venue?.name ?? null,
  };

  try {
    const pdfDocument = React.createElement(RingBoard, { show: showInfo, rings });
    const buffer = await renderToBuffer(pdfDocument);
    const filename = `${sanitizeFilename(show.name)}-Ring-Plan.pdf`;
    const isPreview = request.nextUrl.searchParams.has('preview');
    return makePdfResponse(buffer, filename, isPreview);
  } catch (err) {
    console.error('Ring board PDF generation failed:', err);
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: 'PDF generation failed', detail: message },
      { status: 500 }
    );
  }
}
