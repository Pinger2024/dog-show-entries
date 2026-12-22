/**
 * "Judges for your breeds" on the exhibitor dashboard: who judges the
 * classes of the exhibitor's breeds at upcoming shows (slice 2, 27 Nov 2026).
 *
 * Asked of the one matcher, judgeForClass — not "assignment rows naming one
 * of my breeds", which missed every single-breed show whose breed judges'
 * rows name no breed, and listed a Junior Handling judge whose row names the
 * breed. Junior Handling is left out: it judges handlers, not the dogs.
 */
import { and, asc, eq, exists, gte, inArray, lte, notInArray, or } from 'drizzle-orm';
import type { db as Database } from '@/server/db';
import { judgeAssignments, showClasses, shows } from '@/server/db/schema';
import { judgeForClass } from '@/lib/judging/class-judge';
import { effectiveBreedId } from '@/lib/show-class-breed';

export interface UpcomingBreedJudge {
  showId: string;
  showName: string;
  showSlug: string | null;
  showDate: string;
  judgeId: string;
  judgeName: string;
  breedId: string;
  breedName: string | null;
}

export async function upcomingJudgesForBreeds(
  db: typeof Database,
  breedIds: string[],
  window: { from: string; to: string },
  showLimit = 10,
): Promise<UpcomingBreedJudge[]> {
  if (breedIds.length === 0) return [];
  const upcoming = await db.query.shows.findMany({
    where: and(
      gte(shows.startDate, window.from),
      lte(shows.startDate, window.to),
      notInArray(shows.status, ['cancelled', 'completed', 'draft']),
      or(
        inArray(shows.breedId, breedIds),
        exists(
          db.select({ id: showClasses.id }).from(showClasses)
            .where(and(eq(showClasses.showId, shows.id), inArray(showClasses.breedId, breedIds))),
        ),
      ),
    ),
    columns: { id: true, name: true, slug: true, startDate: true, showScope: true, breedId: true },
    with: { breed: { columns: { name: true } } },
    orderBy: [asc(shows.startDate)],
    limit: showLimit,
  });
  if (upcoming.length === 0) return [];
  const showIds = upcoming.map((s) => s.id);
  const [rows, classes] = await Promise.all([
    db.query.judgeAssignments.findMany({
      where: inArray(judgeAssignments.showId, showIds),
      with: { judge: { columns: { id: true, name: true } } },
    }),
    db.query.showClasses.findMany({
      where: inArray(showClasses.showId, showIds),
      columns: { id: true, showId: true, breedId: true, sex: true },
      with: { classDefinition: { columns: { type: true, name: true } }, breed: { columns: { name: true } } },
    }),
  ]);

  const wanted = new Set(breedIds);
  const out: UpcomingBreedJudge[] = [];
  for (const show of upcoming) {
    const whoJudges = judgeForClass(show, rows.filter((r) => r.showId === show.id));
    for (const cls of classes) {
      if (cls.showId !== show.id || cls.classDefinition?.type === 'junior_handler') continue;
      const breedId = effectiveBreedId(show, cls);
      if (!breedId || !wanted.has(breedId)) continue;
      const judge = whoJudges(cls);
      if (!judge) continue;
      out.push({
        showId: show.id,
        showName: show.name,
        showSlug: show.slug,
        showDate: show.startDate,
        judgeId: judge.id,
        judgeName: judge.name,
        breedId,
        breedName: cls.breed?.name ?? show.breed?.name ?? null,
      });
    }
  }
  return out;
}
