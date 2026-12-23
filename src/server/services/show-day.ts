import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { Database } from '@/server/db';
import { achievements, entries, shows } from '@/server/db/schema';
import { buildClassLabelMap, sortEntryClassesByShowClassOrder, svClassHeading } from '@/lib/class-labels';
import { judgeForClass } from '@/lib/judging/class-judge';
import { awardLabel, classOutcomeLabel } from '@/lib/placements';
import { classOutcome, visibleResult } from '@/lib/public-dog-history';
import { turnOf, turnWords } from '@/lib/show-day';
import { isShowLive, showResultsHref, UPCOMING_SHOW_STATUSES } from '@/lib/show-status';
import { computeSvClassRatings } from '@/lib/sv-grading';

/**
 * The exhibitor's own dogs at every show running today (lib/show-day.ts).
 * Results appear once PUBLISHED, though the dogs are theirs: until then the
 * steward may still be putting a class right.
 */
export async function yourDogsToday(db: Database, userId: string) {
  const mine = await db.query.entries.findMany({
    where: and(eq(entries.exhibitorId, userId), eq(entries.status, 'confirmed'), isNull(entries.deletedAt)),
    columns: { id: true, showId: true, dogId: true, catalogueNumber: true, isNfc: true },
    with: {
      show: { columns: { id: true, status: true, startDate: true, endDate: true, entryCloseDate: true } },
      dog: { columns: { registeredName: true } },
      juniorHandlerDetails: { columns: { handlerName: true } },
      entryClasses: { columns: { id: true, showClassId: true } },
    },
  });
  const today = mine.filter(
    (e) => (UPCOMING_SHOW_STATUSES as readonly string[]).includes(e.show.status) && isShowLive(e.show),
  );
  if (today.length === 0) return [];

  const dogIds = today.flatMap((e) => (e.dogId ? [e.dogId] : []));
  const showIds = [...new Set(today.map((e) => e.showId))];
  const [running, awards] = await Promise.all([
    db.query.shows.findMany({
      where: inArray(shows.id, showIds),
      columns: { id: true, slug: true, name: true, startDate: true, endDate: true, showScope: true, showRuleset: true, breedId: true },
      with: {
        organisation: { columns: { name: true } },
        judgeAssignments: { with: { judge: { columns: { id: true, name: true } }, ring: { columns: { number: true } } } },
        showClasses: {
          with: {
            classDefinition: { columns: { name: true, type: true } },
            entryClasses: {
              columns: { id: true, absent: true },
              with: { result: true, entry: { columns: { status: true, deletedAt: true } } },
            },
          },
        },
      },
    }),
    dogIds.length > 0
      ? db.query.achievements.findMany({
          where: and(inArray(achievements.showId, showIds), inArray(achievements.dogId, dogIds), isNotNull(achievements.publishedAt)),
          columns: { showId: true, dogId: true, type: true, details: true },
        })
      : [],
  ]);

  return running.map((show) => {
    const labels = buildClassLabelMap(show.showClasses, show.showRuleset);
    const labelOf = (c: { id: string }) => labels.get(c.id) ?? '';
    const judgeOf = judgeForClass(show, show.judgeAssignments);
    const judgeIdOf = (c: (typeof show.showClasses)[number]) => judgeOf(c)?.id ?? null;
    const byId = new Map(show.showClasses.map((c) => [c.id, c]));

    const dogs = today
      .filter((e) => e.showId === show.id)
      .map((entry) => ({
        entryId: entry.id,
        name: entry.juniorHandlerDetails?.handlerName ?? entry.dog?.registeredName ?? 'Your entry',
        catalogueNumber: entry.catalogueNumber,
        notForCompetition: entry.isNfc,
        awards: awards.filter((a) => a.showId === show.id && a.dogId === entry.dogId).map((a) => awardLabel(a)),
        classes: sortEntryClassesByShowClassOrder(
          entry.entryClasses.flatMap((ec) => {
            const showClass = byId.get(ec.showClassId);
            return showClass ? [{ id: ec.id, showClass }] : [];
          }),
        ).map(({ id, showClass }) => {
          const own = showClass.entryClasses.find((ec) => ec.id === id);
          const result = visibleResult(own?.result, false);
          const outcome = classOutcome(show, { absent: own?.absent, result });
          const published = showClass.entryClasses.flatMap((ec) =>
            ec.result?.publishedAt && !ec.absent
              ? [{ entryClassId: ec.id, svGrade: ec.result.svGrade, placement: ec.result.placement }]
              : [],
          );
          const rating = show.showRuleset === 'wusv' && result ? computeSvClassRatings(published).get(id) : undefined;
          const judge = judgeOf(showClass);
          return {
            entryClassId: id,
            heading: svClassHeading({
              classLabel: labelOf(showClass) || null,
              className: showClass.classDefinition.name,
              sex: showClass.sex,
              svCoatType: showClass.svCoatType,
            }),
            judge: judge ? { name: judge.name, ring: judge.ring } : null,
            /** "1st", "SG2", "Absent"; null until there is one to show. */
            result: outcome === 'pending' ? null : (rating ?? classOutcomeLabel(outcome, result?.placement ?? null)),
            placement: outcome === 'placed' ? (result?.placement ?? null) : null,
            specialAward: result?.specialAward ?? null,
            turn: outcome === 'pending' ? turnWords(turnOf(showClass, show.showClasses, judgeIdOf, labelOf)) : null,
          };
        }),
      }))
      .sort((a, b) => (a.catalogueNumber ?? '').localeCompare(b.catalogueNumber ?? '', 'en', { numeric: true }));

    return { showId: show.id, name: show.name, clubName: show.organisation?.name ?? null, resultsHref: showResultsHref(show), dogs };
  });
}
