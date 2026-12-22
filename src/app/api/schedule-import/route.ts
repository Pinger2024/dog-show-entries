import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { auth } from '@/lib/auth';
import { db } from '@/server/db';
import { users } from '@/server/db/schema';
import { readSchedule } from '@/lib/schedule-import/read-schedule';
import { ScheduleTextError, scheduleLines } from '@/server/services/schedule-text';
import { demoFeatureOn } from '@/lib/demo-features';

// Reads the breeds and classes out of a previous show's schedule and hands them
// back for the secretary to check. The file is not kept: a schedule carries
// officers' and judges' details, and Remi needs none of them.
//
// '/api/schedule' is a public prefix in middleware.ts, so this route does its
// own sign-in check. The role is read from the database: the session's copy
// lags for someone who has just become a secretary.
const MAX_SIZE_BYTES = 25 * 1024 * 1024;

const PROBLEM: Record<ScheduleTextError['problem'], string> = {
  unreadable: 'Remi could not open that file. Please check it opens on your device, then try again.',
  no_text: 'That file is a picture of a schedule, so Remi cannot read the words in it. Please try the PDF your printer sent you.',
  too_long: 'That file has too many pages to be a schedule.',
};

const problem = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(request: NextRequest) {
  if (!demoFeatureOn('copyClasses')) return problem('Not found', 404);
  const session = await auth();
  if (!session?.user?.id) return problem('Please sign in again.', 401);
  const user = await db.query.users.findFirst({ where: eq(users.id, session.user.id), columns: { role: true } });
  if (user?.role !== 'secretary' && user?.role !== 'admin') return problem('Only show secretaries can do this.', 403);

  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return problem('Please choose a file.');
  if (file.size > MAX_SIZE_BYTES) return problem('That file is too big. Please keep it under 25MB.');

  const buffer = Buffer.from(await file.arrayBuffer());
  // By content, not by name: phones often send a file with no type.
  const isPdf = buffer.subarray(0, 1024).includes('%PDF');
  const isDocx = !isPdf && buffer.subarray(0, 2).toString() === 'PK';
  if (!isPdf && !isDocx) return problem('Please choose a PDF or a Word document (.docx).');

  let lines: string[];
  try {
    lines = await scheduleLines(buffer, isPdf ? 'pdf' : 'docx');
  } catch (err) {
    if (err instanceof ScheduleTextError) return problem(PROBLEM[err.problem]);
    console.error('Schedule import: could not read the file', err);
    return problem(PROBLEM.unreadable);
  }

  const breedRows = await db.query.breeds.findMany({
    columns: { id: true, name: true },
    with: { group: { columns: { name: true } } },
  });
  const read = readSchedule(lines, breedRows.map((b) => ({ id: b.id, name: b.name, groupName: b.group?.name ?? '' })));
  if (!read.blocks.some((b) => b.kind === 'breed')) {
    return problem('Remi could not find a list of breeds and classes in that file. Is it the full schedule?');
  }
  return NextResponse.json(read);
}
