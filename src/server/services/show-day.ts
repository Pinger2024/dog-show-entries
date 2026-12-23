import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { Database } from '@/server/db';
import { achievements, entries, shows } from '@/server/db/schema';
import { hasUserPurchasedCatalogue, isCatalogueReleasedToExhibitors } from '@/lib/catalogue-utils';
import { buildClassLabelMap, sortEntryClassesByShowClassOrder, svClassHeading } from '@/lib/class-labels';
import { judgeForClass } from '@/lib/judging/class-judge';
import { awardLabel, classOutcomeLabel } from '@/lib/placements';
import { classOutcome, visibleResult } from '@/lib/public-dog-history';
import { turnOf, turnWords } from '@/lib/show-day';
import { isShowLive, showResultsHref, UPCOMING_SHOW_STATUSES } from '@/lib/show-status';
import { computeSvClassRatings } from '@/lib/sv-grading';

interface JudgedEntryClass {
  id: string;
  absent: boolean | null;
  result: {
    placement: number | null;
    placementStatus: string | null;
    specialAward: string | null;
    svGrade: string | null;
    publishedAt: Date | null;
  } | null;
}

/**
 * What everyone may see of one class: each dog's published result, as
 * exhibitors read it ("1st", "SG2", "Absent"), or null until there is one.
 * Used for the exhibitor's own dogs and for the catalogue on the phone.
 */
export function publishedOutcomes(
  show: Parameters<typeof classOutcome>[0] & { showRuleset: string | null },
  entryClasses: readonly JudgedEntryClass[],
) {
  const ratings =
    show.showRuleset === 'wusv'
      ? computeSvClassRatings(
          entryClasses.flatMap((ec) =>
            ec.result?.publishedAt && !ec.absent
              ? [{ entryClassId: ec.id, svGrade: ec.result.svGrade, placement: ec.result.placement }]
              : [],
          ),
        )
      : null;
  return new Map(
    entryClasses.map((ec) => {
      const result = visibleResult(ec.result, false);
      const outcome = classOutcome(show, { absent: ec.absent, result });
      return [
        ec.id,
        {
          outcome,
          result: outcome === 'pending' ? null : ((result && ratings?.get(ec.id)) ?? classOutcomeLabel(outcome, result?.placement ?? null)),
          placement: outcome === 'placed' ? (result?.placement ?? null) : null,
          specialAward: result?.specialAward ?? null,
          published: result != null,
        },
      ] as const;
    }),
  );
}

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
      columns: { id: true, slug: true, name: true, status: true, startDate: true, endDate: true, showScope: true, showRuleset: true, breedId: true },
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

  const bought = await Promise.all(running.map((s) => isCatalogueReleasedToExhibitors(s) && hasUserPurchasedCatalogue(db, s.id, userId)));
  const withCatalogue = new Set(running.filter((_, i) => bought[i]).map((s) => s.id));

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
          const own = publishedOutcomes(show, showClass.entryClasses).get(id);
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
            result: own?.result ?? null,
            placement: own?.placement ?? null,
            specialAward: own?.specialAward ?? null,
            turn: !own || own.outcome === 'pending' ? turnWords(turnOf(showClass, show.showClasses, judgeIdOf, labelOf)) : null,
          };
        }),
      }))
      .sort((a, b) => (a.catalogueNumber ?? '').localeCompare(b.catalogueNumber ?? '', 'en', { numeric: true }));

    return {
      showId: show.id,
      name: show.name,
      clubName: show.organisation?.name ?? null,
      resultsHref: showResultsHref(show),
      /** Only for someone who paid for a catalogue, printed or online. */
      catalogueHref: withCatalogue.has(show.id) ? `/shows/${show.slug ?? show.id}/catalogue` : null,
      dogs,
    };
  });
}
