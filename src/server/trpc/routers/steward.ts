import { z } from 'zod';
import { SHOW_COLUMNS_FOR_PUBLIC_INCLUDE } from '../public-show-fields';
import { TRPCError } from '@trpc/server';
import { and, eq, ne, isNotNull, asc, sql, inArray } from 'drizzle-orm';
import { stewardProcedure, publicProcedure } from '../procedures';
import { createTRPCRouter } from '../init';
import type { Database } from '@/server/db';
import { ACHIEVEMENT_TYPES, awardLabel, getPlacementLabel, comparePlacing, type AchievementType } from '@/lib/placements';
import { awardsByHeading, type AwardHeading } from '@/lib/award-plan';
import { isMultiBreedShow } from '@/lib/class-order';
import { isShowDayReached } from '@/lib/date-utils';
import { resolveTopAwards } from '@/lib/top-awards';
import {
  shows,
  entries,
  entryClasses,
  showClasses,
  results,
  stewardAssignments,
  stewardBreedAssignments,
  classDefinitions,
  achievements,
  judges,
  judgeAssignments,
  memberships,
  critiqueDocuments,
} from '@/server/db/schema';
import { isUuid } from '@/lib/slugify';
import { buildJudgeBreedAndClassification, judgeClassificationWith, showCoatsWith } from '@/lib/judge-breed-classification';
import { buildClassLabelMap, svDisplayAge } from '@/lib/class-labels';
import { publicOrgColumns } from '../public-org-columns';
import { sendJudgeApprovalRequestEmail } from '@/server/services/email';
import { isLiveEntry } from '@/lib/entry-counts';
import { sortEntries } from '@/components/catalogue/catalogue-utils';
import { classResultsPublishState } from '@/lib/class-results-publish-state';
import { recordTopAward, removeTopAwardHolder } from '@/server/services/achievements';
import { getShowAwards, setShowAward, setShowAwardsPublished } from '@/server/services/show-awards';
import { recordSvMeasurement } from '@/server/services/sv-measurement';
import { formatSvMeasurement, svMeasurementBlock } from '@/lib/sv-measurement';
import { gradeHasNoPlacing, gradedByGradeAll, settleResultWrite } from '@/lib/sv-grading';
import { judgeForClass } from '@/lib/judging/class-judge';
import { classBreedHeading } from '@/lib/show-class-breed';

/** Resolve a show slug or UUID to a UUID */
async function resolveShowId(db: Database, idOrSlug: string): Promise<string> {
  if (isUuid(idOrSlug)) return idOrSlug;
  const show = await db.query.shows.findFirst({
    where: eq(shows.slug, idOrSlug),
    columns: { id: true },
  });
  if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
  return show.id;
}

/**
 * May this caller see exhibitor identities BEFORE show day?
 *
 * The lock itself is Amanda 2026-05-28: stewards meet the entry list for the
 * first time when they arrive on the day.
 *
 * Mandy 2026-08-21: "only me, Michael and the show secretary … I don't want any
 * of the other committee to be able to see who has entered at all."
 *
 * This used to pass ANY active member of the host organisation. That matched her
 * intent only by accident — the sole membership rows in existence were staff. A
 * membership is a CLUB membership (it carries an expiry, and drives the members'
 * entry discount), so the moment a club adds real members every one of them would
 * have silently gained an early view of the entry list, with nothing to announce
 * it.
 *
 * Who now gets through:
 *  - the founders (admin);
 *  - the show's named secretary (`shows.secretary_user_id`);
 *  - co-secretaries — the secretary ROLE plus an active membership of the host
 *    club. That is how a shared secretaryship is represented: South Western ran
 *    Denise Hensley (the show's secretary_user_id) alongside Ann Swift, who is a
 *    secretary-role member of the club and nothing else. Mandy confirmed that
 *    arrangement stays.
 *
 * Committee members and ordinary club members hold a membership but not the
 * secretary role, so the role check is what separates them. Verified against
 * live data before the change: nobody currently relying on the old rule lost
 * access.
 */
async function callerCanBypassShowDayLock(
  db: Database,
  userId: string,
  role: string,
  organisationId: string,
  showSecretaryUserId: string | null,
): Promise<boolean> {
  if (role === 'admin') return true;
  if (showSecretaryUserId && showSecretaryUserId === userId) return true;
  if (role !== 'secretary') return false;
  const membership = await db.query.memberships.findFirst({
    where: and(
      eq(memberships.userId, userId),
      eq(memberships.organisationId, organisationId),
      eq(memberships.status, 'active'),
    ),
    columns: { id: true },
  });
  return !!membership;
}

async function verifyStewardAssignment(
  db: Database,
  userId: string,
  showId: string
) {
  const assignment = await db.query.stewardAssignments.findFirst({
    where: and(
      eq(stewardAssignments.userId, userId),
      eq(stewardAssignments.showId, showId)
    ),
  });
  if (!assignment) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'You are not assigned as a steward for this show',
    });
  }
  return assignment;
}

/** Throws if results are locked (published). Stewards cannot edit results while published. */
async function assertResultsNotLocked(db: Database, showId: string) {
  const show = await db.query.shows.findFirst({
    where: eq(shows.id, showId),
    columns: { resultsLockedAt: true },
  });
  if (show?.resultsLockedAt) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Results are published and locked. The secretary must unpublish before changes can be made.',
    });
  }
}

/**
 * Non-throwing privilege check for the PUBLIC results procedures (getLiveResults,
 * getPublicShowAchievements). "Privileged" means the caller may see UNPUBLISHED
 * results/achievements. It must be: an admin, a steward ASSIGNED to this show, or
 * a secretary who is an active member of the show's org — NOT merely anyone
 * holding the steward/secretary role globally. Otherwise a steward/secretary of
 * club A could read club B's unpublished placements + BOB/BIS before they're
 * published (a pre-judging confidentiality leak). Returns false rather than
 * throwing, because these are public procedures: a logged-in steward viewing
 * another club's PUBLIC results page must still see the published results, just
 * not the unpublished ones.
 */
async function callerIsPrivilegedForShow(
  db: Database,
  userId: string | undefined,
  role: string | undefined,
  showId: string,
  organisationId: string,
): Promise<boolean> {
  if (role === 'admin') return true;
  if (!userId) return false;
  if (role === 'steward') {
    const assignment = await db.query.stewardAssignments.findFirst({
      where: and(eq(stewardAssignments.userId, userId), eq(stewardAssignments.showId, showId)),
      columns: { id: true },
    });
    return !!assignment;
  }
  if (role === 'secretary') {
    const membership = await db.query.memberships.findFirst({
      where: and(
        eq(memberships.userId, userId),
        eq(memberships.organisationId, organisationId),
        eq(memberships.status, 'active'),
      ),
      columns: { id: true },
    });
    return !!membership;
  }
  return false;
}

export const stewardRouter = createTRPCRouter({
  // ── Steward's assigned shows ──────────────────────────────
  getMyShows: stewardProcedure.query(async ({ ctx }) => {
    const assignments = await ctx.db.query.stewardAssignments.findMany({
      where: eq(stewardAssignments.userId, ctx.session.user.id),
      with: {
        show: {
          columns: SHOW_COLUMNS_FOR_PUBLIC_INCLUDE,
          with: {
            organisation: { columns: publicOrgColumns },
            venue: true,
          },
        },
        ring: true,
        breedAssignments: {
          with: { breed: true },
        },
      },
    });

    // Show all assigned shows except drafts and cancelled
    return assignments
      .filter((a) =>
        !['draft', 'cancelled'].includes(a.show.status)
      )
      .map((a) => ({
        ...a.show,
        ring: a.ring,
        assignmentId: a.id,
        breedAssignments: a.breedAssignments,
      }));
  }),

  // ── Classes for a show (with entry counts + results status) ──
  getShowClasses: stewardProcedure
    .input(z.object({ showId: z.string().uuid(), date: z.string().optional() }))
    .query(async ({ ctx, input }) => {
      const assignment = await verifyStewardAssignment(ctx.db, ctx.session.user.id, input.showId);

      // Check if this steward has breed-specific assignments
      const breedAssignments = await ctx.db.query.stewardBreedAssignments.findMany({
        where: eq(stewardBreedAssignments.stewardAssignmentId, assignment.id),
      });

      // If a date filter is provided, narrow to breeds assigned for that day
      const assignedBreedIds = breedAssignments.length > 0
        ? [...new Set(
            breedAssignments
              .filter((ba) => !input.date || ba.showDate === input.date)
              .map((ba) => ba.breedId)
          )]
        : null; // null = show all (no breed filtering)

      const [show, classes] = await Promise.all([
        ctx.db.query.shows.findFirst({
          where: eq(shows.id, input.showId),
          columns: { showScope: true },
          with: { breed: { columns: { name: true } } },
        }),
        ctx.db.query.showClasses.findMany({
          where: eq(showClasses.showId, input.showId),
          with: {
            classDefinition: true,
            breed: true,
            entryClasses: {
              with: {
                entry: {
                  columns: { id: true, status: true, deletedAt: true },
                },
                result: true,
              },
            },
          },
          orderBy: [asc(showClasses.sortOrder)],
        }),
      ]);

      // Filter to assigned breeds if applicable. Breed-null classes (Junior
      // Handling, Stakes, any-breed special awards) belong to no single breed, so
      // a breed-scoped steward must still see them — otherwise a steward assigned
      // to a breed would never see the show's JH classes.
      const filtered = assignedBreedIds
        ? classes.filter((sc) => !sc.breedId || assignedBreedIds.includes(sc.breedId))
        : classes;

      return filtered.map((sc) => {
        const confirmedEntries = sc.entryClasses.filter(
          (ec) => isLiveEntry(ec.entry)
        );
        const resultsRows = confirmedEntries
          .map((ec) => ec.result)
          .filter((r): r is NonNullable<typeof r> => r !== null);
        const resultsCount = resultsRows.length;
        const publishedResults = resultsRows.filter((r) => r.publishedAt !== null);
        // Per-class attendance (Mandy 2026-08-12): a dog absent from THIS
        // class still counts as forward in any other class she's entered in
        // (e.g. a Special Award), so this reads the entry_class row's own
        // flag, not the whole-entry roll-up.
        const absentCount = confirmedEntries.filter(
          (ec) => ec.absent
        ).length;
        // ONE owner — src/lib/class-results-publish-state.ts (CLAUDE.md,
        // "One owner per rule"). Published when every current result is
        // live, partially published when some are live, and "dirty" when
        // new results have been added since the steward last published.
        const publishState = classResultsPublishState({
          total: resultsCount,
          published: publishedResults.length,
        });

        return {
          id: sc.id,
          classNumber: sc.classNumber,
          classDefinition: sc.classDefinition,
          breed: sc.breed,
          breedHeading: classBreedHeading(show!, sc),
          sex: sc.sex,
          sortOrder: sc.sortOrder,
          entryCount: confirmedEntries.length,
          absentCount,
          resultsCount,
          hasResults: resultsCount > 0,
          ...publishState,
        };
      });
    }),

  // ── Entries in a class (for recording results) ──────────
  getClassEntries: stewardProcedure
    .input(z.object({ showClassId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      // Find the show for this class to verify assignment
      const showClass = await ctx.db.query.showClasses.findFirst({
        where: eq(showClasses.id, input.showClassId),
        with: {
          classDefinition: true,
          breed: true,
        },
      });

      if (!showClass) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Class not found' });
      }

      await verifyStewardAssignment(
        ctx.db,
        ctx.session.user.id,
        showClass.showId
      );

      // Fetch show scope and ruleset for placement rules, plus the bits we
      // need for the show-day lock (Amanda 2026-05-28): startDate determines
      // when exhibits unlock; organisationId determines who bypasses.
      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, showClass.showId),
        columns: {
          showScope: true,
          breedId: true,
          showRuleset: true,
          startDate: true,
          organisationId: true,
          secretaryUserId: true,
        },
      });

      // Lock exhibitor identities until the morning of the show. Host-club
      // secretaries and admins always bypass; stewards see the entry list
      // for the first time when they arrive on the day.
      if (show) {
        const dayReached = isShowDayReached(show.startDate);
        const canBypass = await callerCanBypassShowDayLock(
          ctx.db,
          ctx.session.user.id,
          ctx.session.user.role,
          show.organisationId,
          show.secretaryUserId ?? null,
        );
        if (!dayReached && !canBypass) {
          return {
            showClass: {
              id: showClass.id,
              showId: showClass.showId,
              classDefinition: showClass.classDefinition,
              breed: showClass.breed,
              sex: showClass.sex,
              showScope: show.showScope,
              showRuleset: show.showRuleset,
              isPublished: false,
              hasUnpublishedChanges: false,
            },
            judgeName: null,
            entries: [],
            lockedUntilShowDay: true,
            showStartDate: show.startDate,
          };
        }
      }

      // The judge of THIS class (judgeForClass, the one matcher), to check
      // breeder conflicts. It used to be "the first row naming the class's
      // breed": none on a single-breed show's breed-less classes (no check
      // at all), and possibly the Junior Handling judge where their row names
      // the breed.
      const showRows = await ctx.db.query.judgeAssignments.findMany({
        where: eq(judgeAssignments.showId, showClass.showId),
        with: { judge: { columns: { id: true, name: true } } },
      });
      const judgeName = judgeForClass(show ?? {}, showRows)(showClass)?.name ?? null;

      const classEntries = await ctx.db.query.entryClasses.findMany({
        where: eq(entryClasses.showClassId, input.showClassId),
        with: {
          entry: {
            with: {
              dog: {
                with: { breed: true },
              },
              exhibitor: { columns: { id: true, name: true } },
              juniorHandlerDetails: true,
            },
          },
          result: true,
        },
      });

      // Filter to confirmed, non-deleted entries
      const confirmed = classEntries.filter(
        (ec) => isLiveEntry(ec.entry)
      );

      // Publish status — derived from per-result publishedAt timestamps.
      // ONE owner — src/lib/class-results-publish-state.ts (CLAUDE.md, "One
      // owner per rule").
      const allResults = confirmed.map((ec) => ec.result).filter((r): r is NonNullable<typeof r> => r != null);
      const publishedResults = allResults.filter((r) => r.publishedAt !== null);
      const { isPublished, hasUnpublishedChanges } = classResultsPublishState({
        total: allResults.length,
        published: publishedResults.length,
      });

      return {
        showClass: {
          id: showClass.id,
          showId: showClass.showId,
          classDefinition: showClass.classDefinition,
          breed: showClass.breed,
          sex: showClass.sex,
          showScope: show?.showScope ?? 'general',
          showRuleset: show?.showRuleset ?? 'rkc',
          isPublished,
          hasUnpublishedChanges,
        },
        judgeName,
        lockedUntilShowDay: false as const,
        showStartDate: show?.startDate ?? null,
        entries: confirmed
          .sort((a, b) => {
            const aCat = Number(a.entry.catalogueNumber) || 9999;
            const bCat = Number(b.entry.catalogueNumber) || 9999;
            return aCat - bCat;
          })
          .map((ec) => {
            // For Junior Handler entries the "name" the steward needs to
            // see at ringside is the JH child handler's name, not the
            // owning user's name and not "Unknown" (which is what we
            // showed before because there's no Dog row attached to a JH
            // entry — Amanda flagged this in testing).
            const isJuniorHandler = ec.entry.entryType === 'junior_handler';
            const handlerName = ec.entry.juniorHandlerDetails?.handlerName ?? null;
            const displayName = isJuniorHandler
              ? handlerName ?? ec.entry.exhibitor.name
              : ec.entry.dog?.registeredName ?? 'Unknown';
            return {
              entryClassId: ec.id,
              entryId: ec.entry.id,
              dogId: ec.entry.dog?.id ?? null,
              catalogueNumber: ec.entry.catalogueNumber,
              entryType: ec.entry.entryType,
              isJuniorHandler,
              dogName: displayName,
              breederName: ec.entry.dog?.breederName ?? null,
              breedName: ec.entry.dog?.breed?.name ?? '',
              // For JH entries, the "exhibitor" line under the handler
              // name shows the parent/guardian (the user who entered)
              // so the steward knows who to talk to. For dog entries
              // it's the entering user as before.
              exhibitorName: ec.entry.exhibitor.name,
              // Per-class attendance (Mandy 2026-08-12) — this entry_class
              // row's own flag, not the whole-entry roll-up.
              absent: ec.absent,
              // SV height / chest depth (cm), Junior upwards — formatted
              // for the input boxes (lib/sv-measurement.ts).
              svHeightCm: formatSvMeasurement(ec.entry.svHeightCm),
              svDepthCm: formatSvMeasurement(ec.entry.svDepthCm),
              // Does this dog get height and depth boxes? The save's own rule.
              svMeasurable:
                svMeasurementBlock({
                  showRuleset: show?.showRuleset,
                  className: showClass.classDefinition?.name,
                  absent: ec.absent,
                  entry: ec.entry,
                }) === null,
              result: ec.result
                ? {
                    id: ec.result.id,
                    placement: ec.result.placement,
                    placementStatus: ec.result.placementStatus,
                    specialAward: ec.result.specialAward,
                    critiqueText: ec.result.critiqueText,
                    svGrade: ec.result.svGrade,
                  }
                : null,
            };
          }),
      };
    }),

  // ── Record / update a result ───────────────────────────
  /** SV height + chest depth for a dog from Junior upwards — the steward on
   *  the day or the secretary afterwards (Mandy, 30 Sept 2026). Who may, which
   *  dogs and what values: all in services/sv-measurement.ts. Both the steward
   *  class page and the secretary's Height and depth page save through here. */
  recordSvMeasurement: stewardProcedure
    .input(
      z.object({
        entryClassId: z.string().uuid(),
        // Leave one out and it stays as it is.
        heightCm: z.number().nullable().optional(),
        depthCm: z.number().nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) =>
      recordSvMeasurement(ctx.db, { userId: ctx.session.user.id, role: ctx.session.user.role }, input),
    ),

  recordResult: stewardProcedure
    .input(
      z.object({
        entryClassId: z.string().uuid(),
        // `placement` and `placementStatus` are mutually exclusive — an
        // entry is either numerically placed OR has a non-numeric
        // status ('withheld' / 'unplaced'), never both. Max 50 to allow
        // GSD-style "place every dog in the class" judging.
        // Leave it out to change only the award, grade or critique.
        placement: z.number().int().min(1).max(50).nullable().optional(),
        placementStatus: z.enum(['withheld', 'unplaced']).nullable().optional(),
        specialAward: z.string().nullable().optional(),
        critiqueText: z.string().nullable().optional(),
        winnerPhotoUrl: z.string().nullable().optional(),
        winnerPhotoStorageKey: z.string().nullable().optional(),
        svGrade: z
          .enum(['v', 'sg', 'g', 'a', 'm', 'u', 'vp', 'p', 'wv', 'disqualified'])
          .nullable()
          .optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Verify this entry class exists, is confirmed, and get its show
      const ec = await ctx.db.query.entryClasses.findFirst({
        where: eq(entryClasses.id, input.entryClassId),
        with: {
          showClass: true,
          entry: { columns: { status: true, deletedAt: true } },
          result: { columns: { placement: true, placementStatus: true, svGrade: true } },
        },
      });

      if (!ec) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Entry class not found',
        });
      }
      if (gradeHasNoPlacing(input, ec.result)) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'This dog has no placing now, so somebody else has changed its result. Check it before giving it a grade.',
        });
      }

      // Placing, status and grade as they will be stored — the one rule
      // (lib/sv-grading.ts settleResultWrite): a Disqualified grade takes the
      // placing away, and a placing or Withheld clears a stored Disqualified,
      // so a placed dog is never Disqualified (Mandy, 16 Nov 2026: "not 3rd
      // disqualified"). Settled first, so the slot-clash check below sees the
      // placing that will actually be written.
      const settled = settleResultWrite(input, ec.result);

      if (!isLiveEntry(ec.entry)) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Cannot record result for a non-confirmed entry',
        });
      }

      // Dogs marked absent shouldn't receive placements. The UI dims
      // absent rows but that's CSS-only — a direct API call with the
      // entryClassId still lands here, so we need a server-side guard
      // to prevent ghost placements for no-shows. Per-class (Mandy
      // 2026-08-12): a dog absent from her breed class can still be placed
      // in a Special Award class at the same show, so this checks THIS
      // class's own flag, not the whole-entry roll-up.
      if (ec.absent) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Cannot record a placement for an absent entry',
        });
      }

      await verifyStewardAssignment(
        ctx.db,
        ctx.session.user.id,
        ec.showClass.showId
      );

      await assertResultsNotLocked(ctx.db, ec.showClass.showId);

      // Guard against two dogs landing in the same placement slot. Rapid taps
      // on one phone, or two stewards recording the same class at once, can both
      // write e.g. placement=1 — and the ladder renders one dog per slot, so the
      // loser silently vanishes. Reject a numeric placement that another entry in
      // THIS class already holds, in plain English the steward can act on.
      if (settled.placement != null) {
        const clash = await ctx.db
          .select({ catalogueNumber: entries.catalogueNumber })
          .from(results)
          .innerJoin(entryClasses, eq(entryClasses.id, results.entryClassId))
          .innerJoin(entries, eq(entries.id, entryClasses.entryId))
          .where(
            and(
              eq(entryClasses.showClassId, ec.showClassId),
              ne(entryClasses.id, input.entryClassId),
              eq(results.placement, settled.placement),
            ),
          )
          .limit(1);
        if (clash.length > 0) {
          const cat = clash[0]!.catalogueNumber;
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `${getPlacementLabel(settled.placement)} is already taken by #${cat ?? '—'} — clear it first.`,
          });
        }
      }

      // Upsert the result. On an existing result, change ONLY the fields the
      // caller sent — a field left out means "leave it as it is", a field sent
      // as null means "clear it". The steward screen saves partial results
      // (the grade dropdown doesn't send the critique or winner photo; the
      // special-award dialog doesn't send the grade), and writing every
      // unsent field as blank silently erased a judge's critique and the
      // winner photo whenever a grade was changed (found 25 Sept 2026).
      // Placing, status and grade come from `settled` above (a numeric placing
      // always clears withheld/unplaced — the two are mutually exclusive).
      const changes = {
        placement: settled.placement,
        ...(settled.placementStatus !== undefined ? { placementStatus: settled.placementStatus } : {}),
        ...(input.specialAward !== undefined ? { specialAward: input.specialAward } : {}),
        ...(input.critiqueText !== undefined ? { critiqueText: input.critiqueText } : {}),
        ...(input.winnerPhotoUrl !== undefined ? { winnerPhotoUrl: input.winnerPhotoUrl } : {}),
        ...(input.winnerPhotoStorageKey !== undefined
          ? { winnerPhotoStorageKey: input.winnerPhotoStorageKey }
          : {}),
        ...(settled.svGrade !== undefined ? { svGrade: settled.svGrade } : {}),
        recordedBy: ctx.session.user.id,
        recordedAt: new Date(),
      };
      const [result] = await ctx.db
        .insert(results)
        .values({ entryClassId: input.entryClassId, ...changes })
        .onConflictDoUpdate({ target: results.entryClassId, set: changes })
        .returning();

      // Auto-start the show. The first placing recorded on show day flips an
      // entries_closed show to in_progress, so a remote secretary never has to
      // remember to "start" it — and the end-of-day Publish Results (which needs
      // in_progress) just works. The steward fairness lock already blocks
      // recording before show day, but we guard on BOTH the date and the status
      // so this is the only transition ever made: entries_closed → in_progress,
      // never backwards, and draft/completed/cancelled are left untouched. The
      // status condition in the WHERE keeps it idempotent and race-safe.
      const showForStart = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, ec.showClass.showId),
        columns: { status: true, startDate: true },
      });
      if (showForStart?.status === 'entries_closed' && isShowDayReached(showForStart.startDate)) {
        await ctx.db
          .update(shows)
          .set({ status: 'in_progress' })
          .where(and(eq(shows.id, ec.showClass.showId), eq(shows.status, 'entries_closed')));
      }

      return result!;
    }),

  // ── Publish / unpublish a single class's results (steward-side) ──
  publishClassResults: stewardProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        showClassId: z.string().uuid(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyStewardAssignment(ctx.db, ctx.session.user.id, input.showId);
      await assertResultsNotLocked(ctx.db, input.showId);

      const now = new Date();
      try {
        await ctx.db.execute(sql`
          UPDATE results r
          SET published_at = ${now.toISOString()}::timestamptz
          FROM entry_classes ec
          JOIN entries e ON ec.entry_id = e.id
          WHERE r.entry_class_id = ec.id
            AND e.show_id = ${input.showId}
            AND ec.show_class_id = ${input.showClassId}
            AND r.published_at IS NULL
        `);
      } catch (error) {
        console.error('[steward.publishClassResults] SQL error:', error);
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Failed to publish class results. Please try again.',
        });
      }

      return { published: true, classId: input.showClassId };
    }),

  unpublishClassResults: stewardProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        showClassId: z.string().uuid(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyStewardAssignment(ctx.db, ctx.session.user.id, input.showId);
      await assertResultsNotLocked(ctx.db, input.showId);

      try {
        await ctx.db.execute(sql`
          UPDATE results r
          SET published_at = NULL
          FROM entry_classes ec
          JOIN entries e ON ec.entry_id = e.id
          WHERE r.entry_class_id = ec.id
            AND e.show_id = ${input.showId}
            AND ec.show_class_id = ${input.showClassId}
        `);
      } catch (error) {
        console.error('[steward.unpublishClassResults] SQL error:', error);
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Failed to unpublish results. Please try again.',
        });
      }

      return { unpublished: true, classId: input.showClassId };
    }),

  // ── Update winner photo only (no data loss) ──────────────
  updateWinnerPhoto: stewardProcedure
    .input(
      z.object({
        entryClassId: z.string().uuid(),
        winnerPhotoUrl: z.string().nullable(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.db.query.results.findFirst({
        where: eq(results.entryClassId, input.entryClassId),
        with: { entryClass: { with: { showClass: true } } },
      });
      if (!existing) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Result not found — record a placement first',
        });
      }
      const showId = (existing as typeof existing & { entryClass: { showClass: { showId: string } } }).entryClass.showClass.showId;
      await verifyStewardAssignment(ctx.db, ctx.session.user.id, showId);
      await assertResultsNotLocked(ctx.db, showId);
      const [updated] = await ctx.db
        .update(results)
        .set({ winnerPhotoUrl: input.winnerPhotoUrl })
        .where(eq(results.entryClassId, input.entryClassId))
        .returning();
      return updated!;
    }),

  // ── Remove a result ────────────────────────────────────
  removeResult: stewardProcedure
    .input(z.object({ entryClassId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const ec = await ctx.db.query.entryClasses.findFirst({
        where: eq(entryClasses.id, input.entryClassId),
        with: { showClass: true },
      });

      if (!ec) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Entry class not found',
        });
      }

      await verifyStewardAssignment(
        ctx.db,
        ctx.session.user.id,
        ec.showClass.showId
      );

      await assertResultsNotLocked(ctx.db, ec.showClass.showId);

      await ctx.db
        .delete(results)
        .where(eq(results.entryClassId, input.entryClassId));

      return { removed: true };
    }),

  // ── Bulk-set the SV grade for every placed dog in a class ──────
  // SV stewards often grade most of a class the same (e.g. all SG) then
  // tweak the odd one (Amanda 2026-05-28). Grades only the dogs that take a
  // ranked grade (lib/sv-grading.ts gradedByGradeAll: placed, not
  // Disqualified) and are present — never a withheld, unplaced, absent or
  // Disqualified dog. It used to grade every recorded result, so the
  // Unplaced dog Mandy's steward had disqualified got a V too (16 Nov 2026).
  // Disqualified is not a bulk grade. Placements are left untouched.
  setClassGrades: stewardProcedure
    .input(
      z.object({
        showClassId: z.string().uuid(),
        svGrade: z.enum(['v', 'sg', 'g', 'a', 'm', 'u', 'vp', 'p', 'wv']).nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const sc = await ctx.db.query.showClasses.findFirst({
        where: eq(showClasses.id, input.showClassId),
        columns: { id: true, showId: true },
      });
      if (!sc) throw new TRPCError({ code: 'NOT_FOUND', message: 'Class not found' });
      await verifyStewardAssignment(ctx.db, ctx.session.user.id, sc.showId);
      await assertResultsNotLocked(ctx.db, sc.showId);

      const ecRows = await ctx.db.query.entryClasses.findMany({
        where: eq(entryClasses.showClassId, input.showClassId),
        columns: { id: true, absent: true },
        with: { result: { columns: { placement: true, svGrade: true } } },
      });
      const ecIds = ecRows
        .filter(gradedByGradeAll)
        .map((ec) => ec.id);
      if (ecIds.length === 0) return { updated: 0 };

      const updated = await ctx.db
        .update(results)
        .set({ svGrade: input.svGrade })
        .where(inArray(results.entryClassId, ecIds))
        .returning({ id: results.id });
      return { updated: updated.length };
    }),

  // ── Mark a class attendance absent/present ──────────────
  // Attendance is per CLASS, not per entry (Mandy 2026-08-12, real incident):
  // a dog can be absent from her breed class but shown — and placed — in a
  // Special Award class at the same show. `entryClasses.absent` is now the
  // authoritative flag; `entries.absent` is kept as a whole-show roll-up
  // (true only once every one of the entry's classes is absent) so
  // entry-level readers (financial counts, refund UIs, the RKC SH01 dog
  // count) keep today's meaning unchanged.
  markAbsent: stewardProcedure
    .input(
      z.object({
        entryClassId: z.string().uuid(),
        absent: z.boolean(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const ec = await ctx.db.query.entryClasses.findFirst({
        where: eq(entryClasses.id, input.entryClassId),
        with: {
          showClass: { columns: { showId: true } },
          entry: { columns: { id: true } },
        },
      });

      if (!ec) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Entry class not found' });
      }

      const showId = ec.showClass.showId;
      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, showId),
        columns: { status: true },
      });
      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      // A cancelled show never happened — attendance is meaningless. A
      // COMPLETED show, though, is exactly the case that motivated this
      // change: a secretary discovers after the fact (an RKC query, a
      // steward's note) that attendance was recorded wrong for one class,
      // and needs to fix it — as long as results aren't published+locked
      // (checked below), which is the real "no more changes" gate.
      if (show.status === 'cancelled') {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Cannot modify attendance for a cancelled show',
        });
      }

      await verifyStewardAssignment(ctx.db, ctx.session.user.id, showId);
      await assertResultsNotLocked(ctx.db, showId);

      const updated = await ctx.db.transaction(async (tx) => {
        const [updatedEntryClass] = await tx
          .update(entryClasses)
          .set({ absent: input.absent })
          .where(eq(entryClasses.id, input.entryClassId))
          .returning();

        // Roll up to the whole-entry flag: absent only once EVERY class
        // for this entry is absent — one dog left present in one class
        // (e.g. the Special Award she still walked) means she's not a
        // whole-show absentee.
        const siblingClasses = await tx.query.entryClasses.findMany({
          where: eq(entryClasses.entryId, ec.entry.id),
          columns: { absent: true },
        });
        const allClassesAbsent =
          siblingClasses.length > 0 && siblingClasses.every((sc) => sc.absent);

        const [updatedEntry] = await tx
          .update(entries)
          .set({ absent: allClassesAbsent })
          .where(eq(entries.id, ec.entry.id))
          .returning();

        return { entryClass: updatedEntryClass!, entry: updatedEntry! };
      });

      return updated;
    }),

  // ── BOB / BIS / Group achievements ──────────────────────
  // Recording goes through `recordTopAward` — the same owner the secretary
  // results page uses — so the entry check, the sex rule and which previous
  // holder is replaced cannot drift between the two screens. The steward's
  // one difference is kept here: nothing changes once results are locked.
  recordAchievement: stewardProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        dogId: z.string().uuid(),
        type: z.enum(ACHIEVEMENT_TYPES),
        date: z.string(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyStewardAssignment(ctx.db, ctx.session.user.id, input.showId);
      await assertResultsNotLocked(ctx.db, input.showId);
      return recordTopAward(ctx.db, input);
    }),

  /** A group or all-breed show's awards, for the awards screen (services/show-awards.ts). */
  getShowAwards: stewardProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyStewardAssignment(ctx.db, ctx.session.user.id, input.showId);
      return getShowAwards(ctx.db, input.showId);
    }),

  setShowAward: stewardProcedure
    .input(z.object({ showId: z.string().uuid(), slotKey: z.string().min(1), dogId: z.string().uuid().nullable() }))
    .mutation(async ({ ctx, input }) => {
      await verifyStewardAssignment(ctx.db, ctx.session.user.id, input.showId);
      await assertResultsNotLocked(ctx.db, input.showId);
      await setShowAward(ctx.db, input);
    }),

  setShowAwardsPublished: stewardProcedure
    .input(z.object({ showId: z.string().uuid(), areaKey: z.string().min(1), published: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      await verifyStewardAssignment(ctx.db, ctx.session.user.id, input.showId);
      await assertResultsNotLocked(ctx.db, input.showId);
      await setShowAwardsPublished(ctx.db, input);
    }),

  removeAchievement: stewardProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        dogId: z.string().uuid(),
        type: z.enum(ACHIEVEMENT_TYPES),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyStewardAssignment(ctx.db, ctx.session.user.id, input.showId);
      await assertResultsNotLocked(ctx.db, input.showId);
      await removeTopAwardHolder(ctx.db, { showId: input.showId, dogId: input.dogId, type: input.type });
      return { removed: true };
    }),

  /** Publish a single top-level achievement to the public results page.
   *  Per Amanda 2026-05-28: stewards release awards class-by-class, e.g.
   *  Dog CC + Reserve + Best Puppy Dog right after the male classes. */
  publishAchievement: stewardProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        dogId: z.string().uuid(),
        type: z.enum(ACHIEVEMENT_TYPES),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await verifyStewardAssignment(ctx.db, ctx.session.user.id, input.showId);
      await assertResultsNotLocked(ctx.db, input.showId);

      await ctx.db
        .update(achievements)
        .set({ publishedAt: new Date() })
        .where(
          and(
            eq(achievements.showId, input.showId),
            eq(achievements.dogId, input.dogId),
            eq(achievements.type, input.type),
          ),
        );

      return { published: true };
    }),

  /** Pull a published achievement back to draft. */
  unpublishAchievement: stewardProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        dogId: z.string().uuid(),
        type: z.enum(ACHIEVEMENT_TYPES),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await verifyStewardAssignment(ctx.db, ctx.session.user.id, input.showId);
      await assertResultsNotLocked(ctx.db, input.showId);

      await ctx.db
        .update(achievements)
        .set({ publishedAt: null })
        .where(
          and(
            eq(achievements.showId, input.showId),
            eq(achievements.dogId, input.dogId),
            eq(achievements.type, input.type),
          ),
        );

      return { unpublished: true };
    }),

  getPublicShowAchievements: publicProcedure
    .input(z.object({ showId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const showId = await resolveShowId(ctx.db, input.showId);

      // Per-achievement publication (Amanda 2026-05-28): stewards release
      // top awards as the day progresses. Non-privileged callers only see
      // achievements that have been explicitly published; admins, the show's
      // own stewards, and its host-org secretaries see the full picture for
      // editing — scoped to THIS show, not by global role (else a rival club's
      // secretary/steward could read unpublished BOB/BIS before publication).
      const achShow = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, showId),
        columns: { organisationId: true, showType: true, showScope: true, showRuleset: true, scheduleData: true },
      });
      const isPrivileged = achShow
        ? await callerIsPrivilegedForShow(
            ctx.db, ctx.session?.user?.id, ctx.session?.user?.role, showId, achShow.organisationId,
          )
        : false;

      const rows = await ctx.db.query.achievements.findMany({
        where: eq(achievements.showId, showId),
        with: {
          dog: {
            with: { breed: { with: { group: { columns: { name: true } } } } },
          },
        },
      });

      const visible = isPrivileged ? rows : rows.filter((a) => a.publishedAt !== null);

      // A group or all-breed show's awards go under headings: Best in Show,
      // each group, each breed (lib/award-plan.ts).
      if (achShow && isMultiBreedShow(achShow)) {
        const read = (a: (typeof visible)[number]) => ({ type: a.type, details: a.details, breedName: a.dog?.breed?.name, groupName: a.dog?.breed?.group?.name });
        return awardsByHeading(visible, read).flatMap(({ kind, title, awards }) =>
          awards.map((a) => ({ ...a, awardName: awardLabel(a, read(a).groupName) as string | null, heading: { kind, title } as AwardHeading | null })),
        );
      }

      // The secretary's configured Best Awards list is the source of truth for
      // ORDER and DISPLAY NAME — mirrors resolveTopAwards, used by the secretary
      // results page and steward ringside page, so all three surfaces agree
      // (Mandy 2026-07-27: same disease as the catalogue/judges-book, 9a6a475).
      // Types outside the configured list are NEVER dropped — grouping is
      // labelling only, never gating — they just sort after the configured ones.
      const topAwards = resolveTopAwards(
        achShow?.showType,
        achShow?.scheduleData?.bestAwards ?? [],
        achShow?.showRuleset,
      );
      const orderByType = new Map(topAwards.map((a, i) => [a.type, i]));
      const nameByType = new Map(topAwards.map((a) => [a.type, a.name]));

      return [...visible]
        .map((a) => ({ ...a, awardName: nameByType.get(a.type as AchievementType) ?? null, heading: null as AwardHeading | null }))
        .sort((a, b) => {
          const ai = orderByType.get(a.type as AchievementType) ?? Number.MAX_SAFE_INTEGER;
          const bi = orderByType.get(b.type as AchievementType) ?? Number.MAX_SAFE_INTEGER;
          return ai - bi;
        });
    }),

  // ── Public: live results for a show ─────────────────────
  getLiveResults: publicProcedure
    .input(z.object({ showId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const showId = await resolveShowId(ctx.db, input.showId);
      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, showId),
        with: { organisation: { columns: publicOrgColumns }, venue: true, breed: { columns: { name: true } } },
      });

      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      // Check if caller is privileged for THIS show (admin, an assigned steward,
      // or the host-org secretary) — scoped, not by global role, so a rival
      // club's steward/secretary can't read unpublished results before they're
      // published. Non-privileged callers (incl. logged-in stewards of OTHER
      // shows) see published results only, exactly like the public.
      const isPrivileged = await callerIsPrivilegedForShow(
        ctx.db, ctx.session?.user?.id, ctx.session?.user?.role, showId, show.organisationId,
      );

      // Per-result publication: public users only see results with publishedAt set.
      // Privileged users see all results.

      const classes = await ctx.db.query.showClasses.findMany({
        where: eq(showClasses.showId, showId),
        with: {
          classDefinition: true,
          breed: true,
          entryClasses: {
            with: {
              entry: {
                columns: {
                  id: true,
                  catalogueNumber: true,
                  status: true,
                  deletedAt: true,
                  dogId: true,
                  entryType: true,
                },
                with: {
                  dog: {
                    columns: { id: true, registeredName: true, sex: true, dateOfBirth: true },
                    with: { breed: true },
                  },
                  exhibitor: { columns: { name: true } },
                  juniorHandlerDetails: true,
                },
              },
              result: true,
            },
          },
        },
        orderBy: [asc(showClasses.sortOrder)],
      });

      // Canonical per-class label ("11a"/"11b" on wusv shows, plain
      // classNumber on RKC) — single source of truth shared with the
      // schedule/catalogue/judges-book/prize-cards/ring-board/reports.
      // Also carries the coat type so a wusv show's two same-age/sex
      // classes (Long Coat / Short Coat) are visibly distinct on results
      // (Mandy, NE Regional 5 Sept 2026 — two identical-looking cards).
      const classLabelMap = buildClassLabelMap(classes, show.showRuleset);

      // Build results grouped by breed → class
      const breedGroups = new Map<
        string,
        {
          breedName: string;
          classes: {
            classId: string;
            className: string;
            classNumber: number | null;
            classLabel: string;
            svCoatType: 'stock' | 'long_stock' | null;
            sex: string | null;
            entriesCount: number;
            dogsForward: number;
            // True when the class was reached (it has at least one confirmed
            // entry) but every one of those entries was marked absent, so
            // there is nothing to place — distinct from "not judged yet",
            // which must never render the same way (Mandy, NE Regional 5
            // Sept 2026: class 6b vanished and she couldn't tell which case
            // it was).
            allAbsent: boolean;
            // Who was absent from THIS class, in catalogue-number order
            // (Mandy 8076, 21 Oct 2026). Rides on the class card, so it is
            // visible exactly when the card is and never on its own.
            absentees: {
              entryClassId: string;
              catalogueNumber: string | null;
              dogName: string;
            }[];
            results: {
              entryClassId: string;
              placement: number | null;
              placementStatus: 'withheld' | 'unplaced' | null;
              svGrade: string | null;
              specialAward: string | null;
              critiqueText: string | null;
              winnerPhotoUrl: string | null;
              catalogueNumber: string | null;
              dogId: string | null;
              dogName: string;
              exhibitorName: string;
            }[];
          }[];
        }
      >();

      // The name a results line shows: the handler for a Junior Handling
      // entry, the dog for everything else. Placings and absentees both
      // print it, so they cannot name the same entry two ways.
      type LiveEntry = (typeof classes)[number]['entryClasses'][number]['entry'];
      const entryDisplayName = (entry: LiveEntry) =>
        entry.entryType === 'junior_handler'
          ? (entry.juniorHandlerDetails?.handlerName ?? entry.exhibitor?.name ?? 'Unknown Handler')
          : (entry.dog?.registeredName ?? 'Unknown');

      for (const sc of classes) {
        const breedName = classBreedHeading(show, sc);

        if (!breedGroups.has(breedName)) {
          breedGroups.set(breedName, { breedName, classes: [] });
        }

        // Count confirmed entries and dogs forward (present, not absent).
        // Per-class (Mandy 2026-08-12): a dog absent from THIS class still
        // counts forward in any other class she's entered in.
        const confirmedEntries = sc.entryClasses.filter(
          (ec) => isLiveEntry(ec.entry)
        );
        const dogsForward = confirmedEntries.filter(
          (ec) => !ec.absent
        ).length;

        const classResults = sc.entryClasses
          .filter(
            (ec) =>
              ec.result !== null &&
              isLiveEntry(ec.entry) &&
              // An absent dog is never placed — if a placement was recorded and
              // then the dog marked absent, the stale result must not surface as
              // a winner on public/live results.
              !ec.absent &&
              // Public users only see published results
              (isPrivileged || ec.result!.publishedAt !== null)
          )
          .map((ec) => ({
            entryClassId: ec.id,
            placement: ec.result!.placement,
            placementStatus:
              ec.result!.placementStatus === 'withheld' || ec.result!.placementStatus === 'unplaced'
                ? (ec.result!.placementStatus as 'withheld' | 'unplaced')
                : null,
            svGrade: ec.result!.svGrade ?? null,
            specialAward: ec.result!.specialAward,
            critiqueText: ec.result!.critiqueText,
            winnerPhotoUrl: ec.result!.winnerPhotoUrl,
            catalogueNumber: ec.entry.catalogueNumber,
            dogId: ec.entry.dog?.id ?? null,
            dogName: entryDisplayName(ec.entry),
            dogSex: ec.entry.dog?.sex ?? null,
            dogDateOfBirth: ec.entry.dog?.dateOfBirth ?? null,
            exhibitorName: ec.entry.exhibitor?.name ?? '',
          }))
          // 1st, 2nd, 3rd…, then withheld/unplaced at the end.
          .sort((a, b) => comparePlacing(a.placement, b.placement));

        // A class with no results shows only when it was actually reached:
        // at least one confirmed entry, and EVERY confirmed entry in it is
        // marked absent (nobody turned up — nothing left to record). Still
        // hide a class with entries but no results and no absences (simply
        // not judged yet) and a class with no entries at all. This is pure
        // attendance data — `entriesCount`/`dogsForward` above are already
        // computed unconditionally for every class regardless of caller
        // privilege, so surfacing them here for an all-absent class adds no
        // new leak: the per-result publishedAt gate above is untouched, and
        // an all-absent class by definition has zero non-absent entries, so
        // there is never a withheld/unpublished result riding along with it.
        const allAbsent = confirmedEntries.length > 0 && confirmedEntries.every((ec) => ec.absent);

        // An all-absent class is reached via attendance, not a published
        // result, so it has no result row to carry the usual publishedAt
        // gate. Add the show-day lock as its stand-in: don't surface entry
        // counts for an all-absent class before the show has actually
        // started (or its results are already published) — an absence
        // keyed in early (a pre-show withdrawal, a steward testing the app
        // the night before) must not reveal that class's entry count to the
        // public ahead of the steward fairness lock that guards entry lists
        // everywhere else. Privileged callers (the show's own steward/
        // secretary/admin) see it regardless, same as unpublished results.
        const showHasStarted =
          show.status === 'in_progress' || show.status === 'completed' || show.resultsPublishedAt !== null;
        const allAbsentVisible = allAbsent && (isPrivileged || showHasStarted);

        // The same confirmed entries `dogsForward` counts, so "5 presented /
        // 8 entered" and three absentees can never disagree. Numeric-aware
        // sort: catalogue numbers are text, and "10" must follow "9".
        const absentees = sortEntries(
          confirmedEntries
            .filter((ec) => ec.absent)
            .map((ec) => ({
              entryClassId: ec.id,
              catalogueNumber: ec.entry.catalogueNumber,
              dogName: entryDisplayName(ec.entry),
            })),
        );

        if (classResults.length > 0 || allAbsentVisible) {
          breedGroups.get(breedName)!.classes.push({
            classId: sc.id,
            allAbsent,
            absentees,
            // Strip the "SV " disambiguation prefix some sv_age defs carry
            // ("SV Yearling", "SV Junior") — the catalogue/schedule/judges-
            // book already do this via the same helper; results were the one
            // surface left printing "SV Yearling" next to a plain "Adult"
            // (Mandy, NE Regional 5 Sept 2026 screenshot). No-op for any
            // name without the prefix, so RKC classes are unaffected.
            className: svDisplayAge(sc.classDefinition.name),
            classNumber: sc.classNumber,
            classLabel: classLabelMap.get(sc.id) ?? (sc.classNumber != null ? String(sc.classNumber) : ''),
            svCoatType: sc.svCoatType ?? null,
            sex: sc.sex,
            entriesCount: confirmedEntries.length,
            dogsForward,
            results: classResults,
          });
        }
      }

      // Fetch breed-level and show-level achievements
      const showAchievements = await ctx.db.query.achievements.findMany({
        where: eq(achievements.showId, showId),
        with: {
          dog: {
            columns: { id: true, registeredName: true },
          },
        },
      });

      const sortedGroups = Array.from(breedGroups.values()).sort((a, b) =>
        a.breedName.localeCompare(b.breedName)
      );

      // Published judge critique overviews ("opening remarks") — the
      // secretary's Publish Critiques action IS the public-visibility gate
      // here (a separate document per judge, published independently of the
      // steward's own results-publish flow). Per-placement critique text
      // rides the existing results.publishedAt gate above and needs no
      // change. No organisation columns — this is a public procedure.
      const publishedCritiqueDocs = await ctx.db.query.critiqueDocuments.findMany({
        where: and(eq(critiqueDocuments.showId, showId), eq(critiqueDocuments.status, 'published')),
        columns: { overviewText: true },
        with: { judge: { columns: { name: true } } },
      });
      const critiqueOverviews = publishedCritiqueDocs
        .filter((d) => d.overviewText?.trim())
        .map((d) => ({ judgeName: d.judge.name, overviewText: d.overviewText!.trim() }));

      // For public users: if no results are visible, show unpublished message
      const hasVisibleResults = sortedGroups.some((g) => g.classes.length > 0);
      if (!isPrivileged && !hasVisibleResults) {
        return {
          show: {
            id: show.id,
            name: show.name,
            startDate: show.startDate,
            endDate: show.endDate,
            status: show.status,
            showRuleset: show.showRuleset,
            organisation: show.organisation,
            venue: show.venue,
            resultsPublishedAt: show.resultsPublishedAt,
          },
          breedGroups: [],
          achievements: [],
          // A judge's opening remarks can name winners — they must never
          // show to the public before the results themselves are published.
          critiqueOverviews: [],
          unpublished: true as const,
        };
      }

      return {
        show: {
          id: show.id,
          name: show.name,
          startDate: show.startDate,
          endDate: show.endDate,
          status: show.status,
          showRuleset: show.showRuleset,
          organisation: show.organisation,
          venue: show.venue,
          resultsPublishedAt: show.resultsPublishedAt,
        },
        breedGroups: sortedGroups,
        achievements: showAchievements
          // Mirror getPublicShowAchievements: non-privileged callers only see
          // achievements the steward has explicitly published.
          .filter((a) => isPrivileged || a.publishedAt !== null)
          .map((a) => ({
            id: a.id,
            type: a.type,
            dogId: a.dogId,
            dogName: a.dog?.registeredName ?? 'Unknown',
            details: a.details as Record<string, unknown> | null,
          })),
        critiqueOverviews,
        unpublished: false as const,
      };
    }),

  // ── Public: results summary (progress indicator) ────────
  getResultsSummary: publicProcedure
    .input(z.object({ showId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const showId = await resolveShowId(ctx.db, input.showId);
      const classes = await ctx.db.query.showClasses.findMany({
        where: eq(showClasses.showId, showId),
        with: {
          entryClasses: {
            with: {
              entry: {
                columns: { status: true, deletedAt: true },
              },
              result: true,
            },
          },
        },
      });

      // A class counts as "judged" if it has at least one result
      const totalClasses = classes.length;
      const judgedClasses = classes.filter((sc) =>
        sc.entryClasses.some(
          (ec) =>
            ec.result !== null &&
            isLiveEntry(ec.entry)
        )
      ).length;

      return {
        totalClasses,
        judgedClasses,
      };
    }),

  // ── Get achievements for a show (steward-scoped) ────────
  getShowAchievements: stewardProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyStewardAssignment(
        ctx.db,
        ctx.session.user.id,
        input.showId
      );

      const showAchievements = await ctx.db.query.achievements.findMany({
        where: eq(achievements.showId, input.showId),
        with: {
          dog: {
            columns: { id: true, registeredName: true },
          },
        },
      });

      return showAchievements;
    }),

  // ── Submit results for judge approval ──────────────────
  submitForJudgeApproval: stewardProcedure
    .input(z.object({ showId: z.string().uuid(), judgeId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyStewardAssignment(ctx.db, ctx.session.user.id, input.showId);

      // Find all assignments for this judge/show
      const assignments = await ctx.db.query.judgeAssignments.findMany({
        where: and(
          eq(judgeAssignments.showId, input.showId),
          eq(judgeAssignments.judgeId, input.judgeId)
        ),
        with: judgeClassificationWith,
      });

      if (assignments.length === 0) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'No assignments found for this judge at this show',
        });
      }

      // Get judge details
      const judge = await ctx.db.query.judges.findFirst({
        where: eq(judges.id, input.judgeId),
      });

      if (!judge?.contactEmail) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'This judge does not have an email address on file. Please ask the secretary to add one.',
        });
      }

      // Don't fire an approval email before anything has been judged — the button
      // is live from first page load, and one accidental tap at 9am would ask the
      // judge to confirm an empty result sheet. Guard at show level (the target is
      // single-judge shows where the judge judges everything); per-judge scoping
      // for breed-null classes is deferred (see H6).
      const [resultCount] = await ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(results)
        .innerJoin(entryClasses, eq(entryClasses.id, results.entryClassId))
        .innerJoin(entries, eq(entries.id, entryClasses.entryId))
        .where(and(eq(entries.showId, input.showId), eq(entries.status, 'confirmed')));
      if ((resultCount?.n ?? 0) === 0) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Record at least one result before submitting for the judge’s approval.',
        });
      }

      // Get show details for the email
      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        with: { organisation: true, venue: true, breed: true, ...showCoatsWith },
      });

      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      // Generate a shared approval token for all assignments
      const crypto = await import('crypto');
      const sharedToken = crypto.randomUUID();

      // One builder for what a judge judges — a breed-id filter here told a
      // Junior Handling judge (breed-null assignment) they judged "All
      // breeds" (Mandy, 2026-08-03).
      const { breedLine, classificationLine } = buildJudgeBreedAndClassification(
        assignments,
        show.breed ? [show.breed.name] : [],
        show,
      );

      // Send approval email FIRST — if it fails, DB stays clean and steward can retry
      try {
        await sendJudgeApprovalRequestEmail({
          judge: { name: judge.name, email: judge.contactEmail },
          show: {
            name: show.name,
            startDate: show.startDate,
            slug: show.slug,
            id: show.id,
            secretaryEmail: show.secretaryEmail,
            organisation: show.organisation,
          },
          approvalToken: sharedToken,
          breedLine,
          classificationLine,
        });
      } catch (error) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: `Could not send approval email to ${judge.contactEmail}. Please check the address and try again.`,
          cause: error,
        });
      }

      // Email went out — record it
      await ctx.db
        .update(judgeAssignments)
        .set({
          approvalToken: sharedToken,
          approvalStatus: 'pending',
          approvalSentAt: new Date(),
        })
        .where(
          and(
            eq(judgeAssignments.showId, input.showId),
            eq(judgeAssignments.judgeId, input.judgeId)
          )
        );

      return { sent: true, judgeEmail: judge.contactEmail };
    }),

  // ── Get judge approval status for a show ───────────────
  getJudgeApprovalStatus: stewardProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyStewardAssignment(ctx.db, ctx.session.user.id, input.showId);

      const assignments = await ctx.db.query.judgeAssignments.findMany({
        where: eq(judgeAssignments.showId, input.showId),
        with: {
          judge: true,
          breed: true,
        },
      });

      // Group by judge
      const judgeMap = new Map<string, {
        judgeId: string;
        judgeName: string;
        contactEmail: string | null;
        breeds: string[];
        approvalStatus: string | null;
        approvalSentAt: Date | null;
        approvedAt: Date | null;
        approvalNote: string | null;
      }>();

      for (const a of assignments) {
        if (!judgeMap.has(a.judgeId)) {
          judgeMap.set(a.judgeId, {
            judgeId: a.judgeId,
            judgeName: a.judge.name,
            contactEmail: a.judge.contactEmail,
            breeds: [],
            approvalStatus: a.approvalStatus,
            approvalSentAt: a.approvalSentAt,
            approvedAt: a.approvedAt,
            approvalNote: a.approvalNote,
          });
        }
        if (a.breed) {
          judgeMap.get(a.judgeId)!.breeds.push(a.breed.name);
        }
      }

      return Array.from(judgeMap.values());
    }),

  // ── Get results lock status for a show ─────────────────
  getResultsLockStatus: stewardProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyStewardAssignment(ctx.db, ctx.session.user.id, input.showId);
      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        columns: { resultsLockedAt: true, resultsPublishedAt: true },
      });
      return {
        locked: !!show?.resultsLockedAt,
        lockedAt: show?.resultsLockedAt ?? null,
        publishedAt: show?.resultsPublishedAt ?? null,
      };
    }),
});
