import { z } from 'zod';
import { SUNDRY_KINDS, isGroupKind, sundryKindAllowedOnShow, type SundryKind } from '@/lib/sundry-kind';
import { groupBookingDetailsSchema } from '@/lib/group-bookings';
import {
  groupBookingsReferenceItem,
  groupDogCandidates,
  linesIncludeGroups,
  linkGroupDog,
  listBookedGroupsWithDogs,
  paperBookersByOrder,
  updateGroupBooking,
  writeOrderSundryLines,
} from '@/server/services/group-bookings';
import { isExtrasOnlyOrder } from '@/lib/extras-only-order';
import { progenyGroupConsentToStore } from '@/lib/progeny-groups';
import {
  confirmProgenyGroup,
  listProgenyGroupCandidates,
  removeProgenyGroup,
  setProgenyGroupConsent,
} from '@/server/services/progeny-groups';
import { findPersonByEmail } from '@/server/services/people';
import { loadSvResultsData } from '@/server/services/sv-results-data';
import { loadSvMeasurementSheet } from '@/server/services/sv-measurement';
import { findPlacedWithoutGrade } from '@/lib/sv-results';
import { dogSearchOwnerColumns } from '../owner-lookup-columns';
import { roleAfterGrant, type UserRole } from '@/lib/roles';
import { TRPCError } from '@trpc/server';
import { and, eq, sql, isNull, isNotNull, inArray, asc, desc, ilike } from 'drizzle-orm';
import { secretaryProcedure, publicProcedure } from '../procedures';
import { createTRPCRouter } from '../init';
import { verifyShowAccess } from '../verify-show-access';
import type { Database } from '@/server/db';
import { verifyOrgAccess } from '../verify-org-access';
import { fetchClubImage } from '@/lib/safe-image-fetch';
import { getBaseUrl } from '@/server/lib/utils';
import { ACHIEVEMENT_TYPES } from '@/lib/placements';
import { JUDGE_ASSIGNMENT_KINDS, isBreedRow, isRefereeRow } from '@/lib/judging/kinds';
import { judgeForClass } from '@/lib/judging/class-judge';
import { assignmentValuesOrBadRequest, kindForJudgeRole, kindOfUnstatedRow } from '@/server/services/judge-assignment-kind';
import { JUDGE_ASSIGNMENT_KEY_COLUMNS } from '@/server/db/schema/judge-assignments';
import { findClearedPedigreeFields, pedigreeClearMessage } from '@/lib/dog-pedigree';
import { findDogRegistrationClash, dogRegistrationClashMessage } from '@/lib/dog-registration-clash';
import { entryRequirements } from '@/lib/entry-requirements';
import { computeRegionalOrderFees, regionalClassFlatFee } from '@/lib/regional-fee-calc';
import { countPriorRegionalPayingDogs } from '@/server/services/regional-pricing';
import { validateSundrySelection } from '@/server/services/sundry-selection';
import { sendOrderPaidEmails } from '@/server/services/email';
import { assertShowTakesManualRecords, createOfflineOrder, recordOfflinePayment } from '@/server/services/offline-order';
import { addPaperKennelGroup, removePaperKennelGroup } from '@/server/services/paper-kennel-group';
import {
  DEFAULT_MANUAL_PAYMENT_METHOD,
  MANUAL_PAYMENT_METHODS,
  PAPER_FORM_PAYMENT_METHODS,
} from '@/lib/manual-payment-method';
import { computeJudgeCoverage } from '@/server/services/judge-coverage';
import { priceManualEntry } from '@/server/services/manual-entry-pricing';
import { atcNumberForShow } from '@/lib/registration-flags';
import { computePrizeCardCounts } from '@/lib/prize-card-counts';
import { optionalTypedText, requiredTypedText } from '@/lib/typed-text';
import { BRAND } from '@/lib/brand';
import { replyToClub } from '@/lib/email-reply-to';
import { checkOwnerRecord, type OwnerCheckIssue } from '@/lib/catalogue-data-checks';
import {
  requiredGuarantorCount,
  hasEnoughGuarantors,
  showFeesConfigured,
  secretaryDetailsComplete,
  missingSecretaryDetails,
} from '@/lib/show-setup-requirements';
import { wizardStepPath, wizardStepLabel, type WizardStepKey } from '@/lib/show-setup-steps';
import { isUnnumberedClassDef, looksLikeJuniorHandlingName, JUNIOR_HANDLING_USE_STANDARD_MESSAGE } from '@/lib/class-labels';
import { compareClassDefinitionDefault } from '@/lib/class-order';
import { applyShowClassOrder, insertClassesInOrder } from '@/server/services/class-order';
import { classNotAllowedReason } from '@/lib/class-allowed';
import { buildWusvClassRows, loadWusvClassDefs } from '@/server/services/wusv-class-setup';
import { newShowClassBreed } from '@/lib/show-class-breed';
import { VARIETY_GROUP_NEEDED_MESSAGE, parseVarietyClassName, varietyNeedsGroup } from '@/lib/variety-class';
import { changeClassification, loadClassification, planChangeInput, removeShowClasses } from '@/server/services/classification';
import {
  shows,
  entries,
  entryClasses,
  organisations,
  venues,
  classDefinitions,
  memberships,
  showClasses,
  showBreeds,
  payments,
  dogOwners,
  dogs,
  entryAuditLog,
  orders,
  stewardAssignments,
  stewardBreedAssignments,
  users,
  judges,
  judgeAssignments,
  judgeContracts,
  rings,
  breeds,
  showChecklistItems,
  sundryItems,
  orderSundryItems,
  sponsors,
  showSponsors,
  classSponsorships,
  organisationPeople,
  achievements,
  judgeRoles,
  breedGroups,
  catalogueAdverts,
  showDiscountGroups,
  showDonations,
  catalogueNumberAsc,
  dogSvProfile,
} from '@/server/db/schema';
import {
  DEFAULT_CHECKLIST_ITEMS,
  calculateDueDate,
} from '@/lib/default-checklist';
import { getStripe } from '@/server/services/stripe';
import { executeStripeRefund } from '@/server/services/stripe-refunds';
import { recordTopAward, removeTopAwardHolder } from '@/server/services/achievements';
import { getShowAwards, setShowAward } from '@/server/services/show-awards';
import { entryAgeError, penceToPoundsString } from '@/lib/date-utils';
import { refineOwnerName } from '@/lib/owner-name';
import { Resend } from 'resend';
import { searchKcJudges, fetchKcJudgeProfile } from '@/server/services/kc-judges';
import { syncCatalogueNumbers, resortCatalogueNumbers, renumberAfterRemoval } from '@/server/services/catalogue-numbering';
import { parseCatalogueNumberRule } from '@/lib/catalogue-number-rule';
import { resolveEntryMembership } from '@/server/services/entry-membership';
import { entryWindowOpen } from '@/lib/show-status';
import { scheduleCatalogueRefresh } from '@/server/services/catalogue-jobs';
import { generateJudgeContractPdf } from '@/server/services/judge-contract-pdf';
import { normaliseOfficers } from '@/components/schedule/shared/officers';
import {
  aggregateShowMetrics,
  computeShowMetrics,
  computeShowsMetrics,
  getPaidOrderIdsForShow,
  shapeDogsEnteredFields,
} from '@/server/services/show-metrics';
import {
  loadAbsenteeLikeEntries,
  loadEntryReportEntries,
  loadCatalogueOrdersSplit,
  withdrawnOrAbsentPaidWhere,
} from '@/server/services/report-queries';
import { validateRkcSchedule } from '@/lib/rkc-schedule-compliance';
import { championshipClassesComplete } from '@/lib/championship-class-requirements';
import { resultsFinalised, resultsPublication } from '@/lib/results-publication';
import { pickScheduleSources, previousScheduleDefaults } from '@/lib/schedule-defaults';
import { showIdsWithPublishedResults } from '@/server/services/results-shows';

/**
 * True if this judge has assignments with any organisation outside the
 * caller's own active memberships. Judges are a shared pool and contract
 * offers are emailed to judges.contactEmail — a secretary at club A must
 * not be able to redirect or break club B's judge correspondence, on ANY
 * write path that touches judge contact details.
 */
/**
 * The exhibitor a secretary is entering for, by email — ONE lookup for
 * createManualEntry, previewManualEntryFee and registerDogForExhibitor, so the
 * preview counts the same exhibitor's earlier dogs that the entry will and a
 * dog registered here belongs to the same person its entry does. An email with
 * no Remi account falls back to the secretary's own account (long-standing);
 * `onRemi` says which happened, because only a real account can be emailed a
 * confirmation or see the entry in My Entries.
 */
async function manualEntryExhibitor(
  database: Database,
  email: string,
  fallbackUserId: string,
): Promise<{ exhibitorId: string; onRemi: boolean }> {
  const exhibitor = await findPersonByEmail(database, email);
  return exhibitor
    ? { exhibitorId: exhibitor.id, onRemi: true }
    : { exhibitorId: fallbackUserId, onRemi: false };
}

async function judgeEngagedOutsideCallerOrgs(
  db: Database,
  userId: string,
  judgeId: string,
): Promise<boolean> {
  const engagements = await db
    .selectDistinct({ organisationId: shows.organisationId })
    .from(judgeAssignments)
    .innerJoin(shows, eq(judgeAssignments.showId, shows.id))
    .where(eq(judgeAssignments.judgeId, judgeId));
  if (engagements.length === 0) return false;
  const callerOrgs = await db.query.memberships.findMany({
    where: and(
      eq(memberships.userId, userId),
      eq(memberships.status, 'active'),
    ),
    columns: { organisationId: true },
  });
  const callerOrgIds = new Set(callerOrgs.map((m) => m.organisationId));
  return engagements.some((e) => !callerOrgIds.has(e.organisationId));
}

/** Build human-readable breed text for judge offer emails.
 *  When assignments have breedId=null, falls back to showBreedNames, then showName. */
function buildJudgeBreedText(
  assignments: { breed?: { name: string } | null; sex: string | null }[],
  showBreedNames: string[],
  showName?: string,
): string {
  const fallbackName = showBreedNames.length > 0
    ? showBreedNames.join(', ')
    : (showName ?? 'All breeds');
  const parts: string[] = [];
  for (const a of assignments) {
    const name = a.breed?.name ?? fallbackName;
    const suffix = a.sex === 'dog' ? ' (Dogs)' : a.sex === 'bitch' ? ' (Bitches)' : '';
    parts.push(name + suffix);
  }
  return [...new Set(parts)].join(', ') || 'All breeds';
}

import { buildJudgeBreedAndClassification, judgeClassificationWith, showCoatsWith } from '@/lib/judge-breed-classification';
import { judgeOfferDetails, judgeOfferShowWith, renderJudgeOfferEmail } from '@/server/services/judge-offer-email';

/**
 * Derive a sundry row's status from the entries in the same order
 * rather than the order's payment status. The order might be
 * 'pending_payment' because the exhibitor abandoned checkout, but
 * if the entry itself was withdrawn the sundries were withdrawn
 * with it — showing "Pending" would misrepresent the state.
 * Preference: confirmed > withdrawn > pending.
 */
function statusFromEntries(orderEntries: ReadonlyArray<{ status: string }>): string {
  if (orderEntries.some((e) => e.status === 'confirmed')) return 'confirmed';
  if (orderEntries.every((e) => e.status === 'withdrawn')) return 'withdrawn';
  return orderEntries[0]?.status ?? 'pending';
}

/** Refuse a sundry kind the show can't have (groups on a non-regional show). */
async function assertSundryKindsAllowed(db: Database, showId: string, kinds: readonly SundryKind[]) {
  const show = await db.query.shows.findFirst({ where: eq(shows.id, showId), columns: { showRuleset: true } });
  if (kinds.some((k) => !sundryKindAllowedOnShow(k, show?.showRuleset))) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Kennel Groups can only be offered at regional shows.',
    });
  }
}

export const secretaryRouter = createTRPCRouter({
  getDashboard: secretaryProcedure.query(async ({ ctx }) => {
    // Platform admins monitor every club's shows without needing a
    // membership row in each one — mirrors the bypass verifyShowAccess
    // already grants admins on individual show reads (see also
    // admin.listAllShows, the read-only reporting equivalent of this).
    // Excludes impersonation: while impersonating a secretary, the
    // dashboard must show exactly what THAT secretary sees (their orgs
    // only) — ctx.callerIsAdmin deliberately survives the session swap
    // (see init.ts) so it alone isn't enough to tell "browsing as admin"
    // from "impersonating a non-admin". Non-admins (and impersonated
    // sessions) keep the existing membership-scoped behaviour untouched:
    // `organisationScope` stays null only for a genuine admin browsing
    // as themselves, and every query below shares the same code path
    // either way.
    const isRealAdmin = ctx.callerIsAdmin && !ctx.impersonating;
    const organisationScope = isRealAdmin
      ? null
      : await ctx.db.query.memberships.findMany({
          where: and(
            eq(memberships.userId, ctx.session.user.id),
            eq(memberships.status, 'active')
          ),
          with: { organisation: true },
        });

    if (organisationScope && organisationScope.length === 0) {
      return {
        organisations: [],
        activeShows: [],
        pastShows: [],
        totalShows: 0,
        activeShowsCount: 0,
        totalEntries: 0,
        activeRevenue: 0,
        totalRevenue: 0,
      };
    }

    const orgIds = organisationScope?.map((m) => m.organisationId);

    // Get all shows for the user's organisations — or every show on the
    // platform when the caller is an admin.
    const orgShows = await ctx.db.query.shows.findMany({
      where: orgIds ? inArray(shows.organisationId, orgIds) : undefined,
      with: {
        organisation: true,
        venue: true,
      },
      orderBy: (shows, { desc }) => [desc(shows.startDate)],
    });

    // Split into active vs past/cancelled
    const inactiveStatuses = ['completed', 'cancelled'];
    const activeShows = orgShows.filter(
      (s) => !inactiveStatuses.includes(s.status)
    );
    const pastShows = orgShows.filter((s) =>
      inactiveStatuses.includes(s.status)
    );

    // Canonical metrics for all org shows — one batched call, paid-only
    // revenue (sundries included, net of refunds).
    const activeShowIds = activeShows.map((s) => s.id);
    const allShowIds = orgShows.map((s) => s.id);
    const metricsByShow = await computeShowsMetrics(ctx.db, allShowIds);

    // Dashboard revenue is "how much has this show/club earned" — a general
    // performance figure, not a "what's due from Remi" one — so it's the
    // combined total across both channels (totalClubRevenuePence), not
    // clubReceivablePence alone. Otherwise a show with lots of manually
    // recorded postal/cash entries would look like it earned nothing.
    let totalEntries = 0;
    let activeRevenue = 0;
    let totalRevenue = 0;
    for (const showId of allShowIds) {
      const m = metricsByShow.get(showId);
      if (!m) continue;
      // CLASS ENTRIES — the same figure the show's own Entries tile leads with,
      // and the number a club announces. This used to be confirmed + pending
      // ENTRY ROWS, so South Western read 91 on the dashboard while its own
      // page read 110 (Mandy 2026-07-27: "We missed an update on the figures ..
      // 91 still showing here"). Three definitions of "entries" across three
      // screens is the whole of today's bug list in miniature.
      const entryCount = m.classEntryCount;
      totalEntries += entryCount;
      totalRevenue += m.totalClubRevenuePence;
      if (activeShowIds.includes(showId)) {
        activeRevenue += m.totalClubRevenuePence;
      }
    }

    const enrichShow = (s: (typeof orgShows)[number]) => {
      const m = metricsByShow.get(s.id);
      return {
        ...s,
        entryCount: m?.classEntryCount ?? 0,
        // Awaiting payment is no longer folded silently into the headline —
        // it's surfaced separately so an open show still shows what's in flight.
        pendingEntryCount: m?.pendingEntryCount ?? 0,
        showRevenue: m?.totalClubRevenuePence ?? 0,
      };
    };

    // This list feeds the club switcher and the "create show" club picker.
    // An admin has no membership SCOPE (they see every club's shows), so the
    // list starts from the shows: every club that has one, most recent show
    // first. The admin's OWN clubs are then added, by name, because a club
    // with no show yet appears in no show row. Without that step an admin
    // who had just been added to a new club could not pick it, so could
    // never create its first show (Mandy, 6 Dec 2026). Own clubs only:
    // shows.create needs an active membership of the club, admin or not, so
    // listing every club would offer clubs the picker cannot complete.
    let organisations = organisationScope?.map((m) => m.organisation) ?? [];
    if (!organisationScope) {
      const seenOrgIds = new Set<string>();
      organisations = [];
      for (const s of orgShows) {
        if (s.organisation && !seenOrgIds.has(s.organisation.id)) {
          seenOrgIds.add(s.organisation.id);
          organisations.push(s.organisation);
        }
      }
      const ownMemberships = await ctx.db.query.memberships.findMany({
        where: and(
          eq(memberships.userId, ctx.session.user.id),
          eq(memberships.status, 'active')
        ),
        with: { organisation: true },
      });
      const ownClubsWithoutShows = ownMemberships
        .map((m) => m.organisation)
        .filter((club) => !seenOrgIds.has(club.id))
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
      for (const club of ownClubsWithoutShows) {
        if (!seenOrgIds.has(club.id)) {
          seenOrgIds.add(club.id);
          organisations.push(club);
        }
      }
    }

    return {
      organisations,
      activeShows: activeShows.map(enrichShow),
      pastShows: pastShows.map(enrichShow),
      totalShows: orgShows.length,
      activeShowsCount: activeShows.length,
      totalEntries,
      activeRevenue,
      totalRevenue,
    };
  }),

  getOrganisation: secretaryProcedure
    .input(z.object({ organisationId: z.string().uuid().optional() }).optional())
    .query(async ({ ctx, input }) => {
      // If an explicit org id is passed, return that one (gated on
      // active membership). Otherwise fall back to the user's first
      // active membership — legacy behaviour for callers that haven't
      // been migrated to pass the active-org id yet.
      if (input?.organisationId) {
        const membership = await ctx.db.query.memberships.findFirst({
          where: and(
            eq(memberships.userId, ctx.session.user.id),
            eq(memberships.organisationId, input.organisationId),
            eq(memberships.status, 'active')
          ),
          with: { organisation: true },
        });
        return membership?.organisation ?? null;
      }
      const membership = await ctx.db.query.memberships.findFirst({
        where: and(
          eq(memberships.userId, ctx.session.user.id),
          eq(memberships.status, 'active')
        ),
        with: { organisation: true },
      });
      return membership?.organisation ?? null;
    }),

  /** List active members of an organisation (for secretary picker, etc.) */
  orgMembers: secretaryProcedure
    .input(z.object({ organisationId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      // Single query: fetch all active members and verify caller is among them
      const members = await ctx.db.query.memberships.findMany({
        where: and(
          eq(memberships.organisationId, input.organisationId),
          eq(memberships.status, 'active')
        ),
        with: {
          user: {
            columns: { id: true, name: true, email: true, phone: true, address: true, postcode: true },
          },
        },
      });

      if (!members.some((m) => m.userId === ctx.session.user.id)) {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'Not a member of this organisation' });
      }

      return members.map((m) => m.user);
    }),

  /** Update a secretary user's contact details (syncs back to their user record) */
  updateSecretaryUser: secretaryProcedure
    .input(z.object({
      userId: z.string().uuid(),
      name: z.string().nullable().optional(),
      email: z.string().email().nullable().optional(),
      phone: z.string().nullable().optional(),
      address: z.string().nullable().optional(),
      postcode: z.string().nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { userId, ...updates } = input;
      // Cross-tenant write guard: the UI only ever edits the caller's OWN
      // record. Without this, any user with the 'secretary' role could
      // overwrite ANY user's name/phone/address/postcode by passing an
      // arbitrary userId.
      if (userId !== ctx.session.user.id) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You can only update your own details.',
        });
      }
      const setData: Record<string, string | null> = {};
      if (updates.name !== undefined) setData.name = updates.name;
      if (updates.phone !== undefined) setData.phone = updates.phone;
      if (updates.address !== undefined) setData.address = updates.address;
      if (updates.postcode !== undefined) setData.postcode = updates.postcode;

      if (Object.keys(setData).length > 0) {
        await ctx.db.update(users).set(setData).where(eq(users.id, userId));
      }

      return { success: true };
    }),

  getShowStats: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const [metrics, classCount, showRow] = await Promise.all([
        computeShowMetrics(ctx.db, input.showId),
        ctx.db
          .select({ count: sql<number>`count(*)` })
          .from(showClasses)
          .where(eq(showClasses.showId, input.showId)),
        ctx.db
          .select({ showRuleset: shows.showRuleset })
          .from(shows)
          .where(eq(shows.id, input.showId)),
      ]);

      // "Active" revenue is paid-orders-only, net of refunds, INCLUDING
      // sundry items (catalogues, donations, sponsorships). See the
      // show-metrics service for the canonical definition.
      return {
        // Revenue (paid only, sundry-inclusive)
        // clubReceivablePence = what Remi owes the club (Stripe-collected
        // only). offlineCollectedPence = what the club already holds from
        // postal/cash/direct-to-club entries. totalClubRevenuePence is the
        // sum — the Financial page's "Total Income" headline.
        clubReceivablePence: metrics.clubReceivablePence,
        offlineCollectedPence: metrics.offlineCollectedPence,
        totalClubRevenuePence: metrics.totalClubRevenuePence,
        paidEntryFeesPence: metrics.paidEntryFeesPence,
        paidSundryRevenuePence: metrics.paidSundryRevenuePence,
        paidPlatformFeePence: metrics.paidPlatformFeePence,
        grossChargedPence: metrics.grossChargedPence,
        refundedPence: metrics.refundedPence,
        pendingClubReceivablePence: metrics.pendingClubReceivablePence,
        pendingPlatformFeePence: metrics.pendingPlatformFeePence,
        // Entry counts
        confirmedEntries: metrics.confirmedEntryCount,
        pendingEntries: metrics.pendingEntryCount,
        withdrawnEntries: metrics.withdrawnEntryCount,
        totalEntries: metrics.confirmedEntryCount + metrics.pendingEntryCount + metrics.withdrawnEntryCount,
        // Catalogue counts (paid only)
        paidPrintedCatalogueCount: metrics.paidPrintedCatalogueCount,
        paidOnlineCatalogueCount: metrics.paidOnlineCatalogueCount,
        // Class count
        totalClasses: Number(classCount[0]?.count ?? 0),
        // Regional (SV/WUSV) eligibility gate for the SV-graded Results report
        showRuleset: showRow[0]?.showRuleset ?? 'rkc',
        // Back-compat alias — total revenue across both channels (was
        // "club receivable, paid-only" before the offline-order split).
        totalRevenue: metrics.totalClubRevenuePence,

        // ── "Dogs entered" canonical breakdown (financial-clarity redesign) ──
        // One headline number everywhere + the parts it's made of, so the
        // Financial page's reconciliation strip and tables always add up.
        // Shared with getShowEntryStats via shapeDogsEnteredFields so the
        // two field lists can't drift apart. See show-metrics.ts.
        ...shapeDogsEnteredFields(metrics),
      };
    }),

  listVenues: secretaryProcedure
    .input(z.object({ organisationId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyOrgAccess(ctx.db, ctx.session.user.id, input.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      return ctx.db.query.venues.findMany({
        where: eq(venues.organisationId, input.organisationId),
        orderBy: (venues, { asc }) => [asc(venues.name)],
      });
    }),

  createVenue: secretaryProcedure
    .input(
      z.object({
        // Venue text prints on the club's RKC schedule, on the public show
        // page and in `/api/shows`, so it is tidied here — the only path that
        // writes it — rather than in each of those renderers. `tidyTypedText`
        // owns the rule; see `lib/typed-text.ts` for the production dirt that
        // prompted it.
        name: requiredTypedText(255),
        address: optionalTypedText(),
        postcode: optionalTypedText(),
        indoorOutdoor: z.string().optional(),
        organisationId: z.string().uuid(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyOrgAccess(ctx.db, ctx.session.user.id, input.organisationId, { callerIsAdmin: ctx.callerIsAdmin });

      // Auto-geocode from postcode for "Near Me" feature
      let lat: string | null = null;
      let lng: string | null = null;
      if (input.postcode) {
        try {
          const cleaned = input.postcode.trim().replace(/\s+/g, '');
          const res = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(cleaned)}`, {
            signal: AbortSignal.timeout(3000),
          });
          if (res.ok) {
            const data = await res.json();
            if (data.status === 200 && data.result) {
              lat = String(data.result.latitude);
              lng = String(data.result.longitude);
            }
          }
        } catch {
          // Geocoding failed — venue will work without coordinates
        }
      }

      const [venue] = await ctx.db
        .insert(venues)
        .values({ ...input, lat, lng })
        .returning();
      return venue!;
    }),

  updateVenue: secretaryProcedure
    .input(
      z.object({
        venueId: z.string().uuid(),
        imageUrl: z.string().nullable().optional(),
        imageStorageKey: z.string().nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { venueId, ...rest } = input;
      // Verify the caller's org owns this venue
      const venue = await ctx.db.query.venues.findFirst({
        where: eq(venues.id, venueId),
        columns: { organisationId: true },
      });
      if (!venue) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Venue not found' });
      }
      if (venue.organisationId) {
        await verifyOrgAccess(ctx.db, ctx.session.user.id, venue.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      }
      const [updated] = await ctx.db
        .update(venues)
        .set(rest)
        .where(eq(venues.id, venueId))
        .returning();
      return updated!;
    }),

  // ── Organisation People (My Club) ──────────────────────────
  listOrgPeople: secretaryProcedure
    .input(z.object({ organisationId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyOrgAccess(ctx.db, ctx.session.user.id, input.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      return ctx.db.query.organisationPeople.findMany({
        where: eq(organisationPeople.organisationId, input.organisationId),
        orderBy: (op, { asc }) => [asc(op.name)],
      });
    }),

  createOrgPerson: secretaryProcedure
    .input(z.object({
      organisationId: z.string().uuid(),
      name: z.string().min(1).max(255),
      position: z.string().max(100).optional(),
      email: z.string().email().optional(),
      phone: z.string().max(50).optional(),
      address: z.string().optional(),
      isGuarantor: z.boolean().default(false),
      notes: z.string().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      await verifyOrgAccess(ctx.db, ctx.session.user.id, input.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      const [person] = await ctx.db.insert(organisationPeople).values(input).returning();
      return person!;
    }),

  updateOrgPerson: secretaryProcedure
    .input(z.object({
      id: z.string().uuid(),
      name: z.string().min(1).max(255).optional(),
      position: z.string().max(100).nullable().optional(),
      email: z.string().email().nullable().optional(),
      phone: z.string().max(50).nullable().optional(),
      address: z.string().nullable().optional(),
      isGuarantor: z.boolean().optional(),
      notes: z.string().nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { id, ...rest } = input;
      const person = await ctx.db.query.organisationPeople.findFirst({
        where: eq(organisationPeople.id, id),
      });
      if (!person) throw new TRPCError({ code: 'NOT_FOUND' });
      await verifyOrgAccess(ctx.db, ctx.session.user.id, person.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      const [updated] = await ctx.db.update(organisationPeople).set(rest).where(eq(organisationPeople.id, id)).returning();
      return updated!;
    }),

  deleteOrgPerson: secretaryProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const person = await ctx.db.query.organisationPeople.findFirst({
        where: eq(organisationPeople.id, input.id),
      });
      if (!person) throw new TRPCError({ code: 'NOT_FOUND' });
      await verifyOrgAccess(ctx.db, ctx.session.user.id, person.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      await ctx.db.delete(organisationPeople).where(eq(organisationPeople.id, input.id));
      return { deleted: true };
    }),

  // For picking a breed's classes, so without the group and stakes classes
  // ("AVNSC Puppy"): those are added by group, in the breed-by-breed editor.
  listClassDefinitions: publicProcedure.query(async ({ ctx }) => {
    const all = await ctx.db.query.classDefinitions.findMany({
      orderBy: (cd, { asc }) => [asc(cd.sortOrder), asc(cd.name)],
    });
    return all.filter((cd) => !parseVarietyClassName(cd.name));
  }),

  updateOrganisation: secretaryProcedure
    .input(
      z.object({
        organisationId: z.string().uuid(),
        name: z.string().min(1).max(200),
        contactEmail: z.string().email().nullish(),
        contactPhone: z.string().max(30).nullish(),
        website: z.string().url().nullish(),
        logoUrl: z.string().url().nullish(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyOrgAccess(ctx.db, ctx.session.user.id, input.organisationId, { callerIsAdmin: ctx.callerIsAdmin });

      // If the logo URL changed (or the org doesn't have extracted colours
      // yet) we re-run node-vibrant so the SV schedule's tonal wash
      // updates to the new branding. Runs synchronously here — Vibrant
      // is fast on a typical logo (~200ms) and we only do it on update.
      const existing = await ctx.db.query.organisations.findFirst({
        where: eq(organisations.id, input.organisationId),
        columns: { logoUrl: true, logoColorPrimary: true, logoMonochrome: true },
      });
      const newLogoUrl = input.logoUrl ?? null;
      const logoChanged = newLogoUrl !== (existing?.logoUrl ?? null);
      const needsExtraction =
        newLogoUrl &&
        (logoChanged || (!existing?.logoColorPrimary && !existing?.logoMonochrome));

      let colorPatch: {
        logoColorPrimary: string | null;
        logoColorSecondary: string | null;
        logoMonochrome: boolean;
      } | null = null;
      if (needsExtraction) {
        try {
          // Guarded — this input is the secretary's own `z.string().url()`,
          // so a bare fetch() here is an SSRF sink that fires on SAVE, with
          // no document needed. See lib/safe-image-fetch.ts.
          const buf = await fetchClubImage(newLogoUrl);
          if (buf) {
            const { extractBrandColors } = await import(
              '@/server/services/extract-brand-colors'
            );
            const colors = await extractBrandColors(buf);
            colorPatch = {
              logoColorPrimary: colors.primary,
              logoColorSecondary: colors.secondary,
              logoMonochrome: colors.monochrome,
            };
          }
        } catch (err) {
          console.warn('[updateOrganisation] brand-colour extraction failed:', err);
          // Non-fatal: the schedule will fall back to defaults.
        }
      } else if (!newLogoUrl && (existing?.logoColorPrimary || existing?.logoMonochrome)) {
        // Logo removed → wipe extracted colours so the wash falls back.
        colorPatch = {
          logoColorPrimary: null,
          logoColorSecondary: null,
          logoMonochrome: false,
        };
      }

      const [updated] = await ctx.db
        .update(organisations)
        .set({
          name: input.name,
          contactEmail: input.contactEmail ?? null,
          contactPhone: input.contactPhone ?? null,
          website: input.website ?? null,
          logoUrl: newLogoUrl,
          ...(colorPatch ?? {}),
        })
        .where(eq(organisations.id, input.organisationId))
        .returning();
      return updated!;
    }),

  /**
   * Dedicated mutation for changing the club's show ruleset (RKC ↔ SV).
   * Lives separate from updateOrganisation so the My Club page can flip
   * the ruleset without having to re-send name/email/phone/website on
   * every change.
   */
  updateOrgRuleset: secretaryProcedure
    .input(
      z.object({
        organisationId: z.string().uuid(),
        showRuleset: z.enum(['rkc', 'wusv']),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyOrgAccess(ctx.db, ctx.session.user.id, input.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      const [updated] = await ctx.db
        .update(organisations)
        .set({ showRuleset: input.showRuleset })
        .where(eq(organisations.id, input.organisationId))
        .returning({ id: organisations.id, showRuleset: organisations.showRuleset });
      return updated!;
    }),

  /**
   * Get the club's current payout bank details. Returned as the full
   * sort code + account number — the secretary is a member of the club
   * and is authorised to see these (auth check via verifyOrgAccess).
   * If you ever expose this outside the secretary context, mask the
   * middle of the account number.
   */
  getPayoutDetails: secretaryProcedure
    .input(z.object({ organisationId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyOrgAccess(ctx.db, ctx.session.user.id, input.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      const org = await ctx.db.query.organisations.findFirst({
        where: eq(organisations.id, input.organisationId),
        columns: {
          payoutAccountName: true,
          payoutSortCode: true,
          payoutAccountNumber: true,
        },
      });
      return {
        accountName: org?.payoutAccountName ?? null,
        sortCode: org?.payoutSortCode ?? null,
        accountNumber: org?.payoutAccountNumber ?? null,
      };
    }),

  /**
   * Save the club's payout bank details. We validate the shape (UK sort
   * code 6 digits, account number 8 digits) but don't verify the account
   * exists — that gets confirmed the first time we send a payment and
   * it either lands or bounces.
   *
   * All three fields must be provided together. Partial updates don't
   * make sense for bank details — you either have a full set or you
   * don't.
   */
  updatePayoutDetails: secretaryProcedure
    .input(
      z.object({
        organisationId: z.string().uuid(),
        accountName: z.string().min(1).max(140),
        sortCode: z
          .string()
          .regex(/^\d{2}-?\d{2}-?\d{2}$/, 'Sort code must be 6 digits (e.g. 10-88-00)'),
        accountNumber: z
          .string()
          .regex(/^\d{8}$/, 'Account number must be exactly 8 digits'),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyOrgAccess(ctx.db, ctx.session.user.id, input.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      // Normalise the sort code to hyphenated form so storage matches
      // what we render back.
      const digits = input.sortCode.replace(/-/g, '');
      const normalisedSortCode = `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4, 6)}`;

      await ctx.db
        .update(organisations)
        .set({
          payoutAccountName: input.accountName,
          payoutSortCode: normalisedSortCode,
          payoutAccountNumber: input.accountNumber,
        })
        .where(eq(organisations.id, input.organisationId));

      return { success: true };
    }),

  // ── Catalogue number assignment ────────────────────────────

  assignCatalogueNumbers: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Full class-first re-sort (breed → Junior Handlers → NFC). Shared with
      // the auto-resort that runs on every provisional add/remove so the button
      // and the automatic path can never disagree.
      //
      // Lock-aware since 2026-07-27: the catalogue page now fires this whenever
      // ANY entry is missing a number (not just when none has one), and on a
      // locked show that must fill the blanks rather than shift printed numbers.
      return syncCatalogueNumbers(ctx.db, input.showId);
    }),

  // Lock catalogue numbers for printing. After this, late entries append at the
  // end instead of re-sorting, so a printed catalogue's numbers never shift.
  /** For the print catalogues' "Lock the numbers now?" reminder
   *  (lib/catalogue-lock-reminder.ts): have entries closed — the entry-window
   *  rule — and are the numbers locked? */
  getCatalogueLockState: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        columns: { status: true, entryCloseDate: true, catalogueNumbersLockedAt: true },
      });
      if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      return { entriesClosed: !entryWindowOpen(show), locked: show.catalogueNumbersLockedAt != null };
    }),

  lockCatalogueNumbers: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      // Freeze the numbers exactly as they stand — fill blanks only, never
      // re-sort. Lock is often pressed AFTER printing (Midland, 2026-09-29: the
      // catalogue and grading cards were printed with a withdrawal's gap in
      // them); a re-sort here would move every later dog off its printed number.
      await syncCatalogueNumbers(ctx.db, input.showId, { allowResort: false });
      await ctx.db
        .update(shows)
        .set({ catalogueNumbersLockedAt: new Date(), updatedAt: new Date() })
        .where(eq(shows.id, input.showId));
      return { locked: true };
    }),

  // Where this show's catalogue numbers start and which are left out — the
  // club's bibs (Mandy 2026-10-20: from 141, with 197, 212 and 216 missing).
  // The rule itself is lib/catalogue-number-rule.ts. Refused while the numbers
  // are locked: a locked show appends after its highest number, so a new start
  // would silently mix two sequences in one printed catalogue. Otherwise the
  // show is re-sorted at once, so the page shows the new numbers straight away.
  setCatalogueNumberRule: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        start: z.string().max(20),
        skip: z.string().max(4000),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        columns: { catalogueNumbersLockedAt: true },
      });
      if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      if (show.catalogueNumbersLockedAt) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'The numbers are locked for printing. Unlock them first, then change where they start.',
        });
      }

      const parsed = parseCatalogueNumberRule({ start: input.start, skip: input.skip });
      if (!parsed.ok) throw new TRPCError({ code: 'BAD_REQUEST', message: parsed.error });

      await ctx.db
        .update(shows)
        .set({
          catalogueNumberStart: parsed.rule.start,
          catalogueNumberSkip: parsed.rule.skip,
          updatedAt: new Date(),
        })
        .where(eq(shows.id, input.showId));
      await resortCatalogueNumbers(ctx.db, input.showId);
      return { rule: parsed.rule };
    }),

  // Unlock catalogue numbers and re-sort, so any entries that were appended
  // while locked drop back into their class order.
  unlockCatalogueNumbers: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      await ctx.db
        .update(shows)
        .set({ catalogueNumbersLockedAt: null, updatedAt: new Date() })
        .where(eq(shows.id, input.showId));
      await resortCatalogueNumbers(ctx.db, input.showId);
      return { locked: false };
    }),

  // ── Catalogue data ─────────────────────────────────────────

  getCatalogueData: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Auto-assign catalogue numbers in class order the first time the
      // secretary opens the catalogue page, so they don't have to hunt
      // for a button. Fills blanks only — viewing the page must never
      // renumber a show someone is mid-print on.
      await syncCatalogueNumbers(ctx.db, input.showId, { allowResort: false });

      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        with: {
          organisation: true,
          venue: true,
        },
      });

      const catalogueEntries = await ctx.db.query.entries.findMany({
        where: and(
          eq(entries.showId, input.showId),
          eq(entries.status, 'confirmed'),
          isNull(entries.deletedAt)
        ),
        with: {
          dog: {
            with: {
              breed: { with: { group: true } },
              owners: { orderBy: [asc(dogOwners.sortOrder)] },
              titles: true,
            },
          },
          exhibitor: true,
          handler: true,
          juniorHandlerDetails: true,
          entryClasses: {
            with: {
              showClass: { with: { classDefinition: true } },
            },
          },
        },
        orderBy: [catalogueNumberAsc()],
      });

      return { show, entries: catalogueEntries };
    }),

  // "Check before print" — a glance-list of owner records worth a second
  // look, surfaced on the catalogue page BEFORE printing. Deliberately not a
  // gate at entry time (Mandy: no new friction) — see catalogue-data-checks.ts
  // for the rules and the real incident that prompted this.
  catalogueDataChecks: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const catalogueEntries = await ctx.db.query.entries.findMany({
        where: and(
          eq(entries.showId, input.showId),
          eq(entries.status, 'confirmed'),
          isNull(entries.deletedAt)
        ),
        columns: {
          catalogueNumber: true,
          // Withheld entries never print an address (catalogue render
          // substitutes "address withheld") — the flag lives on the entry,
          // not the owner, since one person can hold entries with different
          // publication choices.
          withholdFromPublication: true,
        },
        with: {
          dog: {
            columns: { registeredName: true },
            with: {
              owners: { orderBy: [asc(dogOwners.sortOrder)] },
            },
          },
        },
        orderBy: [catalogueNumberAsc()],
      });

      interface FlaggedOwnerRow {
        dogName: string;
        catalogueNumber: string | null;
        ownerName: string | null;
        ownerAddress: string | null;
        issues: OwnerCheckIssue[];
        dogCount: number;
      }

      // Same owner can appear on several dogs (a member entering more than
      // one dog) — collapse to one row with a dog count rather than repeating
      // the same person down the list. Prefer the linked user account as the
      // identity key when there is one; fall back to the name+address text
      // for guest/legacy owner rows with no `userId`.
      const flaggedByOwner = new Map<string, FlaggedOwnerRow>();

      for (const entry of catalogueEntries) {
        const dogName = entry.dog?.registeredName;
        if (!dogName) continue; // Junior Handling entries have no dog.

        for (const owner of entry.dog?.owners ?? []) {
          const issues = checkOwnerRecord({
            ownerName: owner.ownerName,
            ownerAddress: owner.ownerAddress,
            addressWithheld: entry.withholdFromPublication,
          });
          if (issues.length === 0) continue;

          const key = owner.userId
            ? `user:${owner.userId}`
            : `text:${(owner.ownerName ?? '').trim().toLowerCase()}|${(owner.ownerAddress ?? '').trim().toLowerCase()}`;

          const existing = flaggedByOwner.get(key);
          if (existing) {
            existing.dogCount += 1;
            for (const issue of issues) {
              if (!existing.issues.includes(issue)) existing.issues.push(issue);
            }
          } else {
            flaggedByOwner.set(key, {
              dogName,
              catalogueNumber: entry.catalogueNumber,
              ownerName: owner.ownerName,
              ownerAddress: owner.ownerAddress,
              issues,
              dogCount: 1,
            });
          }
        }
      }

      return Array.from(flaggedByOwner.values());
    }),

  getAbsenteeList: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // An absentee is only meaningful for entries that were actually paid
      // for. Withdrawn entries from abandoned checkouts (order still in
      // pending_payment) never made the catalogue. Query shared with this
      // list's xlsx twin (see the Documents & Reports page) via
      // report-queries.ts so the two can't disagree.
      const paidOrderIds = await getPaidOrderIdsForShow(ctx.db, input.showId);
      if (paidOrderIds.length === 0) return [];

      return loadAbsenteeLikeEntries(ctx.db, withdrawnOrAbsentPaidWhere(input.showId, paidOrderIds));
    }),

  // ── Reports ────────────────────────────────────────────────

  getEntryReport: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Only entries on paid orders belong in reports — abandoned
      // pending_payment checkouts produce ghost entries that inflate
      // "Total Entries" and leak non-paying exhibitors into the tally.
      // Query shared with the Financial Statement xlsx via report-queries.ts
      // so the CSV and the spreadsheet can't disagree.
      const paidOrderIds = await getPaidOrderIdsForShow(ctx.db, input.showId);
      return loadEntryReportEntries(ctx.db, input.showId, paidOrderIds);
    }),

  // Entry set for the Financial page's "Entries by Class" card. Unlike
  // getEntryReport (paid-via-Remi only), this counts the TRUE ring numbers:
  // every confirmed catalogue entry regardless of how it was paid — including
  // entries a secretary added that were settled directly to the club (no Remi
  // order) — plus NFC entries. Same entry set the catalogue + its headline
  // count use (status='confirmed', not deleted; NOT scoped to paid orders), so
  // the per-class total reconciles to the catalogue. (Mandy, BAGSD 2026-06-17.)
  // The money tables on the Financial page stay on getEntryReport.
  getClassBreakdownReport: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // `classes` is the show's full scheduled class list, independent of
      // whether anyone has entered — computeClassBreakdown uses it to seed a
      // zero-entry row for a scheduled class nobody entered (e.g. Baby Puppy
      // Dog/Bitch), matching what the PDF class-breakdown report already
      // does from `orderedClasses` (Mandy 2026-07-27).
      const [entryRows, classRows] = await Promise.all([
        ctx.db.query.entries.findMany({
          where: and(
            eq(entries.showId, input.showId),
            eq(entries.status, 'confirmed'),
            isNull(entries.deletedAt)
          ),
          columns: { id: true, status: true, isNfc: true, totalFee: true },
          with: {
            entryClasses: {
              columns: { fee: true },
              with: {
                showClass: {
                  columns: { sex: true, svCoatType: true, sortOrder: true, classNumber: true },
                  with: { classDefinition: { columns: { name: true, type: true } } },
                },
              },
            },
          },
          orderBy: [asc(entries.entryDate)],
        }),
        ctx.db.query.showClasses.findMany({
          where: eq(showClasses.showId, input.showId),
          columns: { sex: true, svCoatType: true, sortOrder: true },
          with: { classDefinition: { columns: { name: true, type: true } } },
        }),
      ]);

      return { entries: entryRows, classes: classRows };
    }),

  // "Prize cards needed" counts for the Documents page (Mandy 2026-07-30) —
  // how many 1st/2nd/3rd/Reserve cards to actually order, instead of a full
  // suite per class. Per show_class, count CONFIRMED (and non-deleted, same
  // "true catalogue entry" filter as getClassBreakdownReport) entry_classes
  // rows, then feed the per-class counts into computePrizeCardCounts, which
  // owns the whole counting rule (min(entries, 4) per class; see that file
  // for why 5th/VHC and Best-award cards are deliberately excluded). A
  // show_class with zero confirmed entries never appears in these rows —
  // computePrizeCardCounts treats an absent class the same as an explicit 0.
  getPrizeCardCounts: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const rows = await ctx.db
        .select({ showClassId: entryClasses.showClassId, count: sql<number>`COUNT(*)` })
        .from(entryClasses)
        .innerJoin(entries, eq(entryClasses.entryId, entries.id))
        .innerJoin(showClasses, eq(entryClasses.showClassId, showClasses.id))
        .where(and(
          eq(showClasses.showId, input.showId),
          eq(entries.status, 'confirmed'),
          isNull(entries.deletedAt)
        ))
        .groupBy(entryClasses.showClassId);

      return computePrizeCardCounts(rows.map((r) => Number(r.count)));
    }),

  /**
   * Placed dogs with no grade at a regional — the documents page warns the
   * secretary before they send the SV results to the League (NE Regional
   * no. 11 went out with a blank grade, 5 Sept 2026). Same loader and same
   * class computation as the SV results PDF and spreadsheet, so the warning
   * can never disagree with the documents it is warning about. Empty for an
   * RKC show.
   */
  getSvResultsGradeGaps: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const load = await loadSvResultsData(ctx.db, input.showId);
      if (!load || load.show.showRuleset !== 'wusv') return [];
      return findPlacedWithoutGrade(load.reportInput);
    }),

  getPaymentReport: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const [showEntries, orderRows, sundryLines, paymentRefundRows] = await Promise.all([
        // Exclude entries on refunded orders — they'd otherwise show up
        // as "cancelled" ghost rows in the report. Refund history lives
        // on the Financial tab's refund UI.
        ctx.db.query.entries.findMany({
          where: and(
            eq(entries.showId, input.showId),
            isNull(entries.deletedAt),
            sql`(${entries.orderId} IS NULL OR ${entries.orderId} NOT IN (
              SELECT id FROM ${orders} WHERE show_id = ${input.showId} AND status = 'refunded'
            ))`
          ),
          with: { payments: true, exhibitor: true, dog: true },
        }),
        ctx.db.query.orders.findMany({
          where: eq(orders.showId, input.showId),
          with: { exhibitor: true, payments: true },
        }),
        ctx.db
          .select({
            orderId: orderSundryItems.orderId,
            kind: sundryItems.kind,
            itemName: sundryItems.name,
            quantity: orderSundryItems.quantity,
            unitPrice: orderSundryItems.unitPrice,
          })
          .from(orderSundryItems)
          .innerJoin(orders, eq(orderSundryItems.orderId, orders.id))
          .innerJoin(sundryItems, eq(orderSundryItems.sundryItemId, sundryItems.id))
          .where(eq(orders.showId, input.showId)),
        ctx.db
          .select({
            orderId: payments.orderId,
            refundAmount: payments.refundAmount,
          })
          .from(payments)
          .innerJoin(orders, eq(payments.orderId, orders.id))
          .where(and(eq(orders.showId, input.showId), isNotNull(payments.refundAmount))),
      ]);

      // Aggregate sundries per order (one "Sundry items" row per order,
      // not per line item — matches what secretaries reconcile against
      // their bank).
      const sundryTotalsByOrder = new Map<string, number>();
      const sundryBreakdownByOrder = new Map<string, string[]>();
      for (const line of sundryLines) {
        const total = line.quantity * line.unitPrice;
        sundryTotalsByOrder.set(
          line.orderId,
          (sundryTotalsByOrder.get(line.orderId) ?? 0) + total
        );
        const arr = sundryBreakdownByOrder.get(line.orderId) ?? [];
        arr.push(`${line.itemName}${line.quantity > 1 ? ` ×${line.quantity}` : ''}`);
        sundryBreakdownByOrder.set(line.orderId, arr);
      }

      type ReportRow = {
        kind: 'entry' | 'sundry';
        id: string;
        orderId: string | null;
        exhibitor: { name: string | null; email: string | null } | null;
        itemLabel: string;
        itemDetail?: string;  // tooltip/secondary line (sundry breakdown)
        entryFee: number;
        addons: number;
        total: number;
        status: string;
        // Payments live on the order. We attach them to the LAST row of
        // each order group so they read as the order's single total
        // payment in the UI rather than repeating on every line.
        payments: Array<{ amount: number; status: string }>;
      };

      // Group visible entries by orderId so we can attach sundries and
      // payments correctly. Orders whose entries are all deleted
      // (cancelled & soft-deleted) never appear in showEntries and are
      // therefore invisible here — exactly what we want: no ghost
      // "Sundry items — Cancelled" rows for abandoned checkouts.
      const entriesByOrder = new Map<string, typeof showEntries>();
      for (const e of showEntries) {
        if (!e.orderId) continue;
        const arr = entriesByOrder.get(e.orderId) ?? [];
        arr.push(e);
        entriesByOrder.set(e.orderId, arr);
      }

      // Orders that are visible (i.e. have at least one non-deleted
      // entry), in the order they first appear in showEntries. We use
      // this ordering to group the output so each order's entries +
      // sundry row appear contiguous on screen.
      const visibleOrderIds: string[] = [];
      const seen = new Set<string>();
      for (const e of showEntries) {
        const oid = e.orderId;
        if (oid && !seen.has(oid)) {
          visibleOrderIds.push(oid);
          seen.add(oid);
        }
      }

      const orderById = new Map(orderRows.map((o) => [o.id, o] as const));
      const rows: ReportRow[] = [];

      // Extras-only orders (Mandy, 15 Oct 2026): a signed-in user bought a
      // catalogue, parking pass etc. with NO dog, so the order has no live
      // entries and the entry-keyed loop above can't see it, yet the headline
      // total below (aggregateShowMetrics) already counts it. Which orders are
      // "extras only" is isExtrasOnlyOrder's call (lib/extras-only-order.ts),
      // the same rule My Entries and show-metrics use. Paid and still-pending
      // ones get a row; cancelled / failed / refunded ones stay hidden, like
      // the dead checkouts and refunds of dog orders.
      const liveEntryCountByOrder = new Map<string, number>();
      for (const r of await ctx.db
        .select({ orderId: entries.orderId })
        .from(entries)
        .where(and(eq(entries.showId, input.showId), isNotNull(entries.orderId), isNull(entries.deletedAt)))) {
        if (r.orderId) liveEntryCountByOrder.set(r.orderId, (liveEntryCountByOrder.get(r.orderId) ?? 0) + 1);
      }
      const extrasOnlyOrderIds = orderRows
        .filter(
          (o) =>
            (o.status === 'paid' || o.status === 'pending_payment') &&
            isExtrasOnlyOrder({
              liveEntryCount: liveEntryCountByOrder.get(o.id) ?? 0,
              sundryLineCount: sundryBreakdownByOrder.get(o.id)?.length ?? 0,
            }),
        )
        .map((o) => o.id);

      // Also include entries with no orderId (unusual) as their own
      // rows without grouping. Preserve the historical behaviour that
      // every non-deleted entry shows up.
      for (const e of showEntries) {
        if (e.orderId) continue;
        rows.push({
          kind: 'entry',
          id: `entry-${e.id}`,
          orderId: null,
          exhibitor: e.exhibitor
            ? { name: e.exhibitor.name, email: e.exhibitor.email }
            : null,
          itemLabel: e.dog?.registeredName ?? 'Junior Handler',
          entryFee: e.totalFee,
          addons: 0,
          total: e.totalFee,
          status: e.status,
          payments: e.payments.map((p) => ({ amount: p.amount, status: p.status })),
        });
      }

      for (const orderId of visibleOrderIds) {
        const orderEntries = entriesByOrder.get(orderId) ?? [];
        const order = orderById.get(orderId);
        const sundryTotal = sundryTotalsByOrder.get(orderId) ?? 0;
        const hasSundry = sundryTotal > 0;
        const orderStatus = statusFromEntries(orderEntries);
        const orderPayments = (order?.payments ?? []).map((p) => ({
          amount: p.amount,
          status: p.status,
        }));

        // Emit entry rows for this order. Payments are attached only
        // to the LAST row of the group (sundry if present, otherwise
        // the last entry).
        orderEntries.forEach((e, idx) => {
          const isLastRowOfGroup = !hasSundry && idx === orderEntries.length - 1;
          rows.push({
            kind: 'entry',
            id: `entry-${e.id}`,
            orderId,
            exhibitor: e.exhibitor
              ? { name: e.exhibitor.name, email: e.exhibitor.email }
              : null,
            itemLabel: e.dog?.registeredName ?? 'Junior Handler',
            entryFee: e.totalFee,
            addons: 0,
            total: e.totalFee,
            status: e.status,
            payments: isLastRowOfGroup ? orderPayments : [],
          });
        });

        if (hasSundry) {
          const breakdown = sundryBreakdownByOrder.get(orderId) ?? [];
          const firstExhibitor = orderEntries[0]?.exhibitor;
          rows.push({
            kind: 'sundry',
            id: `sundry-${orderId}`,
            orderId,
            exhibitor: firstExhibitor
              ? { name: firstExhibitor.name, email: firstExhibitor.email }
              : null,
            itemLabel: 'Sundry items',
            itemDetail: breakdown.join(', '),
            entryFee: 0,
            addons: sundryTotal,
            total: sundryTotal,
            status: orderStatus,
            payments: orderPayments,
          });
        }
      }

      const paperBuyers = await paperBookersByOrder(ctx.db, input.showId);
      for (const orderId of extrasOnlyOrderIds) {
        const order = orderById.get(orderId)!;
        const buyer = paperBuyers.get(orderId) ?? order.exhibitor;
        const sundryTotal = sundryTotalsByOrder.get(orderId) ?? 0;
        rows.push({
          kind: 'sundry',
          id: `sundry-${orderId}`,
          orderId,
          // The buyer comes from the ORDER — there is no entry to ask.
          exhibitor: buyer ? { name: buyer.name, email: buyer.email } : null,
          itemLabel: 'Sundry items',
          itemDetail: (sundryBreakdownByOrder.get(orderId) ?? []).join(', '),
          entryFee: 0,
          addons: sundryTotal,
          total: sundryTotal,
          // The ORDER's state, in the report's own words. NOT
          // statusFromEntries([]), which says 'withdrawn' for no entries.
          status: order.status === 'paid' ? 'confirmed' : 'pending',
          payments: (order.payments ?? []).map((p) => ({ amount: p.amount, status: p.status })),
        });
      }

      const metrics = aggregateShowMetrics({
        orders: orderRows.map((o) => ({
          id: o.id,
          status: o.status,
          totalAmount: o.totalAmount,
          platformFeePence: o.platformFeePence,
          stripePaymentIntentId: o.stripePaymentIntentId,
        })),
        entries: showEntries.map((e) => ({
          id: e.id,
          orderId: e.orderId,
          status: e.status,
          totalFee: e.totalFee,
          deletedAt: e.deletedAt,
          isNfc: e.isNfc,
          entryType: e.entryType,
        })),
        sundries: sundryLines,
        payments: paymentRefundRows,
      });

      return {
        rows,
        summary: {
          // This report lists every order regardless of channel, so the
          // headline total should be the club's full take (Stripe +
          // offline), not just what Remi owes.
          totalRevenue: metrics.totalClubRevenuePence,
          paidCount: metrics.confirmedEntryCount,
          pendingCount: metrics.pendingEntryCount,
          totalEntries: showEntries.length,
        },
      };
    }),

  getCatalogueOrders: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Query shared with the Financial Statement xlsx's catalogue-buyer
      // check via report-queries.ts so the two can't disagree.
      return loadCatalogueOrdersSplit(ctx.db, input.showId);
    }),

  // ── Dog editing (for secretary) ──────────────────────────

  updateDog: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        entryId: z.string().uuid(),
        changes: z.object({
          registeredName: z.string().min(1).optional(),
          sireName: z.string().optional(),
          damName: z.string().optional(),
          breederName: z.string().optional(),
        }),
        reason: z.string().min(1, 'A reason for the change is required'),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Verify entry belongs to this show
      const entry = await ctx.db.query.entries.findFirst({
        where: and(
          eq(entries.id, input.entryId),
          eq(entries.showId, input.showId),
          isNull(entries.deletedAt)
        ),
        with: { dog: true },
      });

      if (!entry || !entry.dog) {
        throw new Error('Entry or dog not found');
      }

      const oldValues: Record<string, string | null> = {};
      const newValues: Record<string, string | null | undefined> = {};
      for (const [key, val] of Object.entries(input.changes)) {
        if (val !== undefined) {
          oldValues[key] = entry.dog[key as keyof typeof entry.dog] as string | null;
          newValues[key] = val;
        }
      }

      if (Object.keys(newValues).length === 0) {
        throw new Error('No changes provided');
      }

      // Same pedigree rule dogs.update and /api/dog-autosave enforce — the
      // catalogue prints these, so they can be CORRECTED but never emptied.
      // This was the fifth write path to those columns and the 2026-09-11
      // clear-guard missed it, so a secretary fixing a typo here could still
      // blank the sire (Michael reproduced the same defect on the exhibitor
      // form that morning). See lib/dog-pedigree.ts.
      const clearedFields = findClearedPedigreeFields(input.changes, entry.dog);
      if (clearedFields.length > 0) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: pedigreeClearMessage(clearedFields),
        });
      }

      // Apply changes
      await ctx.db
        .update(dogs)
        .set(input.changes)
        .where(eq(dogs.id, entry.dog.id));

      // Create audit log
      await ctx.db.insert(entryAuditLog).values({
        entryId: input.entryId,
        action: 'classes_changed',
        userId: ctx.session.user.id,
        changes: { oldValues, newValues, type: 'dog_edit' },
        reason: input.reason,
      });

      return { updated: true };
    }),

  // ── Audit log ───────────────────────────────────────────

  getAuditLog: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Get all entries for this show, then their audit logs
      const showEntries = await ctx.db.query.entries.findMany({
        where: and(
          eq(entries.showId, input.showId),
          isNull(entries.deletedAt)
        ),
        columns: { id: true },
      });

      const entryIds = showEntries.map((e) => e.id);
      if (entryIds.length === 0) return [];

      return ctx.db.query.entryAuditLog.findMany({
        where: inArray(entryAuditLog.entryId, entryIds),
        with: {
          entry: {
            with: {
              dog: { columns: { registeredName: true } },
              exhibitor: { columns: { name: true } },
            },
          },
        },
        orderBy: [desc(entryAuditLog.createdAt)],
      });
    }),

  /**
   * Higham-style Extras Summary report. Groups every paid add-on
   * purchase (sundry items: catalogues, memberships, donations etc;
   * class sponsorships; show sponsors) by item type and lists each
   * buyer's contact details under that section. Per Amanda's spec
   * 2026-05-14.
   */
  getExtrasSummary: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Sundry line items on paid orders only. Refunded orders are
      // excluded because the buyer no longer holds the item.
      const sundryRows = await ctx.db
        .select({
          orderId: orders.id,
          itemName: sundryItems.name,
          quantity: orderSundryItems.quantity,
          unitPrice: orderSundryItems.unitPrice,
          buyerName: users.name,
          buyerEmail: users.email,
          buyerPhone: users.phone,
        })
        .from(orderSundryItems)
        .innerJoin(orders, eq(orderSundryItems.orderId, orders.id))
        .innerJoin(sundryItems, eq(orderSundryItems.sundryItemId, sundryItems.id))
        .innerJoin(users, eq(orders.exhibitorId, users.id))
        .where(and(eq(orders.showId, input.showId), eq(orders.status, 'paid')));

      // Class sponsorships — secretary-entered, not a purchase. Still
      // useful in the extras summary so the secretary has one list of
      // every external contributor to the show.
      const classSponsorRows = await ctx.db
        .select({
          className: classDefinitions.name,
          sponsorName: classSponsorships.sponsorName,
          sponsorAffix: classSponsorships.sponsorAffix,
          trophyName: classSponsorships.trophyName,
          trophyDonor: classSponsorships.trophyDonor,
          prizeMoney: classSponsorships.prizeMoney,
          prizeDescription: classSponsorships.prizeDescription,
        })
        .from(classSponsorships)
        .innerJoin(showClasses, eq(classSponsorships.showClassId, showClasses.id))
        .innerJoin(classDefinitions, eq(showClasses.classDefinitionId, classDefinitions.id))
        .where(eq(showClasses.showId, input.showId));

      // Show-level sponsors. Stored on showSponsors with optional ad/
      // tier info. We list each one as a sponsor entry.
      const showSponsorRows = await ctx.db
        .select({
          tier: showSponsors.tier,
          customTitle: showSponsors.customTitle,
          specialPrizes: showSponsors.specialPrizes,
          prizeMoney: showSponsors.prizeMoney,
          sponsorName: sponsors.name,
          sponsorEmail: sponsors.contactEmail,
        })
        .from(showSponsors)
        .innerJoin(sponsors, eq(showSponsors.sponsorId, sponsors.id))
        .where(eq(showSponsors.showId, input.showId));

      type SundryBuyer = {
        name: string | null;
        email: string | null;
        phone: string | null;
        quantity: number;
        unitPrice: number;
      };
      type SponsorRow = {
        sponsorName: string;
        email?: string | null;
        phone?: string | null;
        detail: string;
        amountPence?: number;
      };

      const paperBuyers = await paperBookersByOrder(ctx.db, input.showId);

      // Group sundry rows by item name
      const sundryGroups = new Map<string, SundryBuyer[]>();
      for (const r of sundryRows) {
        const arr = sundryGroups.get(r.itemName) ?? [];
        const buyer = paperBuyers.get(r.orderId) ?? { name: r.buyerName, email: r.buyerEmail, phone: r.buyerPhone };
        arr.push({
          ...buyer,
          quantity: r.quantity,
          unitPrice: r.unitPrice,
        });
        sundryGroups.set(r.itemName, arr);
      }

      const sections = [
        ...Array.from(sundryGroups.entries())
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([label, buyers]) => ({
            kind: 'sundry' as const,
            label,
            buyers: buyers.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')),
            totalQuantity: buyers.reduce((s, b) => s + b.quantity, 0),
            totalPence: buyers.reduce((s, b) => s + b.quantity * b.unitPrice, 0),
          })),
      ];

      const classSponsorEntries: SponsorRow[] = classSponsorRows
        .filter((r) => r.sponsorName || r.trophyName || r.prizeMoney || r.prizeDescription)
        .map((r) => {
          const parts: string[] = [];
          if (r.trophyName) parts.push(r.trophyName);
          if (r.prizeMoney) parts.push(`£${(r.prizeMoney / 100).toFixed(2)}`);
          if (r.prizeDescription) parts.push(r.prizeDescription);
          return {
            sponsorName: [r.sponsorName, r.sponsorAffix].filter(Boolean).join(' ') || (r.trophyDonor ?? 'Class sponsor'),
            detail: `${r.className}${parts.length ? ' — ' + parts.join(', ') : ''}`,
            amountPence: r.prizeMoney ?? undefined,
          };
        });

      const showSponsorEntries: SponsorRow[] = showSponsorRows.map((r) => {
        const parts: string[] = [];
        if (r.customTitle) parts.push(r.customTitle);
        if (r.specialPrizes) parts.push(r.specialPrizes);
        if (r.prizeMoney) parts.push(`£${(r.prizeMoney / 100).toFixed(2)}`);
        return {
          sponsorName: r.sponsorName,
          email: r.sponsorEmail,
          phone: null,
          detail: [r.tier, ...parts].filter(Boolean).join(' — '),
          amountPence: r.prizeMoney ?? undefined,
        };
      });

      // Kennel Groups booked — the same "booked" the catalogue
      // prints (services/group-bookings.ts).
      // Each dog resolved to its entry (catalogue number) - secretary only.
      const groupBookings = (await listBookedGroupsWithDogs(ctx.db, input.showId)).map((g) => ({
        id: g.id,
        coat: g.coat,
        kennelName: g.kennelName,
        dogs: g.dogs,
        resolvedDogs: g.resolvedDogs,
        itemName: g.itemName,
        booker: g.booker,
        paper: g.paper,
      }));

      return {
        sundrySections: sections,
        classSponsors: classSponsorEntries,
        showSponsors: showSponsorEntries,
        groupBookings,
      };
    }),

  /** A secretary corrects a Kennel Group's details (names, coat,
   *  kennel) - through the one writer, services/group-bookings.ts. */
  updateGroupBooking: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        id: z.string().uuid(),
        details: groupBookingDetailsSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const updated = await updateGroupBooking(ctx.db, { id: input.id, showId: input.showId, details: input.details });
      scheduleCatalogueRefresh(ctx.db, input.showId, 'group-booking-update'); // groups print in a closed show's catalogue
      return updated;
    }),

  /** A Kennel Group that came in on a paper form (Mandy, 22 Dec 2026) - the
   *  club was paid directly. Emailed to the breeder only when they are on
   *  Remi, the same rule as a manual entry. */
  addPaperKennelGroup: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        sundryItemId: z.string().uuid(),
        breederName: requiredTypedText(200),
        breederEmail: z.string().trim().toLowerCase().email().optional(),
        /** Needed unless the group is free. */
        paymentMethod: z.enum(PAPER_FORM_PAYMENT_METHODS).optional(),
        details: groupBookingDetailsSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const me = ctx.session.user.id;
      const { exhibitorId, onRemi } = input.breederEmail
        ? await manualEntryExhibitor(ctx.db, input.breederEmail, me)
        : { exhibitorId: me, onRemi: false };
      const { orderId } = await addPaperKennelGroup(ctx.db, {
        showId: input.showId,
        sundryItemId: input.sundryItemId,
        details: input.details,
        exhibitorId,
        paper: {
          bookerName: input.breederName,
          bookerEmail: input.breederEmail ?? null,
          paymentMethod: input.paymentMethod ?? null,
          recordedByUserId: me,
        },
      });
      scheduleCatalogueRefresh(ctx.db, input.showId, 'paper-kennel-group-add');
      if (onRemi) {
        // A free group's receipt says nothing about payment, so the default is never read.
        void sendOrderPaidEmails(orderId, {
          recordedBy: 'secretary',
          paymentMethod: input.paymentMethod ?? DEFAULT_MANUAL_PAYMENT_METHOD,
        });
      }
      return { orderId, confirmationEmailedTo: onRemi ? input.breederEmail! : null };
    }),

  /** Take a paper Kennel Group off again (typed twice, or by mistake). */
  removePaperKennelGroup: secretaryProcedure
    .input(z.object({ showId: z.string().uuid(), id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      await removePaperKennelGroup(ctx.db, input);
      scheduleCatalogueRefresh(ctx.db, input.showId, 'paper-kennel-group-remove');
    }),

  /** The show's confirmed entries, for "which entry is this group dog?" -
   *  secretary only; exhibitors never see other people's entries. */
  groupDogCandidates: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const rows = await groupDogCandidates(ctx.db, input.showId);
      return rows.sort((a, b) => Number(a.catalogueNumber ?? 1e9) - Number(b.catalogueNumber ?? 1e9) || a.registeredName.localeCompare(b.registeredName, 'en-GB'));
    }),

  /** The secretary says which entry a group dog is (null = back to matching by name). */
  linkGroupDog: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        id: z.string().uuid(),
        dogIndex: z.number().int().min(0),
        dogName: z.string().max(200),
        entryId: z.string().uuid().nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      await linkGroupDog(ctx.db, input);
      scheduleCatalogueRefresh(ctx.db, input.showId, 'group-dog-link');
      return { ok: true };
    }),

  // ── RKC registration flags (NAF/TAF/CNAF) ──────────────────

  /**
   * Set or clear a single entry's RKC registration flags. Separate from
   * `updateDog` because these are PER SHOW, not properties of the dog —
   * exhibitors ring up after entering to say the paperwork has come through
   * (or hasn't), and the catalogue must reflect the position at closing date.
   */
  updateEntryRegistrationFlags: secretaryProcedure
    .input(
      z.object({
        entryId: z.string().uuid(),
        naf: z.boolean(),
        taf: z.boolean(),
        cnaf: z.boolean(),
        atcNumber: z.string().max(32).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const entry = await ctx.db.query.entries.findFirst({
        where: eq(entries.id, input.entryId),
        columns: { id: true, showId: true, deletedAt: true },
      });

      if (!entry || entry.deletedAt) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Entry not found' });
      }

      await verifyShowAccess(ctx.db, ctx.session.user.id, entry.showId, {
        callerIsAdmin: ctx.callerIsAdmin,
      });
      const entryShow = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, entry.showId),
        columns: { showRuleset: true },
      });

      const [updated] = await ctx.db
        .update(entries)
        .set({
          naf: input.naf,
          taf: input.taf,
          cnaf: input.cnaf,
          atcNumber: atcNumberForShow(input.atcNumber, entryShow?.showRuleset),
          updatedAt: new Date(),
        })
        .where(eq(entries.id, input.entryId))
        .returning({
          id: entries.id,
          naf: entries.naf,
          taf: entries.taf,
          cnaf: entries.cnaf,
          atcNumber: entries.atcNumber,
        });

      return updated;
    }),

  /**
   * The secretary ticks or unticks an entry's Progeny Group box (regional
   * shows) - an owner rings to say yes or no. Any time, unlike the exhibitor.
   * The one writer: services/progeny-groups.ts.
   */
  setEntryProgenyGroupConsent: secretaryProcedure
    .input(z.object({ showId: z.string().uuid(), entryId: z.string().uuid(), consent: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const updated = await setProgenyGroupConsent(ctx.db, {
        entryId: input.entryId,
        consent: input.consent,
        changer: { by: 'secretary', showId: input.showId },
      });
      scheduleCatalogueRefresh(ctx.db, input.showId, 'progeny-consent');
      return updated;
    }),

  /**
   * The show's Progeny Groups for the Kennel & Progeny Groups page:
   * confirmed, ready to confirm, and could-be groups, each with its
   * offspring worked out live from the entries and - when the sire or dam is
   * itself entered - its owner's name and email. SECRETARY ONLY: owners'
   * contact details and other people's dogs. Never expose this to exhibitors.
   */
  getProgenyGroups: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      return listProgenyGroupCandidates(ctx.db, input.showId);
    }),

  /** Confirm a Progeny Group that is ready (worked out again server-side;
   *  confirming twice changes nothing). It then prints in the catalogue. */
  confirmProgenyGroup: secretaryProcedure
    .input(z.object({ showId: z.string().uuid(), candidateKey: z.string().min(1).max(300) }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const res = await confirmProgenyGroup(ctx.db, {
        showId: input.showId,
        candidateKey: input.candidateKey,
        userId: ctx.session.user.id,
      });
      if (!res.alreadyConfirmed) scheduleCatalogueRefresh(ctx.db, input.showId, 'progeny-group-confirm');
      return res;
    }),

  /** Take a confirmed Progeny Group off (and out of the catalogue). */
  removeProgenyGroup: secretaryProcedure
    .input(z.object({ showId: z.string().uuid(), groupId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const res = await removeProgenyGroup(ctx.db, { showId: input.showId, groupId: input.groupId });
      scheduleCatalogueRefresh(ctx.db, input.showId, 'progeny-group-remove');
      return res;
    }),

  // ── Class transfer ─────────────────────────────────────────

  transferClass: secretaryProcedure
    .input(
      z.object({
        entryClassId: z.string().uuid(),
        newShowClassId: z.string().uuid(),
        reason: z.string().min(1, 'A reason for the transfer is required'),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Find the entry class and its current show class
      const ec = await ctx.db.query.entryClasses.findFirst({
        where: eq(entryClasses.id, input.entryClassId),
        with: {
          showClass: {
            with: { classDefinition: true },
          },
          entry: {
            columns: { id: true, showId: true, status: true, deletedAt: true },
            with: {
              dog: { columns: { registeredName: true } },
            },
          },
        },
      });

      if (!ec || ec.entry.deletedAt) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Entry class not found',
        });
      }

      await verifyShowAccess(ctx.db, ctx.session.user.id, ec.entry.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Validate the new class exists and belongs to the same show
      const newShowClass = await ctx.db.query.showClasses.findFirst({
        where: and(
          eq(showClasses.id, input.newShowClassId),
          eq(showClasses.showId, ec.entry.showId)
        ),
        with: { classDefinition: true },
      });

      if (!newShowClass) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Target class not found or belongs to a different show',
        });
      }

      if (input.newShowClassId === ec.showClass.id) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Entry is already in this class',
        });
      }

      const oldClassName = ec.showClass.classDefinition.name;
      const newClassName = newShowClass.classDefinition.name;

      // Update the entry class
      await ctx.db
        .update(entryClasses)
        .set({ showClassId: input.newShowClassId })
        .where(eq(entryClasses.id, input.entryClassId));

      // Log the transfer in the audit log
      await ctx.db.insert(entryAuditLog).values({
        entryId: ec.entry.id,
        action: 'class_transferred',
        userId: ctx.session.user.id,
        changes: {
          fromClassId: ec.showClass.id,
          fromClassName: oldClassName,
          toClassId: input.newShowClassId,
          toClassName: newClassName,
        },
        reason: input.reason,
      });

      return {
        transferred: true,
        dogName: ec.entry.dog?.registeredName ?? 'Unknown',
        fromClass: oldClassName,
        toClass: newClassName,
      };
    }),

  // ── Custom class definition creation ─────────────────────

  createClassDefinition: secretaryProcedure
    .input(
      z.object({
        name: z.string().min(1).max(255),
        description: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // A home-made "Junior Handling" class is saved as an ordinary class, so
      // entries would ask for a dog, not a handler (National Longcoat, Mandy
      // 8581). Send the secretary to the standard ones instead.
      if (looksLikeJuniorHandlingName(input.name)) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: JUNIOR_HANDLING_USE_STANDARD_MESSAGE });
      }
      const [created] = await ctx.db
        .insert(classDefinitions)
        .values({
          name: input.name,
          type: 'special',
          description: input.description,
        })
        .returning();
      return created!;
    }),

  // ── Add individual show class ───────────────────────────

  addShowClass: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        classDefinitionId: z.string().uuid(),
        breedId: z.string().uuid().optional(),
        classGroup: z.string().trim().min(1).max(80).optional(),
        sex: z.enum(['dog', 'bitch']).nullable().optional(),
        entryFee: z.number().int().positive(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const [targetShow, classDefinition] = await Promise.all([
        ctx.db.query.shows.findFirst({
          where: eq(shows.id, input.showId),
          columns: { showScope: true, showRuleset: true, scheduleData: true, breedId: true },
          with: { breed: { columns: { name: true } } },
        }),
        ctx.db.query.classDefinitions.findFirst({
          where: eq(classDefinitions.id, input.classDefinitionId),
          columns: { name: true, type: true },
        }),
      ]);
      if (!targetShow || !classDefinition) throw new TRPCError({ code: 'NOT_FOUND' });
      const refused = classNotAllowedReason([classDefinition.name], { ...targetShow, breedName: targetShow.breed?.name });
      if (refused) throw new TRPCError({ code: 'BAD_REQUEST', message: refused });
      if (varietyNeedsGroup(classDefinition.name) && input.classGroup == null && targetShow.scheduleData?.judgedOnGroupSystem) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: VARIETY_GROUP_NEEDED_MESSAGE });
      }

      // Which breed the class is saved with — one owner (lib/show-class-breed.ts):
      // "Any breed" + Combined on a single-breed show takes the show's breed, or
      // its judge would read as Junior Handling (Mandy 8355, 19 Nov 2026).
      const breed = newShowClassBreed(targetShow, {
        sex: input.sex ?? null,
        classDefinitionType: classDefinition.type,
        breedId: input.breedId,
      });

      // Where it goes, one owner (lib/class-order.ts): into its breed (or its
      // group's variety classes) and section, by class_definitions.sortOrder.
      // Existing class numbers stay; the new class has none until the secretary
      // presses Auto-number — as it always has.
      const [created] = await insertClassesInOrder(ctx.db, input.showId, [{
        showId: input.showId,
        classDefinitionId: input.classDefinitionId,
        breedId: breed.breedId,
        classGroup: input.classGroup ?? null,
        sex: input.sex ?? null,
        entryFee: input.entryFee,
        isBreedSpecific: breed.isBreedSpecific,
      }], { numbers: false });
      return created!;
    }),

  // ── Bulk class creation from templates ────────────────────

  bulkCreateClasses: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        breedIds: z.array(z.string().uuid()),
        classDefinitionIds: z.array(z.string().uuid()),
        entryFee: z.number().int().nonnegative(),
        splitBySex: z.boolean().default(false),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // The classes start in class_definitions.sortOrder — the ONE default
      // (compareClassDefinitionDefault, lib/class-order.ts); insertClassesInOrder
      // then puts each one in its breed and section.
      const classDefRows = await ctx.db.query.classDefinitions.findMany({
        where: inArray(classDefinitions.id, input.classDefinitionIds),
        columns: { id: true, sortOrder: true, type: true, name: true },
      });
      classDefRows.sort(compareClassDefinitionDefault);

      const targetShow = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        columns: { showScope: true, showRuleset: true, breedId: true },
        with: { breed: { columns: { name: true } } },
      });
      if (!targetShow) throw new TRPCError({ code: 'NOT_FOUND' });
      const refused = classNotAllowedReason(classDefRows.map((row) => row.name), { ...targetShow, breedName: targetShow.breed?.name });
      if (refused) throw new TRPCError({ code: 'BAD_REQUEST', message: refused });

      const sortedClassDefIds = classDefRows.map((cd) => cd.id);

      // Placeholder running order — insertClassesInOrder writes the real one.
      let sortOrder = 0;

      const values: Array<{
        showId: string;
        breedId: string | null;
        classDefinitionId: string;
        sex: 'dog' | 'bitch' | null;
        entryFee: number;
        sortOrder: number;
        isBreedSpecific: boolean;
      }> = [];

      // Which breed each class is saved with — one owner (lib/show-class-breed.ts).
      const classDefTypeMap = new Map(classDefRows.map((cd) => [cd.id, cd.type]));
      const breedFor = (classDefId: string, sex: 'dog' | 'bitch' | null, breedId: string | null) =>
        newShowClassBreed(targetShow, { sex, classDefinitionType: classDefTypeMap.get(classDefId), breedId });

      if (input.breedIds.length === 0) {
        // No breeds ticked, no sex split. Junior Handling stays breed-less; on a
        // single-breed show any other class takes the show's breed, or its judge
        // would read as Junior Handling (Mandy 8355, 19 Nov 2026).
        for (const classDefId of sortedClassDefIds) {
          values.push({
            showId: input.showId,
            classDefinitionId: classDefId,
            sex: null,
            entryFee: input.entryFee,
            sortOrder: sortOrder++,
            ...breedFor(classDefId, null, null),
          });
        }
      } else {

        // Track JH class definitions already added (they should only appear once
        // across all breeds, not once per breed)
        const addedJhClassDefIds = new Set<string>();

        for (const breedId of input.breedIds) {
          if (input.splitBySex) {
            // All Dog classes first, then all Bitch classes (within each breed)
            // But junior_handler classes are never split by sex and only added once total
            for (const sex of ['dog', 'bitch'] as const) {
              for (const classDefId of sortedClassDefIds) {
                const classType = classDefTypeMap.get(classDefId);
                if (classType === 'junior_handler') {
                  // JH classes only added once total (not per breed, not per sex)
                  if (sex === 'dog' && !addedJhClassDefIds.has(classDefId)) {
                    addedJhClassDefIds.add(classDefId);
                    values.push({
                      showId: input.showId,
                      classDefinitionId: classDefId,
                      sex: null,
                      entryFee: input.entryFee,
                      sortOrder: sortOrder++,
                      ...breedFor(classDefId, null, null),
                    });
                  }
                } else {
                  values.push({
                    showId: input.showId,
                    classDefinitionId: classDefId,
                    sex,
                    entryFee: input.entryFee,
                    sortOrder: sortOrder++,
                    ...breedFor(classDefId, sex, breedId),
                  });
                }
              }
            }
          } else {
            for (const classDefId of sortedClassDefIds) {
              const classType = classDefTypeMap.get(classDefId);
              if (classType === 'junior_handler') {
                // JH classes only added once total, not per breed
                if (!addedJhClassDefIds.has(classDefId)) {
                  addedJhClassDefIds.add(classDefId);
                  values.push({
                    showId: input.showId,
                    classDefinitionId: classDefId,
                    sex: null,
                    entryFee: input.entryFee,
                    sortOrder: sortOrder++,
                    ...breedFor(classDefId, null, null),
                  });
                }
              } else {
                values.push({
                  showId: input.showId,
                  classDefinitionId: classDefId,
                  sex: null,
                  entryFee: input.entryFee,
                  sortOrder: sortOrder++,
                  ...breedFor(classDefId, null, breedId),
                });
              }
            }
          }
        }
      }

      if (values.length > 0) {
        // Insert in place and renumber the whole show down THE order, in one
        // transaction — one INSERT, one UPDATE (lib/class-order.ts). It used to
        // append at the end and renumber in raw sortOrder, which moved a mixed
        // Veteran stored last from class 1 to the end (BAGSD's live classes).
        // Junior Handler + Special Award Classes stay unnumbered (bug hunt #5).
        // It also makes a new breed one of the show's breeds, no CCs until the
        // secretary ticks them.
        await insertClassesInOrder(ctx.db, input.showId, values, { numbers: true });
      }

      return { created: values.length };
    }),

  // ── Individual class management ────────────────────────────

  getShowBreedCcSettings: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const [classRows, settingRows] = await Promise.all([
        ctx.db.query.showClasses.findMany({
          where: eq(showClasses.showId, input.showId),
          columns: { breedId: true },
          with: { breed: { columns: { id: true, name: true } } },
        }),
        ctx.db.query.showBreeds.findMany({
          where: eq(showBreeds.showId, input.showId),
          columns: { breedId: true, ccOffered: true },
        }),
      ]);
      const ccByBreed = new Map(settingRows.map((row) => [row.breedId, row.ccOffered]));
      const breedNames = new Map<string, string>();
      for (const row of classRows) {
        if (row.breedId && row.breed?.name) breedNames.set(row.breedId, row.breed.name);
      }
      return Array.from(breedNames, ([breedId, breedName]) => ({
        breedId,
        breedName,
        ccOffered: ccByBreed.get(breedId) === true,
      })).sort((a, b) => a.breedName.localeCompare(b.breedName));
    }),

  setShowBreedCc: secretaryProcedure
    .input(z.object({
      showId: z.string().uuid(),
      breedId: z.string().uuid(),
      ccOffered: z.boolean(),
    }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const scheduledBreed = await ctx.db.query.showClasses.findFirst({
        where: and(eq(showClasses.showId, input.showId), eq(showClasses.breedId, input.breedId)),
        columns: { id: true },
      });
      if (!scheduledBreed) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'That breed is not scheduled at this show.' });
      }
      await ctx.db.insert(showBreeds).values({
        showId: input.showId,
        breedId: input.breedId,
        ccOffered: input.ccOffered,
      }).onConflictDoUpdate({
        target: [showBreeds.showId, showBreeds.breedId],
        set: { ccOffered: input.ccOffered, updatedAt: new Date() },
      });
      return { updated: true };
    }),

  updateShowClass: secretaryProcedure
    .input(
      z.object({
        showClassId: z.string().uuid(),
        entryFee: z.number().int().min(0).optional(),
        sortOrder: z.number().int().optional(),
        classNumber: z.number().int().min(1).nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Verify ownership via show
      const sc = await ctx.db.query.showClasses.findFirst({
        where: eq(showClasses.id, input.showClassId),
        columns: { showId: true },
      });
      if (!sc) throw new TRPCError({ code: 'NOT_FOUND', message: 'Class not found' });
      await verifyShowAccess(ctx.db, ctx.session.user.id, sc.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const updates: Record<string, unknown> = {};
      if (input.entryFee !== undefined) updates.entryFee = input.entryFee;
      if (input.sortOrder !== undefined) updates.sortOrder = input.sortOrder;
      if (input.classNumber !== undefined) updates.classNumber = input.classNumber;

      if (Object.keys(updates).length === 0) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'No fields to update',
        });
      }

      const [updated] = await ctx.db
        .update(showClasses)
        .set(updates)
        .where(eq(showClasses.id, input.showClassId))
        .returning();

      if (!updated) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Class not found' });
      }

      return updated;
    }),

  deleteShowClass: secretaryProcedure
    .input(z.object({ showClassId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const sc = await ctx.db.query.showClasses.findFirst({
        where: eq(showClasses.id, input.showClassId),
        columns: { showId: true },
      });
      if (!sc) throw new TRPCError({ code: 'NOT_FOUND', message: 'Class not found' });
      await verifyShowAccess(ctx.db, ctx.session.user.id, sc.showId, { callerIsAdmin: ctx.callerIsAdmin });

      await removeShowClasses(ctx.db, sc.showId, [input.showClassId]);
      return { id: input.showClassId };
    }),

  bulkDeleteShowClasses: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        showClassIds: z.array(z.string().uuid()).min(1),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      return { deleted: await removeShowClasses(ctx.db, input.showId, input.showClassIds) };
    }),

  // ── Breed-by-breed classes of an all-breed show ─────────

  /** A show's classes as a plan: the editor's starting point, and "same as last year". */
  getClassification: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const { plan, ccBreedIds } = await loadClassification(ctx.db, input.showId);
      return { plan, ccBreedIds };
    }),

  /** The club's earlier shows set up breed by breed that have classes, latest first. */
  previousClassifications: secretaryProcedure
    .input(z.object({ organisationId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyOrgAccess(ctx.db, ctx.session.user.id, input.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      const rows = await ctx.db.query.shows.findMany({
        where: and(eq(shows.organisationId, input.organisationId), inArray(shows.showScope, ['general', 'sub_group']), eq(shows.showRuleset, 'rkc')),
        columns: { id: true, name: true, startDate: true },
        with: { showClasses: { columns: { breedId: true } } },
        orderBy: [desc(shows.startDate)],
        limit: 10,
      });
      return rows
        .filter((s) => s.showClasses.length > 0)
        .map((s) => ({
          id: s.id,
          name: s.name,
          startDate: s.startDate,
          breeds: new Set(s.showClasses.flatMap((c) => c.breedId ?? [])).size,
          classes: s.showClasses.length,
        }));
    }),

  saveClassification: secretaryProcedure
    .input(z.object({
      showId: z.string().uuid(),
      add: z.array(planChangeInput).max(6000),
      remove: z.array(planChangeInput).max(6000),
    }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        columns: { id: true, status: true, showScope: true, showRuleset: true, breedId: true, firstEntryFee: true, juniorHandlerFee: true },
      });
      if (!show) throw new TRPCError({ code: 'NOT_FOUND' });
      return changeClassification(ctx.db, show, input);
    }),

  reorderClasses: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        classIds: z.array(z.string().uuid()),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // The secretary's drag is kept within each section; a move across a
      // section or a breed lands back where THE order puts it (lib/class-order.ts).
      // Then the show is renumbered down that order — Junior Handler + Special
      // Award Classes unnumbered (bug hunt #5) — in one statement.
      await applyShowClassOrder(ctx.db, input.showId, { numbers: true, secretaryOrder: input.classIds });
      return { updated: input.classIds.length };
    }),

  // ── Class number assignment ────────────────────────────

  autoAssignClassNumbers: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // THE order and its numbers — one owner (lib/class-order.ts), written
      // in one statement. RKC show licences count only breed classes: Junior
      // Handler and Special Award Classes stay unnumbered (classNumber null)
      // and render as JHA/JHB and A/B/C.
      const rows = await applyShowClassOrder(ctx.db, input.showId, { numbers: true });
      const numbered = rows.filter((r) => r.classNumber != null).length;
      const skipped = rows.length - numbered;

      return { assigned: numbered, jhSkipped: skipped };
    }),

  resortShowClasses: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Fetch all show classes with their definitions and breeds
      const allClasses = await ctx.db.query.showClasses.findMany({
        where: eq(showClasses.showId, input.showId),
        with: {
          classDefinition: true,
          breed: { with: { group: true } },
          entryClasses: { columns: { id: true }, limit: 1 },
        },
        orderBy: [asc(showClasses.sortOrder)],
      });

      // 1. Identify duplicate JH classes — same classDefinitionId where the class type is junior_handler
      //    Keep the one with sex=null (or the first one), delete the rest
      const jhGroups = new Map<string, typeof allClasses>();
      for (const sc of allClasses) {
        if (sc.classDefinition?.type === 'junior_handler') {
          const key = sc.classDefinitionId;
          if (!jhGroups.has(key)) jhGroups.set(key, []);
          jhGroups.get(key)!.push(sc);
        }
      }

      const toDelete: string[] = [];
      const toFixSex: string[] = []; // JH classes that should have sex=null, breedId=null
      for (const [, group] of jhGroups) {
        if (group.length > 1) {
          // Prefer the one with sex=null, otherwise keep the first
          const keeper = group.find((c) => c.sex === null) ?? group[0]!;
          for (const sc of group) {
            if (sc.id !== keeper.id) {
              // Only delete if no entries exist on this class
              if (sc.entryClasses.length === 0) {
                toDelete.push(sc.id);
              }
            }
          }
          toFixSex.push(keeper.id);
        } else {
          // Single JH class — ensure sex=null, breedId=null
          toFixSex.push(group[0]!.id);
        }
      }

      // Delete duplicate JH classes
      let deletedCount = 0;
      if (toDelete.length > 0) {
        const deleted = await ctx.db
          .delete(showClasses)
          .where(
            and(
              inArray(showClasses.id, toDelete),
              eq(showClasses.showId, input.showId)
            )
          )
          .returning({ id: showClasses.id });
        deletedCount = deleted.length;
      }

      // Fix JH classes to have sex=null, breedId=null — one statement.
      if (toFixSex.length > 0) {
        await ctx.db
          .update(showClasses)
          .set({ sex: null, breedId: null })
          .where(and(inArray(showClasses.id, toFixSex), eq(showClasses.showId, input.showId)));
      }

      // 2. THE order and its numbers (lib/class-order.ts): blocks, sections,
      // and the secretary's own order within each section — never re-derived
      // from class types, which undid a secretary's order and put a mixed
      // Veteran LAST while the renumber put it FIRST (SW Open, Nov 2026).
      const sorted = await applyShowClassOrder(ctx.db, input.showId, { numbers: true });

      return { deleted: deletedCount, resorted: sorted.length };
    }),

  // ── Steward management ───────────────────────────────

  getShowStewards: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      return ctx.db.query.stewardAssignments.findMany({
        where: eq(stewardAssignments.showId, input.showId),
        with: {
          user: {
            columns: { id: true, name: true, email: true, image: true },
          },
          ring: true,
          breedAssignments: {
            with: { breed: true },
          },
        },
      });
    }),

  assignSteward: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        email: z.string().email(),
        ringId: z.string().uuid().nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Find user by email
      const user = await findPersonByEmail(ctx.db, input.email);

      if (!user) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'No user found with that email address. They need to create an account first.',
        });
      }

      // Check not already assigned
      const existing = await ctx.db.query.stewardAssignments.findFirst({
        where: and(
          eq(stewardAssignments.showId, input.showId),
          eq(stewardAssignments.userId, user.id)
        ),
      });

      if (existing) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'This user is already assigned as a steward for this show',
        });
      }

      // Grant steward (never lowers a role — src/lib/roles.ts). A judge-
      // labelled user is raised to steward so the steward pages open for them.
      const stewardRole = roleAfterGrant(user.role as UserRole, 'steward');
      if (stewardRole !== user.role) {
        await ctx.db
          .update(users)
          .set({ role: stewardRole })
          .where(eq(users.id, user.id));
      }

      const [assignment] = await ctx.db
        .insert(stewardAssignments)
        .values({
          showId: input.showId,
          userId: user.id,
          ringId: input.ringId ?? null,
        })
        .returning();

      return assignment!;
    }),

  removeSteward: secretaryProcedure
    .input(z.object({ assignmentId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      // Look up assignment to verify show ownership
      const assignment = await ctx.db.query.stewardAssignments.findFirst({
        where: eq(stewardAssignments.id, input.assignmentId),
      });
      if (!assignment) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Steward assignment not found' });
      }
      await verifyShowAccess(ctx.db, ctx.session.user.id, assignment.showId, { callerIsAdmin: ctx.callerIsAdmin });

      await ctx.db
        .delete(stewardAssignments)
        .where(eq(stewardAssignments.id, input.assignmentId));

      // Revert role if this was their only steward assignment
      const remainingAssignments = await ctx.db.query.stewardAssignments.findFirst({
        where: eq(stewardAssignments.userId, assignment.userId),
      });
      if (!remainingAssignments) {
        const user = await ctx.db.query.users.findFirst({
          where: eq(users.id, assignment.userId),
          columns: { role: true },
        });
        if (user?.role === 'steward') {
          await ctx.db.update(users).set({ role: 'exhibitor' }).where(eq(users.id, assignment.userId));
        }
      }

      return { removed: true };
    }),

  // ── Steward breed assignments ─────────────────────────
  setStewardBreeds: secretaryProcedure
    .input(
      z.object({
        stewardAssignmentId: z.string().uuid(),
        breeds: z.array(
          z.object({
            breedId: z.string().uuid(),
            showDate: z.string(), // YYYY-MM-DD
          })
        ),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Look up assignment to verify show ownership
      const assignment = await ctx.db.query.stewardAssignments.findFirst({
        where: eq(stewardAssignments.id, input.stewardAssignmentId),
      });
      if (!assignment) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Steward assignment not found' });
      }
      await verifyShowAccess(ctx.db, ctx.session.user.id, assignment.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Replace all breed assignments for this steward
      await ctx.db
        .delete(stewardBreedAssignments)
        .where(eq(stewardBreedAssignments.stewardAssignmentId, input.stewardAssignmentId));

      if (input.breeds.length > 0) {
        await ctx.db.insert(stewardBreedAssignments).values(
          input.breeds.map((b) => ({
            stewardAssignmentId: input.stewardAssignmentId,
            breedId: b.breedId,
            showDate: b.showDate,
          }))
        );
      }

      return { updated: true };
    }),

  deleteShow: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
      });

      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      if (show.status !== 'draft') {
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'Only draft shows can be deleted. Change the status to draft first, or cancel the show instead.',
        });
      }

      // Check for entries
      const [entryCount] = await ctx.db
        .select({ count: sql<number>`count(*)` })
        .from(entries)
        .where(and(eq(entries.showId, input.showId), isNull(entries.deletedAt)));

      if (Number(entryCount?.count) > 0) {
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'Cannot delete a show that has entries. Cancel the show instead.',
        });
      }

      // Check for orders
      const [orderCount] = await ctx.db
        .select({ count: sql<number>`count(*)` })
        .from(orders)
        .where(eq(orders.showId, input.showId));

      if (Number(orderCount?.count) > 0) {
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'Cannot delete a show that has orders. Cancel the show instead.',
        });
      }

      // Safe to delete — showClasses, rings, judgeAssignments, catalogues cascade
      try {
        await ctx.db.delete(shows).where(eq(shows.id, input.showId));
      } catch (err) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Failed to delete show. It may have dependent records.',
          cause: err,
        });
      }

      return { deleted: true };
    }),

  // ─── Ring Management ──────────────────────────────────
  getShowRings: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      return ctx.db.query.rings.findMany({
        where: eq(rings.showId, input.showId),
        orderBy: asc(rings.number),
      });
    }),

  addRing: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        number: z.number().int().min(1),
        showDay: z.number().int().min(1).nullable().optional(),
        startTime: z.string().nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const [ring] = await ctx.db
        .insert(rings)
        .values({
          showId: input.showId,
          number: input.number,
          showDay: input.showDay ?? null,
          startTime: input.startTime ?? null,
        })
        .returning();

      return ring!;
    }),

  updateRing: secretaryProcedure
    .input(
      z.object({
        ringId: z.string().uuid(),
        number: z.number().int().min(1).optional(),
        showDay: z.number().int().min(1).nullable().optional(),
        startTime: z.string().nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const ring = await ctx.db.query.rings.findFirst({
        where: eq(rings.id, input.ringId),
        columns: { showId: true },
      });
      if (!ring) throw new TRPCError({ code: 'NOT_FOUND', message: 'Ring not found' });
      await verifyShowAccess(ctx.db, ctx.session.user.id, ring.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const { ringId, ...data } = input;
      const updateData: Record<string, unknown> = {};
      if (data.number !== undefined) updateData.number = data.number;
      if (data.showDay !== undefined) updateData.showDay = data.showDay;
      if (data.startTime !== undefined) updateData.startTime = data.startTime;

      const [updated] = await ctx.db
        .update(rings)
        .set(updateData)
        .where(eq(rings.id, ringId))
        .returning();

      if (!updated) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Ring not found' });
      }
      return updated;
    }),

  removeRing: secretaryProcedure
    .input(z.object({ ringId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const ring = await ctx.db.query.rings.findFirst({
        where: eq(rings.id, input.ringId),
        columns: { showId: true },
      });
      if (!ring) throw new TRPCError({ code: 'NOT_FOUND', message: 'Ring not found' });
      await verifyShowAccess(ctx.db, ctx.session.user.id, ring.showId, { callerIsAdmin: ctx.callerIsAdmin });

      await ctx.db.delete(rings).where(eq(rings.id, input.ringId));
      return { removed: true };
    }),

  // ─── Judge Management ─────────────────────────────────
  getJudges: secretaryProcedure
    .query(async ({ ctx }) => {
      const allJudges = await ctx.db.query.judges.findMany({
        orderBy: asc(judges.name),
      });

      // Deduplicate: prefer judges with a kcNumber, then by most recently updated
      const seen = new Map<string, typeof allJudges[number]>();
      for (const judge of allJudges) {
        // Key by kcNumber if available, otherwise by lowercased name
        const key = judge.kcNumber?.trim() || judge.name.toLowerCase().trim();
        const existing = seen.get(key);
        if (!existing) {
          seen.set(key, judge);
        } else {
          // Keep the one with more data (has kcNumber, has email, newer)
          const existingScore = (existing.kcNumber ? 2 : 0) + (existing.contactEmail ? 1 : 0);
          const newScore = (judge.kcNumber ? 2 : 0) + (judge.contactEmail ? 1 : 0);
          if (newScore > existingScore) {
            seen.set(key, judge);
          }
        }
      }

      return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
    }),

  addJudge: secretaryProcedure
    .input(
      z.object({
        name: z.string().min(1).max(255),
        kcNumber: z.string().optional(),
        contactEmail: z.string().email().optional(),
        kennelClubAffix: z.string().max(100).optional(),
        /** Omitted = the column default (lives in the UK). */
        livesOverseas: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const [judge] = await ctx.db
        .insert(judges)
        .values({
          name: input.name,
          kcNumber: input.kcNumber ?? null,
          contactEmail: input.contactEmail ?? null,
          kennelClubAffix: input.kennelClubAffix ?? null,
          livesOverseas: input.livesOverseas,
        })
        .returning();

      return judge!;
    }),

  getShowJudges: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      return ctx.db.query.judgeAssignments.findMany({
        where: eq(judgeAssignments.showId, input.showId),
        with: {
          judge: true,
          breed: true,
          ring: true,
          breedGroup: true,
          judgeRole: true,
          // A class judge's class (stakes, handling, AV) names their line.
          showClass: { with: { classDefinition: true } },
        },
      });
    }),

  getJudgeRoles: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      return ctx.db.query.judgeRoles.findMany({
        orderBy: (jr, { asc }) => [asc(jr.sortOrder), asc(jr.name)],
      });
    }),

  assignGroupJudge: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        judgeId: z.string().uuid(),
        breedGroupId: z.string().uuid().nullable().optional(),
        judgeRoleId: z.string().uuid().nullable().optional(),
        /** What the row is (src/lib/judging/kinds.ts). The panel sends it
         *  (slice 2); omitted = the stock kind of the judge_roles row picked. */
        kind: z.enum(JUDGE_ASSIGNMENT_KINDS).optional(),
        /** "Change": the row this judge takes over. It is replaced, not
         *  joined — the panel used to add a second holder of the role. */
        replaceAssignmentId: z.string().uuid().optional(),
      }).refine((d) => d.kind || d.judgeRoleId, {
        message: 'Say which role this judge fills',
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const kind = input.kind ?? (await kindForJudgeRole(ctx.db, input.judgeRoleId!));
      const values = assignmentValuesOrBadRequest({
        showId: input.showId,
        judgeId: input.judgeId,
        kind,
        breedGroupId: input.breedGroupId ?? null,
        judgeRoleId: input.judgeRoleId ?? null,
      });
      return ctx.db.transaction(async (tx) => {
        if (input.replaceAssignmentId) {
          const old = await tx.query.judgeAssignments.findFirst({
            where: and(eq(judgeAssignments.id, input.replaceAssignmentId), eq(judgeAssignments.showId, input.showId)),
            columns: { id: true, kind: true, breedGroupId: true },
          });
          if (!old || old.kind !== kind || (old.breedGroupId ?? null) !== (input.breedGroupId ?? null)) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: 'That is not the role being changed' });
          }
          await tx.delete(judgeAssignments).where(eq(judgeAssignments.id, old.id));
        }
        const [assignment] = await tx.insert(judgeAssignments).values(values).returning();
        return assignment!;
      });
    }),

  assignJudge: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        judgeId: z.string().uuid(),
        breedId: z.string().uuid().nullable().optional(),
        ringId: z.string().uuid().nullable().optional(),
        sex: z.enum(['dog', 'bitch']).nullable().optional(),
        /** What the row is. Omitted (an older client; the checklist's quick
         *  add) = read from the show's classes, as the backfill does. */
        kind: z.enum(JUDGE_ASSIGNMENT_KINDS).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const kind = input.kind ?? (await kindOfUnstatedRow(ctx.db, input.showId, {
        breedId: input.breedId ?? null,
        sex: input.sex ?? null,
        isSpecialAwardsClassesJudge: false,
      }));
      const [assignment] = await ctx.db
        .insert(judgeAssignments)
        .values(assignmentValuesOrBadRequest({
          showId: input.showId,
          judgeId: input.judgeId,
          kind,
          breedId: input.breedId ?? null,
          ringId: input.ringId ?? null,
          sex: input.sex ?? null,
        }))
        .returning();

      return assignment!;
    }),

  // Bulk assign: assign a judge to multiple breeds at once
  bulkAssignJudge: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        judgeId: z.string().uuid(),
        breedIds: z.array(z.string().uuid()),
        ringId: z.string().uuid().nullable().optional(),
        sex: z.enum(['dog', 'bitch']).nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      if (input.breedIds.length === 0) return { count: 0 };

      // One breed judge per breed named — the kind is always 'breed' here.
      const values = input.breedIds.map((breedId) => assignmentValuesOrBadRequest({
        showId: input.showId,
        judgeId: input.judgeId,
        kind: 'breed',
        breedId,
        ringId: input.ringId ?? null,
        sex: input.sex ?? null,
      }));

      const rows = await ctx.db
        .insert(judgeAssignments)
        .values(values)
        .returning();

      return { count: rows.length };
    }),

  removeJudgeAssignment: secretaryProcedure
    .input(z.object({ assignmentId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const ja = await ctx.db.query.judgeAssignments.findFirst({
        where: eq(judgeAssignments.id, input.assignmentId),
        columns: { showId: true },
      });
      if (!ja) throw new TRPCError({ code: 'NOT_FOUND', message: 'Judge assignment not found' });
      await verifyShowAccess(ctx.db, ctx.session.user.id, ja.showId, { callerIsAdmin: ctx.callerIsAdmin });

      await ctx.db.delete(judgeAssignments).where(eq(judgeAssignments.id, input.assignmentId));
      return { removed: true };
    }),

  // ─── Judge Wizard ─────────────────────────────────────

  /** Search local judge pool by name (for autocomplete). */
  searchJudges: secretaryProcedure
    .input(z.object({ query: z.string().min(1).max(100), limit: z.number().int().min(1).max(50).default(10) }))
    .query(async ({ ctx, input }) => {
      // Use DISTINCT ON to deduplicate judges with the same name,
      // preferring the row with a KC number (most complete record)
      const rows = await ctx.db
        .select()
        .from(judges)
        .where(ilike(judges.name, `%${input.query}%`))
        .orderBy(
          asc(judges.name),
          // Within each name, prefer rows that have a kcNumber (non-null sorts first with DESC)
          desc(judges.kcNumber),
          desc(judges.updatedAt),
        )
        .limit(input.limit * 3); // fetch extra to account for duplicates

      // Deduplicate by normalised name, keeping the first (best) row per name
      const seen = new Set<string>();
      const unique: typeof rows = [];
      for (const row of rows) {
        const key = row.name.trim().toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        unique.push(row);
        if (unique.length >= input.limit) break;
      }
      return unique;
    }),

  /** Edit a judge's details after creation. */
  updateJudge: secretaryProcedure
    .input(z.object({
      judgeId: z.string().uuid(),
      name: z.string().min(1).max(255).optional(),
      kcNumber: z.string().max(50).optional(),
      // Allow an empty string so secretaries can clear a mis-entered
      // email — the mutation normalises '' → null below. Non-empty values
      // must still look like an email.
      contactEmail: z.union([z.string().email().max(255), z.literal('')]).optional(),
      contactPhone: z.string().max(50).optional(),
      bio: z.string().max(2000).optional(),
      photoUrl: z.union([z.string().url().max(500), z.literal('')]).optional(),
      kennelClubAffix: z.string().max(100).optional(),
      // The Send Offer dialog saves this on its own the moment it is ticked.
      livesOverseas: z.boolean().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { judgeId, ...updates } = input;

      // Writes are allowed while the judge is only engaged by the caller's
      // own club(s) (or not engaged at all); once another club has
      // assignments with this judge, edits need an admin.
      if (
        !ctx.callerIsAdmin &&
        (await judgeEngagedOutsideCallerOrgs(ctx.db, ctx.session.user.id, judgeId))
      ) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message:
            "This judge is also engaged by another club, so their details are locked. Contact the Remi team if something needs correcting.",
        });
      }

      const setValues: Record<string, unknown> = {};
      if (updates.name !== undefined) setValues.name = updates.name;
      if (updates.kcNumber !== undefined) setValues.kcNumber = updates.kcNumber || null;
      if (updates.contactEmail !== undefined) setValues.contactEmail = updates.contactEmail || null;
      if (updates.contactPhone !== undefined) setValues.contactPhone = updates.contactPhone || null;
      if (updates.bio !== undefined) setValues.bio = updates.bio || null;
      if (updates.photoUrl !== undefined) setValues.photoUrl = updates.photoUrl || null;
      if (updates.kennelClubAffix !== undefined) setValues.kennelClubAffix = updates.kennelClubAffix || null;
      if (updates.livesOverseas !== undefined) setValues.livesOverseas = updates.livesOverseas;
      if (Object.keys(setValues).length === 0) throw new TRPCError({ code: 'BAD_REQUEST', message: 'No fields to update' });

      const [updated] = await ctx.db.update(judges).set(setValues).where(eq(judges.id, judgeId)).returning();
      if (!updated) throw new TRPCError({ code: 'NOT_FOUND', message: 'Judge not found' });
      return updated;
    }),

  /**
   * Flip the "subject to RKC approval" flag for every assignment a judge has
   * at a given show. The schedule renders "(subject to RKC approval)" after
   * the judge's name when true. Per Amanda's spec (2026-05-24), the flag is
   * per-assignment in the schema but always applied uniformly across a
   * judge's assignments at a show — so this mutation toggles the lot.
   */
  setJudgeRkcApproval: secretaryProcedure
    .input(z.object({
      showId: z.string().uuid(),
      judgeId: z.string().uuid(),
      subjectToRkcApproval: z.boolean(),
    }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const rows = await ctx.db.update(judgeAssignments)
        .set({ subjectToRkcApproval: input.subjectToRkcApproval })
        .where(and(
          eq(judgeAssignments.showId, input.showId),
          eq(judgeAssignments.judgeId, input.judgeId),
        ))
        .returning({ id: judgeAssignments.id });
      if (rows.length === 0) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'No assignments found for that judge on this show' });
      }
      return { updated: rows.length };
    }),

  /**
   * Atomic create-or-find judge + assign to show.
   * If kcNumber is provided and a judge with that number exists, reuse them.
   * Creates assignments for each breedId+sex combination.
   */
  addAndAssignJudge: secretaryProcedure
    .input(z.object({
      showId: z.string().uuid(),
      // Judge details
      name: z.string().min(1).max(255),
      kcNumber: z.string().max(50).optional(),
      // Required for breed-judge assignments (needed to email the offer)
      // but optional for JH-only assignments — we don't send offers for JH.
      // The wizard enforces the "required when breed assignment present"
      // rule client-side; server stays tolerant of a blank string.
      contactEmail: z.union([z.string().email(), z.literal('')]).optional(),
      contactPhone: z.string().max(50).optional(),
      kcJudgeId: z.string().max(100).optional(),
      kennelClubAffix: z.string().max(100).optional(),
      // Sent only when the secretary set it (or the wizard read it off the
      // judge's own row). Omitted = a new judge lives in the UK; an existing
      // judge keeps what is stored, so an untouched box never clears a "yes".
      livesOverseas: z.boolean().optional(),
      // Assignment details — array of breed+sex combos
      assignments: z.array(z.object({
        breedId: z.string().uuid().nullable(),
        sex: z.enum(['dog', 'bitch']).nullable(),
        /** What the row is — the wizard sends it for every combo, which is what
         *  keeps Junior Handling and a both-sexes breed judge (both no breed,
         *  no sex) apart. */
        kind: z.enum(JUDGE_ASSIGNMENT_KINDS).optional(),
        /** LEGACY: what a browser still holding the pre-kind bundle sends for
         *  the Special Awards Classes combo. Read only when `kind` is absent. */
        isSpecialAwardsClassesJudge: z.boolean().optional(),
        /** A `class` judge's one class (stakes, handling, AV on a multi-breed
         *  show). The class must be on this show. */
        showClassId: z.string().uuid().nullable().optional(),
      })).min(1),
      ringId: z.string().uuid().nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Find or create judge
      let judge: typeof judges.$inferSelect | undefined;

      // Try to find by KC number first (most reliable dedup)
      if (input.kcNumber) {
        judge = await ctx.db.query.judges.findFirst({
          where: eq(judges.kcNumber, input.kcNumber),
        }) ?? undefined;
      }

      // Fallback: match by name + email to avoid creating duplicates
      if (!judge && input.contactEmail) {
        judge = await ctx.db.query.judges.findFirst({
          where: and(
            ilike(judges.name, input.name.trim()),
            eq(judges.contactEmail, input.contactEmail),
          ),
        }) ?? undefined;
      }

      if (!judge) {
        // Create new judge
        const [created] = await ctx.db.insert(judges).values({
          name: input.name,
          kcNumber: input.kcNumber || null,
          contactEmail: input.contactEmail,
          contactPhone: input.contactPhone || null,
          kcJudgeId: input.kcJudgeId || null,
          kennelClubAffix: input.kennelClubAffix || null,
          livesOverseas: input.livesOverseas,
        }).returning();
        judge = created!;
      } else {
        // Update email/phone/affix if provided (judge already exists, may
        // have new info) — but NOT when the judge is engaged by another
        // club. Without this check, "adding" a judge by their semi-public
        // KC number would silently overwrite the contact email a rival
        // club's contract offers are sent to — the same hole updateJudge
        // guards. The assignment below still proceeds either way.
        const locked =
          !ctx.callerIsAdmin &&
          (await judgeEngagedOutsideCallerOrgs(ctx.db, ctx.session.user.id, judge.id));
        if (!locked) {
          await ctx.db.update(judges).set({
            contactEmail: input.contactEmail,
            contactPhone: input.contactPhone ?? judge.contactPhone,
            kcJudgeId: input.kcJudgeId ?? judge.kcJudgeId,
            kennelClubAffix: input.kennelClubAffix ?? judge.kennelClubAffix,
            livesOverseas: input.livesOverseas ?? judge.livesOverseas,
          }).where(eq(judges.id, judge.id));
        }
      }

      // Create assignments (skip duplicates via onConflictDoNothing on the
      // kind key — a Junior Handling row and a breed row are different rows).
      const classIds = input.assignments.map((a) => a.showClassId).filter((id): id is string => !!id);
      if (classIds.length > 0) {
        const onShow = await ctx.db.query.showClasses.findMany({
          where: and(eq(showClasses.showId, input.showId), inArray(showClasses.id, classIds)),
          columns: { id: true },
        });
        if (onShow.length !== new Set(classIds).size) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'That class is not on this show' });
        }
      }
      const values = [];
      for (const a of input.assignments) {
        const kind = a.kind
          ?? (a.isSpecialAwardsClassesJudge
            ? 'special_awards_classes' as const
            : await kindOfUnstatedRow(ctx.db, input.showId, { breedId: a.breedId, sex: a.sex, isSpecialAwardsClassesJudge: false }));
        values.push(assignmentValuesOrBadRequest({
          showId: input.showId,
          judgeId: judge!.id,
          kind,
          breedId: a.breedId,
          ringId: input.ringId ?? null,
          sex: a.sex,
          showClassId: a.showClassId ?? null,
        }));
      }

      const rows = await ctx.db.insert(judgeAssignments)
        .values(values)
        .onConflictDoNothing({ target: JUDGE_ASSIGNMENT_KEY_COLUMNS })
        .returning();

      return { judge, assignmentCount: rows.length };
    }),

  /**
   * Coverage dashboard: which breed+sex combos in this show have judges vs which don't.
   */
  getJudgeCoverage: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // ONE owner for judge-coverage computation — see
      // src/server/services/judge-coverage.ts ("One owner per rule",
      // CLAUDE.md). getChecklistAutoDetect's judges_assigned tick uses the
      // same function's `allCovered`.
      return computeJudgeCoverage(ctx.db, input.showId);
    }),

  // ─── RKC Judge Lookup ────────────────────────────────

  kcJudgeSearch: secretaryProcedure
    .input(
      z.object({
        surname: z.string().min(2).max(100),
        breed: z.string().max(100).optional(),
      })
    )
    .mutation(async ({ input }) => {
      const results = await searchKcJudges(input.surname, input.breed || undefined);
      if (results.length === 0) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: `No RKC judges found matching "${input.surname}"${input.breed ? ` for ${input.breed}` : ''}. Check the spelling and try again.`,
        });
      }
      return results;
    }),

  kcJudgeProfile: secretaryProcedure
    .input(z.object({ kcJudgeId: z.string().min(1).max(100) }))
    .mutation(async ({ input }) => {
      const profile = await fetchKcJudgeProfile(input.kcJudgeId);
      if (!profile) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Could not fetch judge profile from RKC. Try again in a moment.',
        });
      }
      return profile;
    }),

  // ─── Refund Management ────────────────────────────────

  /**
   * Every paid order on a show with the full line-item breakdown needed to
   * render a refund card: exhibitor, entries (with dog + JH handler), sundry
   * lines (with item names), and the original Stripe payment + refund
   * history. Paid-only — draft/pending/cancelled orders never appear.
   */
  getRefundableOrders: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const paidOrders = await ctx.db.query.orders.findMany({
        where: and(eq(orders.showId, input.showId), eq(orders.status, 'paid')),
        with: {
          exhibitor: { columns: { id: true, name: true, email: true } },
          entries: {
            where: isNull(entries.deletedAt),
            with: {
              dog: true,
              juniorHandlerDetails: true,
              entryClasses: {
                with: {
                  showClass: { with: { classDefinition: true } },
                },
              },
            },
          },
          orderSundryItems: {
            with: { sundryItem: true },
          },
          payments: true,
        },
        orderBy: [desc(orders.createdAt)],
      });
      const paperBuyers = await paperBookersByOrder(ctx.db, input.showId);
      return paidOrders.map((o) => {
        const buyer = paperBuyers.get(o.id);
        return {
          ...o,
          exhibitor: buyer ? { ...o.exhibitor, name: buyer.name, email: buyer.email ?? '' } : o.exhibitor,
        };
      });
    }),

  /**
   * Full-order refund: refunds every remaining penny on the order's Stripe
   * PaymentIntent (entry fees + sundries + platform fee all come back to the
   * exhibitor), cancels every live entry, and marks the payment refunded.
   *
   * Use this when the exhibitor pulls out entirely. For "refund one entry
   * but keep the catalogue", use issueRefund with an entryId instead.
   */
  refundOrder: secretaryProcedure
    .input(
      z.object({
        orderId: z.string().uuid(),
        reason: z.string().max(500).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const order = await ctx.db.query.orders.findFirst({
        where: eq(orders.id, input.orderId),
      });
      if (!order) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Order not found' });
      }
      await verifyShowAccess(ctx.db, ctx.session.user.id, order.showId, { callerIsAdmin: ctx.callerIsAdmin });

      if (order.status !== 'paid') {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Only paid orders can be refunded' });
      }

      // Match any payment that still has money to give back — succeeded AND
      // partially_refunded both qualify. A pure 'succeeded' filter here would
      // break after any prior entry-level partial refund flipped the status.
      const originalPayment = await ctx.db.query.payments.findFirst({
        where: and(
          eq(payments.orderId, input.orderId),
          inArray(payments.status, ['succeeded', 'partially_refunded'])
        ),
      });
      if (!originalPayment?.stripePaymentId) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'No completed payment found for this order',
        });
      }

      const alreadyRefunded = originalPayment.refundAmount ?? 0;
      const remainingPence = originalPayment.amount - alreadyRefunded;
      if (remainingPence <= 0) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Order has already been fully refunded',
        });
      }

      const result = await executeStripeRefund(ctx.db, originalPayment, {
        amountPence: remainingPence,
        reason: input.reason,
      });

      // Cancel every live entry on this order — exhibitor has pulled out
      const cancelled = await ctx.db
        .update(entries)
        .set({ status: 'cancelled' })
        .where(
          and(
            eq(entries.orderId, input.orderId),
            inArray(entries.status, ['pending', 'confirmed'])
          )
        )
        .returning({ showId: entries.showId });
      for (const showId of new Set(cancelled.map((c) => c.showId))) {
        await renumberAfterRemoval(ctx.db, showId);
      }

      return { refunded: true, amount: result.amount };
    }),

  issueRefund: secretaryProcedure
    .input(
      z.object({
        entryId: z.string().uuid(),
        amount: z.number().int().min(1).optional(), // pence; omit for full refund
        reason: z.string().max(500).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Find the entry and its show
      const entry = await ctx.db.query.entries.findFirst({
        where: eq(entries.id, input.entryId),
        with: { show: true },
      });

      if (!entry) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Entry not found' });
      }

      await verifyShowAccess(ctx.db, ctx.session.user.id, entry.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Payments on new (merchant-of-record) orders are linked by orderId —
      // multiple entries share one order + one Stripe charge. Fall back to
      // the legacy per-entry payment linkage for older test/data rows where
      // payment.entryId is populated instead.
      const originalPayment = entry.orderId
        ? await ctx.db.query.payments.findFirst({
            // succeeded AND partially_refunded both still have money to give
            // back — a pure 'succeeded' filter breaks after a prior per-entry
            // partial refund flips the row to 'partially_refunded' (matches
            // refundOrder above). The maxRefundable guard prevents over-refund.
            where: and(
              eq(payments.orderId, entry.orderId),
              inArray(payments.status, ['succeeded', 'partially_refunded']),
            ),
          })
        : await ctx.db.query.payments.findFirst({
            where: and(
              eq(payments.entryId, input.entryId),
              inArray(payments.status, ['succeeded', 'partially_refunded']),
            ),
          });

      if (!originalPayment?.stripePaymentId) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'No completed payment found for this entry',
        });
      }

      // One dog's refund is that dog's ENTRY FEE. The late online entry
      // surcharge is on the order (orders.late_entry_surcharge_total_pence),
      // never in entry.totalFee, so it stays with the club here — like the
      // extras and the booking fee. Refund entire order (refundOrder) gives it
      // back. Chosen 27 Nov 2026, pending Mandy (late-entry-surcharge test).
      const refundAmount = input.amount ?? entry.totalFee;
      const alreadyRefunded = originalPayment.refundAmount ?? 0;
      const maxRefundable = originalPayment.amount - alreadyRefunded;

      if (refundAmount > maxRefundable) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `Cannot refund more than the remaining amount (${maxRefundable}p)`,
        });
      }

      const result = await executeStripeRefund(ctx.db, originalPayment, {
        amountPence: refundAmount,
        reason: input.reason,
        entryId: input.entryId,
      });

      // Cancel the entry so it drops out of the catalogue AND income when:
      //  - this refund cleared the whole order (existing behaviour), or
      //  - a WITHDRAWN entry's full fee was just refunded. A withdrawn
      //    exhibitor keeps their fee with the club by default; once the
      //    secretary chooses to refund it, it's no longer "withdrawn, fee kept"
      //    but refunded/gone, so it must leave the withdrawn count + the income
      //    total (Mandy 2026-07-13).
      const withdrawnFullyRefunded =
        entry.status === 'withdrawn' && refundAmount >= entry.totalFee;
      if (result.fullyRefunded || withdrawnFullyRefunded) {
        await ctx.db
          .update(entries)
          .set({ status: 'cancelled' })
          .where(eq(entries.id, input.entryId));
        await renumberAfterRemoval(ctx.db, entry.showId);
      }

      return {
        refunded: true,
        amount: result.amount,
        fullyRefunded: result.fullyRefunded,
      };
    }),

  // ─── Secretary-Initiated Entries ───────────────────────
  searchDogs: secretaryProcedure
    .input(
      z.object({
        query: z.string().min(1).max(255),
        limit: z.number().min(1).max(50).default(20),
      })
    )
    .query(async ({ ctx, input }) => {
      return ctx.db.query.dogs.findMany({
        where: and(
          ilike(dogs.registeredName, `%${input.query}%`),
          isNull(dogs.deletedAt)
        ),
        with: {
          breed: { with: { group: true } },
          // Name + email only — never an owner's address or phone (owner-lookup-columns.ts).
          owners: { columns: dogSearchOwnerColumns, orderBy: [asc(dogOwners.sortOrder)], limit: 1 },
          titles: true,
        },
        limit: input.limit,
      });
    }),

  registerDogForExhibitor: secretaryProcedure
    .input(
      z.object({
        registeredName: z.string().min(1).max(255),
        kcRegNumber: z.string().optional(),
        breedId: z.string().uuid(),
        sex: z.enum(['dog', 'bitch']),
        dateOfBirth: z.string(),
        sireName: z.string().optional(),
        damName: z.string().optional(),
        breederName: z.string().optional(),
        colour: z.string().optional(),
        exhibitorEmail: z.string().email(),
        ownerName: z.string().min(1).superRefine(refineOwnerName('owner')),
        ownerAddress: z.string().min(1),
        /** A postal entry's second owner — same address, recorded as Joint
         *  Owner 2 (Mandy, 3 Nov 2026: two names in one box are refused). */
        jointOwnerName: z.string().trim().max(255).superRefine(refineOwnerName('owner')).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { exhibitorEmail, ownerName, ownerAddress, jointOwnerName, ...dogData } = input;

      // The exhibitor by email — the same lookup the entry itself uses.
      const { exhibitorId, onRemi } = await manualEntryExhibitor(ctx.db, exhibitorEmail, ctx.session.user.id);

      // kc_reg_number is UNIQUE across every dog on every account. Without a
      // check here, entering a number already in use throws a raw Postgres
      // unique violation straight to the secretary's screen — the exact
      // failure dogs.create and dogs.update were fixed to catch (Rebecca
      // Landgren, Mandy 2026-08-22); this path just never got the fix. One
      // rule, in lib/dog-registration-clash.ts, now covers all three.
      if (dogData.kcRegNumber) {
        const clash = await findDogRegistrationClash(ctx.db, {
          kcRegNumber: dogData.kcRegNumber,
          currentUserId: exhibitorId,
        });
        if (clash.kind !== 'none') {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: dogRegistrationClashMessage(clash, 'secretary'),
          });
        }
      }

      const [dog] = await ctx.db
        .insert(dogs)
        .values({
          registeredName: dogData.registeredName,
          kcRegNumber: dogData.kcRegNumber ?? null,
          breedId: dogData.breedId,
          sex: dogData.sex,
          dateOfBirth: dogData.dateOfBirth,
          // Knowingly still open, not missed: this is the fifth pedigree write
          // path with no completeness check (docs/AUDIT-duplicated-rules-2026-09-11.md
          // §1) — this form has no Breeder or Colour field at all, so these are
          // routinely null. Whether that should refuse or warn is a Mandy
          // question nobody has answered; left alone deliberately (2026-09-11).
          sireName: dogData.sireName ?? null,
          damName: dogData.damName ?? null,
          breederName: dogData.breederName ?? null,
          colour: dogData.colour ?? null,
          ownerId: exhibitorId,
        })
        .returning();

      // Create primary owner record
      await ctx.db.insert(dogOwners).values({
        dogId: dog!.id,
        userId: onRemi ? exhibitorId : null,
        ownerName,
        ownerAddress,
        ownerEmail: exhibitorEmail,
        isPrimary: true,
        sortOrder: 0,
      });
      if (jointOwnerName) {
        await ctx.db.insert(dogOwners).values({
          dogId: dog!.id,
          userId: null,
          ownerName: jointOwnerName,
          ownerAddress,
          ownerEmail: exhibitorEmail,
          isPrimary: false,
          sortOrder: 1,
        });
      }

      return dog!;
    }),

  /**
   * What a manual entry will cost — the "Add entry" dialog shows this, and it
   * is the SAME function createManualEntry records with (priceManualEntry), so
   * the secretary is never shown one figure while Remi records another. Counts
   * the exhibitor's dogs already entered once their email is typed.
   */
  previewManualEntryFee: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        classIds: z.array(z.string().uuid()).min(1),
        exhibitorEmail: z.string().optional(),
        isNfc: z.boolean().default(false),
        /** The Add Entry dialog's member choice (Mandy, 30 Sept 2026) — an RKC
         *  discount group or a regional membership, priced by
         *  resolveEntryMembership exactly as online checkout does. */
        discountGroupId: z.string().uuid().optional(),
        regionalMembership: z.string().max(120).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const show = await ctx.db.query.shows.findFirst({ where: eq(shows.id, input.showId) });
      if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      const found = await ctx.db.query.showClasses.findMany({
        where: and(inArray(showClasses.id, input.classIds), eq(showClasses.showId, input.showId)),
        with: { classDefinition: { columns: { type: true, name: true } } },
      });
      // Keep the caller's class order — perClassFees line up with it.
      const byId = new Map(found.map((c) => [c.id, c]));
      const selectedClasses = input.classIds.map((id) => byId.get(id)).filter((c) => c != null);
      const email = input.exhibitorEmail?.trim() ?? '';
      const exhibitorId = z.string().email().safeParse(email).success
        ? (await manualEntryExhibitor(ctx.db, email, ctx.session.user.id)).exhibitorId
        : null;
      const membership = await resolveEntryMembership(ctx.db, show, input);
      const { classFee } = await priceManualEntry(ctx.db, {
        show,
        exhibitorId,
        selectedClasses,
        isNfc: input.isNfc,
        membership,
      });
      return { entryFee: classFee };
    }),

  createManualEntry: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        dogId: z.string().uuid(),
        classIds: z.array(z.string().uuid()).min(1),
        exhibitorEmail: z.string().email(),
        handlerName: z.string().optional(),
        isNfc: z.boolean().default(false),
        // RKC registration flags — per show, same as the exhibitor checkout.
        naf: z.boolean().default(false),
        taf: z.boolean().default(false),
        cnaf: z.boolean().default(false),
        atcNumber: z.string().max(32).optional(),
        /** Regional shows: the Progeny Group tickbox, as the exhibitor's
         *  checkout asks it (lib/progeny-groups.ts). */
        progenyGroupConsent: z.boolean().default(false),
        paymentMethod: z.enum(MANUAL_PAYMENT_METHODS).default(DEFAULT_MANUAL_PAYMENT_METHOD),
        /** The Add Entry dialog's member choice (Mandy, 30 Sept 2026) — an RKC
         *  discount group or a regional membership, priced by
         *  resolveEntryMembership exactly as online checkout does. */
        discountGroupId: z.string().uuid().optional(),
        regionalMembership: z.string().max(120).optional(),
        regionalMembershipNumber: z.string().max(120).optional(),
        sundryItems: z
          .array(z.object({ sundryItemId: z.string().uuid(), quantity: z.number().int().min(1) }))
          .optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Validate the show accepts entries (allow entries_open OR entries_closed for postal)
      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
      });

      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      assertShowTakesManualRecords(show);

      // Validate dog exists
      const dog = await ctx.db.query.dogs.findFirst({
        where: and(eq(dogs.id, input.dogId), isNull(dogs.deletedAt)),
      });

      if (!dog) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Dog not found' });
      }

      // Find exhibitor by email — the same lookup the fee preview uses.
      const { exhibitorId, onRemi } = await manualEntryExhibitor(ctx.db, input.exhibitorEmail, ctx.session.user.id);

      // Validate classes belong to this show
      const selectedClasses = await ctx.db.query.showClasses.findMany({
        where: and(
          inArray(showClasses.id, input.classIds),
          eq(showClasses.showId, input.showId)
        ),
        // `name` as well as `type`: the regional flat-fee rule (Baby Puppy priced
        // away from the scale) matches on the class name. The age window is
        // for the age gate below.
        with: { classDefinition: { columns: { type: true, name: true, minAgeMonths: true, maxAgeMonths: true } } },
      });

      if (selectedClasses.length !== input.classIds.length) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'One or more classes are invalid for this show',
        });
      }

      // The age gate — refused, not warned. Unlike a missing pedigree field
      // (warned below), an under-age dog in a competition class is an RKC
      // breach that cannot be put right later, and the online paths refuse
      // it. ONE owner: entryAgeError (src/lib/date-utils.ts); this path had
      // no copy until 3 Nov 2026 (integration/manual-entry-age-gate.test.ts).
      if (dog.dateOfBirth) {
        const ageError = entryAgeError({
          dogName: dog.registeredName ?? 'This dog',
          dob: new Date(dog.dateOfBirth),
          showDate: new Date(show.startDate),
          isNfc: input.isNfc,
          classes: selectedClasses.map((sc) => sc.classDefinition),
        });
        if (ageError) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: ageError });
        }
      }

      // What this dog is missing for this show. The secretary is WARNED and
      // may save anyway — unlike the exhibitor paths, which refuse (Michael
      // 2026-09-11, "a warning for now"). A postal entry is in her hand and
      // often already paid for, so refusing it strands her; but the blanks
      // print in the catalogue, so she must be told and must be able to find
      // them again. Same declaration both paths read:
      // lib/entry-requirements.ts.
      //
      // NFC entries are excluded from the regional half exactly as the
      // exhibitor path excludes them (it `continue`s on zero classes) — they
      // are not competing, so competition eligibility does not apply. The
      // baseline pedigree still counts: NFC dogs print in the catalogue too.
      const svProfileForCheck = await ctx.db.query.dogSvProfile.findFirst({
        where: eq(dogSvProfile.dogId, dog.id),
      });
      const requirementWarnings = entryRequirements({
        dog,
        svProfile: svProfileForCheck,
        showRuleset: show.showRuleset,
        entryType: 'standard',
        isNfc: input.isNfc,
        classNames: selectedClasses
          .map((sc) => sc.classDefinition?.name)
          .filter((n): n is string => !!n),
      }).all;

      // Reject if this dog is already entered in any of the selected classes on
      // this show. The online checkout enforces this (orders.ts), but the manual
      // path didn't — so a secretary could record the same dog in the same class
      // twice, creating a duplicate catalogue row and double-counting the fee in
      // club revenue. Mirror the checkout guard here.
      const existingDogEntry = await ctx.db.query.entries.findFirst({
        where: and(
          eq(entries.dogId, input.dogId),
          eq(entries.showId, input.showId),
          isNull(entries.deletedAt),
          eq(entries.status, 'confirmed')
        ),
        with: { entryClasses: { columns: { showClassId: true } } },
      });
      if (existingDogEntry) {
        const alreadyEntered = new Set(existingDogEntry.entryClasses.map((ec) => ec.showClassId));
        if (input.classIds.some((id) => alreadyEntered.has(id))) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `${dog.registeredName ?? 'This dog'} is already entered in one or more of those classes. Remove the existing entry first, or choose different classes.`,
          });
        }
      }

      // Validate and price sundry items — ONE owner: validateSundrySelection
      // (src/server/services/sundry-selection.ts), the same function
      // `orders.checkout` uses. This path enforces existence / enabled /
      // belongs-to-show, exactly as it always has.
      //
      // It deliberately does NOT enforce `over_max` (checkout's per-order
      // cap, bug hunt #27) — that violation kind is available on
      // `sundrySelection.violations` but is intentionally ignored here.
      // 2026-09-18: whether/how a secretary path should ENFORCE vs WARN on
      // rule violations is being decided on `feat-entry-requirements-one-gate`
      // ("secretary warns, exhibitor refuses") — that branch owns wiring
      // `over_max` (and any other secretary-side warning) into this call
      // site. Do not add ad hoc enforcement here ahead of it.
      const sundryInputs = input.sundryItems ?? [];
      let selectedSundryItems: { id: string; name: string; priceInPence: number; quantity: number }[] = [];
      if (sundryInputs.length > 0) {
        const sundrySelection = await validateSundrySelection(ctx.db, {
          showId: input.showId,
          items: sundryInputs,
        });
        const blocking = sundrySelection.violations.filter((v) => v.kind !== 'over_max');
        if (blocking.length > 0) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'One or more sundry items are invalid' });
        }
        selectedSundryItems = sundrySelection.items.map((item) => ({
          id: item.sundryItemId,
          name: item.name,
          priceInPence: item.unitPrice,
          quantity: item.quantity,
        }));
        // A Kennel Group needs its details (kennel, coat,
        // dogs) and this dialog has no form for them yet - refuse before
        // anything is written rather than book a group with no details.
        if (await linesIncludeGroups(ctx.db, sundryInputs)) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message:
              "Kennel Groups can't be added to a manual entry. Add it on the show's Kennel & Progeny Groups page instead - no dog needed.",
          });
        }
      }

      // ONE owner for what a manual entry costs — the same function the "Add
      // entry" dialog previews with (secretary.previewManualEntryFee), so the
      // figure the secretary sees is the figure Remi records.
      const membership = await resolveEntryMembership(ctx.db, show, input);
      const { classFee, perClassFees } = await priceManualEntry(ctx.db, {
        show,
        exhibitorId,
        selectedClasses,
        isNfc: input.isNfc,
        membership,
      });
      const sundryFee = selectedSundryItems.reduce((sum, s) => sum + s.priceInPence * s.quantity, 0);
      const totalAmount = classFee + sundryFee;

      // Create an order record (enables sundry item tracking + consistent reporting)
      const order = await createOfflineOrder(ctx.db, {
        showId: input.showId,
        exhibitorId,
        totalAmount,
        // Same fields checkout records, so the financial pages show who was
        // priced as a member.
        discountGroupId: membership.discountGroupId,
        regionalMembership: membership.regionalLabel,
        regionalMembershipNumber:
          membership.regionalLabel && input.regionalMembershipNumber?.trim()
            ? input.regionalMembershipNumber.trim()
            : null,
      });

      // Create entry — auto-confirmed for secretary entries
      const [entry] = await ctx.db
        .insert(entries)
        .values({
          showId: input.showId,
          dogId: input.dogId,
          exhibitorId,
          isNfc: input.isNfc,
          naf: input.naf,
          taf: input.taf,
          cnaf: input.cnaf,
          atcNumber: atcNumberForShow(input.atcNumber, show.showRuleset),
          progenyGroupConsent: progenyGroupConsentToStore(
            { showRuleset: show.showRuleset, entryType: 'standard', hasDog: true },
            input.progenyGroupConsent,
          ),
          totalFee: classFee,
          orderId: order!.id,
          status: 'confirmed',
          // Numbered below by syncCatalogueNumbers once the classes exist.
          catalogueNumber: null,
        })
        .returning();

      // Create entry class records
      await ctx.db.insert(entryClasses).values(
        selectedClasses.map((sc, i) => ({
          entryId: entry!.id,
          showClassId: sc.id,
          fee: perClassFees ? (perClassFees[i] ?? 0) : sc.entryFee,
        }))
      );

      // Catalogue number, via the one numbering owner now that the classes
      // exist. Provisional numbers re-sort the whole show so the entry lands in
      // its class (JH / NFC stay grouped at the end). LOCKED numbers append at
      // max+1 without shifting the printed catalogue — and a dog that already
      // holds a number keeps it, so a late class never gives it a second one
      // (register §6: this path used to compute highest+1 itself, dog-blind).
      await syncCatalogueNumbers(ctx.db, input.showId);

      // Create sundry item records - the one writer (services/group-bookings.ts).
      await writeOrderSundryLines(ctx.db, {
        orderId: order!.id,
        lines: selectedSundryItems.map((s) => ({
          sundryItemId: s.id,
          quantity: s.quantity,
          unitPrice: s.priceInPence,
        })),
      });

      // Create a payment record (manual — no Stripe), linked to the order
      await recordOfflinePayment(ctx.db, { orderId: order.id, entryId: entry!.id, amount: totalAmount });

      // Audit log
      await ctx.db.insert(entryAuditLog).values({
        entryId: entry!.id,
        action: 'created',
        userId: ctx.session.user.id,
        changes: {
          source: 'secretary',
          paymentMethod: input.paymentMethod,
          exhibitorEmail: input.exhibitorEmail,
          handlerName: input.handlerName ?? null,
          sundryItems: selectedSundryItems.map((s) => ({ name: s.name, quantity: s.quantity })),
        },
        reason: `Entry created by secretary (${input.paymentMethod} payment)`,
      });

      // The exhibitor's confirmation (Mandy, 15 Oct 2026: "so they know they
      // have entered and what class") — last, once the classes and extras are
      // all saved, so the email lists them. Through the one owner of who is
      // told; the secretary typed it in, so she is not sent a notice. Only to
      // a Remi account: with no account the order is filed under the
      // secretary, so the receipt would land in HER inbox. The dialog says
      // which happened.
      const confirmationEmailedTo = onRemi ? input.exhibitorEmail.toLowerCase() : null;
      if (onRemi) {
        void sendOrderPaidEmails(order!.id, { recordedBy: 'secretary', paymentMethod: input.paymentMethod });
      }

      // The warnings ride back with the entry so the secretary sees WHY it is
      // incomplete at the moment she saves it, not later in a report.
      return { ...entry!, requirementWarnings, confirmationEmailedTo };
    }),

  // ─── Show Requirements Checklist ───────────────────────

  getChecklist: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const items = await ctx.db.query.showChecklistItems.findMany({
        where: eq(showChecklistItems.showId, input.showId),
        orderBy: [asc(showChecklistItems.sortOrder)],
        with: {
          fileUpload: true,
        },
      });

      return items;
    }),

  seedChecklist: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Check if already seeded
      const [existing] = await ctx.db
        .select({ count: sql<number>`count(*)` })
        .from(showChecklistItems)
        .where(eq(showChecklistItems.showId, input.showId));

      if (Number(existing?.count) > 0) {
        return { seeded: false, message: 'Checklist already exists' };
      }

      // Get show details for date calculation and type filtering
      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
      });

      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      const isChampionship = show.showType === 'championship';

      // Fetch assigned judges so we can create per-judge items
      const assignedJudges = await ctx.db.query.judgeAssignments.findMany({
        where: eq(judgeAssignments.showId, input.showId),
        with: { judge: true },
      });

      // Deduplicate judges (a judge may be assigned to multiple breeds)
      const uniqueJudges = new Map<string, { id: string; name: string }>();
      for (const a of assignedJudges) {
        if (a.judge && !uniqueJudges.has(a.judge.id)) {
          uniqueJudges.set(a.judge.id, { id: a.judge.id, name: a.judge.name });
        }
      }

      const itemsToInsert: Array<{
        showId: string;
        title: string;
        description: string | null;
        phase: typeof DEFAULT_CHECKLIST_ITEMS[number]['phase'];
        sortOrder: number;
        status: 'not_started';
        dueDate: string | null;
        autoDetectKey: string | null;
        actionKey: string | null;
        championshipOnly: boolean;
        relativeDueDays: number | null;
        requiresDocument: boolean;
        hasExpiry: boolean;
        entityType: string | null;
        entityId: string | null;
        entityName: string | null;
      }> = [];

      for (const item of DEFAULT_CHECKLIST_ITEMS) {
        if (item.championshipOnly && !isChampionship) continue;

        const dueDate =
          item.relativeDueDays !== undefined
            ? calculateDueDate(show.startDate, item.relativeDueDays)
            : null;

        if (item.perJudge && uniqueJudges.size > 0) {
          // Create one item per judge
          let subOrder = 0;
          for (const judge of uniqueJudges.values()) {
            itemsToInsert.push({
              showId: input.showId,
              title: `${item.title} — ${judge.name}`,
              description: item.description ?? null,
              phase: item.phase,
              sortOrder: item.sortOrder * 100 + subOrder,
              status: 'not_started',
              dueDate,
              autoDetectKey: item.autoDetectKey ?? null,
              actionKey: item.actionKey ?? null,
              championshipOnly: item.championshipOnly ?? false,
              relativeDueDays: item.relativeDueDays ?? null,
              requiresDocument: item.requiresDocument ?? false,
              hasExpiry: item.hasExpiry ?? false,
              entityType: 'judge',
              entityId: judge.id,
              entityName: judge.name,
            });
            subOrder++;
          }
        } else {
          // Regular item (or per-judge with no judges yet — create the base item)
          itemsToInsert.push({
            showId: input.showId,
            title: item.perJudge ? `${item.title} (per judge)` : item.title,
            description: item.description ?? null,
            phase: item.phase,
            sortOrder: item.sortOrder * 100,
            status: 'not_started',
            dueDate,
            autoDetectKey: item.autoDetectKey ?? null,
            actionKey: item.actionKey ?? null,
            championshipOnly: item.championshipOnly ?? false,
            relativeDueDays: item.relativeDueDays ?? null,
            requiresDocument: item.requiresDocument ?? false,
            hasExpiry: item.hasExpiry ?? false,
            entityType: null,
            entityId: null,
            entityName: null,
          });
        }
      }

      await ctx.db.insert(showChecklistItems).values(itemsToInsert);

      return { seeded: true, count: itemsToInsert.length };
    }),

  updateChecklistItem: secretaryProcedure
    .input(
      z.object({
        itemId: z.string().uuid(),
        status: z
          .enum(['not_started', 'in_progress', 'complete', 'not_applicable'])
          .optional(),
        notes: z.string().max(1000).nullable().optional(),
        assignedToName: z.string().max(255).nullable().optional(),
        fileUploadId: z.string().uuid().nullable().optional(),
        documentExpiryDate: z.string().nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const item = await ctx.db.query.showChecklistItems.findFirst({
        where: eq(showChecklistItems.id, input.itemId),
      });

      if (!item) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Checklist item not found',
        });
      }

      await verifyShowAccess(ctx.db, ctx.session.user.id, item.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const updates: Record<string, unknown> = {};
      if (input.status !== undefined) {
        updates.status = input.status;
        if (input.status === 'complete') {
          updates.completedAt = new Date();
          updates.completedByUserId = ctx.session.user.id;
        } else {
          updates.completedAt = null;
          updates.completedByUserId = null;
        }
      }
      if (input.notes !== undefined) updates.notes = input.notes;
      if (input.assignedToName !== undefined)
        updates.assignedToName = input.assignedToName;
      if (input.fileUploadId !== undefined)
        updates.fileUploadId = input.fileUploadId;
      if (input.documentExpiryDate !== undefined)
        updates.documentExpiryDate = input.documentExpiryDate;

      const [updated] = await ctx.db
        .update(showChecklistItems)
        .set(updates)
        .where(eq(showChecklistItems.id, input.itemId))
        .returning();

      return updated!;
    }),

  addChecklistItem: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        title: z.string().min(1).max(255),
        description: z.string().max(1000).optional(),
        phase: z.enum([
          'pre_planning',
          'planning',
          'pre_show',
          'final_prep',
          'show_day',
          'post_show',
        ]),
        dueDate: z.string().optional(),
        assignedToName: z.string().max(255).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Get max sort order for this phase
      const [maxSort] = await ctx.db
        .select({
          max: sql<number>`coalesce(max(${showChecklistItems.sortOrder}), -1)`,
        })
        .from(showChecklistItems)
        .where(
          and(
            eq(showChecklistItems.showId, input.showId),
            eq(showChecklistItems.phase, input.phase)
          )
        );

      const [created] = await ctx.db
        .insert(showChecklistItems)
        .values({
          showId: input.showId,
          title: input.title,
          description: input.description ?? null,
          phase: input.phase,
          sortOrder: (Number(maxSort?.max) ?? -1) + 1,
          dueDate: input.dueDate ?? null,
          assignedToName: input.assignedToName ?? null,
        })
        .returning();

      return created!;
    }),

  deleteChecklistItem: secretaryProcedure
    .input(z.object({ itemId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const item = await ctx.db.query.showChecklistItems.findFirst({
        where: eq(showChecklistItems.id, input.itemId),
      });

      if (!item) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Checklist item not found',
        });
      }

      await verifyShowAccess(ctx.db, ctx.session.user.id, item.showId, { callerIsAdmin: ctx.callerIsAdmin });

      await ctx.db
        .delete(showChecklistItems)
        .where(eq(showChecklistItems.id, input.itemId));

      return { deleted: true };
    }),

  /** Returns auto-detection results for checklist items */
  getChecklistAutoDetect: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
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

      if (!show) return {};

      const [classCount] = await ctx.db
        .select({ count: sql<number>`count(*)` })
        .from(showClasses)
        .where(eq(showClasses.showId, input.showId));

      const [sundryItemCount] = await ctx.db
        .select({ count: sql<number>`count(*)` })
        .from(sundryItems)
        .where(eq(sundryItems.showId, input.showId));

      // ONE owner for judge coverage — see src/server/services/judge-coverage.ts
      // ("One owner per rule", CLAUDE.md). This used to re-derive coverage
      // inline with no Special-Award-Classes lane and any breedId===null
      // assignment matching any breed, so a show whose only assignment was
      // a Special-Award-Classes-only judge wrongly ticked this box while the
      // coverage dashboard (getJudgeCoverage) still showed the breed
      // uncovered.
      const [judgeCoverage, stewardCountRow, ringCountRow, assignmentRows] = await Promise.all([
        computeJudgeCoverage(ctx.db, input.showId),
        ctx.db
          .select({ count: sql<number>`count(*)` })
          .from(stewardAssignments)
          .where(eq(stewardAssignments.showId, input.showId)),
        ctx.db
          .select({ count: sql<number>`count(*)` })
          .from(rings)
          .where(eq(rings.showId, input.showId)),
        ctx.db.query.judgeAssignments.findMany({
          where: eq(judgeAssignments.showId, input.showId),
          columns: { judgeId: true },
        }),
      ]);

      const [stewardCount] = stewardCountRow;
      const [ringCount] = ringCountRow;
      const allJudgesCovered = judgeCoverage.allCovered;

      const detected: Record<string, boolean> = {
        venue_set: !!show.venueId,
        kc_licence_recorded: !!show.kcLicenceNo,
        classes_created: Number(classCount?.count) > 0,
        show_published: ['published', 'entries_open', 'entries_closed', 'in_progress', 'completed'].includes(show.status),
        entries_opened: ['entries_open', 'entries_closed', 'in_progress', 'completed'].includes(show.status),
        entries_closed: ['entries_closed', 'in_progress', 'completed'].includes(show.status),
        judges_assigned: allJudgesCovered,
        stewards_assigned: Number(stewardCount?.count) > 0,
        rings_created: Number(ringCount?.count) > 0,
        // Club needs payout bank details saved before we can open entries —
        // entry fees land in Remi's balance and we pay out by BACS after
        // the show.
        payout_details_set: !!(
          show.organisation?.payoutSortCode &&
          show.organisation?.payoutAccountNumber &&
          show.organisation?.payoutAccountName
        ),
      };

      // Check if all assigned judges have been sent offer letters
      if (assignmentRows.length > 0) {
        const uniqueJudgeIds = new Set(assignmentRows.map((a) => a.judgeId));

        const [contractCount] = await ctx.db
          .select({ count: sql<number>`count(distinct ${judgeContracts.judgeId})` })
          .from(judgeContracts)
          .where(eq(judgeContracts.showId, input.showId));

        detected.judge_offers_sent =
          Number(contractCount?.count) >= uniqueJudgeIds.size && uniqueJudgeIds.size > 0;
      } else {
        detected.judge_offers_sent = false;
      }

      // Additional auto-detect keys for lifecycle gates. ONE owner —
      // src/lib/show-setup-requirements.ts (CLAUDE.md, "One owner per rule").
      detected.entry_fees_set = showFeesConfigured(show);
      detected.entry_close_date_set = show.entryCloseDate != null;
      detected.secretary_details_set = secretaryDetailsComplete(show);
      // Post-show: the "Publish results" checklist item declares this autoDetectKey
      // (default-checklist.ts) but it was never populated here, so it could never
      // auto-tick. (The sibling 'judge_approvals_sent' key is still unwired — see
      // SECRETARY_DASHBOARD_AUDIT.md; it needs the approval-state query.)
      // "Publish results" is done once it has been pressed — classes a steward
      // published live don't tick it (lib/results-publication.ts).
      detected.results_published = resultsFinalised(show);
      // Sundry items — surfaced in the setup checklist because Amanda
      // kept missing the step on SV regional shows (2026-05-24). Counts
      // both enabled and disabled rows, so the secretary can explicitly
      // disable the presets and still tick the box.
      detected.sundry_items_reviewed = Number(sundryItemCount?.count) > 0;
      const scheduleData = show.scheduleData as Record<string, unknown> | null;
      const guarantors = (scheduleData?.guarantors as { name: string }[] | undefined) ?? [];
      // ONE owner — src/lib/show-setup-requirements.ts (CLAUDE.md, "One
      // owner per rule"); requiredGuarantorCount returns 0 for SV/WUSV
      // regional shows, which aren't licensed under the RKC F-rules
      // framework that requires guarantors (Amanda 2026-05-19/20).
      detected.guarantors_added = hasEnoughGuarantors(show, guarantors.length);

      // Championship shows: check Open + Limit for each sex per breed.
      // ONE owner — src/lib/championship-class-requirements.ts (CLAUDE.md,
      // "One owner per rule") — also called by the class-manager live
      // warning. This used to skip any class row with a null breedId, so a
      // fully-classed single-breed show whose rows carried no breed FK (the
      // normal case — see the lib doc comment) was reported NOT complete.
      if (show.showType === 'championship' && Number(classCount?.count) > 0) {
        const showClassRows = await ctx.db.query.showClasses.findMany({
          where: eq(showClasses.showId, input.showId),
          with: { classDefinition: true, breed: true },
        });

        detected.championship_classes_complete = championshipClassesComplete({
          showType: show.showType,
          showScope: show.showScope,
          showRuleset: (show as { showRuleset?: 'rkc' | 'wusv' }).showRuleset,
          classes: showClassRows.map((sc) => ({
            breedId: sc.breedId,
            breedName: sc.breed?.name ?? null,
            classDefinitionName: sc.classDefinition?.name ?? null,
            sex: sc.sex,
          })),
        });
      } else {
        // Non-championship shows or shows with no classes — not applicable, mark as complete
        detected.championship_classes_complete = true;
      }

      return detected;
    }),

  // ── Phase Blockers (lifecycle gates) ──────────────────────
  getPhaseBlockers: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
      });
      if (!show) throw new TRPCError({ code: 'NOT_FOUND' });

      const [classCount, judgeCount, ringCount, stewardCount] = await Promise.all([
        ctx.db.select({ count: sql<number>`count(*)` }).from(showClasses).where(eq(showClasses.showId, input.showId)),
        ctx.db.select({ count: sql<number>`count(*)` }).from(judgeAssignments).where(eq(judgeAssignments.showId, input.showId)),
        ctx.db.select({ count: sql<number>`count(*)` }).from(rings).where(eq(rings.showId, input.showId)),
        ctx.db.select({ count: sql<number>`count(*)` }).from(stewardAssignments).where(eq(stewardAssignments.showId, input.showId)),
      ]);

      const scheduleData = show.scheduleData as Record<string, unknown> | null;
      const guarantors = (scheduleData?.guarantors as { name: string }[] | undefined) ?? [];
      // ONE owner — src/lib/show-setup-requirements.ts (CLAUDE.md, "One
      // owner per rule").
      const minGuarantors = requiredGuarantorCount(show);
      // SV regional shows don't operate under the RKC F-rules framework,
      // so the guarantor + RKC class-minimum checks don't apply.
      const isWusvShow = (show as { showRuleset?: 'rkc' | 'wusv' }).showRuleset === 'wusv';

      type Blocker = {
        key: string;
        label: string;
        detail: string;
        actionPath: string;
        severity: 'required' | 'recommended';
        /**
         * The setup-wizard step that puts this right. ONE owner —
         * src/lib/show-setup-steps.ts: the wizard ticks a step only when no
         * required blocker points at it, so the tick and this list cannot
         * disagree (Mandy, 28 Oct 2026).
         */
        step?: WizardStepKey;
      };

      // Blockers for opening entries
      const openEntriesBlockers: Blocker[] = [];

      if (Number(classCount[0]?.count) === 0) {
        openEntriesBlockers.push({
          key: 'no_classes', label: 'No classes created',
          detail: `Add classes in ${wizardStepLabel('classes')}`,
          actionPath: wizardStepPath('classes'), severity: 'required', step: 'classes',
        });
      }
      // ONE owner for judge coverage — src/server/services/judge-coverage.ts.
      // This used to be a raw "any judge at all?" count while the checklist
      // auto-detect used coverage, so a show whose only judge covered one
      // breed (or only the Special Award Classes) could pass here and fail
      // there. Zero judges keeps its own plain message.
      if (Number(judgeCount[0]?.count) === 0) {
        openEntriesBlockers.push({
          key: 'no_judge', label: 'No judge assigned',
          detail: 'Assign at least one judge on the People page',
          actionPath: '/people', severity: 'required', step: 'judge',
        });
      } else if (!(await computeJudgeCoverage(ctx.db, input.showId)).allCovered) {
        openEntriesBlockers.push({
          key: 'judge_coverage_incomplete', label: 'Not every breed or section has a judge',
          detail: 'Assign a judge for every breed and section on the People page',
          actionPath: '/people', severity: 'required', step: 'judge',
        });
      }
      // ONE owner — src/lib/show-setup-requirements.ts (CLAUDE.md, "One
      // owner per rule"). Regional (SV/WUSV) shows price via
      // regionalFeeConfig, not firstEntryFee — treat either as "fees set"
      // (Mandy 2026-07-05).
      if (!showFeesConfigured(show)) {
        openEntriesBlockers.push({
          key: 'no_entry_fees', label: 'Entry fees not set',
          detail: `Set the entry fees in ${wizardStepLabel('details')}`,
          actionPath: wizardStepPath('details'), severity: 'required', step: 'details',
        });
      }
      if (!show.entryCloseDate) {
        openEntriesBlockers.push({
          key: 'no_close_date', label: 'Entry close date not set',
          detail: `Set the entry close date in ${wizardStepLabel('details')}`,
          actionPath: wizardStepPath('details'), severity: 'required', step: 'details',
        });
      }
      // ONE owner — src/lib/show-setup-requirements.ts. The checklist
      // auto-detect used to want name + email while this wanted all four
      // (Mandy, 28 Oct 2026: a ticked step beside a red banner).
      if (!secretaryDetailsComplete(show)) {
        openEntriesBlockers.push({
          key: 'no_secretary_details', label: 'Secretary contact details incomplete',
          detail: `The schedule and entry form print the secretary's details. Still needed: ${missingSecretaryDetails(show).join(', ')}`,
          actionPath: wizardStepPath('details'), severity: 'required', step: 'details',
        });
      }
      if (!isWusvShow && (!show.showOpenTime || !show.startTime)) {
        openEntriesBlockers.push({
          key: 'show_times_missing', label: 'Show opening or judging time missing',
          detail: 'Set both times before publishing the RKC schedule',
          actionPath: '/schedule', severity: 'required', step: 'schedule',
        });
      }
      if (!isWusvShow && guarantors.length < minGuarantors) {
        openEntriesBlockers.push({
          key: 'insufficient_guarantors',
          label: `Guarantors (${guarantors.length} of ${minGuarantors})`,
          detail: `${show.showType === 'championship' ? 'Championship' : 'Open'} shows need ${minGuarantors} guarantors`,
          actionPath: '/schedule', severity: 'required', step: 'schedule',
        });
      }

      // Until 28 Oct 2026 this pointed at the show page (actionPath '') —
      // which for a draft show IS the setup wizard, and the wizard had no
      // venue control. Mandy hit that dead end on the GSD Club of Scotland
      // show. The venue now lives on the wizard's details step.
      if (!show.venueId) {
        openEntriesBlockers.push({
          key: 'no_venue', label: 'Venue not confirmed',
          detail: `Choose the venue in ${wizardStepLabel('details')}`,
          actionPath: wizardStepPath('details'), severity: 'required', step: 'details',
        });
      }
      // SV/WUSV regionals aren't RKC-licensed — skip the warning entirely
      // for that ruleset (Amanda 2026-05-24).
      // Recommended, not required: the licence number often arrives from
      // the RKC after entries have opened, and Mandy does not want it to
      // hold a show up (28 Oct 2026). d5b07e6b had made it required.
      if (!show.kcLicenceNo && show.showRuleset !== 'wusv') {
        openEntriesBlockers.push({
          key: 'no_rkc_licence', label: 'RKC licence not recorded',
          detail: `Record the RKC licence number in ${wizardStepLabel('details')} when it arrives`,
          actionPath: wizardStepPath('details'), severity: 'recommended', step: 'details',
        });
      }

      if (!isWusvShow && Number(classCount[0]?.count) > 0) {
        const [complianceClasses, complianceShowBreeds] = await Promise.all([
          ctx.db.query.showClasses.findMany({
            where: eq(showClasses.showId, input.showId),
            with: { classDefinition: true, breed: { with: { group: true } } },
          }),
          ctx.db.query.showBreeds.findMany({
            where: eq(showBreeds.showId, input.showId),
            with: { breed: true },
          }),
        ]);
        const complianceIssues = validateRkcSchedule({
          show: {
            showType: show.showType,
            showScope: show.showScope,
            showRuleset: show.showRuleset,
            judgedOnGroupSystem: show.scheduleData?.judgedOnGroupSystem,
            startDate: show.startDate,
            entryCloseDate: show.entryCloseDate,
            postalCloseDate: show.postalCloseDate,
          },
          classes: complianceClasses.map((item) => ({
            className: item.classDefinition?.name ?? '',
            classType: item.classDefinition?.type,
            breedId: item.breedId,
            breedName: item.breed?.name,
            breedGroupName: item.breed?.group?.name,
            classGroup: item.classGroup,
            sex: item.sex,
          })),
          showBreeds: complianceShowBreeds.map((item) => ({
            breedId: item.breedId,
            breedName: item.breed?.name ?? 'Unnamed breed',
            ccOffered: item.ccOffered,
          })),
        });
        for (const issue of complianceIssues) {
          openEntriesBlockers.push({
            key: 'rkc_' + issue.code,
            label: issue.message,
            detail: `Fix the classification in ${wizardStepLabel('classes')} before opening entries`,
            actionPath: wizardStepPath('classes'),
            severity: 'required',
            step: 'classes',
          });
        }
      }

      if (!isWusvShow && Number(judgeCount[0]?.count) > 0) {
        const [assignedJudges, contracts] = await Promise.all([
          ctx.db.query.judgeAssignments.findMany({
            where: eq(judgeAssignments.showId, input.showId),
            columns: { judgeId: true },
          }),
          ctx.db.query.judgeContracts.findMany({
            where: eq(judgeContracts.showId, input.showId),
            columns: { judgeId: true, stage: true },
          }),
        ]);
        const acceptedJudgeIds = new Set(
          contracts.filter((contract) => contract.stage === 'offer_accepted' || contract.stage === 'confirmed').map((contract) => contract.judgeId),
        );
        const missingAcceptance = new Set(assignedJudges.map((assignment) => assignment.judgeId).filter((judgeId) => !acceptedJudgeIds.has(judgeId)));
        if (missingAcceptance.size > 0) {
          openEntriesBlockers.push({
            key: 'judge_acceptance_missing',
            label: `${missingAcceptance.size} assigned judge${missingAcceptance.size === 1 ? ' has' : 's have'} not accepted`,
            detail: 'Every assigned judge must accept the written appointment before entries open',
            actionPath: '/people', severity: 'required', step: 'judge',
          });
        }
      }

      // Sundry items step is easy to miss on the show page — bump it onto
      // the "Set up your show" checklist as a recommended item so Amanda
      // doesn't keep forgetting it on SV regionals (her 2026-05-24
      // feedback). Recommended-severity so it doesn't block entries
      // opening — clubs that genuinely sell no sundries can ignore it.
      const [sundryCountForBlocker] = await ctx.db
        .select({ count: sql<number>`count(*)` })
        .from(sundryItems)
        .where(eq(sundryItems.showId, input.showId));
      if (Number(sundryCountForBlocker?.count) === 0) {
        openEntriesBlockers.push({
          key: 'no_sundry_items', label: 'Sundry items not added',
          detail: 'Add catalogues, memberships, donations or other extras exhibitors can buy at checkout',
          // Relative, like every other actionPath: the banner and the action
          // panel prefix the show's URL themselves, so the absolute path this
          // used to carry went to /secretary/shows/<id>/secretary/shows/<id>.
          actionPath: `${wizardStepPath('details')}#sundry-items`, severity: 'recommended', step: 'details',
        });
      }


      const requiredBlockers = openEntriesBlockers.filter((b) => b.severity === 'required');

      // Blockers for starting show (entries_closed → in_progress)
      const startShowBlockers: Blocker[] = [];
      if (Number(ringCount[0]?.count) === 0) {
        startShowBlockers.push({
          key: 'no_rings', label: 'Rings not set up',
          detail: 'Create at least one ring for judging',
          actionPath: '/people', severity: 'required',
        });
      }
      if (Number(stewardCount[0]?.count) < Number(ringCount[0]?.count)) {
        startShowBlockers.push({
          key: 'insufficient_stewards', label: `${Number(stewardCount[0]?.count)} steward${Number(stewardCount[0]?.count) === 1 ? '' : 's'} for ${Number(ringCount[0]?.count)} ring${Number(ringCount[0]?.count) === 1 ? '' : 's'}`,
          detail: 'RKC F Regulations require at least one steward for every ring',
          actionPath: '/people', severity: 'required',
        });
      }

      const requiredStartBlockers = startShowBlockers.filter((blocker) => blocker.severity === 'required');

      return {
        canOpenEntries: requiredBlockers.length === 0,
        openEntriesBlockers,
        canStartShow: requiredStartBlockers.length === 0,
        startShowBlockers,
      };
    }),

  // ── Show Phase Context (lightweight, for section nav badges) ──
  getShowPhaseContext: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, {
        callerIsAdmin: ctx.callerIsAdmin,
      });
      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        columns: { status: true, resultsPublishedAt: true },
      });
      if (!show) return null;

      const phase = show.status === 'draft' || show.status === 'published' ? 'setup'
        : show.status === 'entries_open' ? 'entries_open'
        : show.status === 'entries_closed' ? 'pre_show'
        : show.status === 'in_progress' ? 'show_day'
        : show.status === 'completed' ? 'post_show'
        : 'setup';

      return {
        phase,
        // The Results nav badge waits for Publish Results (lib/results-publication.ts).
        resultsPublished: resultsFinalised(show),
      };
    }),

  // ─── Judge Contracts ────────────────────────────────────
  getJudgeContracts: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      return ctx.db.query.judgeContracts.findMany({
        where: eq(judgeContracts.showId, input.showId),
        with: {
          judge: true,
          show: { with: { venue: true, organisation: true } },
        },
        orderBy: desc(judgeContracts.createdAt),
      });
    }),

  updateJudgeExpenses: secretaryProcedure
    .input(
      z.object({
        contractId: z.string().uuid(),
        hotelCost: z.number().int().min(0).nullable(),
        travelCost: z.number().int().min(0).nullable(),
        otherExpenses: z.number().int().min(0).nullable(),
        expenseNotes: z.string().max(500).nullable(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const contract = await ctx.db.query.judgeContracts.findFirst({
        where: eq(judgeContracts.id, input.contractId),
      });
      if (!contract) throw new TRPCError({ code: 'NOT_FOUND' });
      await verifyShowAccess(ctx.db, ctx.session.user.id, contract.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const [updated] = await ctx.db
        .update(judgeContracts)
        .set({
          hotelCost: input.hotelCost,
          travelCost: input.travelCost,
          otherExpenses: input.otherExpenses,
          expenseNotes: input.expenseNotes,
        })
        .where(eq(judgeContracts.id, input.contractId))
        .returning();
      return updated!;
    }),

  sendJudgeOffer: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        judgeId: z.string().uuid(),
        judgeEmail: z.string().email(),
        notes: z.string().max(2000).optional(),
        hotelCost: z.number().int().min(0).optional(),
        travelCost: z.number().int().min(0).optional(),
        otherExpenses: z.number().int().min(0).optional(),
        expenseNotes: z.string().max(500).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Fetch judge info
      const judge = await ctx.db.query.judges.findFirst({
        where: eq(judges.id, input.judgeId),
      });
      if (!judge) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Judge not found' });
      }

      // Update judge's contact email if not already set
      if (!judge.contactEmail) {
        await ctx.db
          .update(judges)
          .set({ contactEmail: input.judgeEmail })
          .where(eq(judges.id, input.judgeId));
      }

      // Fetch show with venue, club name, breed, and classes
      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        with: judgeOfferShowWith,
      });
      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      // Get breeds assigned to this judge for this show
      const assignments = await ctx.db.query.judgeAssignments.findMany({
        where: and(
          eq(judgeAssignments.showId, input.showId),
          eq(judgeAssignments.judgeId, input.judgeId)
        ),
        with: { ...judgeClassificationWith, ring: true },
      });

      // Breed + classification lines and the standard terms — one owner each
      // (src/server/services/judge-offer-email.ts, src/lib/judge-offer-terms.ts).
      // The judge's own "lives overseas" flag decides the Society's terms.
      const { breedLine, classificationLine, terms } = judgeOfferDetails(show, assignments, judge);

      // Token expires in 30 days
      const tokenExpiresAt = new Date();
      tokenExpiresAt.setDate(tokenExpiresAt.getDate() + 30);

      // Create contract record, storing the terms exactly as sent
      const [contract] = await ctx.db
        .insert(judgeContracts)
        .values({
          showId: input.showId,
          judgeId: input.judgeId,
          judgeName: judge.name,
          judgeEmail: input.judgeEmail,
          stage: 'offer_sent',
          offerSentAt: new Date(),
          tokenExpiresAt,
          notes: input.notes ?? null,
          hotelCost: input.hotelCost ?? null,
          travelCost: input.travelCost ?? null,
          otherExpenses: input.otherExpenses ?? null,
          expenseNotes: input.expenseNotes ?? null,
          offerTerms: terms,
        })
        .returning();

      if (!contract) {
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to create contract' });
      }

      const { subject, html } = renderJudgeOfferEmail({
        kind: 'offer',
        show,
        contract,
        breedLine,
        classificationLine,
        acceptUrl: `${getBaseUrl()}/api/judge-contract/${contract.offerToken}`,
      });

      const resend = new Resend(process.env.RESEND_API_KEY);
      const emailFrom = process.env.EMAIL_FROM ?? 'Remi <noreply@remishowmanager.co.uk>';

      try {
        const result = await resend.emails.send({
          from: emailFrom,
          to: input.judgeEmail,
          replyTo: replyToClub(show),
          subject,
          html,
        });
        // Resend reports API-level rejections (suppressed address, bad
        // recipient) in result.error without throwing — treat as a failure.
        if (result.error) throw new Error(result.error.message ?? 'Resend rejected the email');
      } catch (error) {
        console.error('[email] Failed to send judge offer:', error);
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Failed to send offer email. The contract was created but the email could not be delivered.',
        });
      }

      return contract;
    }),

  resendJudgeOffer: secretaryProcedure
    .input(z.object({ contractId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const contract = await ctx.db.query.judgeContracts.findFirst({
        where: eq(judgeContracts.id, input.contractId),
        with: {
          show: { with: judgeOfferShowWith },
          judge: true,
        },
      });

      if (!contract) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Contract not found' });
      }

      await verifyShowAccess(ctx.db, ctx.session.user.id, contract.showId, { callerIsAdmin: ctx.callerIsAdmin });

      if (contract.stage !== 'offer_sent') {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Can only resend offers that are in the "offer sent" stage',
        });
      }

      // Get breed assignments
      const assignments = await ctx.db.query.judgeAssignments.findMany({
        where: and(
          eq(judgeAssignments.showId, contract.showId),
          eq(judgeAssignments.judgeId, contract.judgeId)
        ),
        with: judgeClassificationWith,
      });

      const show = contract.show;
      // The judge as they are now: marking a judge overseas after the first
      // offer, then resending, re-stores the terms from the current flag.
      const { breedLine, classificationLine, terms } = judgeOfferDetails(show, assignments, contract.judge);

      // Refresh token expiry, and re-store the terms this reminder sends
      const tokenExpiresAt = new Date();
      tokenExpiresAt.setDate(tokenExpiresAt.getDate() + 30);

      const [updated] = await ctx.db
        .update(judgeContracts)
        .set({ tokenExpiresAt, offerSentAt: new Date(), offerTerms: terms })
        .where(eq(judgeContracts.id, input.contractId))
        .returning();

      const { subject, html } = renderJudgeOfferEmail({
        kind: 'reminder',
        show,
        contract: updated!,
        breedLine,
        classificationLine,
        acceptUrl: `${getBaseUrl()}/api/judge-contract/${contract.offerToken}`,
      });

      const resend = new Resend(process.env.RESEND_API_KEY);
      const emailFrom = process.env.EMAIL_FROM ?? 'Remi <noreply@remishowmanager.co.uk>';

      try {
        const result = await resend.emails.send({
          from: emailFrom,
          to: contract.judgeEmail,
          replyTo: replyToClub(show),
          subject,
          html,
        });
        // Resend SDK v6 returns { data, error } instead of throwing on HTTP errors,
        // so a 4xx/5xx response leaves us with a non-null `error` and we must check it.
        if (result.error) {
          console.error('[email] Resend API rejected judge offer resend:', result.error);
          throw new TRPCError({
            code: 'INTERNAL_SERVER_ERROR',
            message: `Email provider error: ${result.error.message ?? 'unknown error'}. Please try again in a few minutes.`,
          });
        }
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        console.error('[email] Failed to resend judge offer:', error);
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Failed to resend offer email.',
        });
      }

      return { resent: true };
    }),

  sendJudgeConfirmation: secretaryProcedure
    .input(z.object({ contractId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const contract = await ctx.db.query.judgeContracts.findFirst({
        where: eq(judgeContracts.id, input.contractId),
        with: {
          show: { with: { venue: true, organisation: true, breed: true, ...showCoatsWith } },
          judge: true,
        },
      });

      if (!contract) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Contract not found' });
      }

      await verifyShowAccess(ctx.db, ctx.session.user.id, contract.showId, { callerIsAdmin: ctx.callerIsAdmin });

      if (contract.stage !== 'offer_accepted') {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Can only confirm offers that have been accepted',
        });
      }

      // Get breed assignments
      const assignments = await ctx.db.query.judgeAssignments.findMany({
        where: and(
          eq(judgeAssignments.showId, contract.showId),
          eq(judgeAssignments.judgeId, contract.judgeId)
        ),
        with: { ...judgeClassificationWith, ring: true },
      });

      const show = contract.show;

      // Same Breed/Classification derivation as the offer email and the
      // signed contract PDF — this confirmation used to hand-roll a breeds
      // list that rendered a Junior Handling judge (breed-null assignment)
      // as "All breeds" (Mandy's own JH appointment, North East Regional,
      // 2026-08-03). One rule, one builder.
      const { breedLine, classificationLine } = buildJudgeBreedAndClassification(
        assignments,
        show.breed ? [show.breed.name] : [],
        show,
      );

      const ringNums = assignments.filter((a) => a.ring).map((a) => `Ring ${a.ring!.number}`);
      const ringsText = ringNums.length > 0 ? ringNums.join(', ') : 'TBC';

      const orgName = show.organisation?.name ?? 'the Show Society';

      const showDate = new Date(show.startDate).toLocaleDateString('en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });

      // Venue strings arrive with stray commas in the data ("Outpaw
      // Pursuits, , St Aidens…", "Durham,,") — normalise by splitting on
      // commas and dropping empty segments rather than trusting each field.
      const venue = show.venue
        ? [show.venue.name, show.venue.address, show.venue.postcode]
            .filter(Boolean)
            .join(', ')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .join(', ')
        : 'Venue TBC';

      // Update contract stage
      await ctx.db
        .update(judgeContracts)
        .set({ stage: 'confirmed', confirmedAt: new Date() })
        .where(eq(judgeContracts.id, input.contractId));

      // Backfill for contracts confirmed before the archive feature landed.
      if (!contract.contractPdfKey) {
        try {
          await generateJudgeContractPdf(input.contractId);
        } catch (err) {
          console.error(
            `[judge-contract] Failed to backfill PDF snapshot for contract ${input.contractId} (show ${contract.showId}):`,
            err,
          );
        }
      }

      // Auto-update checklist items for this judge
      await ctx.db
        .update(showChecklistItems)
        .set({
          status: 'complete',
          completedAt: new Date(),
          autoDetected: true,
        })
        .where(
          and(
            eq(showChecklistItems.showId, contract.showId),
            eq(showChecklistItems.entityType, 'judge'),
            eq(showChecklistItems.entityId, contract.judgeId),
            eq(showChecklistItems.actionKey, 'judge_confirmation')
          )
        );

      const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">
    <div style="text-align: center; padding: 24px 0;">
      <h1 style="margin: 0; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 26px; font-weight: 800; color: ${BRAND.green}; letter-spacing: -0.015em;">Remi<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${BRAND.fresh};margin-left:3px;"></span></h1>
    </div>
    <div style="background: #ffffff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="background: ${BRAND.deep}; padding: 24px 24px 20px; text-align: center;">
        <div style="font-size: 32px; margin-bottom: 8px;">&#10003;</div>
        <h2 style="margin: 0; color: ${BRAND.cream}; font-size: 22px; font-weight: 700;">Appointment Confirmed</h2>
      </div>
      <div style="padding: 24px;">
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">Dear ${contract.judgeName},</p>
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">
          Thank you for accepting our invitation. This letter confirms your appointment to judge at our show. Please retain this as your formal confirmation.
        </p>
        <table style="width: 100%; margin: 20px 0; border-collapse: collapse;">
          <tr><td style="padding: 10px 12px; border-bottom: 1px solid ${BRAND.line}; font-weight: 600; color: ${BRAND.ink}; width: 120px;">Show</td><td style="padding: 10px 12px; border-bottom: 1px solid ${BRAND.line}; color: ${BRAND.ink};">${show.name}</td></tr>
          <tr><td style="padding: 10px 12px; border-bottom: 1px solid ${BRAND.line}; font-weight: 600; color: ${BRAND.ink};">Date</td><td style="padding: 10px 12px; border-bottom: 1px solid ${BRAND.line}; color: ${BRAND.ink};">${showDate}</td></tr>
          <tr><td style="padding: 10px 12px; border-bottom: 1px solid ${BRAND.line}; font-weight: 600; color: ${BRAND.ink};">Venue</td><td style="padding: 10px 12px; border-bottom: 1px solid ${BRAND.line}; color: ${BRAND.ink};">${venue}</td></tr>
          <tr><td style="padding: 10px 12px; border-bottom: 1px solid ${BRAND.line}; font-weight: 600; color: ${BRAND.ink};">Breed</td><td style="padding: 10px 12px; border-bottom: 1px solid ${BRAND.line}; color: ${BRAND.ink};">${breedLine}</td></tr>
          <tr><td style="padding: 10px 12px; border-bottom: 1px solid ${BRAND.line}; font-weight: 600; color: ${BRAND.ink};">Classification</td><td style="padding: 10px 12px; border-bottom: 1px solid ${BRAND.line}; color: ${BRAND.ink};">${classificationLine}</td></tr>
          <tr><td style="padding: 10px 12px; border-bottom: 1px solid ${BRAND.line}; font-weight: 600; color: ${BRAND.ink};">Ring(s)</td><td style="padding: 10px 12px; border-bottom: 1px solid ${BRAND.line}; color: ${BRAND.ink};">${ringsText}</td></tr>
        </table>
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">
          Further details regarding entry numbers and the running order will be sent to you closer to the show date. We look forward to welcoming you.
        </p>
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6; margin-top: 24px;">
          Yours sincerely,<br>
          <strong>${orgName}</strong>
        </p>
      </div>
    </div>
    <div style="text-align: center; padding: 24px 16px; font-size: 12px; color: ${BRAND.ink2};">
      <p style="margin: 0;">This confirmation was sent by <strong>Remi</strong> on behalf of ${orgName}.</p>
    </div>
  </div>
</body>
</html>`;

      const resend = new Resend(process.env.RESEND_API_KEY);
      const emailFrom = process.env.EMAIL_FROM ?? 'Remi <noreply@remishowmanager.co.uk>';

      try {
        const result = await resend.emails.send({
          from: emailFrom,
          to: contract.judgeEmail,
          replyTo: replyToClub(show),
          subject: `Appointment Confirmed — ${show.name}`,
          html,
        });
        if (result.error) throw new Error(result.error.message ?? 'Resend rejected the email');
      } catch (error) {
        console.error('[email] Failed to send judge confirmation:', error);
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Contract was confirmed but the email could not be delivered.',
        });
      }

      return { confirmed: true };
    }),

  // ── Checklist Command Center Procedures ───────────────────

  /** Aggregated judge pipeline view for the checklist command center */
  getChecklistJudgeSummary: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Get all judge assignments with breeds
      const assignments = await ctx.db.query.judgeAssignments.findMany({
        where: eq(judgeAssignments.showId, input.showId),
        with: { judge: true, breed: true, ring: true },
      });

      // Get all contracts for this show
      const contracts = await ctx.db.query.judgeContracts.findMany({
        where: eq(judgeContracts.showId, input.showId),
        orderBy: desc(judgeContracts.createdAt),
      });

      // Build latest contract per judge
      const latestContracts = new Map<string, typeof contracts[number]>();
      for (const c of contracts) {
        if (!latestContracts.has(c.judgeId)) {
          latestContracts.set(c.judgeId, c);
        }
      }

      // Deduplicate judges
      const judgeMap = new Map<string, {
        judgeId: string;
        name: string;
        kcNumber: string | null;
        contactEmail: string | null;
        breeds: string[];
        rings: string[];
      }>();

      for (const a of assignments) {
        const existing = judgeMap.get(a.judgeId);
        if (existing) {
          if (a.breed && !existing.breeds.includes(a.breed.name)) {
            existing.breeds.push(a.breed.name);
          }
          if (a.ring && !existing.rings.includes(`Ring ${a.ring.number}`)) {
            existing.rings.push(`Ring ${a.ring.number}`);
          }
        } else {
          judgeMap.set(a.judgeId, {
            judgeId: a.judgeId,
            name: a.judge.name,
            kcNumber: a.judge.kcNumber,
            contactEmail: a.judge.contactEmail,
            breeds: a.breed ? [a.breed.name] : [],
            rings: a.ring ? [`Ring ${a.ring.number}`] : [],
          });
        }
      }

      // Combine into pipeline view
      const judges = Array.from(judgeMap.values()).map((j) => {
        const contract = latestContracts.get(j.judgeId);
        return {
          ...j,
          contractId: contract?.id ?? null,
          stage: contract?.stage ?? null,
          offerSentAt: contract?.offerSentAt ?? null,
          acceptedAt: contract?.acceptedAt ?? null,
          confirmedAt: contract?.confirmedAt ?? null,
          declinedAt: contract?.declinedAt ?? null,
          hotelCost: contract?.hotelCost ?? null,
          travelCost: contract?.travelCost ?? null,
          otherExpenses: contract?.otherExpenses ?? null,
          expenseNotes: contract?.expenseNotes ?? null,
          // The judge's answer at acceptance about appointments already
          // agreed — the secretary reads it before confirming.
          alreadyAgreedElsewhere: contract?.alreadyAgreedElsewhere ?? null,
          alreadyAgreedDetails: contract?.alreadyAgreedDetails ?? null,
          judgeEmail: contract?.judgeEmail ?? j.contactEmail,
        };
      });

      // Summary counts
      const summary = {
        total: judges.length,
        noOffer: judges.filter((j) => !j.stage).length,
        offerSent: judges.filter((j) => j.stage === 'offer_sent').length,
        accepted: judges.filter((j) => j.stage === 'offer_accepted').length,
        confirmed: judges.filter((j) => j.stage === 'confirmed').length,
        declined: judges.filter((j) => j.stage === 'declined').length,
      };

      return { judges, summary };
    }),

  /** Re-sync per-judge checklist items after judges are added/removed */
  reseedChecklistJudges: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
      });
      if (!show) throw new TRPCError({ code: 'NOT_FOUND' });

      // Get current assigned judges
      const assignments = await ctx.db.query.judgeAssignments.findMany({
        where: eq(judgeAssignments.showId, input.showId),
        with: { judge: true },
      });
      const currentJudges = new Map<string, string>();
      for (const a of assignments) {
        if (a.judge && !currentJudges.has(a.judge.id)) {
          currentJudges.set(a.judge.id, a.judge.name);
        }
      }

      // Get existing per-judge checklist items
      const existingItems = await ctx.db.query.showChecklistItems.findMany({
        where: and(
          eq(showChecklistItems.showId, input.showId),
          eq(showChecklistItems.entityType, 'judge')
        ),
      });

      // Find judge IDs already in checklist
      const existingJudgeIds = new Set(
        existingItems.map((i) => i.entityId).filter(Boolean)
      );

      // Per-judge default items
      const perJudgeDefaults = DEFAULT_CHECKLIST_ITEMS.filter((d) => d.perJudge);

      // Insert items for new judges
      const newItems: typeof existingItems = [];
      let inserted = 0;
      for (const [judgeId, judgeName] of currentJudges) {
        if (existingJudgeIds.has(judgeId)) continue;

        for (const def of perJudgeDefaults) {
          if (def.championshipOnly && show.showType !== 'championship') continue;
          const dueDate = def.relativeDueDays !== undefined
            ? calculateDueDate(show.startDate, def.relativeDueDays)
            : null;

          await ctx.db.insert(showChecklistItems).values({
            showId: input.showId,
            title: `${def.title} — ${judgeName}`,
            description: def.description ?? null,
            phase: def.phase,
            sortOrder: def.sortOrder * 100,
            dueDate,
            autoDetectKey: def.autoDetectKey ?? null,
            actionKey: def.actionKey ?? null,
            championshipOnly: def.championshipOnly ?? false,
            relativeDueDays: def.relativeDueDays ?? null,
            requiresDocument: def.requiresDocument ?? false,
            hasExpiry: def.hasExpiry ?? false,
            entityType: 'judge',
            entityId: judgeId,
            entityName: judgeName,
          });
          inserted++;
        }
      }

      // Mark removed judges as not_applicable
      let marked = 0;
      const removedJudgeIds = [...existingJudgeIds].filter(
        (id) => id && !currentJudges.has(id)
      );
      if (removedJudgeIds.length > 0) {
        await ctx.db
          .update(showChecklistItems)
          .set({
            status: 'not_applicable',
            notes: 'Judge removed from show',
            autoDetected: true,
          })
          .where(
            and(
              eq(showChecklistItems.showId, input.showId),
              eq(showChecklistItems.entityType, 'judge'),
              inArray(showChecklistItems.entityId, removedJudgeIds as string[])
            )
          );
        marked = removedJudgeIds.length;
      }

      // Auto-sync contract status for existing items
      const contracts = await ctx.db.query.judgeContracts.findMany({
        where: eq(judgeContracts.showId, input.showId),
        orderBy: desc(judgeContracts.createdAt),
      });
      const latestContracts = new Map<string, typeof contracts[number]>();
      for (const c of contracts) {
        if (!latestContracts.has(c.judgeId)) latestContracts.set(c.judgeId, c);
      }

      // Batch: collect item IDs per update type to avoid N+1 updates
      const completeIds: string[] = [];
      const declinedIds: string[] = [];
      let declineNote = '';

      for (const item of existingItems) {
        if (!item.entityId || item.status === 'complete' || item.status === 'not_applicable') continue;
        const contract = latestContracts.get(item.entityId);
        if (!contract) continue;

        if (item.actionKey === 'judge_acceptance' && (contract.stage === 'offer_accepted' || contract.stage === 'confirmed')) {
          completeIds.push(item.id);
        }
        if (item.actionKey === 'judge_confirmation' && contract.stage === 'confirmed') {
          completeIds.push(item.id);
        }
        if (contract.stage === 'declined') {
          declinedIds.push(item.id);
          declineNote = `Declined on ${new Date(contract.declinedAt!).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
        }
      }

      if (completeIds.length > 0) {
        await ctx.db.update(showChecklistItems).set({
          status: 'complete', completedAt: new Date(), autoDetected: true,
        }).where(inArray(showChecklistItems.id, completeIds));
      }
      if (declinedIds.length > 0) {
        await ctx.db.update(showChecklistItems).set({
          status: 'not_applicable', autoDetected: true, notes: declineNote,
        }).where(inArray(showChecklistItems.id, declinedIds));
      }

      return { inserted, marked, total: currentJudges.size };
    }),

  /** Send offers to all judges without active contracts */
  sendBulkJudgeOffers: secretaryProcedure
    .input(z.object({
      showId: z.string().uuid(),
      judgeIds: z.array(z.string().uuid()),
    }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        with: judgeOfferShowWith,
      });
      if (!show) throw new TRPCError({ code: 'NOT_FOUND' });

      const resend = new Resend(process.env.RESEND_API_KEY);
      const emailFrom = process.env.EMAIL_FROM ?? 'Remi <noreply@remishowmanager.co.uk>';
      const baseUrl = getBaseUrl();

      // Pre-fetch all data to avoid N+1 queries in the loop
      const allJudges = await ctx.db.query.judges.findMany({
        where: inArray(judges.id, input.judgeIds),
      });
      const judgeMap = new Map(allJudges.map((j) => [j.id, j]));

      const allContracts = await ctx.db.query.judgeContracts.findMany({
        where: and(
          eq(judgeContracts.showId, input.showId),
          inArray(judgeContracts.judgeId, input.judgeIds)
        ),
        orderBy: desc(judgeContracts.createdAt),
      });
      const latestContractByJudge = new Map<string, typeof allContracts[number]>();
      for (const c of allContracts) {
        if (!latestContractByJudge.has(c.judgeId)) latestContractByJudge.set(c.judgeId, c);
      }

      const allAssignments = await ctx.db.query.judgeAssignments.findMany({
        where: and(
          eq(judgeAssignments.showId, input.showId),
          inArray(judgeAssignments.judgeId, input.judgeIds)
        ),
        with: judgeClassificationWith,
      });
      const assignmentsByJudge = new Map<string, typeof allAssignments>();
      for (const a of allAssignments) {
        const list = assignmentsByJudge.get(a.judgeId) ?? [];
        list.push(a);
        assignmentsByJudge.set(a.judgeId, list);
      }

      let sent = 0;
      let skipped = 0;
      const errors: string[] = [];

      // Process in batches of 5 to respect Resend rate limits
      for (let i = 0; i < input.judgeIds.length; i++) {
        const judgeId = input.judgeIds[i]!;

        const judge = judgeMap.get(judgeId);
        if (!judge || !judge.contactEmail) {
          skipped++;
          continue;
        }

        // Skip if already has an active contract
        const existingContract = latestContractByJudge.get(judgeId);
        if (existingContract && existingContract.stage !== 'declined') {
          skipped++;
          continue;
        }

        const assignments = assignmentsByJudge.get(judgeId) ?? [];
        const { breedLine, classificationLine, terms } = judgeOfferDetails(show, assignments, judge);

        const tokenExpiresAt = new Date();
        tokenExpiresAt.setDate(tokenExpiresAt.getDate() + 30);

        try {
          const [contract] = await ctx.db.insert(judgeContracts).values({
            showId: input.showId,
            judgeId,
            judgeName: judge.name,
            judgeEmail: judge.contactEmail,
            stage: 'offer_sent',
            offerSentAt: new Date(),
            tokenExpiresAt,
            offerTerms: terms,
          }).returning();

          const { subject, html } = renderJudgeOfferEmail({
            kind: 'offer',
            show,
            contract: contract!,
            breedLine,
            classificationLine,
            acceptUrl: `${baseUrl}/api/judge-contract/${contract!.offerToken}`,
          });

          const offerResult = await resend.emails.send({
            from: emailFrom,
            to: judge.contactEmail,
            replyTo: replyToClub(show),
            subject,
            html,
          });
          if (offerResult.error) throw new Error(offerResult.error.message ?? 'Resend rejected the email');
          sent++;
        } catch (error) {
          console.error(`[bulk-offer] Failed for ${judge.name}:`, error);
          errors.push(judge.name);
        }

        // Rate limit: pause every 5 emails
        if ((i + 1) % 5 === 0 && i < input.judgeIds.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 1100));
        }
      }

      return { sent, skipped, errors };
    }),

  /** Send confirmation letters to all accepted judges in bulk */
  bulkSendJudgeConfirmations: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Find all accepted (not yet confirmed) contracts
      const acceptedContracts = await ctx.db.query.judgeContracts.findMany({
        where: and(
          eq(judgeContracts.showId, input.showId),
          eq(judgeContracts.stage, 'offer_accepted')
        ),
        with: {
          show: { with: { venue: true, organisation: true, breed: true, ...showCoatsWith } },
          judge: true,
        },
      });

      const resend = new Resend(process.env.RESEND_API_KEY);
      const emailFrom = process.env.EMAIL_FROM ?? 'Remi <noreply@remishowmanager.co.uk>';

      // Pre-fetch all assignments to avoid N+1 queries
      const judgeIds = acceptedContracts.map((c) => c.judgeId);
      const allAssignments = judgeIds.length > 0
        ? await ctx.db.query.judgeAssignments.findMany({
            where: and(
              eq(judgeAssignments.showId, input.showId),
              inArray(judgeAssignments.judgeId, judgeIds)
            ),
            with: { ...judgeClassificationWith, ring: true },
          })
        : [];
      const assignmentsByJudge = new Map<string, typeof allAssignments>();
      for (const a of allAssignments) {
        const list = assignmentsByJudge.get(a.judgeId) ?? [];
        list.push(a);
        assignmentsByJudge.set(a.judgeId, list);
      }

      let sent = 0;
      const errors: string[] = [];

      for (let i = 0; i < acceptedContracts.length; i++) {
        const contract = acceptedContracts[i]!;
        try {
          const assignments = assignmentsByJudge.get(contract.judgeId) ?? [];

          // The same Breed / Classification lines as the single confirmation and
          // the offer (buildJudgeBreedAndClassification). This used to list the
          // rows' breeds, or "All breeds" — a single-breed show's judge, and
          // every Junior Handling judge, read "All breeds".
          const show = contract.show;
          const { breedLine, classificationLine } = buildJudgeBreedAndClassification(
            assignments,
            show.breed ? [show.breed.name] : [],
            show,
          );
          const ringsText = assignments.filter((a) => a.ring).map((a) => `Ring ${a.ring!.number}`).join(', ') || 'TBC';
          const orgName = show.organisation?.name ?? 'the Show Society';
          const showDate = new Date(show.startDate).toLocaleDateString('en-GB', {
            weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
          });
          const venue = show.venue
            ? `${show.venue.name}${show.venue.address ? `, ${show.venue.address}` : ''}${show.venue.postcode ? `, ${show.venue.postcode}` : ''}`
            : 'Venue TBC';

          // Update contract
          await ctx.db.update(judgeContracts).set({
            stage: 'confirmed', confirmedAt: new Date(),
          }).where(eq(judgeContracts.id, contract.id));

          // Auto-complete checklist items
          await ctx.db.update(showChecklistItems).set({
            status: 'complete', completedAt: new Date(), autoDetected: true,
          }).where(
            and(
              eq(showChecklistItems.showId, contract.showId),
              eq(showChecklistItems.entityType, 'judge'),
              eq(showChecklistItems.entityId, contract.judgeId),
              eq(showChecklistItems.actionKey, 'judge_confirmation')
            )
          );

          const confirmResult = await resend.emails.send({
            from: emailFrom,
            to: contract.judgeEmail,
            replyTo: replyToClub(show),
            subject: `Appointment Confirmed — ${show.name}`,
            html: `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:${BRAND.paper};font-family:'Hanken Grotesk',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="max-width:600px;margin:0 auto;padding:24px 16px;">
  <div style="text-align:center;padding:24px 0;"><h1 style="margin:0;font-family:'Hanken Grotesk',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:26px;font-weight:800;color:${BRAND.green};letter-spacing:-0.015em;">Remi<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${BRAND.fresh};margin-left:3px;"></span></h1></div>
  <div style="background:#fff;border:1px solid ${BRAND.line};border-radius:14px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.1);">
    <div style="background:${BRAND.deep};padding:24px;text-align:center;">
      <div style="font-size:32px;margin-bottom:8px;">&#10003;</div>
      <h2 style="margin:0;color:${BRAND.cream};font-size:22px;font-weight:700;">Appointment Confirmed</h2>
    </div>
    <div style="padding:24px;">
      <p style="font-size:15px;color:${BRAND.ink};line-height:1.6;">Dear ${contract.judgeName},</p>
      <p style="font-size:15px;color:${BRAND.ink};line-height:1.6;">Thank you for accepting our invitation. This confirms your appointment to judge at our show.</p>
      <table style="width:100%;margin:20px 0;border-collapse:collapse;">
        <tr><td style="padding:10px 12px;border-bottom:1px solid ${BRAND.line};font-weight:600;color:${BRAND.ink};width:120px;">Show</td><td style="padding:10px 12px;border-bottom:1px solid ${BRAND.line};">${show.name}</td></tr>
        <tr><td style="padding:10px 12px;border-bottom:1px solid ${BRAND.line};font-weight:600;color:${BRAND.ink};">Date</td><td style="padding:10px 12px;border-bottom:1px solid ${BRAND.line};">${showDate}</td></tr>
        <tr><td style="padding:10px 12px;border-bottom:1px solid ${BRAND.line};font-weight:600;color:${BRAND.ink};">Venue</td><td style="padding:10px 12px;border-bottom:1px solid ${BRAND.line};">${venue}</td></tr>
        <tr><td style="padding:10px 12px;border-bottom:1px solid ${BRAND.line};font-weight:600;color:${BRAND.ink};">Breed</td><td style="padding:10px 12px;border-bottom:1px solid ${BRAND.line};">${breedLine}</td></tr>
        <tr><td style="padding:10px 12px;border-bottom:1px solid ${BRAND.line};font-weight:600;color:${BRAND.ink};">Classification</td><td style="padding:10px 12px;border-bottom:1px solid ${BRAND.line};">${classificationLine}</td></tr>
        <tr><td style="padding:10px 12px;border-bottom:1px solid ${BRAND.line};font-weight:600;color:${BRAND.ink};">Ring(s)</td><td style="padding:10px 12px;border-bottom:1px solid ${BRAND.line};">${ringsText}</td></tr>
      </table>
      <p style="font-size:15px;color:${BRAND.ink};line-height:1.6;">Further details regarding entry numbers will be sent closer to the show date. We look forward to welcoming you.</p>
      <p style="font-size:15px;color:${BRAND.ink};line-height:1.6;margin-top:24px;">Yours sincerely,<br><strong>${orgName}</strong></p>
    </div>
  </div>
</div></body></html>`,
          });
          if (confirmResult.error) throw new Error(confirmResult.error.message ?? 'Resend rejected the email');
          sent++;
        } catch (error) {
          console.error(`[bulk-confirm] Failed for ${contract.judgeName}:`, error);
          errors.push(contract.judgeName);
        }

        // Rate limit
        if ((i + 1) % 5 === 0 && i < acceptedContracts.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 1100));
        }
      }

      return { sent, errors, total: acceptedContracts.length };
    }),

  /** Email entry counts to a judge and auto-complete the checklist item */
  sendJudgeEntryNumbers: secretaryProcedure
    .input(z.object({
      showId: z.string().uuid(),
      judgeId: z.string().uuid(),
    }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        with: { venue: true, organisation: true, breed: true },
      });
      if (!show) throw new TRPCError({ code: 'NOT_FOUND' });

      const judge = await ctx.db.query.judges.findFirst({
        where: eq(judges.id, input.judgeId),
      });
      if (!judge || !judge.contactEmail) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Judge has no contact email' });
      }

      // The judge's appointment rows, every row on the show and every class:
      // the classes are the ones judgeForClass gives this judge — never
      // "classes carrying a breed their rows name", which found NO classes on
      // a single-breed show (its rows and Dog/Bitch classes name no breed)
      // and gave a Junior Handling judge whose row names the breed the
      // breed's classes.
      const [assignments, showRows, showClassRows] = await Promise.all([
        ctx.db.query.judgeAssignments.findMany({
          where: and(
            eq(judgeAssignments.showId, input.showId),
            eq(judgeAssignments.judgeId, input.judgeId)
          ),
          with: { ...judgeClassificationWith, ring: true },
        }),
        ctx.db.query.judgeAssignments.findMany({
          where: eq(judgeAssignments.showId, input.showId),
          with: { judge: { columns: { id: true, name: true } } },
        }),
        ctx.db.query.showClasses.findMany({
          where: eq(showClasses.showId, input.showId),
          with: { breed: true, classDefinition: true },
          orderBy: [asc(showClasses.sortOrder)],
        }),
      ]);
      const whoJudges = judgeForClass(show, showRows);
      const classes = showClassRows.filter((sc) => whoJudges(sc)?.id === input.judgeId);

      const classEntries: { className: string; breedName: string | null; entryCount: number }[] = [];
      if (classes.length > 0) {
        // Single GROUP BY query for all class entry counts (instead of N+1)
        const classIds = classes.map((c) => c.id);
        const entryCounts = await ctx.db
          .select({
            showClassId: entryClasses.showClassId,
            count: sql<number>`count(*)`,
          })
          .from(entryClasses)
          .innerJoin(entries, eq(entryClasses.entryId, entries.id))
          .where(
            and(
              inArray(entryClasses.showClassId, classIds),
              eq(entries.status, 'confirmed')
            )
          )
          .groupBy(entryClasses.showClassId);
        const countMap = new Map(entryCounts.map((r) => [r.showClassId, Number(r.count)]));

        for (const cls of classes) {
          classEntries.push({
            className: cls.classDefinition?.name ?? `Class ${cls.id.slice(0, 8)}`,
            breedName: cls.breed?.name ?? null,
            entryCount: countMap.get(cls.id) ?? 0,
          });
        }
      }

      const orgName = show.organisation?.name ?? 'the Show Society';
      const showDate = new Date(show.startDate).toLocaleDateString('en-GB', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
      });

      // What they judge, in the offer's words (buildJudgeBreedAndClassification).
      const judging = buildJudgeBreedAndClassification(assignments, show.breed ? [show.breed.name] : [], { name: show.name, showClasses: showClassRows });
      const judgesTheBreed = assignments.some((a) => isBreedRow(a) || isRefereeRow(a));
      const breedsText = judgesTheBreed ? judging.breedLine : judging.classificationLine;
      const totalEntries = classEntries.reduce((sum, c) => sum + c.entryCount, 0);

      const classRows = classEntries.length > 0
        ? classEntries.map((c) =>
            `<tr><td style="padding:8px 12px;border-bottom:1px solid ${BRAND.line};font-size:14px;">${c.breedName ? `${c.breedName} — ` : ''}${c.className}</td><td style="padding:8px 12px;border-bottom:1px solid ${BRAND.line};text-align:center;font-weight:600;">${c.entryCount}</td></tr>`
          ).join('')
        : '<tr><td colspan="2" style="padding:12px;text-align:center;color:${BRAND.ink2};">No class data available yet</td></tr>';

      const resend = new Resend(process.env.RESEND_API_KEY);
      const emailFrom = process.env.EMAIL_FROM ?? 'Remi <noreply@remishowmanager.co.uk>';

      const entryNumbersResult = await resend.emails.send({
        from: emailFrom,
        to: judge.contactEmail,
        replyTo: replyToClub(show),
        subject: `Entry Numbers — ${show.name}`,
        html: `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:${BRAND.paper};font-family:'Hanken Grotesk',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="max-width:600px;margin:0 auto;padding:24px 16px;">
  <div style="text-align:center;padding:24px 0;"><h1 style="margin:0;font-family:'Hanken Grotesk',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:26px;font-weight:800;color:${BRAND.green};letter-spacing:-0.015em;">Remi<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${BRAND.fresh};margin-left:3px;"></span></h1></div>
  <div style="background:#fff;border:1px solid ${BRAND.line};border-radius:14px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.1);">
    <div style="background:${BRAND.deep};padding:24px;text-align:center;">
      <h2 style="margin:0;color:${BRAND.cream};font-size:22px;font-weight:700;">Entry Numbers</h2>
      <p style="margin:8px 0 0;color:rgba(243,236,220,0.78);font-size:14px;">${show.name} — ${showDate}</p>
    </div>
    <div style="padding:24px;">
      <p style="font-size:15px;color:${BRAND.ink};line-height:1.6;">Dear ${judge.name},</p>
      <p style="font-size:15px;color:${BRAND.ink};line-height:1.6;">Please find below the entry numbers for your judging appointment. You will be judging <strong>${breedsText}</strong> with a total of <strong>${totalEntries}</strong> entries.</p>
      <table style="width:100%;margin:20px 0;border-collapse:collapse;">
        <tr><th style="padding:10px 12px;border-bottom:2px solid ${BRAND.green};text-align:left;font-size:14px;color:${BRAND.ink};">Class</th><th style="padding:10px 12px;border-bottom:2px solid ${BRAND.green};text-align:center;font-size:14px;color:${BRAND.ink};">Entries</th></tr>
        ${classRows}
        <tr><td style="padding:10px 12px;font-weight:700;">Total</td><td style="padding:10px 12px;text-align:center;font-weight:700;">${totalEntries}</td></tr>
      </table>
      <p style="font-size:15px;color:${BRAND.ink};line-height:1.6;">We look forward to welcoming you on the day.</p>
      <p style="font-size:15px;color:${BRAND.ink};line-height:1.6;margin-top:24px;">Yours sincerely,<br><strong>${orgName}</strong></p>
    </div>
  </div>
</div></body></html>`,
      });

      if (entryNumbersResult.error) {
        console.error('[email] Resend rejected entry-numbers email:', entryNumbersResult.error);
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: `The email could not be delivered (${entryNumbersResult.error.message ?? 'provider error'}). Check the judge's email address and try again.`,
        });
      }

      // Auto-complete checklist item
      await ctx.db.update(showChecklistItems).set({
        status: 'complete', completedAt: new Date(), autoDetected: true,
      }).where(
        and(
          eq(showChecklistItems.showId, input.showId),
          eq(showChecklistItems.entityType, 'judge'),
          eq(showChecklistItems.entityId, input.judgeId),
          eq(showChecklistItems.actionKey, 'judge_entry_numbers')
        )
      );

      return { sent: true, totalEntries };
    }),

  /** Send a thank-you letter to a judge */
  sendJudgeThankYou: secretaryProcedure
    .input(z.object({
      showId: z.string().uuid(),
      judgeId: z.string().uuid(),
      message: z.string().max(2000).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        with: { organisation: true },
      });
      if (!show) throw new TRPCError({ code: 'NOT_FOUND' });

      const judge = await ctx.db.query.judges.findFirst({
        where: eq(judges.id, input.judgeId),
      });
      if (!judge || !judge.contactEmail) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Judge has no contact email' });
      }

      // Get contract for expense info
      const contract = await ctx.db.query.judgeContracts.findFirst({
        where: and(
          eq(judgeContracts.showId, input.showId),
          eq(judgeContracts.judgeId, input.judgeId)
        ),
        orderBy: desc(judgeContracts.createdAt),
      });

      const orgName = show.organisation?.name ?? 'the Show Society';
      const customMessage = input.message || 'Thank you for your time and expertise. Your contribution to the show was greatly appreciated by exhibitors and the committee alike.';

      const totalExpenses = (contract?.hotelCost ?? 0) + (contract?.travelCost ?? 0) + (contract?.otherExpenses ?? 0);
      const expenseSection = totalExpenses > 0 ? `
        <p style="font-size:14px;color:${BRAND.ink2};line-height:1.6;padding:12px;background:${BRAND.paper};border-radius:8px;margin-top:16px;">
          <strong>Expenses Summary:</strong><br>
          ${contract?.hotelCost ? `Hotel: £${penceToPoundsString(contract.hotelCost)}<br>` : ''}
          ${contract?.travelCost ? `Travel: £${penceToPoundsString(contract.travelCost)}<br>` : ''}
          ${contract?.otherExpenses ? `Other: £${penceToPoundsString(contract.otherExpenses)}<br>` : ''}
          <strong>Total: £${penceToPoundsString(totalExpenses)}</strong>
        </p>` : '';

      const resend = new Resend(process.env.RESEND_API_KEY);
      const emailFrom = process.env.EMAIL_FROM ?? 'Remi <noreply@remishowmanager.co.uk>';

      const thankYouResult = await resend.emails.send({
        from: emailFrom,
        to: judge.contactEmail,
        replyTo: replyToClub(show),
        subject: `Thank You — ${show.name}`,
        html: `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:${BRAND.paper};font-family:'Hanken Grotesk',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="max-width:600px;margin:0 auto;padding:24px 16px;">
  <div style="text-align:center;padding:24px 0;"><h1 style="margin:0;font-family:'Hanken Grotesk',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:26px;font-weight:800;color:${BRAND.green};letter-spacing:-0.015em;">Remi<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${BRAND.fresh};margin-left:3px;"></span></h1></div>
  <div style="background:#fff;border:1px solid ${BRAND.line};border-radius:14px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.1);">
    <div style="background:${BRAND.deep};padding:24px;text-align:center;">
      <h2 style="margin:0;color:${BRAND.cream};font-size:22px;font-weight:700;">Thank You</h2>
      <p style="margin:8px 0 0;color:rgba(243,236,220,0.78);font-size:14px;">${show.name}</p>
    </div>
    <div style="padding:24px;">
      <p style="font-size:15px;color:${BRAND.ink};line-height:1.6;">Dear ${judge.name},</p>
      <p style="font-size:15px;color:${BRAND.ink};line-height:1.6;">${customMessage}</p>
      ${expenseSection}
      <p style="font-size:15px;color:${BRAND.ink};line-height:1.6;margin-top:24px;">With kind regards,<br><strong>${orgName}</strong></p>
    </div>
  </div>
</div></body></html>`,
      });

      if (thankYouResult.error) {
        console.error('[email] Resend rejected thank-you email:', thankYouResult.error);
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: `The email could not be delivered (${thankYouResult.error.message ?? 'provider error'}). Check the judge's email address and try again.`,
        });
      }

      // Auto-complete checklist item
      await ctx.db.update(showChecklistItems).set({
        status: 'complete', completedAt: new Date(), autoDetected: true,
      }).where(
        and(
          eq(showChecklistItems.showId, input.showId),
          eq(showChecklistItems.entityType, 'judge'),
          eq(showChecklistItems.entityId, input.judgeId),
          eq(showChecklistItems.actionKey, 'judge_thankyou')
        )
      );

      return { sent: true };
    }),

  // ── Sundry Items CRUD ────────────────────────────────────
  // Kennel Groups are regional-show extras only — every write of a
  // kind below goes through assertSundryKindsAllowed (rule owner:
  // sundryKindAllowedOnShow in lib/sundry-kind.ts).

  getSundryItems: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      return ctx.db.query.sundryItems.findMany({
        where: eq(sundryItems.showId, input.showId),
        orderBy: [asc(sundryItems.sortOrder), asc(sundryItems.createdAt)],
      });
    }),

  createSundryItem: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        name: z.string().min(1).max(100),
        // What this extra IS - required, never guessed from the name later.
        kind: z.enum(SUNDRY_KINDS),
        description: z.string().max(500).optional(),
        priceInPence: z.number().int().min(0),
        maxPerOrder: z.number().int().min(1).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      await assertSundryKindsAllowed(ctx.db, input.showId, [input.kind]);

      // Get next sort order
      const existing = await ctx.db.query.sundryItems.findMany({
        where: eq(sundryItems.showId, input.showId),
      });
      const nextSort = existing.length > 0
        ? Math.max(...existing.map((i) => i.sortOrder)) + 1
        : 0;

      const [item] = await ctx.db
        .insert(sundryItems)
        .values({
          showId: input.showId,
          name: input.name,
          kind: input.kind,
          description: input.description ?? null,
          priceInPence: input.priceInPence,
          maxPerOrder: input.maxPerOrder ?? null,
          sortOrder: nextSort,
        })
        .returning();

      return item!;
    }),

  updateSundryItem: secretaryProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        showId: z.string().uuid(),
        name: z.string().min(1).max(100).optional(),
        kind: z.enum(SUNDRY_KINDS).optional(),
        description: z.string().max(500).nullable().optional(),
        priceInPence: z.number().int().min(0).optional(),
        maxPerOrder: z.number().int().min(1).nullable().optional(),
        enabled: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const { id, showId, ...updates } = input;
      if (updates.kind) {
        await assertSundryKindsAllowed(ctx.db, showId, [updates.kind]);
        // A group's details live beside its order lines, so an item that has
        // been bought can't switch into or out of being a group.
        const current = await ctx.db.query.sundryItems.findFirst({
          where: and(eq(sundryItems.id, id), eq(sundryItems.showId, showId)),
          columns: { kind: true },
        });
        if (current && isGroupKind(current.kind) !== isGroupKind(updates.kind)) {
          const [bought] = await ctx.db
            .select({ count: sql<number>`count(*)` })
            .from(orderSundryItems)
            .where(eq(orderSundryItems.sundryItemId, id));
          if (Number(bought?.count ?? 0) > 0) {
            throw new TRPCError({
              code: 'BAD_REQUEST',
              message:
                "This item has already been bought, so it can't be changed to or from a Kennel Group. Add a new item instead.",
            });
          }
        }
      }
      const [updated] = await ctx.db
        .update(sundryItems)
        .set(updates)
        .where(and(eq(sundryItems.id, id), eq(sundryItems.showId, showId)))
        .returning();

      if (!updated) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Sundry item not found' });
      }

      return updated;
    }),

  deleteSundryItem: secretaryProcedure
    .input(z.object({ id: z.string().uuid(), showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Check if any orders reference this item
      const references = await ctx.db
        .select({ count: sql<number>`count(*)` })
        .from(orderSundryItems)
        .where(eq(orderSundryItems.sundryItemId, input.id));

      const refCount = Number(references[0]?.count ?? 0);

      // A Kennel Group waiting on an add-extras payment holds the
      // item without a line yet - hide it too, never break that payment.
      if (refCount > 0 || (await groupBookingsReferenceItem(ctx.db, input.id))) {
        // Soft delete: disable instead
        await ctx.db
          .update(sundryItems)
          .set({ enabled: false })
          .where(and(eq(sundryItems.id, input.id), eq(sundryItems.showId, input.showId)));
        return { softDeleted: true };
      }

      // Hard delete
      await ctx.db
        .delete(sundryItems)
        .where(and(eq(sundryItems.id, input.id), eq(sundryItems.showId, input.showId)));
      return { softDeleted: false };
    }),

  bulkCreateSundryItems: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        items: z.array(
          z.object({
            name: z.string().min(1),
            kind: z.enum(SUNDRY_KINDS),
            description: z.string().optional(),
            priceInPence: z.number().int().min(0),
            maxPerOrder: z.number().int().min(1).optional(),
          })
        ),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      await assertSundryKindsAllowed(ctx.db, input.showId, input.items.map((i) => i.kind));

      // Get next sort order
      const existing = await ctx.db.query.sundryItems.findMany({
        where: eq(sundryItems.showId, input.showId),
      });
      const startSort = existing.length > 0
        ? Math.max(...existing.map((i) => i.sortOrder)) + 1
        : 0;

      const values = input.items.map((item, idx) => ({
        showId: input.showId,
        name: item.name,
        kind: item.kind,
        description: item.description ?? null,
        priceInPence: item.priceInPence,
        maxPerOrder: item.maxPerOrder ?? null,
        sortOrder: startSort + idx,
      }));

      const created = await ctx.db
        .insert(sundryItems)
        .values(values)
        .returning();

      return { created: created.length };
    }),

  getSundryItemReport: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const report = await ctx.db
        .select({
          sundryItemId: orderSundryItems.sundryItemId,
          name: sundryItems.name,
          quantitySold: sql<number>`coalesce(sum(${orderSundryItems.quantity}), 0)`,
          totalRevenue: sql<number>`coalesce(sum(${orderSundryItems.quantity} * ${orderSundryItems.unitPrice}), 0)`,
        })
        .from(orderSundryItems)
        .innerJoin(sundryItems, eq(orderSundryItems.sundryItemId, sundryItems.id))
        .innerJoin(orders, eq(orderSundryItems.orderId, orders.id))
        .where(
          and(
            eq(sundryItems.showId, input.showId),
            eq(orders.status, 'paid')
          )
        )
        .groupBy(orderSundryItems.sundryItemId, sundryItems.name);

      return report.map((r) => ({
        ...r,
        quantitySold: Number(r.quantitySold),
        totalRevenue: Number(r.totalRevenue),
      }));
    }),

  getShowEntryStats: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, {
        callerIsAdmin: ctx.callerIsAdmin,
      });
      const [metrics, exhibitorResult, latestEntry] = await Promise.all([
        computeShowMetrics(ctx.db, input.showId),
        // Unique exhibitors across alive, not-cancelled entries
        ctx.db
          .select({
            count: sql<number>`count(distinct ${entries.exhibitorId})`,
          })
          .from(entries)
          .where(
            and(
              eq(entries.showId, input.showId),
              isNull(entries.deletedAt),
              inArray(entries.status, ['pending', 'confirmed'])
            )
          ),
        ctx.db
          .select({ createdAt: entries.createdAt })
          .from(entries)
          .where(and(eq(entries.showId, input.showId), isNull(entries.deletedAt)))
          .orderBy(desc(entries.createdAt))
          .limit(1),
      ]);

      return {
        // Entry counts — live (not soft-deleted) entries, bucketed by order state
        totalEntries:
          metrics.confirmedEntryCount +
          metrics.pendingEntryCount +
          metrics.withdrawnEntryCount,
        confirmed: metrics.confirmedEntryCount,
        pending: metrics.pendingEntryCount,
        withdrawn: metrics.withdrawnEntryCount,
        cancelled: metrics.cancelledEntryCount,
        // Legacy shape — we don't separately track transferred here
        transferred: 0,
        // Revenue here is the show's total earnings across both channels
        // (Stripe + offline), net of refunds — this feeds general "how much
        // has this show made" displays (dashboard cards, lifecycle banner),
        // not a "what's due from Remi" figure. See getShowStats for the
        // strict clubReceivablePence/offlineCollectedPence split.
        totalRevenue: metrics.totalClubRevenuePence,
        paidOrders: metrics.paidOrderCount,
        uniqueExhibitors: Number(exhibitorResult[0]?.count ?? 0),
        lastEntryAt: latestEntry[0]?.createdAt ?? null,

        // ── "Dogs entered" canonical breakdown (financial-clarity redesign) ──
        // Shared with getShowStats via shapeDogsEnteredFields — both derive
        // from the same computeShowMetrics() call AND the same field-shaping
        // function, so the dashboard, banner, and entries page can never
        // disagree with the Financial page, and the two field lists can't
        // fork apart from each other over time.
        ...shapeDogsEnteredFields(metrics),
      };
    }),

  // ── Schedule Data ──────────────────────────────────

  getScheduleData: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      // Fetch show data and verify access in one flow — verifyShowAccess
      // already fetches the show row, so we use it for auth then fetch
      // scheduleData in a single additional query (2 queries total, not 3)
      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        columns: { id: true, organisationId: true, scheduleData: true },
      });
      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }
      const membership = await ctx.db.query.memberships.findFirst({
        where: and(
          eq(memberships.userId, ctx.session.user.id),
          eq(memberships.organisationId, show.organisationId),
          eq(memberships.status, 'active')
        ),
      });
      if (!membership && !ctx.callerIsAdmin) {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'You do not have access to this show' });
      }
      return show.scheduleData ?? null;
    }),

  /** Get schedule data from the most recent other show in the same org (for smart defaults) */
  getPreviousScheduleData: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const currentShow = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        columns: { id: true, organisationId: true, showType: true, showRuleset: true },
      });
      if (!currentShow) return null;

      // Verify the caller is an active member of THIS show's org before we use
      // its organisationId to read a sibling show's schedule data — otherwise any
      // secretary could pass another club's showId and read its guarantors (home
      // addresses), prize money, sponsors and officers. Mirrors getScheduleData.
      const membership = await ctx.db.query.memberships.findFirst({
        where: and(
          eq(memberships.userId, ctx.session.user.id),
          eq(memberships.organisationId, currentShow.organisationId),
          eq(memberships.status, 'active')
        ),
      });
      if (!membership && !ctx.callerIsAdmin) {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'You do not have access to this show' });
      }

      // The club's other shows with a schedule, newest first. Everything starts
      // from the latest; the awards wording and the list of awards from the
      // last show of the same type (lib/schedule-defaults.ts owns the rule).
      const others = await ctx.db.query.shows.findMany({
        where: and(
          eq(shows.organisationId, currentShow.organisationId),
          sql`${shows.id} != ${input.showId}`,
          sql`${shows.scheduleData} is not null`,
        ),
        columns: {
          id: true,
          showType: true,
          showRuleset: true,
          scheduleData: true,
          showOpenTime: true,
          startTime: true,
          onCallVet: true,
        },
        orderBy: [desc(shows.createdAt)],
      });

      const sources = pickScheduleSources(currentShow, others);
      const previous = sources?.latest;
      if (!sources || !previous?.scheduleData) return null;

      return {
        scheduleData: previousScheduleDefaults(previous.scheduleData, sources.sameType?.scheduleData ?? null),
        showOpenTime: previous.showOpenTime,
        startTime: previous.startTime,
        onCallVet: previous.onCallVet,
        // the Awards section came from an earlier show of the same type
        awardsFromAnotherShow: !!sources.sameType && sources.sameType.id !== previous.id,
      };
    }),

  updateScheduleData: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        // Show-level timing fields (saved directly to shows table, not JSONB)
        showOpenTime: z.string().optional(),
        judgingStartTime: z.string().optional(),
        onCallVet: z.string().optional(),
        scheduleData: z.object({
          country: z.enum(['england', 'wales', 'scotland', 'northern_ireland']).optional(),
          publicAdmission: z.boolean().optional(),
          wetWeatherAccommodation: z.boolean().optional(),
          isBenched: z.boolean().optional(),
          benchingRemovalTime: z.string().optional(),
          acceptsNfc: z.boolean().optional(),
          judgedOnGroupSystem: z.boolean().optional(),
          latestArrivalTime: z.string().optional(),
          showManager: z.string().optional(),
          reserveShowManager: z.string().optional(),
          guarantors: z.array(z.object({
            name: z.string(),
            address: z.string().optional(),
          })).optional(),
          officers: z.array(z.object({
            name: z.string(),
            position: z.string(),
          })).optional(),
          awardsDescription: z.string().optional(),
          prizeMoney: z.string().optional(),
          sponsorships: z.array(z.object({
            sponsorName: z.string(),
            description: z.string(),
          })).optional(),
          awardSponsors: z.array(z.object({
            award: z.string(),
            sponsorName: z.string(),
            sponsorAffix: z.string().optional(),
            trophyName: z.string().optional(),
          })).optional(),
          bestAwards: z.array(z.string()).optional(),
          customStatements: z.array(z.string()).optional(),
          what3words: z.string().optional(),
          directions: z.string().optional(),
          catering: z.string().optional(),
          futureShowDates: z.string().optional(),
          additionalNotes: z.string().optional(),
          welcomeNote: z.string().optional(),
          outsideAttraction: z.boolean().optional(),
          hasBestVeteranInShow: z.boolean().optional(),
          bestVeteranInShowEligibility: z.string().optional(),
        }),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Time ordering must be sane so the schedule doesn't print nonsense
      // like "Judging starts 08:30, Show opens 09:00". Strings are "HH:MM"
      // so lexical comparison works.
      const showOpen = input.showOpenTime?.trim() || null;
      const judgingStart = input.judgingStartTime?.trim() || null;
      const latestArrival = input.scheduleData.latestArrivalTime?.trim() || null;

      if (showOpen && judgingStart && judgingStart <= showOpen) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `Judging start (${judgingStart}) must be after the show opens (${showOpen}).`,
        });
      }
      if (latestArrival && showOpen && latestArrival < showOpen) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `Latest arrival (${latestArrival}) can't be before the show opens (${showOpen}).`,
        });
      }
      // Latest arrival after judging starts is allowed: the schedule page warns
      // (arrivalAfterJudging, lib/show-times.ts) and the secretary decides (Mandy 8690).

      // Merge (rather than replace) scheduleData against the current
      // DB value. The mutation is called from several places (schedule
      // form autosave, sponsors page, catalogue-settings page), all
      // of which build their payload by spreading the client-side
      // React Query cache — a cache that can go stale. Merging
      // against the authoritative DB state makes partial payloads
      // safe: a stale client missing a field no longer drags that
      // field out when it saves. Clearing a field via this mutation
      // still works — send the field explicitly as empty string or
      // null — but omission means "leave alone", not "erase".
      const currentShow = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        columns: { scheduleData: true, organisationId: true },
      });
      const existingScheduleData = (currentShow?.scheduleData ?? {}) as Record<string, unknown>;
      // Trim + dedupe officers so a trailing-space typo can't render
      // the same person twice on the schedule (Amanda 2026-05-19).
      const normalisedInput = input.scheduleData.officers
        ? { ...input.scheduleData, officers: normaliseOfficers(input.scheduleData.officers) }
        : input.scheduleData;
      const mergedScheduleData = { ...existingScheduleData, ...normalisedInput };

      const showUpdates: Record<string, unknown> = { scheduleData: mergedScheduleData };
      if (input.showOpenTime !== undefined) showUpdates.showOpenTime = input.showOpenTime || null;
      if (input.judgingStartTime !== undefined) showUpdates.startTime = input.judgingStartTime || null;
      if (input.onCallVet !== undefined) showUpdates.onCallVet = input.onCallVet || null;

      await ctx.db
        .update(shows)
        .set(showUpdates)
        .where(eq(shows.id, input.showId));

      // Sync new officers into organisation_people so they're available for future shows.
      //
      // Important: the form auto-saves on every keystroke, so a partially
      // typed name like "Phili" would otherwise be inserted as its own
      // roster row each tick. Only sync an officer when BOTH the name and
      // the position are filled in — position is a single-click dropdown,
      // so its presence is the strongest signal that the user has
      // committed to this officer rather than still typing.
      //
      // Also require a space in the name (i.e. first + surname) as a
      // second guard against incidental single-letter or partial entries.
      const scheduleOfficers = input.scheduleData.officers;
      if (scheduleOfficers && scheduleOfficers.length > 0 && currentShow) {
        {
          const existingPeople = await ctx.db.query.organisationPeople.findMany({
            where: eq(organisationPeople.organisationId, currentShow.organisationId),
            columns: { name: true },
          });
          const existingNames = new Set(
            existingPeople.map((p) => p.name.toLowerCase().trim())
          );

          // Build guarantor lookup from schedule data
          const guarantorNames = new Set(
            (input.scheduleData.guarantors ?? []).map((g) => g.name.toLowerCase().trim())
          );
          const guarantorAddresses = new Map(
            (input.scheduleData.guarantors ?? []).map((g) => [g.name.toLowerCase().trim(), g.address])
          );

          const newPeople = scheduleOfficers
            .filter((o) => {
              const name = o.name.trim();
              const position = (o.position ?? '').trim();
              if (!name || !position) return false;
              if (!name.includes(' ')) return false;
              if (existingNames.has(name.toLowerCase())) return false;
              return true;
            })
            .map((o) => ({
              organisationId: currentShow.organisationId,
              name: o.name.trim(),
              position: o.position || null,
              isGuarantor: guarantorNames.has(o.name.toLowerCase().trim()),
              address: guarantorAddresses.get(o.name.toLowerCase().trim()) ?? null,
            }));

          if (newPeople.length > 0) {
            await ctx.db.insert(organisationPeople).values(newPeople);
          }
        }
      }

      scheduleCatalogueRefresh(ctx.db, input.showId, 'schedule-data-update'); // schedule/timing/vet fields print on a closed show's catalogue cover
      return { success: true };
    }),

  // ── Sponsor management ──────────────────────────────────

  listSponsors: secretaryProcedure
    .input(z.object({ organisationId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      if (!ctx.callerIsAdmin)
        await verifyOrgAccess(ctx.db, ctx.session.user.id, input.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      return ctx.db.query.sponsors.findMany({
        where: and(
          eq(sponsors.organisationId, input.organisationId),
          isNull(sponsors.deletedAt)
        ),
        orderBy: [asc(sponsors.name)],
      });
    }),

  createSponsor: secretaryProcedure
    .input(
      z.object({
        organisationId: z.string().uuid(),
        name: z.string().min(1).max(255),
        contactName: z.string().max(255).optional(),
        contactEmail: z.string().email().optional(),
        website: z.string().url().optional(),
        logoStorageKey: z.string().optional(),
        logoUrl: z.string().url().optional(),
        category: z.enum([
          'pet_food', 'insurance', 'automotive', 'grooming', 'health_testing',
          'pet_products', 'local_business', 'breed_club', 'individual', 'other',
        ]).optional(),
        notes: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!ctx.callerIsAdmin)
        await verifyOrgAccess(ctx.db, ctx.session.user.id, input.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      const [created] = await ctx.db
        .insert(sponsors)
        .values(input)
        .returning();
      return created!;
    }),

  updateSponsor: secretaryProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        name: z.string().min(1).max(255).optional(),
        contactName: z.string().max(255).nullable().optional(),
        contactEmail: z.string().email().nullable().optional(),
        website: z.string().url().nullable().optional(),
        logoStorageKey: z.string().nullable().optional(),
        logoUrl: z.string().url().nullable().optional(),
        category: z.enum([
          'pet_food', 'insurance', 'automotive', 'grooming', 'health_testing',
          'pet_products', 'local_business', 'breed_club', 'individual', 'other',
        ]).nullable().optional(),
        notes: z.string().nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...data } = input;
      const existing = await ctx.db.query.sponsors.findFirst({
        where: eq(sponsors.id, id),
        columns: { organisationId: true },
      });
      if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Sponsor not found' });
      if (!ctx.callerIsAdmin)
        await verifyOrgAccess(ctx.db, ctx.session.user.id, existing.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      const [updated] = await ctx.db
        .update(sponsors)
        .set(data)
        .where(eq(sponsors.id, id))
        .returning();
      if (!updated) throw new TRPCError({ code: 'NOT_FOUND', message: 'Sponsor not found' });
      return updated;
    }),

  deleteSponsor: secretaryProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.db.query.sponsors.findFirst({
        where: eq(sponsors.id, input.id),
        columns: { organisationId: true },
      });
      if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Sponsor not found' });
      if (!ctx.callerIsAdmin)
        await verifyOrgAccess(ctx.db, ctx.session.user.id, existing.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      const [deleted] = await ctx.db
        .update(sponsors)
        .set({ deletedAt: new Date() })
        .where(eq(sponsors.id, input.id))
        .returning();
      if (!deleted) throw new TRPCError({ code: 'NOT_FOUND', message: 'Sponsor not found' });
      return deleted;
    }),

  listShowSponsors: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      return ctx.db.query.showSponsors.findMany({
        where: eq(showSponsors.showId, input.showId),
        with: {
          sponsor: true,
          classSponsorships: {
            with: { showClass: { with: { classDefinition: true, breed: true } } },
          },
        },
        orderBy: [asc(showSponsors.displayOrder)],
      });
    }),

  assignShowSponsor: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        sponsorId: z.string().uuid(),
        tier: z.enum(['title', 'show', 'class', 'prize', 'advertiser']),
        displayOrder: z.number().int().min(0).default(0),
        customTitle: z.string().max(255).optional(),
        adImageStorageKey: z.string().optional(),
        adImageUrl: z.string().url().optional(),
        adSize: z.enum(['full_page', 'half_page', 'quarter_page']).optional(),
        specialPrizes: z.string().optional(),
        prizeMoney: z.number().int().min(0).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const show = await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      // The sponsor must belong to the same org as the show — otherwise a
      // secretary could attach (and surface in their catalogue) a sponsor that
      // belongs to a different club.
      const sponsor = await ctx.db.query.sponsors.findFirst({
        where: eq(sponsors.id, input.sponsorId),
        columns: { organisationId: true },
      });
      if (!sponsor || sponsor.organisationId !== show.organisationId) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Sponsor not found' });
      }
      const [created] = await ctx.db
        .insert(showSponsors)
        .values(input)
        .returning();
      scheduleCatalogueRefresh(ctx.db, input.showId, 'sponsor-assign'); // new/changed sponsor may show up on a closed show's catalogue
      return created!;
    }),

  updateShowSponsor: secretaryProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        tier: z.enum(['title', 'show', 'class', 'prize', 'advertiser']).optional(),
        displayOrder: z.number().int().min(0).optional(),
        customTitle: z.string().max(255).nullable().optional(),
        adImageStorageKey: z.string().nullable().optional(),
        adImageUrl: z.string().url().nullable().optional(),
        adSize: z.enum(['full_page', 'half_page', 'quarter_page']).nullable().optional(),
        specialPrizes: z.string().nullable().optional(),
        prizeMoney: z.number().int().min(0).nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...data } = input;
      const existing = await ctx.db.query.showSponsors.findFirst({
        where: eq(showSponsors.id, id),
        columns: { showId: true },
      });
      if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show sponsor not found' });
      await verifyShowAccess(ctx.db, ctx.session.user.id, existing.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const [updated] = await ctx.db
        .update(showSponsors)
        .set(data)
        .where(eq(showSponsors.id, id))
        .returning();
      if (!updated) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show sponsor not found' });
      scheduleCatalogueRefresh(ctx.db, existing.showId, 'sponsor-update'); // sponsor tier/artwork change may show up on a closed show's catalogue
      return updated;
    }),

  removeShowSponsor: secretaryProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.db.query.showSponsors.findFirst({
        where: eq(showSponsors.id, input.id),
        columns: { showId: true },
      });
      if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show sponsor not found' });
      await verifyShowAccess(ctx.db, ctx.session.user.id, existing.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const [removed] = await ctx.db
        .delete(showSponsors)
        .where(eq(showSponsors.id, input.id))
        .returning();
      if (!removed) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show sponsor not found' });
      scheduleCatalogueRefresh(ctx.db, existing.showId, 'sponsor-remove'); // removed sponsor must drop off a closed show's catalogue too
      return removed;
    }),

  assignClassSponsorship: secretaryProcedure
    .input(
      z.object({
        showClassId: z.string().uuid(),
        showSponsorId: z.string().uuid(),
        trophyName: z.string().max(255).optional(),
        trophyDonor: z.string().max(255).optional(),
        prizeMoney: z.number().int().min(0).optional(),
        prizeDescription: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const sc = await ctx.db.query.showClasses.findFirst({
        where: eq(showClasses.id, input.showClassId),
        columns: { showId: true },
      });
      if (!sc) throw new TRPCError({ code: 'NOT_FOUND', message: 'Class not found' });
      await verifyShowAccess(ctx.db, ctx.session.user.id, sc.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const [created] = await ctx.db
        .insert(classSponsorships)
        .values(input)
        .returning();
      return created!;
    }),

  removeClassSponsorship: secretaryProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.db.query.classSponsorships.findFirst({
        where: eq(classSponsorships.id, input.id),
        columns: { showClassId: true },
      });
      if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Class sponsorship not found' });
      const sc = await ctx.db.query.showClasses.findFirst({
        where: eq(showClasses.id, existing.showClassId),
        columns: { showId: true },
      });
      if (sc) await verifyShowAccess(ctx.db, ctx.session.user.id, sc.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const [removed] = await ctx.db
        .delete(classSponsorships)
        .where(eq(classSponsorships.id, input.id))
        .returning();
      if (!removed) throw new TRPCError({ code: 'NOT_FOUND', message: 'Class sponsorship not found' });
      return removed;
    }),

  // Free-text class sponsorship — type name + affix directly (no directory link)
  upsertClassSponsor: secretaryProcedure
    .input(z.object({
      showClassId: z.string().uuid(),
      sponsorName: z.string().max(255),
      sponsorAffix: z.string().max(255).optional(),
      trophyName: z.string().max(255).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const sc = await ctx.db.query.showClasses.findFirst({
        where: eq(showClasses.id, input.showClassId),
        columns: { showId: true },
      });
      if (!sc) throw new TRPCError({ code: 'NOT_FOUND', message: 'Class not found' });
      await verifyShowAccess(ctx.db, ctx.session.user.id, sc.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const [created] = await ctx.db
        .insert(classSponsorships)
        .values({
          showClassId: input.showClassId,
          sponsorName: input.sponsorName.trim(),
          sponsorAffix: input.sponsorAffix?.trim() || null,
          trophyName: input.trophyName?.trim() || null,
        })
        .returning();
      return created!;
    }),

  // Update an existing class sponsorship in place
  updateClassSponsor: secretaryProcedure
    .input(z.object({
      id: z.string().uuid(),
      sponsorName: z.string().max(255).optional(),
      sponsorAffix: z.string().max(255).nullable().optional(),
      trophyName: z.string().max(255).nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const { id, ...data } = input;
      const existing = await ctx.db.query.classSponsorships.findFirst({
        where: eq(classSponsorships.id, id),
        columns: { showClassId: true },
      });
      if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Class sponsorship not found' });
      const sc = await ctx.db.query.showClasses.findFirst({
        where: eq(showClasses.id, existing.showClassId),
        columns: { showId: true },
      });
      if (sc) await verifyShowAccess(ctx.db, ctx.session.user.id, sc.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const updateData: Record<string, unknown> = {};
      if (data.sponsorName !== undefined) updateData.sponsorName = data.sponsorName.trim();
      if (data.sponsorAffix !== undefined) updateData.sponsorAffix = data.sponsorAffix?.trim() || null;
      if (data.trophyName !== undefined) updateData.trophyName = data.trophyName?.trim() || null;
      if (Object.keys(updateData).length === 0) return null;
      const [updated] = await ctx.db
        .update(classSponsorships)
        .set(updateData)
        .where(eq(classSponsorships.id, id))
        .returning();
      if (!updated) throw new TRPCError({ code: 'NOT_FOUND', message: 'Class sponsorship not found' });
      return updated;
    }),

  /**
   * Set / clear the class-header banner image for a class sponsorship.
   * The banner is conceptually scoped to (show, sponsor) — Amanda's spec
   * 2026-05-23: *"different banner for each show, same banner if
   * sponsoring more than one class in the same show"*. So whenever we
   * write to one row we propagate to every sibling row in the same show
   * whose sponsor identity matches (by linked show_sponsor when present,
   * otherwise by free-text sponsor_name, case-insensitive).
   *
   * `imageUrl` / `storageKey` null → clear.
   */
  setClassSponsorBanner: secretaryProcedure
    .input(z.object({
      id: z.string().uuid(),
      imageUrl: z.string().url().nullable(),
      storageKey: z.string().max(512).nullable(),
    }))
    .mutation(async ({ ctx, input }) => {
      const target = await ctx.db.query.classSponsorships.findFirst({
        where: eq(classSponsorships.id, input.id),
        with: { showClass: true },
      });
      if (!target) throw new TRPCError({ code: 'NOT_FOUND', message: 'Class sponsorship not found' });

      await verifyShowAccess(ctx.db, ctx.session.user.id, target.showClass.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Find every class_sponsorship in the same show belonging to the
      // same sponsor (linked show_sponsor takes precedence; fall back to
      // case-insensitive sponsor_name match for free-text rows). One
      // upload propagates across the lot.
      const siblings = await ctx.db
        .select({ id: classSponsorships.id })
        .from(classSponsorships)
        .innerJoin(showClasses, eq(classSponsorships.showClassId, showClasses.id))
        .where(
          and(
            eq(showClasses.showId, target.showClass.showId),
            target.showSponsorId
              ? eq(classSponsorships.showSponsorId, target.showSponsorId)
              : and(
                  isNull(classSponsorships.showSponsorId),
                  sql`LOWER(${classSponsorships.sponsorName}) = LOWER(${target.sponsorName ?? ''})`
                )
          )
        );

      const ids = siblings.map((s) => s.id);
      if (ids.length === 0) ids.push(input.id);

      await ctx.db
        .update(classSponsorships)
        .set({
          bannerImageUrl: input.imageUrl,
          bannerImageStorageKey: input.storageKey,
        })
        .where(inArray(classSponsorships.id, ids));

      return { propagatedTo: ids.length };
    }),

  // Get all classes for a show with their sponsorships (for the spreadsheet view)
  getClassesWithSponsorships: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      return ctx.db.query.showClasses.findMany({
        where: eq(showClasses.showId, input.showId),
        with: {
          classDefinition: true,
          breed: true,
          // Insertion order keeps Trophy above Rosettes on the page.
          // Secretaries add Trophy first; without an explicit order
          // the rows shuffle between edits.
          classSponsorships: { orderBy: [asc(classSponsorships.createdAt)] },
        },
        orderBy: [asc(showClasses.sortOrder)],
      });
    }),

  // Autocomplete: get previously used sponsor names across the org's shows
  getSponsorNameSuggestions: secretaryProcedure
    .input(z.object({ organisationId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyOrgAccess(ctx.db, ctx.session.user.id, input.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      // Names are drawn from two sources: class-level sponsorships
      // (class_sponsorships.sponsor_name) and show-level awards
      // (shows.schedule_data->'awardSponsors'[*]). UNION + GROUP BY
      // collapses duplicates that appear in both.
      const rows = await ctx.db.execute(sql`
        SELECT sponsor_name, MAX(sponsor_affix) AS sponsor_affix
        FROM (
          SELECT cs.sponsor_name, cs.sponsor_affix
          FROM class_sponsorships cs
          JOIN show_classes sc ON cs.show_class_id = sc.id
          JOIN shows s ON sc.show_id = s.id
          WHERE s.organisation_id = ${input.organisationId}
            AND cs.sponsor_name IS NOT NULL
            AND cs.sponsor_name != ''
          UNION ALL
          SELECT
            entry->>'sponsorName' AS sponsor_name,
            entry->>'sponsorAffix' AS sponsor_affix
          FROM shows s,
               jsonb_array_elements(COALESCE(s.schedule_data->'awardSponsors', '[]'::jsonb)) AS entry
          WHERE s.organisation_id = ${input.organisationId}
            AND entry->>'sponsorName' IS NOT NULL
            AND entry->>'sponsorName' != ''
        ) combined
        GROUP BY sponsor_name
        ORDER BY sponsor_name
      `);
      return rows as { sponsor_name: string; sponsor_affix: string | null }[];
    }),

  // ── Results Publication Pipeline ───────────────────────

  publishResults: secretaryProcedure
    .input(z.object({
      showId: z.string().uuid(),
      sendNotifications: z.boolean().default(true),
    }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        columns: { status: true, resultsPublishedAt: true },
      });

      if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });

      if (!['in_progress', 'completed'].includes(show.status)) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Results can only be published for shows that are in progress or completed.',
        });
      }

      if (show.resultsPublishedAt) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Results are already published.',
        });
      }

      const now = new Date();
      await ctx.db
        .update(shows)
        .set({ resultsPublishedAt: now, resultsLockedAt: now })
        .where(eq(shows.id, input.showId));

      // Also publish all individual results
      try {
        await ctx.db.execute(sql`
          UPDATE results r
          SET published_at = ${now.toISOString()}::timestamptz
          FROM entry_classes ec
          JOIN entries e ON ec.entry_id = e.id
          WHERE r.entry_class_id = ec.id
            AND e.show_id = ${input.showId}
            AND r.published_at IS NULL
        `);
      } catch (error) {
        console.error('[publishResults] SQL error:', error);
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to publish results. Please try again.' });
      }

      // Sweep any Top Award achievements (Best Dog/Bitch, Best Puppy, etc.) live
      // too. The steward records these on the show page and publishes each one
      // individually — but if one is forgotten, this end-of-day publish is the
      // backstop. Without it, resultsLockedAt (set just above) blocks the
      // steward's publishAchievement, so a missed award would stay invisible to
      // the public forever.
      const sweptAwards = await ctx.db
        .update(achievements)
        .set({ publishedAt: now })
        .where(and(eq(achievements.showId, input.showId), isNull(achievements.publishedAt)))
        .returning({ id: achievements.id });

      // Fire downstream notifications async (Phase 4)
      if (input.sendNotifications) {
        const { sendExhibitorResultsEmails, sendFollowerResultsNotifications, createResultsMilestonePosts } = await import('@/server/services/results-notifications');
        // Fire and forget — don't block the mutation
        void Promise.all([
          sendExhibitorResultsEmails(input.showId).catch((e) => console.error('[results-publish] exhibitor emails failed:', e)),
          sendFollowerResultsNotifications(input.showId).catch((e) => console.error('[results-publish] follower notifications failed:', e)),
          createResultsMilestonePosts(input.showId).catch((e) => console.error('[results-publish] milestone posts failed:', e)),
        ]);
      }

      return { published: true, publishedAt: now, awardsSwept: sweptAwards.length };
    }),

  unpublishResults: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        columns: { resultsPublishedAt: true },
      });

      if (!show?.resultsPublishedAt) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Results are not currently published.',
        });
      }

      await ctx.db
        .update(shows)
        .set({ resultsPublishedAt: null, resultsLockedAt: null })
        .where(eq(shows.id, input.showId));

      // Also unpublish all individual results
      await ctx.db.execute(sql`
        UPDATE results r
        SET published_at = NULL
        FROM entry_classes ec
        JOIN entries e ON ec.entry_id = e.id
        WHERE r.entry_class_id = ec.id
          AND e.show_id = ${input.showId}
      `);

      return { unpublished: true };
    }),

  // Per-class publish: make a single class's results visible to the public
  publishClassResults: secretaryProcedure
    .input(z.object({
      showId: z.string().uuid(),
      showClassId: z.string().uuid(),
    }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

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
        console.error('[publishClassResults] SQL error:', error);
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to publish class results. Please try again.' });
      }

      return { published: true, classId: input.showClassId };
    }),

  // Per-class unpublish: hide a single class's results from the public
  unpublishClassResults: secretaryProcedure
    .input(z.object({
      showId: z.string().uuid(),
      showClassId: z.string().uuid(),
    }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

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
        console.error('[unpublishClassResults] SQL error:', error);
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to unpublish results. Please try again.' });
      }

      return { unpublished: true, classId: input.showClassId };
    }),

  /** Every dog to measure at a regional, class by class — the secretary's
   *  Height and depth page (Mandy, 30 Sept 2026: "can be afterwards"). She
   *  needn't be a steward. Saving goes through steward.recordSvMeasurement,
   *  whose rules (services/sv-measurement.ts) admit her. */
  getSvMeasurements: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      return loadSvMeasurementSheet(ctx.db, input.showId);
    }),

  getResultsPublicationStatus: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        columns: { resultsPublishedAt: true, resultsLockedAt: true, status: true },
      });

      if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });

      // Get judge approval summary
      const assignments = await ctx.db.query.judgeAssignments.findMany({
        where: eq(judgeAssignments.showId, input.showId),
        with: { judge: true, breed: true },
      });

      // Deduplicate by judge
      const judgeStatusMap = new Map<string, {
        judgeId: string;
        judgeName: string;
        contactEmail: string | null;
        breeds: string[];
        status: string | null;
        sentAt: Date | null;
        approvedAt: Date | null;
        note: string | null;
      }>();

      for (const a of assignments) {
        if (!judgeStatusMap.has(a.judgeId)) {
          judgeStatusMap.set(a.judgeId, {
            judgeId: a.judgeId,
            judgeName: a.judge.name,
            contactEmail: a.judge.contactEmail,
            breeds: [],
            status: a.approvalStatus,
            sentAt: a.approvalSentAt,
            approvedAt: a.approvedAt,
            note: a.approvalNote,
          });
        }
        if (a.breed) {
          judgeStatusMap.get(a.judgeId)!.breeds.push(a.breed.name);
        }
      }

      const judgeStatuses = Array.from(judgeStatusMap.values());
      const total = judgeStatuses.length;
      const approved = judgeStatuses.filter((j) => j.status === 'approved').length;
      const pending = judgeStatuses.filter((j) => j.status === 'pending').length;
      const declined = judgeStatuses.filter((j) => j.status === 'declined').length;
      const notSent = judgeStatuses.filter((j) => !j.status).length;

      // 'none' | 'live' | 'final' — one owner (lib/results-publication.ts).
      // `published` stays "Publish Results has been pressed": the Unpublish
      // button and the lock depend on it, and classes a steward published live
      // must never loosen that (Mandy, 16 Nov 2026).
      const hasPublishedResults = (await showIdsWithPublishedResults(ctx.db, [input.showId])).has(input.showId);
      const publication = resultsPublication({ resultsPublishedAt: show.resultsPublishedAt, hasPublishedResults });

      return {
        published: publication === 'final',
        publication,
        publishedAt: show.resultsPublishedAt,
        locked: !!show.resultsLockedAt,
        showStatus: show.status,
        approvals: { total, approved, pending, declined, notSent },
        judges: judgeStatuses,
      };
    }),

  resendJudgeApprovalRequest: secretaryProcedure
    .input(z.object({ showId: z.string().uuid(), judgeId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const judge = await ctx.db.query.judges.findFirst({
        where: eq(judges.id, input.judgeId),
      });

      if (!judge?.contactEmail) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'This judge does not have an email address on file.',
        });
      }

      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        with: { organisation: true, breed: true, ...showCoatsWith },
      });

      if (!show) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });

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
          message: 'No assignments found for this judge.',
        });
      }

      const crypto = await import('crypto');
      const sharedToken = crypto.randomUUID();

      // Send the email FIRST — if it fails, DB state doesn't change and the
      // previous approval token (if any) remains valid for the judge to use.
      const { sendJudgeApprovalRequestEmail } = await import('@/server/services/email');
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
          // One builder for what a judge judges — the breed-id filter told a
          // Junior Handling judge they judged "All breeds" (2026-08-03).
          ...buildJudgeBreedAndClassification(
            assignments,
            show.breed ? [show.breed.name] : [],
            show,
          ),
        });
      } catch (error) {
        throw new TRPCError({
          code: 'INTERNAL_SERVER_ERROR',
          message: `Could not send approval email to ${judge.contactEmail}. Please check the address and try again.`,
          cause: error,
        });
      }

      await ctx.db
        .update(judgeAssignments)
        .set({
          approvalToken: sharedToken,
          approvalStatus: 'pending',
          approvalSentAt: new Date(),
          approvedAt: null,
          approvalNote: null,
        })
        .where(
          and(
            eq(judgeAssignments.showId, input.showId),
            eq(judgeAssignments.judgeId, input.judgeId)
          )
        );

      return { sent: true };
    }),

  // ── RKC Submission Tracking ──────────────────────────────────

  markRkcSubmitted: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        columns: { scheduleData: true, status: true },
      });

      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      if (show.status !== 'completed') {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Can only mark RKC submission for completed shows',
        });
      }

      const updatedData = {
        ...(show.scheduleData ?? {}),
        rkcSubmittedAt: new Date().toISOString(),
      };

      await ctx.db
        .update(shows)
        .set({ scheduleData: updatedData })
        .where(eq(shows.id, input.showId));

      return { submitted: true, submittedAt: updatedData.rkcSubmittedAt };
    }),

  unmarkRkcSubmitted: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const show = await ctx.db.query.shows.findFirst({
        where: eq(shows.id, input.showId),
        columns: { scheduleData: true },
      });

      if (!show) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
      }

      const updatedData = { ...(show.scheduleData ?? {}) };
      delete updatedData.rkcSubmittedAt;

      await ctx.db
        .update(shows)
        .set({ scheduleData: updatedData })
        .where(eq(shows.id, input.showId));

      return { unsubmitted: true };
    }),

  // ── Best Awards (Secretary-scoped achievement management) ─────

  /** Get confirmed dogs for a show (for award selection dropdowns) */
  getConfirmedDogs: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const showEntries = await ctx.db.query.entries.findMany({
        where: and(
          eq(entries.showId, input.showId),
          eq(entries.status, 'confirmed'),
          isNull(entries.deletedAt)
        ),
        with: {
          dog: {
            columns: { id: true, registeredName: true, sex: true },
            with: { breed: true },
          },
          juniorHandlerDetails: true,
        },
        columns: { id: true, catalogueNumber: true, dogId: true, entryType: true },
      });

      // Deduplicate by dogId (or entryId for JH entries which may not have a dog)
      const dogMap = new Map<string, {
        dogId: string;
        registeredName: string;
        sex: string | null;
        breedName: string | null;
        catalogueNumber: string | null;
      }>();

      for (const entry of showEntries) {
        if (entry.entryType === 'junior_handler') {
          // JH entries: use entry ID as key, handler name as "registeredName"
          const handlerName = entry.juniorHandlerDetails?.handlerName ?? 'Unknown Handler';
          dogMap.set(entry.id, {
            dogId: entry.id, // use entry ID since there may be no dog
            registeredName: handlerName,
            sex: null,
            breedName: null,
            catalogueNumber: entry.catalogueNumber,
          });
        } else if (entry.dog && !dogMap.has(entry.dog.id)) {
          dogMap.set(entry.dog.id, {
            dogId: entry.dog.id,
            registeredName: entry.dog.registeredName,
            sex: entry.dog.sex,
            breedName: entry.dog.breed?.name ?? null,
            catalogueNumber: entry.catalogueNumber,
          });
        }
      }

      return Array.from(dogMap.values()).sort((a, b) =>
        a.registeredName.localeCompare(b.registeredName)
      );
    }),

  /** Get achievements for a show (secretary-scoped, no steward assignment needed) */
  getShowAchievements: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      return ctx.db.query.achievements.findMany({
        where: eq(achievements.showId, input.showId),
        with: {
          dog: {
            columns: { id: true, registeredName: true, sex: true },
            with: { breed: true },
          },
        },
      });
    }),

  /** Record a best award / achievement (secretary-scoped). The secretary may
   *  correct an award after Publish Results (no lock check here, unlike the
   *  steward); `recordTopAward` owns the entry check, the sex rule, which
   *  previous holder is replaced, and publishing a post-publish correction. */
  recordAchievement: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        dogId: z.string().uuid(),
        type: z.enum(ACHIEVEMENT_TYPES),
        date: z.string(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      return recordTopAward(ctx.db, input);
    }),

  /** A group or all-breed show's awards, for the awards screen (services/show-awards.ts). */
  getShowAwards: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      return getShowAwards(ctx.db, input.showId);
    }),

  /** As recordAchievement: still open to the secretary after Publish Results. */
  setShowAward: secretaryProcedure
    .input(z.object({ showId: z.string().uuid(), slotKey: z.string().min(1), dogId: z.string().uuid().nullable() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      await setShowAward(ctx.db, input);
    }),

  /** Remove a best award / achievement (secretary-scoped) */
  removeAchievement: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        achievementId: z.string().uuid(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      await removeTopAwardHolder(ctx.db, { showId: input.showId, achievementId: input.achievementId });
      return { removed: true };
    }),

  // ── WUSV / SV class management ───────────────────────────

  listWusvClassDefs: publicProcedure.query(async ({ ctx }) => {
    return ctx.db.query.classDefinitions.findMany({
      where: eq(classDefinitions.type, 'sv_age'),
      orderBy: [asc(classDefinitions.sortOrder)],
    });
  }),

  setupWusvClasses: secretaryProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        entryFee: z.number().int().min(0),
        selectedAgeDefIds: z.array(z.string().uuid()),
        includeJh6_11: z.boolean(),
        includeJh12_16: z.boolean(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Load existing show classes with their entry counts
      const existing = await ctx.db.query.showClasses.findMany({
        where: eq(showClasses.showId, input.showId),
        with: {
          classDefinition: { columns: { type: true, name: true } },
          entryClasses: { columns: { id: true } },
        },
      });

      const managed = existing.filter(
        (sc) => sc.classDefinition?.type === 'sv_age' || sc.classDefinition?.type === 'junior_handler'
      );
      const managedIds = managed.map((sc) => sc.id);

      // Guard: refuse if any managed class already has entries
      const entriedClasses = managed.filter((sc) => sc.entryClasses.length > 0);
      if (entriedClasses.length > 0) {
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: `Cannot modify SV classes — ${entriedClasses.length} class(es) already have entries. Cancel or refund entries first.`,
        });
      }

      const hasClasses = input.selectedAgeDefIds.length > 0 || input.includeJh6_11 || input.includeJh12_16;

      // Load defs before opening transaction (reads don't need to be atomic with the writes)
      const [defs, showRow] = await Promise.all([
        loadWusvClassDefs(ctx.db, input.selectedAgeDefIds),
        ctx.db.query.shows.findFirst({
          where: eq(shows.id, input.showId),
          columns: { juniorHandlerFee: true },
        }),
      ]);

      if (input.includeJh6_11 && !defs.jh6_11) {
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Junior Handler (6-11) class definition not found' });
      }
      if (input.includeJh12_16 && !defs.jh12_16) {
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Junior Handler (12-16) class definition not found' });
      }

      const nonManaged = existing.filter((sc) => !managedIds.includes(sc.id));
      // A show that already has its own Junior Handling class must not get a
      // second set (National Longcoat, 14 Dec 2026: both sets ended up live).
      const ownJh = nonManaged.filter((sc) => looksLikeJuniorHandlingName(sc.classDefinition?.name));
      if (ownJh.length > 0 && (input.includeJh6_11 || input.includeJh12_16)) {
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: `This show already has its own Junior Handling (${ownJh.map((sc) => sc.classDefinition?.name).join(', ')}). Untick Junior Handler here, or remove those classes first, so there is only one set.`,
        });
      }
      // One owner for a regional show's class rows (also used by shows.create).
      // Junior Handling rows carry the show's own Junior Handling fee, so saving
      // this page never resets a £1 fee to free. Order and numbers come from the
      // class order owner (insertClassesInOrder).
      const values = buildWusvClassRows({
        showId: input.showId,
        defs,
        entryFee: input.entryFee,
        juniorHandlerFee: showRow?.juniorHandlerFee,
        includeJh6_11: input.includeJh6_11,
        includeJh12_16: input.includeJh12_16,
      });

      await ctx.db.transaction(async (tx) => {
        if (managedIds.length > 0) {
          await tx.delete(showClasses).where(inArray(showClasses.id, managedIds));
        }

        if (hasClasses && values.length > 0) {
          await insertClassesInOrder(tx, input.showId, values, { numbers: true });
        } else if (managedIds.length > 0) {
          await applyShowClassOrder(tx, input.showId, { numbers: true });
        }
      });

      return { created: values.length };
    }),

  // ── Catalogue adverts ────────────────────────────────────

  getCatalogueAdverts: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      return ctx.db.query.catalogueAdverts.findMany({
        where: eq(catalogueAdverts.showId, input.showId),
        orderBy: [asc(catalogueAdverts.sortOrder)],
      });
    }),

  upsertCatalogueAdvert: secretaryProcedure
    .input(
      z.object({
        id: z.string().uuid().optional(),
        showId: z.string().uuid(),
        advertiserName: z.string().min(1).max(255),
        adType: z.enum(['full_page', 'half_page', 'quarter_page']).default('full_page'),
        document: z.enum(['schedule', 'catalogue', 'both']).default('catalogue'),
        position: z.enum(['inside_front', 'inside_back', 'last_page']).default('last_page'),
        imageStorageKey: z.string().nullable().optional(),
        imageUrl: z.string().nullable().optional(),
        textContent: z.string().nullable().optional(),
        sortOrder: z.number().int().min(0).default(0),
        isPaid: z.boolean().default(false),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const { id, ...data } = input;
      if (id) {
        const existing = await ctx.db.query.catalogueAdverts.findFirst({
          where: and(eq(catalogueAdverts.id, id), eq(catalogueAdverts.showId, input.showId)),
          columns: { id: true },
        });
        if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Advert not found' });

        const [updated] = await ctx.db
          .update(catalogueAdverts)
          .set({ ...data, updatedAt: new Date() })
          .where(eq(catalogueAdverts.id, id))
          .returning();
        scheduleCatalogueRefresh(ctx.db, input.showId, 'advert-upsert'); // re-render a closed show's catalogue with the changed advert
        return updated!;
      }

      const [created] = await ctx.db
        .insert(catalogueAdverts)
        .values(data)
        .returning();
      scheduleCatalogueRefresh(ctx.db, input.showId, 'advert-upsert'); // new advert on a closed show — re-render to pick it up
      return created!;
    }),

  deleteCatalogueAdvert: secretaryProcedure
    .input(z.object({ id: z.string().uuid(), showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      await ctx.db
        .delete(catalogueAdverts)
        .where(
          and(eq(catalogueAdverts.id, input.id), eq(catalogueAdverts.showId, input.showId))
        );
      scheduleCatalogueRefresh(ctx.db, input.showId, 'advert-delete'); // removed advert must drop off a closed show's catalogue too
      return { deleted: true };
    }),

  // ── Discount groups ──────────────────────────────────────
  // Named per-show discount tiers (Members, Pensioners, etc.) — the
  // exhibitor declares one at checkout and pays the group's reduced
  // first-class fee. If a group also sets multiDogPackagePence, that
  // package replaces the show-wide one when the group is claimed.

  listDiscountGroups: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      return ctx.db.query.showDiscountGroups.findMany({
        where: eq(showDiscountGroups.showId, input.showId),
        orderBy: [asc(showDiscountGroups.displayOrder)],
      });
    }),

  createDiscountGroup: secretaryProcedure
    .input(z.object({
      showId: z.string().uuid(),
      label: z.string().min(1).max(100),
      firstEntryFeePence: z.number().int().min(0),
      // The group's own CC-breed / stakes-only first fee; null = the show's.
      firstEntryFeeCcPence: z.number().int().min(0).nullable().optional(),
      firstEntryFeeVarietyPence: z.number().int().min(0).nullable().optional(),
      multiDogPackagePence: z.number().int().min(0).nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const [maxOrder] = await ctx.db
        .select({ max: sql<number>`COALESCE(MAX(display_order), -1)` })
        .from(showDiscountGroups)
        .where(eq(showDiscountGroups.showId, input.showId));
      const [created] = await ctx.db
        .insert(showDiscountGroups)
        .values({
          showId: input.showId,
          label: input.label,
          firstEntryFeePence: input.firstEntryFeePence,
          firstEntryFeeCcPence: input.firstEntryFeeCcPence ?? null,
          firstEntryFeeVarietyPence: input.firstEntryFeeVarietyPence ?? null,
          multiDogPackagePence: input.multiDogPackagePence ?? null,
          displayOrder: (maxOrder?.max ?? -1) + 1,
        })
        .returning();
      return created!;
    }),

  updateDiscountGroup: secretaryProcedure
    .input(z.object({
      id: z.string().uuid(),
      label: z.string().min(1).max(100).optional(),
      firstEntryFeePence: z.number().int().min(0).optional(),
      firstEntryFeeCcPence: z.number().int().min(0).nullable().optional(),
      firstEntryFeeVarietyPence: z.number().int().min(0).nullable().optional(),
      multiDogPackagePence: z.number().int().min(0).nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.db.query.showDiscountGroups.findFirst({
        where: eq(showDiscountGroups.id, input.id),
      });
      if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Discount group not found' });
      await verifyShowAccess(ctx.db, ctx.session.user.id, existing.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const updates: Record<string, unknown> = {};
      if (input.label !== undefined) updates.label = input.label;
      if (input.firstEntryFeePence !== undefined) updates.firstEntryFeePence = input.firstEntryFeePence;
      if (input.firstEntryFeeCcPence !== undefined) updates.firstEntryFeeCcPence = input.firstEntryFeeCcPence;
      if (input.firstEntryFeeVarietyPence !== undefined) updates.firstEntryFeeVarietyPence = input.firstEntryFeeVarietyPence;
      if (input.multiDogPackagePence !== undefined) updates.multiDogPackagePence = input.multiDogPackagePence;
      if (Object.keys(updates).length === 0) return existing;

      const [updated] = await ctx.db
        .update(showDiscountGroups)
        .set(updates)
        .where(eq(showDiscountGroups.id, input.id))
        .returning();
      return updated!;
    }),

  deleteDiscountGroup: secretaryProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.db.query.showDiscountGroups.findFirst({
        where: eq(showDiscountGroups.id, input.id),
      });
      if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Discount group not found' });
      await verifyShowAccess(ctx.db, ctx.session.user.id, existing.showId, { callerIsAdmin: ctx.callerIsAdmin });

      // Refuse to delete a group that existing orders were priced under. The
      // orders.discountGroupId FK is onDelete:'set null', so deleting it strips
      // the member-rate reference from those orders — and a later entry edit
      // would then re-price them at the STANDARD rate, turning a member's class
      // REMOVAL into an "upgrade" that demands a new payment (bug hunt #10). The
      // group must stay so its pricing can be reproduced when entries are edited.
      const referencing = await ctx.db.query.orders.findFirst({
        where: eq(orders.discountGroupId, input.id),
        columns: { id: true },
      });
      if (referencing) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message:
            "This discount group is used by existing entries and can't be deleted — members who entered under it must keep their pricing.",
        });
      }

      await ctx.db.delete(showDiscountGroups).where(eq(showDiscountGroups.id, input.id));
      return { deleted: true };
    }),

  // ── Donations (acknowledgment-only) ───────────────────────
  // Mandy 2026-06-17: a place to record folk who gave a donation rather than
  // sponsoring a class — a name + optional kennel affix, NO amount — thanked in
  // the catalogue. Distinct from class/show sponsors (prizes/trophies) and from
  // exhibitor checkout donations (sundry items).
  listShowDonations: secretaryProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      return ctx.db.query.showDonations.findMany({
        where: eq(showDonations.showId, input.showId),
        orderBy: [asc(showDonations.displayOrder), asc(showDonations.createdAt)],
      });
    }),

  createShowDonation: secretaryProcedure
    .input(z.object({
      showId: z.string().uuid(),
      donorName: z.string().trim().min(1).max(120),
      affix: z.string().trim().max(120).nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      await verifyShowAccess(ctx.db, ctx.session.user.id, input.showId, { callerIsAdmin: ctx.callerIsAdmin });
      const [maxOrder] = await ctx.db
        .select({ max: sql<number>`COALESCE(MAX(display_order), -1)` })
        .from(showDonations)
        .where(eq(showDonations.showId, input.showId));
      const [created] = await ctx.db
        .insert(showDonations)
        .values({
          showId: input.showId,
          donorName: input.donorName,
          affix: input.affix?.trim() ? input.affix.trim() : null,
          displayOrder: (maxOrder?.max ?? -1) + 1,
        })
        .returning();
      return created!;
    }),

  updateShowDonation: secretaryProcedure
    .input(z.object({
      id: z.string().uuid(),
      donorName: z.string().trim().min(1).max(120).optional(),
      affix: z.string().trim().max(120).nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.db.query.showDonations.findFirst({
        where: eq(showDonations.id, input.id),
      });
      if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Donation not found' });
      await verifyShowAccess(ctx.db, ctx.session.user.id, existing.showId, { callerIsAdmin: ctx.callerIsAdmin });

      const updates: Record<string, unknown> = {};
      if (input.donorName !== undefined) updates.donorName = input.donorName;
      if (input.affix !== undefined) updates.affix = input.affix?.trim() ? input.affix.trim() : null;
      if (Object.keys(updates).length === 0) return existing;

      const [updated] = await ctx.db
        .update(showDonations)
        .set(updates)
        .where(eq(showDonations.id, input.id))
        .returning();
      return updated!;
    }),

  deleteShowDonation: secretaryProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.db.query.showDonations.findFirst({
        where: eq(showDonations.id, input.id),
      });
      if (!existing) throw new TRPCError({ code: 'NOT_FOUND', message: 'Donation not found' });
      await verifyShowAccess(ctx.db, ctx.session.user.id, existing.showId, { callerIsAdmin: ctx.callerIsAdmin });
      await ctx.db.delete(showDonations).where(eq(showDonations.id, input.id));
      return { deleted: true };
    }),
});
