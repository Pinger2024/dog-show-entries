import { z } from 'zod';
import { dogAlreadyOnRegional } from '@/server/services/regional-entry';
import { resolveEntryMembership } from '@/server/services/entry-membership';
import { SHOW_COLUMNS_FOR_PUBLIC_INCLUDE } from '../public-show-fields';
import { TRPCError } from '@trpc/server';
import { and, eq, isNull, inArray, desc, sql, asc } from 'drizzle-orm';
import { protectedProcedure, publicProcedure } from '../procedures';
import { createTRPCRouter } from '../init';
import type { Database } from '@/server/db';
import { publicOrgColumns } from '../public-org-columns';
import { syncCatalogueNumbers } from '@/server/services/catalogue-numbering';
import { countPriorRegionalPayingDogs } from '@/server/services/regional-pricing';
import { validateSundrySelection } from '@/server/services/sundry-selection';
import { getLimitedShowEligibility } from '@/server/services/limited-show-eligibility';
import { entryWindowOpen } from '@/lib/show-status';
import { priceOrderExtras } from '@/server/services/order-extras-pricing';
import { sundryViolationError } from '@/server/services/sundry-selection';
import { sendExtrasAddedEmail, sendOrderPaidEmails } from '@/server/services/email';
import { priorPackageStanding } from '@/server/services/package-pricing';
import { onlineCheckoutLateEntryNow } from '@/server/services/late-entry-surcharge';
import {
  orders,
  entries,
  entryClasses,
  dogs,
  shows,
  showClasses,
  payments,
  juniorHandlerDetails,
  entryAuditLog,
  sundryItems,
  orderSundryItems,
  judgeAssignments,
  judges,
  users,
  dogSvProfile,
} from '@/server/db/schema';
import {
  createPaymentIntent,
  cancelPaymentIntent,
  retrievePaymentIntent,
  calculatePlatformFee,
} from '@/server/services/stripe';
import { findOrCreatePersonByEmail, normaliseEmail } from '@/server/services/people';
import { takeGuestCheckoutAttempt } from '@/server/services/rate-limit';
import {
  computeOrderFees,
  buildFeeContext,
  entriesSubtotalPence,
  classPricingInputs,
  amountChargedPence,
  type DogEntryInput,
} from '@/lib/fee-calc';
import {
  computeRegionalOrderFees,
  resolveClassFlatFee,
  type RegionalDogEntryInput,
  type RegionalFeeContext,
} from '@/lib/regional-fee-calc';
import { entryRequirements, pedigreeRequirementsMissing, entryBlockedMessage } from '@/lib/entry-requirements';
import { hasJudgingConflict } from '@/lib/judge-exhibitor-conflict';
import { entryAgeError } from '@/lib/date-utils';
import { PARKING_KINDS } from '@/lib/sundry-kind';
import { isExtrasOnlyOrder } from '@/lib/extras-only-order';
import { atcNumberForShow } from '@/lib/registration-flags';
import { feeBandShow } from '@/server/services/show-cc-breeds';
import { dogAccessCondition } from '@/server/dog-access';
import { groupBookingDetailsSchema, groupBookingInputSchema } from '@/lib/group-bookings';
import {
  isFiledForSomeoneElse,
  listMyGroupBookings,
  prepareGroupBookings,
  stageGroupBookings,
  updateGroupBookingAsBooker,
  writeOrderSundryLines,
} from '@/server/services/group-bookings';
import { scheduleCatalogueRefresh } from '@/server/services/catalogue-jobs';
import { progenyGroupConsentToStore } from '@/lib/progeny-groups';

/** Kennel Group details, one per group booked (British Sieger).
 *  Checked against the group lines by the one writer, services/group-bookings. */
const groupBookingsInput = z.array(groupBookingInputSchema).max(20).default([]);

const cartEntrySchema = z.object({
  entryType: z.enum(['standard', 'junior_handler']).default('standard'),
  dogId: z.string().uuid().optional(),
  classIds: z.array(z.string().uuid()),
  isNfc: z.boolean().default(false),
  // RKC registration flags — per entry, because the status is judged as at
  // the entry closing date (see entries.naf/taf/cnaf).
  naf: z.boolean().default(false),
  taf: z.boolean().default(false),
  cnaf: z.boolean().default(false),
  atcNumber: z.string().max(32).optional(),
  /** Regional shows: the Progeny Group tickbox (lib/progeny-groups.ts).
   *  Stored only where it applies - progenyGroupConsentToStore. */
  progenyGroupConsent: z.boolean().default(false),
  // Junior handler fields
  handlerName: z.string().optional(),
  handlerDob: z.string().optional(),
  handlerKcNumber: z.string().optional(),
});

/** What a checkout asks for — the signed-in `checkout` and, with no entries,
 *  the signed-out `guestCheckout` both parse through it, so every default and
 *  the extras-only blanking in placeOrder apply to both. */
const checkoutInputSchema = z.object({
  showId: z.string().uuid(),
  // May be empty: a signed-in user can buy extras (catalogue, parking
  // pass...) with no dog at all — Mandy, 15 Oct 2026. The refine below
  // keeps a cart with nothing in it out.
  entries: z.array(cartEntrySchema),
  catalogueRequested: z.boolean().default(false),
  /** RKC F(1).11.b.(6)/(8) — exhibitor right to withhold name/address from catalogue */
  withholdFromPublication: z.boolean().default(false),
  sundryItems: z.array(z.object({
    sundryItemId: z.string().uuid(),
    quantity: z.number().int().min(1),
  })).default([]),
  /** The details of each Kennel Group among sundryItems. */
  groupBookings: groupBookingsInput,
  /** Channel the exhibitor arrived from (from the show page's ?src= param). */
  referralSource: z
    .string()
    .regex(/^[a-z0-9_-]+$/i, 'invalid source')
    .max(32)
    .optional(),
  /** Discount group the exhibitor declared they belong to (e.g. Members). */
  discountGroupId: z.string().uuid().optional(),
  /** Regional (SV/WUSV) checkout declarations — self-declared, on trust.
   *  regionalMembership = the membership label the exhibitor ticked (must
   *  match a configured option); regionalMembershipNumber = the number
   *  given (never validated). */
  regionalMembership: z.string().max(120).optional(),
  regionalMembershipNumber: z.string().max(120).optional(),
  regionalFirstTimeExhibitor: z.boolean().default(false),
  /** Optional discretionary donation (pence, capped at £1000) plus the
   *  kennel affix to thank in the catalogue. Only honoured when the show
   *  enables donations. */
  donationPence: z.number().int().min(0).max(100_000).default(0),
  donationAffix: z.string().max(120).optional(),
}).refine((v) => v.entries.length > 0 || v.sundryItems.length > 0, {
  message: 'Choose a dog, a junior handler or at least one extra',
  path: ['entries'],
});

type CheckoutInput = z.infer<typeof checkoutInputSchema>;

/**
 * Cancel checkouts that were abandoned — their pending entries, the orders,
 * and their open Stripe PaymentIntents, so a checkout still open in another
 * tab (or a delayed/async payment method) can't charge the customer for an
 * order we've just cancelled (bug hunt #3). ONE owner: the signed-in stale
 * cleanup and the guest path's proven previous order both come here.
 */
async function cancelAbandonedOrders(
  db: Database,
  abandoned: { id: string; stripePaymentIntentId: string | null }[],
) {
  if (abandoned.length === 0) return;
  const ids = abandoned.map((o) => o.id);
  // Soft-delete stale entries so they don't block duplicate checks
  await db
    .update(entries)
    .set({ deletedAt: new Date(), status: 'cancelled' })
    .where(
      and(
        inArray(entries.orderId, ids),
        eq(entries.status, 'pending'),
        isNull(entries.deletedAt)
      )
    );
  await db.update(orders).set({ status: 'cancelled' }).where(inArray(orders.id, ids));
  for (const o of abandoned) {
    if (o.stripePaymentIntentId) {
      await cancelPaymentIntent(o.stripePaymentIntentId);
    }
  }
}

/**
 * Place an order: validate the cart, price it, write the order, entries and
 * extras, and open the Stripe payment (or confirm a £0 order). ONE owner of
 * checkout — the signed-in `checkout` and the signed-out `guestCheckout`
 * (Mandy, 15 Oct 2026: extras with no dog and no sign-in) both call it.
 *
 * `exhibitorId` is the person the order is filed under. `cancelStaleOrders`
 * cancels that person's other open checkouts at this show; only a signed-in
 * caller may do that — on the guest path the person is whoever owns the typed
 * email, so it would let anyone cancel someone else's payment.
 */
async function placeOrder(
  db: Database,
  exhibitorId: string,
  rawInput: CheckoutInput,
  opts: { cancelStaleOrders: boolean; buyer: 'signed_in' | 'guest' },
) {
  // An order with NO entries is "extras only" (Mandy, 15 Oct 2026). Every
  // field that belongs to the dog side of the form — regional membership
  // and first-timer ticks, the discount group, the regional donation box,
  // the catalogue request and the withhold-from-catalogue tick — is
  // dropped here, once, because the wizard hides that whole block and a
  // direct API call must not be able to use it either.
  const hasEntries = rawInput.entries.length > 0;
  const input = hasEntries
    ? rawInput
    : {
        ...rawInput,
        regionalMembership: undefined,
        regionalMembershipNumber: undefined,
        regionalFirstTimeExhibitor: false,
        discountGroupId: undefined,
        donationPence: 0,
        donationAffix: undefined,
        catalogueRequested: false,
        withholdFromPublication: false,
      };

  // Validate show is accepting entries. Remi is merchant of record —
  // exhibitor entry fees land in Remi's Stripe balance and are paid
  // out to the club by BACS after the show. No need to fetch the
  // host org's payment config here.
  const show = await db.query.shows.findFirst({
    where: eq(shows.id, input.showId),
  });

  if (!show) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
  }

  // ONE owner for "is this show still accepting entries" — entryWindowOpen
  // (lib/show-status.ts). Also used by entries.create, priceEntryClassChange
  // (class-change top-ups) and priceOrderExtras (extras purchases).
  if (!entryWindowOpen(show)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Show is not accepting entries',
    });
  }

  // Validate all dogs belong to (or are co-owned by) the caller
  const dogIds = input.entries
    .filter((e) => e.entryType === 'standard' && e.dogId)
    .map((e) => e.dogId!);

  if (dogIds.length > 0) {
    const userDogs = await db.query.dogs.findMany({
      where: and(
        inArray(dogs.id, dogIds),
        dogAccessCondition(db, exhibitorId),
        isNull(dogs.deletedAt)
      ),
      with: { breed: true },
    });

    if (userDogs.length !== new Set(dogIds).size) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'One or more dogs not found or not owned by you',
      });
    }

    // Baseline pedigree check — sire, dam, breeder and colour all print
    // in the show catalogue, so no dog can check out without them. Must
    // run before any Stripe payment intent is created below (a rejection
    // after payment would be worse than the original bug). Junior
    // handler entries have no dogId and skip this entirely. Deliberately
    // applies to NFC entries too — the SV `!isNfc` exemption elsewhere is
    // about competition eligibility (coat type, health tests); NFC dogs
    // still appear in the printed catalogue, so the same catalogue
    // reason applies regardless of isNfc.
    for (const entryInput of input.entries) {
      if (entryInput.entryType !== 'standard' || !entryInput.dogId) continue;
      const dog = userDogs.find((d) => d.id === entryInput.dogId);
      if (!dog) continue;
      const missing = pedigreeRequirementsMissing(dog);
      if (missing.length > 0) {
        const dogName = dog.registeredName ?? 'This dog';
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `${dogName} can't be entered yet — please add ${missing.join(', ')}. These print in the show catalogue.`,
        });
      }
    }

    // Breed validation for single-breed shows.
    // Primary source: the show's own breedId (set when the single-breed show is created).
    // Fallback: derive from show classes and judge assignments for legacy shows.
    if (show.showScope === 'single_breed') {
      const allowedBreedIds = new Set<string>();
      if (show.breedId) allowedBreedIds.add(show.breedId);

      // Fallback for shows without show.breedId set
      if (allowedBreedIds.size === 0) {
        const showClassRows = await db.query.showClasses.findMany({
          where: eq(showClasses.showId, input.showId),
          columns: { breedId: true },
        });
        const judgeAssignmentRows = await db.query.judgeAssignments.findMany({
          where: eq(judgeAssignments.showId, input.showId),
          columns: { breedId: true },
        });
        for (const sc of showClassRows) {
          if (sc.breedId) allowedBreedIds.add(sc.breedId);
        }
        for (const ja of judgeAssignmentRows) {
          if (ja.breedId) allowedBreedIds.add(ja.breedId);
        }
      }

      // If we found breed constraints, validate each dog
      if (allowedBreedIds.size > 0) {
        for (const dog of userDogs) {
          if (!allowedBreedIds.has(dog.breedId)) {
            const dogName = dog.registeredName ?? 'This dog';
            const breedName = dog.breed?.name ?? 'its breed';
            throw new TRPCError({
              code: 'BAD_REQUEST',
              message: `${dogName} (${breedName}) cannot be entered in this single-breed show. Only dogs of the show breed are eligible.`,
            });
          }
        }
      }
    }

    // Breed validation for individual classes (all show types)
    // Ensure each dog is only entered in classes matching its breed, or AV/unassigned classes
    // + (SV) enforce regional entry requirements (reg# + microchip for
    //   all dogs; health triad Junior+; working title for Working).
    for (const entryInput of input.entries) {
      if (entryInput.entryType !== 'standard' || !entryInput.dogId) continue;
      if (entryInput.classIds.length === 0) continue;
      const dog = userDogs.find((d) => d.id === entryInput.dogId);
      if (!dog) continue;

      const entryClasses = await db.query.showClasses.findMany({
        where: and(
          inArray(showClasses.id, entryInput.classIds),
          eq(showClasses.showId, input.showId)
        ),
        with: { classDefinition: true },
      });

      for (const sc of entryClasses) {
        // Classes with no breedId are AV (Any Variety) or universal — any breed is allowed
        // Junior handler classes also accept any breed
        if (!sc.breedId || sc.classDefinition.type === 'junior_handler') continue;
        if (sc.breedId !== dog.breedId) {
          const dogName = dog.registeredName ?? 'This dog';
          const breedName = dog.breed?.name ?? 'its breed';
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `${dogName} (${breedName}) cannot be entered in the class "${sc.classDefinition.name}" as it is restricted to a different breed.`,
          });
        }
      }

      // Regional entry requirements (Amanda 2026-05-28). Now via
      // entryRequirements, the ONE declaration — which adds the six
      // fields that used to be demanded only by this wizard's Next button
      // and by nothing on the server: coat type, registration body,
      // breeder town and postcode, and the sire's and dam's registration
      // numbers. No exhibitor loses an entry they could previously make,
      // because the wizard already stopped them; this closes the
      // direct-API hole and the secretary path (2026-09-11).
      //
      // Whether this half applies (regional show, competitive entry) is
      // entryRequirements' decision, not this loop's. The baseline pedigree
      // was already checked and thrown on above, before any payment intent.
      const svProfile = await db.query.dogSvProfile.findFirst({
        where: eq(dogSvProfile.dogId, dog.id),
      });
      const { sv: missing } = entryRequirements({
        dog,
        svProfile,
        showRuleset: show.showRuleset,
        entryType: entryInput.entryType,
        isNfc: entryInput.isNfc,
        classNames: entryClasses
          .map((sc) => sc.classDefinition?.name)
          .filter((n): n is string => !!n),
      });
      if (missing.length > 0) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: entryBlockedMessage(dog.registeredName, missing),
        });
      }
    }

    // RKC age validation: dogs must meet minimum age on show day.
    // Competition age is judged against the specific class(es) entered, so
    // Baby Puppy (4–6 months) isn't caught by the general 6-month floor.
    const showDate = new Date(show.startDate);
    const dogMap = new Map(userDogs.map((d) => [d.id, d]));

    const ageCheckClassIds = [
      ...new Set(input.entries.flatMap((e) => e.classIds)),
    ];
    const ageCheckClassRows = ageCheckClassIds.length
      ? await db.query.showClasses.findMany({
          where: and(
            inArray(showClasses.id, ageCheckClassIds),
            eq(showClasses.showId, input.showId),
          ),
          with: {
            classDefinition: {
              columns: {
                name: true,
                type: true,
                minAgeMonths: true,
                maxAgeMonths: true,
              },
            },
          },
        })
      : [];
    const ageCheckClassMap = new Map(
      ageCheckClassRows.map((sc) => [sc.id, sc.classDefinition]),
    );

    for (const entryInput of input.entries) {
      if (entryInput.entryType !== 'standard' || !entryInput.dogId) continue;
      const dog = dogMap.get(entryInput.dogId);
      if (!dog?.dateOfBirth) continue;

      const dob = new Date(dog.dateOfBirth);
      const dogName = dog.registeredName ?? 'This dog';

      // ONE owner for the NFC floor and the competition rule:
      // entryAgeError (src/lib/date-utils.ts).
      const ageError = entryAgeError({
        dogName,
        dob,
        showDate,
        isNfc: entryInput.isNfc,
        classes: entryInput.classIds
          .map((cid) => ageCheckClassMap.get(cid))
          .filter((c): c is NonNullable<typeof c> => !!c),
      });
      if (ageError) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: ageError });
      }
    }
  }

  // Limited show eligibility check (2026 RKC rule) — one owner:
  // getLimitedShowEligibility (src/server/services/limited-show-eligibility.ts).
  if (show.showType === 'limited' && dogIds.length > 0) {
    for (const dogId of [...new Set(dogIds)]) {
      const eligibility = await getLimitedShowEligibility(db, dogId);
      if (eligibility.ineligible) {
        const dog = await db.query.dogs.findFirst({
          where: eq(dogs.id, dogId),
          columns: { registeredName: true },
        });
        const name = dog?.registeredName ?? 'This dog';
        const message = eligibility.hasCC
          ? `${name} has won a CC and is ineligible for Limited shows`
          : `${name} has 5+ RCCs under different judges and is ineligible for Limited shows (2026 rule)`;
        throw new TRPCError({ code: 'BAD_REQUEST', message });
      }
    }
  }

  // Non-NFC entries must have at least one class
  for (const entryInput of input.entries) {
    if (!entryInput.isNfc && entryInput.classIds.length === 0) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'Each entry must have at least one class selected (unless entering NFC)',
      });
    }
  }

  // Clean up stale entries from previous abandoned/failed checkout attempts
  // so they don't block the current checkout. Signed-in callers only (see the
  // doc above): the guest path cancels just the one order it proves is its own.
  if (opts.cancelStaleOrders) {
    const staleOrders = await db.query.orders.findMany({
      where: and(
        eq(orders.showId, input.showId),
        eq(orders.exhibitorId, exhibitorId),
        inArray(orders.status, ['pending_payment', 'failed'])
      ),
      columns: { id: true, stripePaymentIntentId: true },
    });
    await cancelAbandonedOrders(db, staleOrders);
  }

  // WUSV / regional rule (Amanda 2026-05-26): a dog can be entered
  // in exactly ONE class at a regional show — the SV grading model
  // assigns one age/coat/sex class per dog by definition. Enforce
  // both axes of "one class per dog":
  //   (a) within this order, each standard entry must select one class
  //   (b) the dog must not already have a non-deleted entry on this show
  // NFC and junior-handler entries are exempt (NFC is by definition
  // not for grading; JH is a handler-skill class, not a dog class).
  if (show.showRuleset === 'wusv') {
    const seenDogIds = new Set<string>();
    for (const entryInput of input.entries) {
      if (entryInput.entryType !== 'standard' || entryInput.isNfc) continue;
      if (entryInput.classIds.length > 1) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'At a regional show, a dog can only be entered in one class. Please pick a single class for each dog.',
        });
      }
      if (entryInput.dogId) {
        if (seenDogIds.has(entryInput.dogId)) {
          const dog = await db.query.dogs.findFirst({
            where: eq(dogs.id, entryInput.dogId),
            columns: { registeredName: true },
          });
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `${dog?.registeredName ?? 'This dog'} appears twice in your cart. Each dog can only be entered once at a regional.`,
          });
        }
        seenDogIds.add(entryInput.dogId);

        if (await dogAlreadyOnRegional(db, entryInput.dogId, input.showId)) {
          const dog = await db.query.dogs.findFirst({
            where: eq(dogs.id, entryInput.dogId),
            columns: { registeredName: true },
          });
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `${dog?.registeredName ?? 'This dog'} is already entered in this regional show. Each dog can only be entered once at a regional.`,
          });
        }
      }
    }
  }

  // Check for duplicate classes against confirmed entries only
  // (pending entries from previous attempts have been cleaned up above)
  for (const entryInput of input.entries) {
    if (entryInput.entryType === 'standard' && entryInput.dogId) {
      const existingEntry = await db.query.entries.findFirst({
        where: and(
          eq(entries.dogId, entryInput.dogId),
          eq(entries.showId, input.showId),
          isNull(entries.deletedAt),
          eq(entries.status, 'confirmed')
        ),
        with: { entryClasses: true },
      });

      if (existingEntry) {
        const existingClassIds = new Set(existingEntry.entryClasses.map((ec) => ec.showClassId));
        const duplicateClassIds = entryInput.classIds.filter((id) => existingClassIds.has(id));

        if (duplicateClassIds.length > 0) {
          const dog = await db.query.dogs.findFirst({
            where: eq(dogs.id, entryInput.dogId),
          });
          const dupClasses = await db.query.showClasses.findMany({
            where: inArray(showClasses.id, duplicateClassIds),
            with: { classDefinition: true },
          });
          const classNames = dupClasses.map((c) => c.classDefinition.name).join(', ');
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `${dog?.registeredName ?? 'This dog'} is already entered in: ${classNames}`,
          });
        }
      }
    }
  }

  // Judge conflict check: a judge can't exhibit in classes they judge.
  // Junior Handling judges assess the handler, not the dog, so a JH-only
  // judge IS allowed to enter (Amanda 2026-06-01). See hasJudgingConflict.
  // Only when there are entries: a judge may buy a catalogue or sponsor a
  // class (extras only, no dog — Mandy, 15 Oct 2026).
  const exhibitor = hasEntries
    ? await db.query.users.findFirst({
        where: eq(users.id, exhibitorId),
        columns: { name: true },
      })
    : undefined;
  if (exhibitor?.name) {
    const assignedJudges = await db.query.judgeAssignments.findMany({
      where: eq(judgeAssignments.showId, input.showId),
      with: { judge: { columns: { name: true } } },
    });
    if (hasJudgingConflict(assignedJudges, exhibitor.name)) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: 'You appear to be assigned as a judge at this show. Judges cannot exhibit dogs at shows they are judging.',
      });
    }
  }

  // Collect all class IDs and validate
  const allClassIds = input.entries.flatMap((e) => e.classIds);
  const classMap = new Map<
    string,
    { id: string; entryFee: number; breedId: string | null; classDefinition?: { name: string; type: string } | null }
  >();

  if (allClassIds.length > 0) {
    const selectedClasses = await db.query.showClasses.findMany({
      where: and(
        inArray(showClasses.id, allClassIds),
        eq(showClasses.showId, input.showId)
      ),
      with: { classDefinition: { columns: { name: true, type: true } } },
    });

    for (const sc of selectedClasses) {
      classMap.set(sc.id, sc);
    }

    // Verify all requested classes exist
    for (const classId of allClassIds) {
      if (!classMap.has(classId)) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `Invalid class ID: ${classId}`,
        });
      }
    }
  }

  // What the declared membership means — an RKC discount group (member
  // rates + member multi-dog package) or a regional membership. ONE owner,
  // shared with the secretary's Add Entry: resolveEntryMembership.
  const membership = await resolveEntryMembership(db, show, {
    discountGroupId: input.discountGroupId,
    regionalMembership: input.regionalMembership,
  });

  // Regional (SV/WUSV) shows price on a tiered per-DISTINCT-DOG scale with a
  // member column — a different model from the RKC first/subsequent-class
  // fees, so they take their own engine (Mandy 2026-07-02). Falls back to
  // the standard RKC path when a regional show has no fee config set yet.
  const regionalCfg =
    show.showRuleset === 'wusv' ? show.regionalFeeConfig : null;
  const isRegional = regionalCfg != null;

  // The declared regional membership (resolveEntryMembership above): its
  // own schedule if it has one, else the member column. Self-declared — on
  // trust.
  const regionalMembershipLabel = membership.regionalLabel;
  const regionalFirstTime =
    isRegional &&
    input.regionalFirstTimeExhibitor &&
    !!regionalCfg.firstTimeEnabled;

  // Per-entry fee breakdown, shared by the order total and the entry_classes
  // rows below — sourced from whichever engine applies.
  let entriesSubtotal = 0;
  let perEntryBreakdown: { fee: number; perClassFees: number[] }[] | null = null;
  // Late online entry surcharge — RKC engine path only (computeOrderFees
  // decides it; regional shows and the legacy per-class fallback never
  // charge it). Club money, inside entriesSubtotal → totalAmount, and kept on
  // the order so every receipt and the settlement can itemise it.
  let lateEntrySurchargeTotalPence = 0;

  if (isRegional) {
    // Dogs this exhibitor already has at this show count towards the scale —
    // the discount is per exhibitor per show, not per basket (Mandy
    // 2026-09-16). ONE owner: countPriorRegionalPayingDogs.
    const regionalCtx: RegionalFeeContext = {
      tiers: membership.regionalTiers ?? regionalCfg.tiers,
      isMember: membership.regionalIsMember,
      firstTimeExhibitor: regionalFirstTime,
      firstTimeFeePence: regionalCfg.firstTimeFeePence ?? 0,
      juniorHandlerFeePence: show.juniorHandlerFee ?? 0,
      priorPayingDogCount: hasEntries
        ? await countPriorRegionalPayingDogs(db, {
            showId: input.showId,
            exhibitorId: exhibitorId,
          })
        : 0,
    };
    // Regional dogs sit in exactly one class; a Baby Puppy class priced
    // away from the scale charges flat (Mandy 2026-07-10).
    const regionalEntries: RegionalDogEntryInput[] = input.entries.map((e, i) => ({
      key: String(i),
      kind: e.entryType === 'junior_handler' ? 'junior_handler' : 'standard',
      flatFeePence: resolveClassFlatFee(e.classIds[0], classMap, regionalCfg.tiers),
    }));
    const regionalResult = computeRegionalOrderFees(regionalEntries, regionalCtx);
    entriesSubtotal = regionalResult.entriesTotal;
    perEntryBreakdown = regionalResult.perEntry.map((e) => ({
      fee: e.fee,
      perClassFees: e.perClassFees,
    }));
  } else {
    // Standard RKC path — first/subsequent class fees + optional discount
    // group + multi-dog package. Legacy per-class fallback for shows that
    // pre-date show-level fees.
    // Which breeds have CCs here — ONE owner, feeBandShow.
    const bandShow = await feeBandShow(db, show);
    const dogEntries: DogEntryInput[] = input.entries.map((e, i) => ({
      key: String(i),
      kind:
        e.entryType === 'junior_handler'
          ? 'junior_handler'
          : e.isNfc
            ? 'nfc'
            : 'standard',
      classCount: e.classIds.length,
      // Special Award Classes charge their own fee; every other class its
      // first-entry band (CC breed / other breed / stakes-or-AV). ONE owner:
      // classPricingInputs. Aligned to classIds order so perClassFees[idx]
      // matches.
      classPricing: classPricingInputs(e.classIds.map((cid) => classMap.get(cid)), bandShow),
      // For the late-entry surcharge's once-per-dog rule.
      dogId: e.entryType === 'standard' ? e.dogId ?? null : null,
    }));
    const usePerClassFallback = show.firstEntryFee == null;
    // Dogs this exhibitor already has at this show count toward the
    // multi-dog package — per exhibitor per show, not per basket (Mandy
    // 2026-09-28). ONE owner: priorPackageStanding.
    const feeResult = usePerClassFallback
      ? null
      : computeOrderFees(
          dogEntries,
          // ONE owner for the fee context: buildFeeContext (lib/fee-calc).
          buildFeeContext({
            show,
            discountGroup: membership.discountGroup,
            prior: hasEntries
              ? await priorPackageStanding(db, {
                  showId: input.showId,
                  exhibitorId: exhibitorId,
                  show,
                })
              : undefined,
            // An online basket checked out NOW (server time — never the
            // client's): the late-entry surcharge is due on each NEW paying
            // dog when the show charges one and its date has come. Dogs
            // already at the show (any basket, any owner) never pay it twice.
            lateEntry: await onlineCheckoutLateEntryNow(db, { show, dogIds }),
          }),
        );
    if (feeResult) {
      // Entry fees + late-entry surcharge — ONE sum, entriesSubtotalPence.
      entriesSubtotal = entriesSubtotalPence(feeResult);
      lateEntrySurchargeTotalPence = feeResult.lateEntrySurchargePence;
      perEntryBreakdown = feeResult.perEntry.map((e) => ({
        fee: e.fee,
        perClassFees: e.perClassFees,
      }));
    } else {
      for (const entry of input.entries) {
        for (const classId of entry.classIds) {
          entriesSubtotal += classMap.get(classId)!.entryFee;
        }
      }
    }
  }

  // Discretionary donation — only honoured when the show enables it.
  const donationPence =
    isRegional && regionalCfg.donationsEnabled ? input.donationPence : 0;

  let totalAmount = entriesSubtotal + donationPence;

  // Validate and calculate sundry items — ONE owner:
  // validateSundrySelection (src/server/services/sundry-selection.ts).
  // Quantities are aggregated per item before the maxPerOrder check
  // there, so the cap can't be bypassed by splitting a quantity across
  // duplicate cart lines — e.g. two lines of 2 when maxPerOrder is 2
  // (bug hunt #27).
  const sundrySelection = await validateSundrySelection(db, {
    showId: input.showId,
    items: input.sundryItems,
  });
  // Checkout enforces every rule and keeps the same messages it always
  // has: not_found/wrong_show/disabled collapse into one generic
  // message, over_max gets its own. Only the FIRST violation is
  // reported, matching the old inline loop which threw as soon as it
  // hit a problem.
  const firstViolation = sundrySelection.violations[0];
  if (firstViolation) {
    throw sundryViolationError(firstViolation);
  }

  const validatedSundryItems = sundrySelection.items.map((i) => ({
    sundryItemId: i.sundryItemId,
    quantity: i.quantity,
    unitPrice: i.unitPrice,
  }));
  const sundryTotal = validatedSundryItems.reduce(
    (sum, i) => sum + i.unitPrice * i.quantity,
    0
  );

  totalAmount += sundryTotal;

  // Kennel Group details must match the group lines - checked now,
  // before the order or any payment exists, by the same function the writer
  // runs (services/group-bookings.ts).
  await prepareGroupBookings(db, { lines: validatedSundryItems, groupBookings: input.groupBookings });

  // Platform handling fee (£1 + 1% of subtotal) — the exhibitor pays
  // totalAmount + platformFee at Stripe. Fee is 0 for £0 orders so
  // free entries bypass Stripe entirely.
  const platformFeePence =
    totalAmount === 0 ? 0 : calculatePlatformFee(totalAmount);

  // Create order
  const [order] = await db
    .insert(orders)
    .values({
      showId: input.showId,
      exhibitorId: exhibitorId,
      status: 'pending_payment',
      totalAmount,
      platformFeePence,
      donationPence,
      lateEntrySurchargeTotalPence,
      donationAffix:
        donationPence > 0 ? input.donationAffix?.trim() || null : null,
      referralSource: input.referralSource?.toLowerCase() ?? null,
      discountGroupId: membership.discountGroupId,
      regionalMembership: regionalMembershipLabel,
      regionalMembershipNumber:
        regionalMembershipLabel && input.regionalMembershipNumber
          ? input.regionalMembershipNumber
          : null,
      regionalFirstTimeExhibitor: regionalFirstTime,
    })
    .returning();

  // Create entries and entry classes
  const createdEntries: { id: string; dogId: string | null }[] = [];

  for (let entryIdx = 0; entryIdx < input.entries.length; entryIdx++) {
    const entryInput = input.entries[entryIdx]!;
    // Fee comes from the canonical engine breakdown when available (RKC or
    // regional). The legacy per-class fallback re-sums classMap to match.
    const feeBreak = perEntryBreakdown?.[entryIdx];
    const entryFee = feeBreak
      ? feeBreak.fee
      : entryInput.classIds.reduce(
          (sum, cid) => sum + (classMap.get(cid)?.entryFee ?? 0),
          0,
        );

    const [entry] = await db
      .insert(entries)
      .values({
        showId: input.showId,
        dogId: entryInput.dogId ?? null,
        exhibitorId: exhibitorId,
        orderId: order!.id,
        entryType: entryInput.entryType,
        isNfc: entryInput.isNfc,
        status: 'pending',
        totalFee: entryFee,
        catalogueRequested: input.catalogueRequested,
        withholdFromPublication: input.withholdFromPublication,
        // Per-entry (not per-order like the two above): each dog has its
        // own RKC paperwork position.
        naf: entryInput.naf,
        taf: entryInput.taf,
        cnaf: entryInput.cnaf,
        atcNumber: atcNumberForShow(entryInput.atcNumber, show.showRuleset),
        progenyGroupConsent: progenyGroupConsentToStore(
          { showRuleset: show.showRuleset, entryType: entryInput.entryType, hasDog: !!entryInput.dogId },
          entryInput.progenyGroupConsent,
        ),
      })
      .returning();

    createdEntries.push({
      id: entry!.id,
      dogId: entryInput.dogId ?? null,
    });

    // Create entry classes with per-class fees. The sum of these must
    // match entries.total_fee above — the JH and NFC branches have to
    // stay aligned between the two loops or the financial "Entries by
    // Class" breakdown disagrees with the order-level revenue.
    // NFC entries can legitimately have zero classes — skip the insert
    // in that case (Drizzle's .values([]) throws "values() must be
    // called with at least one value").
    if (entryInput.classIds.length > 0) {
      await db.insert(entryClasses).values(
        entryInput.classIds.map((cid, idx) => {
          // Service-computed per-class fees keep the entry_classes rows
          // in sync with entries.total_fee even when the multi-dog
          // package splits across paying dogs.
          const classFee = feeBreak
            ? (feeBreak.perClassFees[idx] ?? 0)
            : (classMap.get(cid)?.entryFee ?? 0);
          return {
            entryId: entry!.id,
            showClassId: cid,
            fee: classFee,
          };
        })
      );
    }

    // Create junior handler details if applicable
    if (
      entryInput.entryType === 'junior_handler' &&
      entryInput.handlerName
    ) {
      await db.insert(juniorHandlerDetails).values({
        entryId: entry!.id,
        handlerName: entryInput.handlerName,
        dateOfBirth: entryInput.handlerDob!,
        kcNumber: entryInput.handlerKcNumber ?? null,
      });
    }

    // Create audit log
    await db.insert(entryAuditLog).values({
      entryId: entry!.id,
      action: 'created',
      userId: exhibitorId,
      changes: {
        classIds: entryInput.classIds,
        entryType: entryInput.entryType,
      },
    });
  }

  // Create order sundry items (and each group's details) - the one writer.
  await writeOrderSundryLines(db, {
    orderId: order!.id,
    lines: validatedSundryItems,
    groupBookings: input.groupBookings,
  });

  // Free entries (£0) — skip Stripe, auto-confirm
  if (totalAmount === 0) {
    await db
      .update(orders)
      .set({ status: 'paid' })
      .where(eq(orders.id, order!.id));

    // Confirm all entries immediately
    for (const entry of createdEntries) {
      await db
        .update(entries)
        .set({ status: 'confirmed' })
        .where(eq(entries.id, entry.id));
    }

    // Same as the paid path: a confirmed entry needs a catalogue number or
    // it never reaches the catalogue. Non-fatal — the entries are already
    // committed, so a numbering hiccup mustn't fail the exhibitor's booking.
    try {
      await syncCatalogueNumbers(db, input.showId);
    } catch (err) {
      console.error(`[orders] syncCatalogueNumbers failed for show ${input.showId}:`, err);
    }

    // A free order never reaches the Stripe webhook, so tell the exhibitor
    // and the secretary here — the same one owner the webhook calls. Until
    // 15 Oct 2026 free orders (mostly junior handlers) got no email at all.
    // Non-blocking: it never rejects and must not slow the checkout.
    void sendOrderPaidEmails(order!.id);

    return {
      clientSecret: null,
      orderId: order!.id,
      totalAmount: 0,
      entryCount: createdEntries.length,
      freeEntry: true,
    };
  }

  // Gross = what the exhibitor is charged (subtotal + £1+1% handling
  // fee). Money lands in Remi's platform Stripe account; the
  // subtotal is forwarded to the club by BACS after entries close.
  // The platformFeePence column on orders + the metadata below keep
  // the two components separable for reconciliation and payouts.
  const grossAmount = amountChargedPence(totalAmount, platformFeePence);

  const paymentIntent = await createPaymentIntent(grossAmount, {
    orderId: order!.id,
    showId: input.showId,
    exhibitorId,
    buyer: opts.buyer,
    entryCount: String(input.entries.length),
    platformFeePence: String(platformFeePence),
    subtotalPence: String(totalAmount),
    lateEntrySurchargePence: String(lateEntrySurchargeTotalPence),
  });

  // Update order with Stripe PI ID
  await db
    .update(orders)
    .set({ stripePaymentIntentId: paymentIntent.id })
    .where(eq(orders.id, order!.id));

  // Create payment record. amount here reflects what the exhibitor
  // is being charged (gross) so the sum reconciles with Stripe's
  // own balance transactions.
  await db.insert(payments).values({
    orderId: order!.id,
    stripePaymentId: paymentIntent.id,
    amount: grossAmount,
    status: 'pending',
    type: 'initial',
  });

  return {
    clientSecret: paymentIntent.client_secret!,
    orderId: order!.id,
    totalAmount,
    platformFeePence,
    grossAmount,
    lateEntrySurchargeTotalPence,
    entryCount: createdEntries.length,
    freeEntry: false,
  };
}

/** What buying extras WITHOUT signing in asks for. There is no entries field
 *  at all: a dog or a junior handler always needs a sign-in (Mandy, 15 Oct
 *  2026), and a hand-made request can't add one. */
const guestCheckoutInputSchema = z.object({
  showId: z.string().uuid(),
  sundryItems: z
    .array(z.object({ sundryItemId: z.string().uuid(), quantity: z.number().int().min(1) }))
    .min(1),
  groupBookings: groupBookingsInput,
  referralSource: z.string().regex(/^[a-z0-9_-]+$/i).max(32).optional(),
  buyer: z.object({
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(254),
  }),
  /** The browser's last guest checkout at this show, to cancel if still open. */
  previousOrder: z
    .object({ orderId: z.string().uuid(), clientSecret: z.string().min(1).max(500) })
    .optional(),
});

/**
 * Cancel a guest's earlier checkout — but only one this browser can PROVE is
 * its own, by holding that payment's client secret (which only the browser
 * that opened it was given). It need not be the same person: a guest who goes
 * Back and types a different email still has the old payment open. Anything
 * that doesn't check out is left alone; the new checkout goes ahead either way.
 */
async function cancelProvenPreviousOrder(
  db: Database,
  showId: string,
  previous: { orderId: string; clientSecret: string },
) {
  const order = await db.query.orders.findFirst({
    where: and(
      eq(orders.id, previous.orderId),
      eq(orders.showId, showId),
      eq(orders.status, 'pending_payment'),
    ),
    columns: { id: true, stripePaymentIntentId: true },
  });
  if (!order?.stripePaymentIntentId) return;
  if (!previous.clientSecret.startsWith(`${order.stripePaymentIntentId}_secret_`)) return;
  const intent = await retrievePaymentIntent(order.stripePaymentIntentId);
  if (!intent || intent.client_secret !== previous.clientSecret) return;
  await cancelAbandonedOrders(db, [order]);
}

export const ordersRouter = createTRPCRouter({
  checkout: protectedProcedure
    .input(checkoutInputSchema)
    .mutation(({ ctx, input }) =>
      placeOrder(ctx.db, ctx.session.user.id, input, { cancelStaleOrders: true, buyer: 'signed_in' }),
    ),

  /**
   * Buy extras — a catalogue, a parking pass — WITHOUT signing in (Mandy,
   * 15 Oct 2026: "Just extras, no dog" asks only for a name and an email).
   * The order is filed under the person with that email, found or created by
   * the one owner (services/people.ts); they are never signed in by it, and
   * the answer is the same whether the email was already on Remi or not, so
   * it can't be used to find out who has an account. Everything else — the
   * entry window, the extras rules, the price, Stripe, the emails — is the
   * one checkout, placeOrder.
   */
  guestCheckout: publicProcedure
    .input(guestCheckoutInputSchema)
    .mutation(async ({ ctx, input }) => {
      if (ctx.session) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: "You're signed in, so please use the normal checkout.",
        });
      }
      if (!takeGuestCheckoutAttempt({ ip: ctx.clientIp ?? null, email: normaliseEmail(input.buyer.email) })) {
        throw new TRPCError({
          code: 'TOO_MANY_REQUESTS',
          message: 'Too many tries. Please wait a few minutes and try again.',
        });
      }

      const { person } = await findOrCreatePersonByEmail(ctx.db, input.buyer);
      if (input.previousOrder) {
        await cancelProvenPreviousOrder(ctx.db, input.showId, input.previousOrder);
      }

      return placeOrder(
        ctx.db,
        person.id,
        checkoutInputSchema.parse({
          showId: input.showId,
          entries: [],
          sundryItems: input.sundryItems,
          groupBookings: input.groupBookings,
          referralSource: input.referralSource,
        }),
        { cancelStaleOrders: false, buyer: 'guest' },
      );
    }),

  getById: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const order = await ctx.db.query.orders.findFirst({
        where: eq(orders.id, input.id),
        with: {
          show: {
            columns: SHOW_COLUMNS_FOR_PUBLIC_INCLUDE,
            with: {
              organisation: { columns: publicOrgColumns },
              venue: true,
            },
          },
          entries: {
            with: {
              dog: { with: { breed: true } },
              entryClasses: {
                with: {
                  showClass: { with: { classDefinition: true } },
                },
              },
              juniorHandlerDetails: true,
            },
          },
          payments: true,
          orderSundryItems: {
            with: { sundryItem: true },
          },
        },
      });

      if (!order) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Order not found' });
      }

      if (order.exhibitorId !== ctx.session.user.id) {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'Not your order' });
      }

      return order;
    }),

  // ── Extras on an existing (paid) entry's order ────────────────────
  // Design doc: research/DESIGN-add-extras-to-entry-2026-09-21.md.
  // Pricing has ONE owner: priceOrderExtras (mirrors priceEntryClassChange,
  // the class-change top-up owner). previewExtras calls it read-only;
  // addExtras calls it then does the writes — free items land immediately,
  // anything with a cost is DEFERRED into a PaymentIntent's metadata and
  // applied by the Stripe webhook on success (same pattern as the
  // entries.update upgrade branch), so an abandoned top-up can't leave the
  // exhibitor with free extras or overstate the club's revenue.
  previewExtras: protectedProcedure
    .input(
      z.object({
        orderId: z.string().uuid(),
        items: z.array(
          z.object({
            sundryItemId: z.string().uuid(),
            quantity: z.number().int().min(1),
          })
        ),
      })
    )
    .query(async ({ ctx, input }) => {
      const pricing = await priceOrderExtras(ctx.db, {
        orderId: input.orderId,
        userId: ctx.session.user.id,
        items: input.items,
      });

      return {
        lines: pricing.lines,
        subtotalPence: pricing.subtotalPence,
        platformFeePence: pricing.platformFeePence,
        grossPence: pricing.grossPence,
        requiresPayment: pricing.requiresPayment,
      };
    }),

  addExtras: protectedProcedure
    .input(
      z.object({
        orderId: z.string().uuid(),
        // The entry the exhibitor came from — carried through to the
        // PaymentIntent metadata purely so the webhook/audit log has an
        // entryId to attribute the purchase to (entry_audit_log.entryId is
        // NOT NULL). Must belong to this order.
        entryId: z.string().uuid(),
        items: z.array(
          z.object({
            sundryItemId: z.string().uuid(),
            quantity: z.number().int().min(1),
          })
        ).min(1),
        /** The details of each Kennel Group among items. */
        groupBookings: groupBookingsInput,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const pricing = await priceOrderExtras(ctx.db, {
        orderId: input.orderId,
        userId: ctx.session.user.id,
        items: input.items,
      });

      // The entry the exhibitor came from must actually belong to this
      // order — covers both "entry without order" and a mismatched/foreign
      // entryId with one clear error, same shape as priceOrderExtras' own
      // ownership checks.
      const entry = await ctx.db.query.entries.findFirst({
        where: and(eq(entries.id, input.entryId), isNull(entries.deletedAt)),
        columns: { id: true, orderId: true },
      });
      if (!entry || entry.orderId !== input.orderId) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Entry not found for this order — please contact the show secretary.',
        });
      }

      // Group details must match the group lines - refused here, before any
      // write or payment (services/group-bookings.ts, the one writer).
      await prepareGroupBookings(ctx.db, { lines: pricing.lines, groupBookings: input.groupBookings });

      // Free-only extras (gross 0): apply immediately, no Stripe involved.
      if (pricing.grossPence === 0) {
        const { orderSundryItemIds } = await writeOrderSundryLines(ctx.db, {
          orderId: input.orderId,
          lines: pricing.lines,
          groupBookings: input.groupBookings,
        });

        await ctx.db
          .update(orders)
          .set({
            totalAmount: sql`${orders.totalAmount} + ${pricing.subtotalPence}`,
            platformFeePence: sql`${orders.platformFeePence} + ${pricing.platformFeePence}`,
          })
          .where(eq(orders.id, input.orderId));

        await ctx.db.insert(entryAuditLog).values({
          entryId: input.entryId,
          action: 'extras_added',
          userId: ctx.session.user.id,
          changes: {
            via: 'extras_free',
            items: pricing.lines,
            subtotalPence: pricing.subtotalPence,
            platformFeePence: pricing.platformFeePence,
          },
        });

        sendExtrasAddedEmail(input.orderId, input.entryId, pricing.lines, pricing.platformFeePence, orderSundryItemIds).catch((err) =>
          console.error('[orders.addExtras] Extras email failed:', err)
        );

        return { requiresPayment: false as const };
      }

      // Paid extras: stage the purchase in the PaymentIntent metadata and
      // defer applying it until the webhook sees the payment succeed.
      const pendingExtras = pricing.lines
        .map((l) => `${l.sundryItemId}:${l.quantity}:${l.unitPrice}`)
        .join(',');
      if (pendingExtras.length > 480) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Too many extras to add online — please contact the show secretary.',
        });
      }

      const pi = await createPaymentIntent(pricing.grossPence, {
        type: 'extras',
        orderId: input.orderId,
        showId: pricing.order.showId,
        exhibitorId: ctx.session.user.id,
        entryId: input.entryId,
        platformFeePence: String(pricing.platformFeePence),
        subtotalPence: String(pricing.subtotalPence),
        pendingExtras,
      });

      const [stagingPayment] = await ctx.db.insert(payments).values({
        orderId: input.orderId,
        entryId: input.entryId,
        stripePaymentId: pi.id,
        amount: pricing.grossPence,
        status: 'pending',
        type: 'adjustment',
      }).returning({ id: payments.id });

      // The webhook writes the lines on success; any group details are held
      // against this payment until then (invisible until linked).
      if (input.groupBookings.length > 0) {
        await stageGroupBookings(ctx.db, {
          orderId: input.orderId,
          paymentId: stagingPayment!.id,
          lines: pricing.lines,
          groupBookings: input.groupBookings,
        });
      }

      return {
        requiresPayment: true as const,
        clientSecret: pi.client_secret!,
      };
    }),

  list: protectedProcedure
    .input(
      z.object({
        limit: z.number().min(1).max(50).default(20),
        cursor: z.number().min(0).default(0),
      })
    )
    .query(async ({ ctx, input }) => {
      const where = eq(orders.exhibitorId, ctx.session.user.id);

      const items = await ctx.db.query.orders.findMany({
        where,
        with: {
          show: { columns: SHOW_COLUMNS_FOR_PUBLIC_INCLUDE, with: { venue: true } },
          entries: {
            with: {
              dog: true,
            },
          },
        },
        orderBy: [desc(orders.createdAt)],
        limit: input.limit,
        offset: input.cursor,
      });

      const countResult = await ctx.db
        .select({ count: sql<number>`count(*)` })
        .from(orders)
        .where(where);

      return {
        items,
        total: Number(countResult[0]?.count ?? 0),
        nextCursor:
          input.cursor + input.limit < Number(countResult[0]?.count ?? 0)
            ? input.cursor + input.limit
            : null,
      };
    }),

  /** The signed-in person's own Kennel Groups (names only), each
   *  saying whether they can still change it (entries open). */
  myGroupBookings: protectedProcedure.query(({ ctx }) => listMyGroupBookings(ctx.db, ctx.session.user.id)),

  /** The booker changes their own group while entries are open - the same
   *  writer as the secretary's edit (services/group-bookings.ts). */
  updateMyGroupBooking: protectedProcedure
    .input(z.object({ id: z.string().uuid(), details: groupBookingDetailsSchema }))
    .mutation(async ({ ctx, input }) => {
      const updated = await updateGroupBookingAsBooker(ctx.db, {
        id: input.id,
        userId: ctx.session.user.id,
        details: input.details,
      });
      scheduleCatalogueRefresh(ctx.db, updated.showId, 'group-booking-update');
      return updated;
    }),

  // Orders the calling exhibitor placed for extras ONLY — a catalogue, parking
  // pass etc. bought with no dog (Mandy, 15 Oct 2026). My Entries is built
  // from entries, so without this an extras-only buyer would see "No entries
  // yet" and could never reach their catalogue link or parking pass. An
  // "extras-only order" is: paid, at least one sundry line, and NO entry with
  // deletedAt IS NULL. A withdrawn dog keeps its entry row (status
  // 'withdrawn', deletedAt NULL), so its order keeps its dog card and is NOT
  // listed here. Scoped to the caller; the show is the public-column subset,
  // never the organisation.
  myExtrasOnlyOrders: protectedProcedure.query(async ({ ctx }) => {
    const paidOrders = await ctx.db.query.orders.findMany({
      where: and(eq(orders.exhibitorId, ctx.session.user.id), eq(orders.status, 'paid')),
      with: {
        show: {
          columns: SHOW_COLUMNS_FOR_PUBLIC_INCLUDE,
          with: { venue: { columns: { name: true } } },
        },
        entries: { columns: { id: true, deletedAt: true } },
        orderSundryItems: {
          with: {
            sundryItem: { columns: { name: true } },
            groupBookings: { columns: { paperBookerName: true, paperBookerEmail: true, recordedByUserId: true } },
          },
        },
      },
      orderBy: [desc(orders.createdAt)],
    });
    const account = { id: ctx.session.user.id, email: ctx.session.user.email ?? null };
    return paidOrders
      // A paper Kennel Group a secretary typed in for someone else isn't hers.
      .filter((o) => !o.orderSundryItems.some((i) => i.groupBookings.some((g) => isFiledForSomeoneElse(g, account))))
      .filter((o) =>
        isExtrasOnlyOrder({
          liveEntryCount: o.entries.filter((e) => e.deletedAt === null).length,
          sundryLineCount: o.orderSundryItems.length,
        }),
      )
      .map((o) => ({
        id: o.id,
        totalAmount: o.totalAmount,
        createdAt: o.createdAt,
        show: o.show,
        items: o.orderSundryItems.map((i) => ({
          id: i.id,
          name: i.sundryItem.name,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
        })),
      }));
  }),

  // Parking passes the calling exhibitor has purchased, for the entries
  // page's "Extras" row (Mandy 2026-08-04). Scoped to ctx.session.user.id —
  // never a public/organisation-wide query. Grouped by order (not show) so
  // the quantity always matches what /api/parking-pass/[orderId] would
  // actually render, even in the rare case of two separate paid orders for
  // the same show.
  myParkingPasses: protectedProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db
      .select({
        orderId: orderSundryItems.orderId,
        showId: orders.showId,
        quantity: orderSundryItems.quantity,
      })
      .from(orderSundryItems)
      .innerJoin(sundryItems, eq(orderSundryItems.sundryItemId, sundryItems.id))
      .innerJoin(orders, eq(orderSundryItems.orderId, orders.id))
      .where(
        and(
          eq(orders.exhibitorId, ctx.session.user.id),
          eq(orders.status, 'paid'),
          // Parking is the secretary's choice of kind, never the item's name.
          inArray(sundryItems.kind, [...PARKING_KINDS]),
        )
      );

    const byOrder = new Map<string, { orderId: string; showId: string; quantity: number }>();
    for (const row of rows) {
      const existing = byOrder.get(row.orderId);
      if (existing) {
        existing.quantity += row.quantity;
      } else {
        byOrder.set(row.orderId, { orderId: row.orderId, showId: row.showId, quantity: row.quantity });
      }
    }

    return Array.from(byOrder.values());
  }),
});
