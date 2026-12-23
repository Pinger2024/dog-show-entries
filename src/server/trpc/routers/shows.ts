import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { parseLondonDateTimeInput } from '@/lib/date-utils';
import { and, eq, gte, lte, sql, asc, isNull, or, inArray, isNotNull, exists, count } from 'drizzle-orm';
import {
  publicProcedure,
  protectedProcedure,
  secretaryProcedure,
} from '../procedures';
import { createTRPCRouter } from '../init';
import {
  shows,
  showClasses,
  venues,
  organisations,
  sundryItems,
  memberships,
  entries,
  showSponsors,
  breeds,
  classDefinitions,
  orders,
  orderSundryItems,
  showDiscountGroups,
  showBreeds,
} from '@/server/db/schema';
import { verifyShowAccess } from '../verify-show-access';
import { verifyOrgAccess } from '../verify-org-access';
import { upcomingShowsCondition } from '@/server/services/upcoming-shows';
import { publicOrgColumns } from '../public-org-columns';
import { redactJudgeAssignmentForPublic } from '../public-judge-fields';
import { toPublicScheduleData } from '../public-show-fields';
import { isUuid } from '@/lib/slugify';
import { knownSundryKind } from '@/server/services/sundry-selection';
import { hasUserPurchasedCatalogue, isCatalogueReleasedToExhibitors } from '@/lib/catalogue-utils';
import { entryWindowOpen } from '@/lib/show-status';
import { requireCatalogueAccess } from '@/server/services/catalogue-access';
import { getPhoneCatalogue, getPhoneCatalogueResults } from '@/server/services/phone-catalogue';
import { ONLINE_CATALOGUE_ACCESS_KINDS } from '@/lib/sundry-kind';
import { isCloseDateWithinFloor, entryCloseFloorMessage, resolveEntryCloseExtension } from '@/lib/entry-close-rules';
import { DEFAULT_REGIONAL_FEE_TIERS } from '@/lib/regional-fee-calc';
import type { RegionalFeeConfig } from '@/server/db/schema/shows';
import { PUBLIC_SHOW_STATUSES } from '@/lib/public-show-statuses';
import { scheduleCatalogueRefresh } from '@/server/services/catalogue-jobs';
import { listResultsShows, showIdsWithPublishedResults } from '@/server/services/results-shows';
import { compareClassDefinitionDefault } from '@/lib/class-order';
import { insertClassesInOrder } from '@/server/services/class-order';
import { classNotAllowedReason } from '@/lib/class-allowed';
import { buildWusvClassRows, loadWusvClassDefs } from '@/server/services/wusv-class-setup';
import { newShowClassBreed } from '@/lib/show-class-breed';
import { varietyClassOpenToDog } from '@/lib/variety-class';
import { planFromTemplate } from '@/lib/classification';
import { checkClassification, classificationInput, createClassification } from '@/server/services/classification';
import { ccBreedIdsAtShow } from '@/server/services/show-cc-breeds';
import { assertClosingDates, newShowSlug } from '@/server/services/new-show';
import { copyShow, showToCopy, showsToCopy } from '@/server/services/copy-show';
import type { Database } from '@/server/db';
import { SHOW_SCOPES } from '@/lib/show-scope';

/** Validation for the regional (SV/WUSV) tiered fee config jsonb — mirrors the
 *  `RegionalFeeConfig` interface in schema/shows.ts (keep the two in step). */
const regionalTierSchema = z.object({
  standardPence: z.number().int().min(0),
  memberPence: z.number().int().min(0),
});
const regionalFeeConfigSchema = z.object({
  tiers: z.array(regionalTierSchema).min(1).max(20),
  memberships: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(120),
        requiresNumber: z.boolean().optional(),
        tiers: z.array(regionalTierSchema).min(1).max(20).optional(),
      }),
    )
    .max(10)
    .optional(),
  firstTimeEnabled: z.boolean().optional(),
  firstTimeFeePence: z.number().int().min(0).optional(),
  donationsEnabled: z.boolean().optional(),
});

/** Resolve a show slug to its UUID (passthrough if already UUID) */
async function requirePhoneCatalogue(
  ctx: { db: Database; session: { user: { id: string } }; callerIsAdmin: boolean },
  showId: string,
): Promise<void> {
  const show = await ctx.db.query.shows.findFirst({
    where: eq(shows.id, showId),
    columns: { id: true, organisationId: true, startDate: true },
  });
  if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
  await requireCatalogueAccess(ctx, show, 'standard');
}

async function resolveShowId(db: Database, idOrSlug: string): Promise<string> {
  const show = await db.query.shows.findFirst({
    where: eq(shows.slug, idOrSlug),
    columns: { id: true },
  });
  if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
  return show.id;
}

/**
 * Resolves the effective value of a nullable update-input field against its
 * stored counterpart: `undefined` means the field wasn't sent this call
 * (fall back to whatever's already stored), `null` means it was explicitly
 * cleared (no value, don't fall back). Used in `shows.update` for the
 * entry-close / postal-close floor check, which has to reason about dates
 * this call isn't itself touching. Two independent type params — not one —
 * because the wire value (`entryCloseDate`: ISO string) and the stored DB
 * value (`storedShow.entryCloseDate`: Date, a `timestamp` column) are
 * different types; `isCloseDateWithinFloor` already accepts either.
 */
function effectiveOrStored<S, T>(sent: S | null | undefined, stored: T | null | undefined): S | T | null {
  return sent !== undefined ? sent : (stored ?? null);
}

export const showsRouter = createTRPCRouter({
  list: publicProcedure
    .input(
      z.object({
        showType: z
          .enum([
            'companion',
            'primary',
            'limited',
            'open',
            'premier_open',
            'championship',
          ])
          .optional(),
        // draft/cancelled deliberately absent — see PUBLIC_SHOW_STATUSES.
        status: z.enum(PUBLIC_SHOW_STATUSES).optional(),
        search: z.string().max(200).optional(),
        breedId: z.string().uuid().optional(),
        breedIds: z.array(z.string().uuid()).max(20).optional(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        limit: z.number().min(1).max(100).default(20),
        cursor: z.number().min(0).default(0),
      })
    )
    .query(async ({ ctx, input }) => {
      const conditions = [];

      // Public list: only show visible statuses unless a specific status is requested
      if (input.status) {
        conditions.push(eq(shows.status, input.status));
      } else {
        // Default: every upcoming show — entries closed stays listed until the day
        // (Mandy, 7 Oct 2026). Held shows are reachable via the status dropdown.
        conditions.push(upcomingShowsCondition());
      }

      if (input.showType) {
        conditions.push(eq(shows.showType, input.showType));
      }
      if (input.startDate) {
        conditions.push(gte(shows.startDate, input.startDate));
      }
      if (input.endDate) {
        conditions.push(lte(shows.endDate, input.endDate));
      }

      // Server-side text search across show name, organisation, and venue
      if (input.search && input.search.trim()) {
        const term = `%${input.search.trim()}%`;
        conditions.push(
          or(
            sql`${shows.name} ILIKE ${term}`,
            exists(
              ctx.db
                .select({ one: sql`1` })
                .from(organisations)
                .where(
                  and(
                    eq(organisations.id, shows.organisationId),
                    sql`${organisations.name} ILIKE ${term}`
                  )
                )
            ),
            exists(
              ctx.db
                .select({ one: sql`1` })
                .from(venues)
                .where(
                  and(
                    eq(venues.id, shows.venueId),
                    sql`${venues.name} ILIKE ${term}`
                  )
                )
            )
          )!
        );
      }

      // Breed filter: only shows with at least one class matching the breed(s)
      if (input.breedId) {
        conditions.push(
          exists(
            ctx.db
              .select({ one: sql`1` })
              .from(showClasses)
              .where(
                and(
                  eq(showClasses.showId, shows.id),
                  or(
                    eq(showClasses.breedId, input.breedId),
                    eq(showClasses.isBreedSpecific, false)
                  )
                )
              )
          )
        );
      } else if (input.breedIds && input.breedIds.length > 0) {
        // Multi-breed filter: shows with classes for ANY of the specified breeds
        conditions.push(
          exists(
            ctx.db
              .select({ one: sql`1` })
              .from(showClasses)
              .where(
                and(
                  eq(showClasses.showId, shows.id),
                  or(
                    inArray(showClasses.breedId, input.breedIds),
                    eq(showClasses.isBreedSpecific, false)
                  )
                )
              )
          )
        );
      }

      const where =
        conditions.length > 0 ? and(...conditions) : undefined;

      // Follows the page's section order: open (soonest closing first), then about
      // to run (live, then entries closed), then opening soon, then held — so a
      // closed show this weekend isn't paged behind shows months away (7 Oct 2026).
      const statusPriority = sql<number>`CASE
        WHEN ${shows.status} = 'entries_open' THEN 0
        WHEN ${shows.status} = 'in_progress' THEN 1
        WHEN ${shows.status} = 'entries_closed' THEN 2
        WHEN ${shows.status} = 'published' THEN 3
        WHEN ${shows.status} = 'completed' THEN 4
        ELSE 5
      END`;

      // For entries_open: sort by close date (soonest first), fallback to start date
      // For others: sort by start date
      const dateSort = sql`CASE
        WHEN ${shows.status} = 'entries_open' AND ${shows.entryCloseDate} IS NOT NULL
          THEN ${shows.entryCloseDate}
        ELSE ${shows.startDate}::timestamp
      END`;

      const items = await ctx.db.query.shows.findMany({
        where,
        with: {
          organisation: { columns: publicOrgColumns },
          venue: true,
        },
        orderBy: [asc(statusPriority), asc(dateSort)],
        limit: input.limit,
        offset: input.cursor,
      });

      const countResult = await ctx.db
        .select({ count: sql<number>`count(*)` })
        .from(shows)
        .where(where);

      const total = Number(countResult[0]?.count ?? 0);

      return {
        // Guarantor home addresses never leave club scope (public-show-fields.ts).
        items: items.map((item) => ({ ...item, scheduleData: toPublicScheduleData(item.scheduleData) })),
        total,
        nextCursor:
          input.cursor + input.limit < total
            ? input.cursor + input.limit
            : null,
      };
    }),

  getById: publicProcedure
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const show = await ctx.db.query.shows.findFirst({
        where: isUuid(input.id)
          ? eq(shows.id, input.id)
          : eq(shows.slug, input.id),
        with: {
          organisation: { columns: publicOrgColumns },
          venue: true,
          breed: true,
          discountGroups: true,
          showClasses: {
            with: {
              classDefinition: true,
              breed: { with: { group: true } },
            },
            orderBy: [asc(showClasses.sortOrder)],
          },
          // The class manager orders its breeds with these (lib/class-order.ts).
          showBreeds: { columns: { breedId: true, displayOrder: true } },
          rings: true,
          judgeAssignments: {
            with: {
              judge: true,
              breed: true,
              breedGroup: { columns: { name: true, sortOrder: true } },
              judgeRole: { columns: { name: true, shortLabel: true, sortOrder: true } },
              ring: true,
            },
          },
        },
      });

      if (!show) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Show not found',
        });
      }

      // Hide draft/cancelled shows from people who aren't part of the show's org.
      // Check membership rather than the JWT role — role can lag behind the DB
      // immediately after a user becomes a secretary, but membership is the true
      // authority for "can you see this draft?".
      const userId = ctx.session?.user?.id;
      const userRole = ctx.session?.user?.role;
      let isPrivileged = userRole === 'admin';
      if (!isPrivileged && userId) {
        const membership = await ctx.db.query.memberships.findFirst({
          where: and(
            eq(memberships.userId, userId),
            eq(memberships.organisationId, show.organisationId),
            eq(memberships.status, 'active'),
          ),
          columns: { id: true },
        });
        isPrivileged = !!membership;
      }
      if (!isPrivileged && (show.status === 'draft' || show.status === 'cancelled')) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Show not found',
        });
      }

      // Whether this show has any published results — with the show's dates it
      // decides the public "Live Results" / "View Results" link
      // (showResultsState in lib/show-status.ts).
      const hasPublishedResults = (await showIdsWithPublishedResults(ctx.db, [show.id])).has(show.id);

      // Non-members get judge rows without the approval token, approval state
      // or the judge's personal contact details (see public-judge-fields.ts).
      const judgeAssignmentsView = isPrivileged
        ? show.judgeAssignments
        : show.judgeAssignments.map(redactJudgeAssignmentForPublic);

      // …and no guarantor home addresses (public-show-fields.ts).
      const scheduleDataView = isPrivileged ? show.scheduleData : toPublicScheduleData(show.scheduleData);

      return {
        ...show,
        scheduleData: scheduleDataView,
        judgeAssignments: judgeAssignmentsView,
        hasPublishedResults,
        // Breeds with CCs here, for the first-entry fee bands — the enter
        // page prices a CC breed exactly as checkout does. ONE owner:
        // ccBreedIdsAtShow (breed ids only, nothing private).
        ccBreedIds: await ccBreedIdsAtShow(ctx.db, show.id),
      };
    }),

  getClasses: publicProcedure
    .input(
      z.object({
        showId: z.string().min(1),
        breedId: z.string().uuid().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const showId = isUuid(input.showId) ? input.showId : await resolveShowId(ctx.db, input.showId);
      const conditions = [eq(showClasses.showId, showId)];

      if (input.breedId) {
        conditions.push(
          or(
            eq(showClasses.breedId, input.breedId),
            isNull(showClasses.breedId)
          )!
        );
      }

      const [rows, breed] = await Promise.all([
        ctx.db.query.showClasses.findMany({
          where: and(...conditions),
          with: {
            classDefinition: true,
            breed: true,
          },
          orderBy: [asc(showClasses.sortOrder)],
        }),
        input.breedId
          ? ctx.db.query.breeds.findFirst({ where: eq(breeds.id, input.breedId), with: { group: { columns: { name: true } } } })
          : undefined,
      ]);
      if (!input.breedId) return rows;
      // For one breed: its own classes, and the group and stakes classes open to
      // it (lib/variety-class.ts) — not another group's, and no AVNSC when the
      // breed has classes of its own. Every screen that enters a dog asks here.
      const dog = { breedGroupName: breed?.group?.name, breedHasOwnClasses: rows.some((r) => r.breedId != null) };
      return rows.filter(
        (r) => r.breedId != null || varietyClassOpenToDog({ className: r.classDefinition.name, classGroup: r.classGroup }, dog),
      );
    }),

  // The public Results page and the "Live now" banner (Mandy, 5 Oct 2026).
  results: publicProcedure.query(({ ctx }) => listResultsShows(ctx.db)),

  nearby: publicProcedure
    .input(
      z.object({
        lat: z.number(),
        lng: z.number(),
        radiusMiles: z.number().default(50),
        breedId: z.string().uuid().optional(),
        limit: z.number().min(1).max(100).default(20),
      })
    )
    .query(async ({ ctx, input }) => {
      const { lat, lng, radiusMiles, breedId, limit } = input;

      // Haversine distance formula in miles
      const distanceExpr = sql<number>`
        3959 * acos(
          cos(radians(${lat})) * cos(radians(${venues.lat})) *
          cos(radians(${venues.lng}) - radians(${lng})) +
          sin(radians(${lat})) * sin(radians(${venues.lat}))
        )
      `;

      // Build base conditions
      const conditions = [
        upcomingShowsCondition(),
        isNotNull(venues.lat),
        isNotNull(venues.lng),
        sql`${distanceExpr} <= ${radiusMiles}`,
      ];

      // Breed filter: only shows that have at least one showClass matching the breed
      // or shows with non-breed-specific classes
      if (breedId) {
        conditions.push(
          exists(
            ctx.db
              .select({ one: sql`1` })
              .from(showClasses)
              .where(
                and(
                  eq(showClasses.showId, shows.id),
                  or(
                    eq(showClasses.breedId, breedId),
                    eq(showClasses.isBreedSpecific, false)
                  )
                )
              )
          )
        );
      }

      const results = await ctx.db
        .select({
          id: shows.id,
          name: shows.name,
          showType: shows.showType,
          showScope: shows.showScope,
          status: shows.status,
          startDate: shows.startDate,
          endDate: shows.endDate,
          startTime: shows.startTime,
          endTime: shows.endTime,
          entriesOpenDate: shows.entriesOpenDate,
          entryCloseDate: shows.entryCloseDate,
          postalCloseDate: shows.postalCloseDate,
          kcLicenceNo: shows.kcLicenceNo,
          scheduleUrl: shows.scheduleUrl,
          description: shows.description,
          distance: distanceExpr,
          organisation: {
            id: organisations.id,
            name: organisations.name,
          },
          venue: {
            id: venues.id,
            name: venues.name,
            address: venues.address,
            postcode: venues.postcode,
            lat: venues.lat,
            lng: venues.lng,
          },
        })
        .from(shows)
        .innerJoin(venues, eq(shows.venueId, venues.id))
        .innerJoin(organisations, eq(shows.organisationId, organisations.id))
        .where(and(...conditions))
        .orderBy(distanceExpr)
        .limit(limit);

      return results.map((row) => ({
        ...row,
        distance: Math.round(Number(row.distance) * 10) / 10,
      }));
    }),

  create: secretaryProcedure
    .input(
      z.object({
        name: z.string().min(1).max(255),
        showType: z.enum([
          'companion',
          'primary',
          'limited',
          'open',
          'premier_open',
          'championship',
        ]),
        showScope: z.enum(SHOW_SCOPES),
        breedId: z.string().uuid().optional(),
        organisationId: z.string().uuid(),
        // Required: a show must not be able to bypass choosing its venue
        // (Mandy, 28 Oct 2026 — a show created without one had no screen
        // that could add it, and the schedule prints the venue).
        venueId: z.string({ error: 'Please choose the venue or add a new one' }).uuid('Please choose the venue or add a new one'),
        startDate: z.string(),
        endDate: z.string(),
        entriesOpenDate: z.string().datetime().optional(),
        entryCloseDate: z.string().datetime().optional(),
        postalCloseDate: z.string().datetime().optional(),
        kcLicenceNo: z.string().optional(),
        description: z.string().optional(),
        secretaryUserId: z.string().uuid().optional(),
        secretaryEmail: z.string().email().optional(),
        secretaryName: z.string().optional(),
        secretaryAddress: z.string().optional(),
        secretaryPhone: z.string().optional(),
        showOpenTime: z.string().optional(),
        startTime: z.string().optional(),
        onCallVet: z.string().optional(),
        acceptsPostalEntries: z.boolean().optional(),
        classSexArrangement: z.enum(['separate_sex', 'combined_sex']).optional(),
        showRuleset: z.enum(['rkc', 'wusv']).optional().default('rkc'),
        classDefinitionIds: z.array(z.string().uuid()).optional(),
        entryFee: z.number().int().min(0).optional(),
        firstEntryFee: z.number().int().min(0).optional(),
        subsequentEntryFee: z.number().int().min(0).optional(),
        nfcEntryFee: z.number().int().min(0).optional(),
        juniorHandlerFee: z.number().int().min(0).optional(),
        // All-breed show class data: breed selections + class template applied per breed
        allBreedClassData: z.object({
          breedIds: z.array(z.string().uuid()),
          classDefinitionIds: z.array(z.string().uuid()),
          splitBySex: z.boolean().default(false),
          ccBreedIds: z.array(z.string().uuid()).default([]),
        }).optional(),
        // All-breed show set up breed by breed: an uploaded schedule, or the
        // same classes as an earlier show. Used instead of allBreedClassData.
        classification: z.object({
          plan: classificationInput,
          ccBreedIds: z.array(z.string().uuid()).default([]),
        }).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Verify user is a member of this organisation
      const membership = await ctx.db.query.memberships.findFirst({
        where: and(
          eq(memberships.userId, ctx.session.user.id),
          eq(memberships.organisationId, input.organisationId),
          eq(memberships.status, 'active')
        ),
      });
      if (!membership) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You do not have access to this organisation',
        });
      }

      // No subscription gate: Remi's pricing is per-show (booking fees +
      // print packages), not SaaS. The old "first show free, then subscribe"
      // check that lived here was a fossil of the abandoned subscription
      // model and would have blocked every club's SECOND show (binned on
      // Mandy's instruction, 2026-07-24).

      const { classDefinitionIds, entryFee, firstEntryFee, subsequentEntryFee, nfcEntryFee, juniorHandlerFee, allBreedClassData, classification, ...showData } = input;

      assertClosingDates(showData);

      // The class rule the later add paths apply, before anything is written.
      const chosenClassIds = allBreedClassData?.classDefinitionIds ?? classDefinitionIds ?? [];
      const chosen = chosenClassIds.length === 0 ? [] : await ctx.db.query.classDefinitions.findMany({
        where: inArray(classDefinitions.id, chosenClassIds),
        columns: { name: true, sortOrder: true },
      });
      const showBreed = showData.breedId
        ? await ctx.db.query.breeds.findFirst({ where: eq(breeds.id, showData.breedId), columns: { name: true } })
        : null;
      const refused = classNotAllowedReason(chosen.map((cd) => cd.name), { ...showData, breedName: showBreed?.name });
      if (refused) throw new TRPCError({ code: 'BAD_REQUEST', message: refused });
      // Every all-breed set-up becomes one plan (lib/classification.ts).
      const allBreed = classification ?? (allBreedClassData && {
        plan: planFromTemplate(
          allBreedClassData.breedIds,
          chosen.sort(compareClassDefinitionDefault).map((cd) => cd.name),
          allBreedClassData.splitBySex,
        ),
        ccBreedIds: allBreedClassData.ccBreedIds,
      });
      if (allBreed) await checkClassification(ctx.db, showData, allBreed.plan);

      const slug = await newShowSlug(ctx.db, showData.name, showData.startDate);

      const [show] = await ctx.db
        .insert(shows)
        .values({
          ...showData,
          slug,
          entriesOpenDate: showData.entriesOpenDate
            ? new Date(showData.entriesOpenDate)
            : null,
          entryCloseDate: showData.entryCloseDate
            ? new Date(showData.entryCloseDate)
            : null,
          postalCloseDate: showData.postalCloseDate
            ? new Date(showData.postalCloseDate)
            : null,
          venueId: showData.venueId ?? null,
          firstEntryFee: firstEntryFee ?? null,
          subsequentEntryFee: subsequentEntryFee ?? null,
          nfcEntryFee: nfcEntryFee ?? null,
          juniorHandlerFee: juniorHandlerFee ?? null,
          // Regional shows get the BRG tiered scale + BRG membership out of the
          // box (editable by the club afterwards). RKC shows leave it null and
          // use the first/subsequent fee model above.
          regionalFeeConfig:
            showData.showRuleset === 'wusv'
              ? ({
                  tiers: DEFAULT_REGIONAL_FEE_TIERS,
                  memberships: [{ label: 'BRG/League member', requiresNumber: true }],
                  firstTimeEnabled: false,
                  firstTimeFeePence: 0,
                  donationsEnabled: false,
                } satisfies RegionalFeeConfig)
              : null,
        })
        .returning();

      // Create show classes from selected class definitions (single-breed flow)
      if (classDefinitionIds && classDefinitionIds.length > 0 && !allBreed) {
        // Start in class_definitions.sortOrder — the ONE default
        // (compareClassDefinitionDefault, lib/class-order.ts).
        const classDefs = await ctx.db.query.classDefinitions.findMany({
          where: inArray(classDefinitions.id, classDefinitionIds),
          columns: { id: true, sortOrder: true, type: true, name: true },
        });
        classDefs.sort(compareClassDefinitionDefault);
        const sortedIds = classDefs.map((cd) => cd.id);
        const classDefTypeMap = new Map(classDefs.map((cd) => [cd.id, cd.type]));

        const isSeparateSex = showData.classSexArrangement === 'separate_sex';
        const values: { showId: string; classDefinitionId: string; entryFee: number; sortOrder: number; sex?: 'dog' | 'bitch'; breedId: string | null; isBreedSpecific: boolean }[] = [];
        // Which breed each class is saved with — one owner (lib/show-class-breed.ts).
        // A mixed class here would otherwise be breed-less, the Junior Handling
        // shape (Mandy 8355, 19 Nov 2026).
        const breedFor = (classDefId: string, sex: 'dog' | 'bitch' | null) =>
          newShowClassBreed(show!, { sex, classDefinitionType: classDefTypeMap.get(classDefId) });
        let sortOrder = 0;
        // JH classes take the show's junior-handler fee, not the general entry
        // fee. Numbers come from the class order owner below (Junior Handler
        // and Special Award Classes unnumbered — isUnnumberedClassDef).
        const addedJhIds = new Set<string>();
        const defInfo = new Map(classDefs.map((cd) => [cd.id, { type: cd.type, name: cd.name }]));
        const feeForDef = (id: string) =>
          defInfo.get(id)?.type === 'junior_handler' ? (juniorHandlerFee ?? 0) : (entryFee ?? 0);

        if (isSeparateSex) {
          for (const sex of ['dog', 'bitch'] as const) {
            for (const classDefId of sortedIds) {
              const classType = classDefTypeMap.get(classDefId);
              if (classType === 'junior_handler') {
                // JH classes only added once, not split by sex
                if (sex === 'dog' && !addedJhIds.has(classDefId)) {
                  addedJhIds.add(classDefId);
                  values.push({
                    showId: show!.id,
                    classDefinitionId: classDefId,
                    entryFee: feeForDef(classDefId),
                    sortOrder: sortOrder++,
                    ...breedFor(classDefId, null),
                  });
                }
              } else {
                values.push({
                  showId: show!.id,
                  classDefinitionId: classDefId,
                  entryFee: feeForDef(classDefId),
                  sortOrder: sortOrder++,
                  sex,
                  ...breedFor(classDefId, sex),
                });
              }
            }
          }
        } else {
          for (const classDefId of sortedIds) {
            values.push({
              showId: show!.id,
              classDefinitionId: classDefId,
              entryFee: feeForDef(classDefId),
              sortOrder: sortOrder++,
              ...breedFor(classDefId, null),
            });
          }
        }

        // THE order and its numbers, one owner (lib/class-order.ts) — the
        // same path a later bulk add takes, so a show's numbers at creation
        // are the numbers Auto-number would give.
        await insertClassesInOrder(ctx.db, show!.id, values, { numbers: true });
      }

      // All-breed shows: the plan, through its one writer — THE order and its
      // numbers (lib/class-order.ts), each breed's classes in the plan's order.
      if (allBreed) {
        await createClassification(
          ctx.db,
          { ...show!, firstEntryFee: entryFee ?? firstEntryFee ?? null },
          allBreed.plan,
          allBreed.ccBreedIds,
          // An uploaded or copied schedule keeps its breed order; ticked breeds go by name.
          { keepBreedOrder: !!classification },
        );
      }

      // SV/WUSV ruleset auto-setup: spin up the full SV age-class structure
      // (Baby Puppy → Working, split by sex × coat type) so SV secretaries
      // don't have to tick every class one at a time. They can then
      // customise on /secretary/shows/[id]/wusv-classes (Amanda 2026-05-19).
      if (showData.showRuleset === 'wusv') {
        // Every age class plus the two standard Junior Handling classes, from
        // the one owner the SV Classes page also uses (Mandy 8581: a new
        // regional show had no Junior Handling, so a secretary made her own).
        const svValues = buildWusvClassRows({
          showId: show!.id,
          defs: await loadWusvClassDefs(ctx.db),
          entryFee: firstEntryFee ?? entryFee ?? 0,
          juniorHandlerFee,
          includeJh6_11: true,
          includeJh12_16: true,
        });
        // The SV order (age band, bitch before dog, Long before Short) through
        // the class order owner, which keeps it via canonicalSvClassOrder.
        await insertClassesInOrder(ctx.db, show!.id, svValues, { numbers: true });
      }

      return show!;
    }),

  // ── "Same as last time": a breed club's next show from an earlier one ──

  /** The club's earlier shows a new one can start from, latest first. */
  toCopy: secretaryProcedure
    .input(z.object({ organisationId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyOrgAccess(ctx.db, ctx.session.user.id, input.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      return showsToCopy(ctx.db, input.organisationId);
    }),

  /** One earlier show: what would come across, and the dates to suggest. */
  copySource: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      return showToCopy(ctx.db, input.showId);
    }),

  copy: secretaryProcedure
    .input(z.object({
      showId: z.string().uuid(),
      name: z.string().trim().min(1).max(255),
      startDate: z.string().date(),
      endDate: z.string().date(),
      entriesOpenDate: z.string().datetime().optional(),
      entryCloseDate: z.string().datetime().optional(),
      postalCloseDate: z.string().datetime().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      return copyShow(ctx.db, input);
    }),

  update: secretaryProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        name: z.string().min(1).max(255).optional(),
        showType: z
          .enum([
            'companion',
            'primary',
            'limited',
            'open',
            'premier_open',
            'championship',
          ])
          .optional(),
        showScope: z.enum(SHOW_SCOPES).optional(),
        breedId: z.string().uuid().nullable().optional(),
        venueId: z.string().uuid().nullable().optional(),
        startDate: z.string().optional(),
        endDate: z.string().optional(),
        entriesOpenDate: z.string().datetime().nullable().optional(),
        entryCloseDate: z.string().datetime().nullable().optional(),
        postalCloseDate: z.string().datetime().nullable().optional(),
        status: z
          .enum([
            'draft',
            'published',
            'entries_open',
            'entries_closed',
            'in_progress',
            'completed',
            'cancelled',
          ])
          .optional(),
        kcLicenceNo: z.string().nullable().optional(),
        description: z.string().nullable().optional(),
        secretaryUserId: z.string().uuid().nullable().optional(),
        secretaryEmail: z.string().email().nullable().optional(),
        secretaryName: z.string().nullable().optional(),
        secretaryAddress: z.string().nullable().optional(),
        secretaryPhone: z.string().nullable().optional(),
        showOpenTime: z.string().nullable().optional(),
        startTime: z.string().nullable().optional(),
        onCallVet: z.string().nullable().optional(),
        classSexArrangement: z.enum(['separate_sex', 'combined_sex']).nullable().optional(),
        bannerImageUrl: z.string().nullable().optional(),
        bannerImageStorageKey: z.string().nullable().optional(),
        firstEntryFee: z.number().int().min(0).nullable().optional(),
        // First-entry fee bands (group / general shows) — null = the same as
        // firstEntryFee. Resolved only by lib/fee-calc firstEntryFeeForBand.
        firstEntryFeeCc: z.number().int().min(0).nullable().optional(),
        firstEntryFeeVariety: z.number().int().min(0).nullable().optional(),
        subsequentEntryFee: z.number().int().min(0).nullable().optional(),
        nfcEntryFee: z.number().int().min(0).nullable().optional(),
        juniorHandlerFee: z.number().int().min(0).nullable().optional(),
        multiDogThreshold: z.number().int().min(2).nullable().optional(),
        multiDogPackagePence: z.number().int().min(0).nullable().optional(),
        // Late online entry surcharge (27 Nov 2026): pence per dog, and the
        // DAY it starts as the secretary picked it (YYYY-MM-DD), stored as
        // 00:00 UK time that day. Charged only through lib/fee-calc
        // showLateEntrySurcharge.
        lateEntrySurchargePence: z.number().int().min(0).nullable().optional(),
        lateEntrySurchargeFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        // Regional (SV/WUSV) tiered fee config — the club-editable per-dog scale
        // + member column + first-time/donation options.
        regionalFeeConfig: regionalFeeConfigSchema.nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { id, entriesOpenDate, entryCloseDate, postalCloseDate, lateEntrySurchargeFrom, ...rest } = input;

      await verifyShowAccess(ctx.db, ctx.session.user.id, id, { callerIsAdmin: ctx.callerIsAdmin });

      // Always load the stored show row — it's an indexed single-row lookup
      // on a human-triggered save, and conditionally fetching it was a
      // silent-bug trap: a future validation that needs storedShow but
      // forgets to extend the fetch condition just gets `null` and no-ops.
      const storedShow = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, id),
        columns: {
          organisationId: true,
          startDate: true,
          entryCloseDate: true,
          // Needed by resolveEntryCloseExtension — without it a SECOND
          // extension reads undefined and overwrites the club's original
          // closing date with the one it is extending from this time.
          entryCloseExtendedFrom: true,
          postalCloseDate: true,
          status: true,
        },
        with: {
          organisation: {
            columns: {
              payoutSortCode: true,
              payoutAccountNumber: true,
              payoutAccountName: true,
            },
          },
        },
      });

      // Gate: can't open entries unless the host club has saved their
      // payout bank details. Remi is merchant of record, so clubs don't
      // need a Stripe account — but we do need their sort code + account
      // number so we can BACS them the entry fees after the show.
      if (input.status === 'entries_open') {
        if (
          !storedShow?.organisation?.payoutSortCode ||
          !storedShow.organisation.payoutAccountNumber ||
          !storedShow.organisation.payoutAccountName
        ) {
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message:
              "Add your club's bank details before opening entries — we need them to send the entry fees on to you after the show. Visit the Club page to add them.",
          });
        }
      }

      // Mandy's hard rule (2026-08-04, "two weeks give or take a day"):
      // entries — and postal entries — must close at least 13 calendar days
      // before the show starts. Only re-validate when THIS call actually
      // touches one of the three dates it depends on, or transitions to
      // entries_open (which re-checks whatever is already stored) — never as
      // a side effect of an unrelated save. Without that scoping, a
      // pre-existing show whose stored dates already breach the floor (e.g.
      // North Eastern GSD Club Championship Show 2026, created before this
      // rule shipped — see entry-close-floor.test.ts) would become
      // uneditable for EVERY field, not just the dates, now that storedShow
      // is fetched unconditionally above.
      const touchesCloseDateFloorInputs =
        input.status === 'entries_open' ||
        rest.startDate !== undefined ||
        entryCloseDate !== undefined ||
        postalCloseDate !== undefined;

      if (touchesCloseDateFloorInputs) {
        // startDate isn't nullable on this input (`z.string().optional()`,
        // not `.nullable()`), so a plain `??` fallback to the stored value is
        // exact — unlike the two close-date fields below, `undefined` is the
        // only "not sent" case here, there's no "explicitly cleared" null.
        const effectiveStartDate = rest.startDate ?? storedShow?.startDate;
        const effectiveEntryCloseDate = effectiveOrStored(entryCloseDate, storedShow?.entryCloseDate);
        const effectivePostalCloseDate = effectiveOrStored(postalCloseDate, storedShow?.postalCloseDate);
        const closeDateErrorCode = input.status === 'entries_open' ? 'PRECONDITION_FAILED' : 'BAD_REQUEST';

        if (effectiveStartDate) {
          if (
            effectiveEntryCloseDate &&
            !isCloseDateWithinFloor(effectiveEntryCloseDate, effectiveStartDate)
          ) {
            throw new TRPCError({
              code: closeDateErrorCode,
              message: entryCloseFloorMessage(effectiveStartDate, 'entry close date'),
            });
          }
          if (
            effectivePostalCloseDate &&
            !isCloseDateWithinFloor(effectivePostalCloseDate, effectiveStartDate)
          ) {
            throw new TRPCError({
              code: closeDateErrorCode,
              message: entryCloseFloorMessage(effectiveStartDate, 'postal close date'),
            });
          }
        }
      }

      const updateData: Record<string, unknown> = { ...rest };
      if (entriesOpenDate !== undefined) {
        updateData.entriesOpenDate = entriesOpenDate
          ? new Date(entriesOpenDate)
          : null;
      }
      if (entryCloseDate !== undefined) {
        const nextClose = entryCloseDate ? new Date(entryCloseDate) : null;
        updateData.entryCloseDate = nextClose;
        // RKC F(1)7.d (2027): a club may extend its ONLINE closing date
        // without permission. Remember the date it started from so the show
        // page can say "entries have been extended" — the rule for when that
        // is set, kept and cleared lives in lib/entry-close-rules.ts, never
        // here (Mandy, 26 Oct 2026: show it publicly, email nobody).
        updateData.entryCloseExtendedFrom = resolveEntryCloseExtension({
          storedClose: storedShow?.entryCloseDate,
          nextClose,
          storedExtendedFrom: storedShow?.entryCloseExtendedFrom,
        });
      }
      if (postalCloseDate !== undefined) {
        updateData.postalCloseDate = postalCloseDate
          ? new Date(postalCloseDate)
          : null;
      }
      if (lateEntrySurchargeFrom !== undefined) {
        // A picked day means 00:00 UK time on it — the date-utils owner, never
        // `new Date('YYYY-MM-DD')` (UTC midnight, an hour late in summer).
        let from: Date | null = null;
        if (lateEntrySurchargeFrom) {
          const iso = parseLondonDateTimeInput(lateEntrySurchargeFrom);
          if (!iso) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: 'Please pick a real date for the late entry charge.' });
          }
          from = new Date(iso);
        }
        updateData.lateEntrySurchargeFrom = from;
      }

      const [updated] = await ctx.db
        .update(shows)
        .set(updateData)
        .where(eq(shows.id, id))
        .returning();

      // Amanda's spec 2026-04-17: catalogue numbers should lock in at
      // the moment entries close. Fire syncCatalogueNumbers on any
      // transition into entries_closed (or further along the lifecycle
      // — in_progress / completed — for shows that skip that status).
      if (
        input.status &&
        ['entries_closed', 'in_progress', 'completed'].includes(input.status)
      ) {
        const { syncCatalogueNumbers } = await import('@/server/services/catalogue-numbering');
        await syncCatalogueNumbers(ctx.db, id);
      }

      // Materialise the catalogue in the background: on the transition into
      // entries_closed, or on a catalogue-visible field change to a show
      // that's already closed/in_progress — so the secretary's View button
      // finds a finished render instead of waiting out a cold one. Fired
      // last, after every DB write above has committed (see
      // scheduleCatalogueRefresh's own comment for why it isn't awaited).
      const CATALOGUE_VISIBLE_FIELDS = [
        'name', 'startDate', 'endDate', 'venueId',
        'secretaryName', 'secretaryEmail', 'secretaryAddress', 'secretaryPhone',
        'showOpenTime', 'startTime', 'onCallVet',
      ] as const;
      const transitionedToClosed = input.status === 'entries_closed' && storedShow?.status !== 'entries_closed';
      const alreadyRendering = storedShow?.status === 'entries_closed' || storedShow?.status === 'in_progress';
      const touchedCatalogueField = CATALOGUE_VISIBLE_FIELDS.some((f) => input[f] !== undefined);
      if (transitionedToClosed || (alreadyRendering && touchedCatalogueField)) {
        scheduleCatalogueRefresh(ctx.db, id, 'show-update');
      }

      return updated!;
    }),

  getSundryItems: publicProcedure
    .input(z.object({ showId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const showId = isUuid(input.showId) ? input.showId : await resolveShowId(ctx.db, input.showId);
      return ctx.db.query.sundryItems.findMany({
        where: and(
          eq(sundryItems.showId, showId),
          eq(sundryItems.enabled, true),
          knownSundryKind(),
        ),
        orderBy: [asc(sundryItems.sortOrder), asc(sundryItems.createdAt)],
      });
    }),

  /** Public list of a show's discount groups (used by the exhibitor checkout). */
  getDiscountGroups: publicProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      return ctx.db.query.showDiscountGroups.findMany({
        where: eq(showDiscountGroups.showId, input.showId),
        orderBy: [asc(showDiscountGroups.displayOrder)],
      });
    }),

  getShowSponsors: publicProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      return ctx.db.query.showSponsors.findMany({
        where: eq(showSponsors.showId, input.showId),
        with: {
          sponsor: {
            columns: {
              id: true,
              name: true,
              logoUrl: true,
              website: true,
              category: true,
            },
          },
          classSponsorships: {
            with: {
              showClass: {
                with: { classDefinition: true, breed: true },
              },
            },
          },
        },
        orderBy: [asc(showSponsors.displayOrder)],
      });
    }),

  getCatalogueAccess: protectedProcedure
    .input(z.object({ showId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const showId = isUuid(input.showId) ? input.showId : await resolveShowId(ctx.db, input.showId);

      const [show, hasPurchased] = await Promise.all([
        ctx.db.query.shows.findFirst({
          where: eq(shows.id, showId),
          columns: { id: true, name: true, status: true, startDate: true, slug: true, organisationId: true, entryCloseDate: true },
        }),
        hasUserPurchasedCatalogue(ctx.db, showId, ctx.session.user.id),
      ]);

      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      const asClub = await requireCatalogueAccess(ctx, show, 'standard').then(
        (access) => access.asClub,
        (e) => {
          if (e instanceof TRPCError && e.code === 'FORBIDDEN') return false;
          throw e;
        },
      );

      return {
        showId: show.id,
        showName: show.name,
        showSlug: show.slug,
        startDate: show.startDate,
        hasPurchased,
        /** The club's own people, and Remi's: they can look at any time. */
        asClub,
        canEnter: entryWindowOpen(show),
        // The catalogue only unlocks for exhibitors on the morning of the
        // show (Amanda 2026-05-28) — the one rule in lib/catalogue-utils.ts.
        isAvailable: isCatalogueReleasedToExhibitors(show),
      };
    }),

  /** The catalogue to read on a phone (services/phone-catalogue.ts). */
  getPhoneCatalogue: protectedProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await requirePhoneCatalogue(ctx, input.showId);
      return getPhoneCatalogue(ctx.db, input.showId, ctx.session.user.id);
    }),

  /** Its published results, asked for every minute while the show is on. */
  getPhoneCatalogueResults: protectedProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await requirePhoneCatalogue(ctx, input.showId);
      return getPhoneCatalogueResults(ctx.db, input.showId);
    }),

  getMyCataloguePurchases: protectedProcedure
    .query(async ({ ctx }) => {
      const rows = await ctx.db
        .select({
          showId: orders.showId,
          showStatus: shows.status,
          showStartDate: shows.startDate,
          showSlug: shows.slug,
        })
        .from(orderSundryItems)
        .innerJoin(sundryItems, eq(orderSundryItems.sundryItemId, sundryItems.id))
        .innerJoin(orders, eq(orderSundryItems.orderId, orders.id))
        .innerJoin(shows, eq(orders.showId, shows.id))
        .where(
          and(
            eq(orders.exhibitorId, ctx.session.user.id),
            eq(orders.status, 'paid'),
            inArray(sundryItems.kind, [...ONLINE_CATALOGUE_ACCESS_KINDS])
          )
        )
        .groupBy(orders.showId, shows.status, shows.startDate, shows.slug);

      return rows.map((r) => ({
        showId: r.showId,
        showSlug: r.showSlug,
        // The same rule as getCatalogueAccess — status AND the morning of the
        // show. It used to check the status alone, so My Entries offered the
        // catalogue from close while the download stayed locked (to 15 Oct 2026).
        isAvailable: isCatalogueReleasedToExhibitors({ status: r.showStatus, startDate: r.showStartDate }),
      }));
    }),
});
