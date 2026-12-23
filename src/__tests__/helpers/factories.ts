import { eq } from 'drizzle-orm';
import { testDb } from './db';
import { inferSundryKindFromName, type SundryKind } from '@/lib/sundry-kind';
import {
  users,
  organisations,
  memberships,
  breeds,
  breedGroups,
  shows,
  showClasses,
  classDefinitions,
  dogs,
  entries,
  entryClasses,
  results,
  stewardAssignments,
  orders,
  payments,
  sundryItems,
  orderSundryItems,
  judges,
  judgeAssignments,
  venues,
  achievements,
  feedback,
  sponsors,
  plans,
  backlog,
  userRoleEnum,
  membershipStatusEnum,
  entryStatusEnum,
  orderStatusEnum,
  paymentStatusEnum,
  showStatusEnum,
} from '@/server/db/schema';
import { randomUUID } from 'crypto';
import { assignmentValues } from '@/lib/judging/assignment-values';
import type { JudgeAssignmentKind } from '@/lib/judging/kinds';
import { kindForUnstatedRow, legacyKindFor } from '@/lib/judging/legacy-kind';

type UserRole = (typeof userRoleEnum.enumValues)[number];
type MembershipStatus = (typeof membershipStatusEnum.enumValues)[number];
type EntryStatus = (typeof entryStatusEnum.enumValues)[number];
type OrderStatus = (typeof orderStatusEnum.enumValues)[number];
type PaymentStatus = (typeof paymentStatusEnum.enumValues)[number];

let counter = 0;
const seq = () => ++counter;
const shortId = (len = 8) => randomUUID().slice(0, len);

/** YYYY-MM-DD string `days` from today (negative = past). Several test
 *  files need a relative show date; use this instead of a local copy. */
export function dateStr(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function makeUser(opts: Partial<typeof users.$inferInsert> = {}) {
  const n = seq();
  const [row] = await testDb
    .insert(users)
    .values({
      email: opts.email ?? `user-${n}-${shortId()}@test.local`,
      name: opts.name ?? `Test User ${n}`,
      role: opts.role ?? 'exhibitor',
      ...opts,
    })
    .returning();
  return row;
}

export async function makeOrg(opts: Partial<typeof organisations.$inferInsert> = {}) {
  const n = seq();
  // Factories default the org to payment-ready — payout bank details set —
  // so existing payment journey tests don't all need to opt in. Tests that
  // specifically exercise the no-bank-details path should pass `null` for
  // these fields explicitly.
  const [row] = await testDb
    .insert(organisations)
    .values({
      name: opts.name ?? `Test Club ${n}`,
      payoutAccountName: opts.payoutAccountName ?? `Test Club ${n}`,
      payoutSortCode: opts.payoutSortCode ?? '10-88-00',
      payoutAccountNumber: opts.payoutAccountNumber ?? '00012345',
      ...opts,
    })
    .returning();
  return row;
}

export async function makeMembership(opts: {
  userId: string;
  organisationId: string;
  status?: MembershipStatus;
}) {
  const [row] = await testDb
    .insert(memberships)
    .values({
      userId: opts.userId,
      organisationId: opts.organisationId,
      status: opts.status ?? 'active',
    })
    .returning();
  return row;
}

export async function makeBreedGroup(opts: Partial<typeof breedGroups.$inferInsert> = {}) {
  const n = seq();
  const [row] = await testDb
    .insert(breedGroups)
    .values({ name: opts.name ?? `Group ${n}-${shortId(4)}`, ...opts })
    .returning();
  return row;
}

export async function makeBreed(opts: Partial<typeof breeds.$inferInsert> = {}) {
  const n = seq();
  const groupId = opts.groupId ?? (await makeBreedGroup()).id;
  const [row] = await testDb
    .insert(breeds)
    .values({
      name: opts.name ?? `Test Breed ${n}-${shortId(4)}`,
      groupId,
      ...opts,
    })
    .returning();
  return row;
}

export async function makeClassDef(opts: Partial<typeof classDefinitions.$inferInsert> = {}) {
  const n = seq();
  const [row] = await testDb
    .insert(classDefinitions)
    .values({
      name: opts.name ?? `Class Def ${n}-${shortId(4)}`,
      type: opts.type ?? 'age',
      ...opts,
    })
    .returning();
  return row;
}

export async function makeShow(opts: Partial<typeof shows.$inferInsert> & {
  organisationId: string;
}) {
  const n = seq();
  const [row] = await testDb
    .insert(shows)
    .values({
      name: opts.name ?? `Test Show ${n}`,
      showType: opts.showType ?? 'open',
      showScope: opts.showScope ?? 'single_breed',
      startDate: opts.startDate ?? '2030-06-01',
      endDate: opts.endDate ?? '2030-06-01',
      status: opts.status ?? 'draft',
      ...opts,
    })
    .returning();
  return row;
}

export async function makeShowClass(opts: {
  showId: string;
  classDefinitionId?: string;
  entryFee?: number;
  breedId?: string;
} & Partial<typeof showClasses.$inferInsert>) {
  const classDefinitionId = opts.classDefinitionId ?? (await makeClassDef()).id;
  const [row] = await testDb
    .insert(showClasses)
    .values({
      entryFee: 500, // pence, default — opts.entryFee below overrides if given
      ...opts,
      classDefinitionId, // always the resolved id, never opts' possibly-undefined one
    })
    .returning();
  return row;
}

export async function makeDog(opts: Partial<typeof dogs.$inferInsert> & { ownerId: string; breedId?: string }) {
  const n = seq();
  const breedId = opts.breedId ?? (await makeBreed()).id;
  const [row] = await testDb
    .insert(dogs)
    .values({
      registeredName: opts.registeredName ?? `Test Dog ${n}`,
      breedId,
      sex: opts.sex ?? 'dog',
      dateOfBirth: opts.dateOfBirth ?? '2022-01-01',
      ownerId: opts.ownerId,
      // A complete pedigree by default — sire, dam, breeder and colour are
      // required to enter a show (orders.checkout), so a fixture dog without
      // them can't be checked out and every unrelated test that pays for an
      // entry would fail for a reason it isn't testing. Pass an explicit null
      // to build a deliberately-incomplete dog.
      sireName: 'Test Sire',
      damName: 'Test Dam',
      breederName: 'Test Breeder',
      colour: 'Black & Tan',
      ...opts,
    })
    .returning();
  return row;
}

/**
 * The extra dog fields a REGIONAL (wusv) entry needs on top of makeDog's
 * defaults. Spread into makeDog for any fixture that checks out onto a
 * regional show — otherwise entryRequirements refuses it, which is
 * correct: the exhibitor wizard refuses the same dog at the Next button.
 * Pass an explicit null over the top to build a deliberately-incomplete dog.
 */
export const svReadyDogFields = {
  registrationBody: 'kc' as const,
  coatType: 'stock' as const,
  breederCity: 'Perth',
  breederPostcode: 'PH1 1AA',
  sireRegistrationNumber: 'AT00843504',
  damRegistrationNumber: 'AV02742901',
};

export async function makeEntry(opts: {
  showId: string;
  dogId: string;
  exhibitorId: string;
  orderId?: string;
  status?: EntryStatus;
  totalFee?: number;
  isNfc?: boolean;
  entryType?: 'standard' | 'junior_handler';
  naf?: boolean;
  taf?: boolean;
  cnaf?: boolean;
}) {
  const [row] = await testDb
    .insert(entries)
    .values({
      showId: opts.showId,
      dogId: opts.dogId,
      exhibitorId: opts.exhibitorId,
      orderId: opts.orderId,
      status: opts.status ?? 'confirmed',
      totalFee: opts.totalFee ?? 500,
      isNfc: opts.isNfc ?? false,
      entryType: opts.entryType ?? 'standard',
      naf: opts.naf ?? false,
      taf: opts.taf ?? false,
      cnaf: opts.cnaf ?? false,
    })
    .returning();
  return row;
}

export async function makeEntryClass(opts: {
  entryId: string;
  showClassId: string;
  fee?: number;
  absent?: boolean;
}) {
  const [row] = await testDb
    .insert(entryClasses)
    .values({
      entryId: opts.entryId,
      showClassId: opts.showClassId,
      fee: opts.fee ?? 500,
      absent: opts.absent ?? false,
    })
    .returning();
  return row;
}

export async function makeResult(opts: {
  entryClassId: string;
  placement?: number | null;
  placementStatus?: string | null;
  svGrade?: (typeof results.$inferInsert)['svGrade'];
  specialAward?: string | null;
  critiqueText?: string | null;
  winnerPhotoUrl?: string | null;
  recordedBy?: string;
}) {
  const [row] = await testDb
    .insert(results)
    .values({
      entryClassId: opts.entryClassId,
      placement: opts.placement ?? null,
      placementStatus: opts.placementStatus ?? null,
      svGrade: opts.svGrade ?? null,
      specialAward: opts.specialAward ?? null,
      critiqueText: opts.critiqueText ?? null,
      winnerPhotoUrl: opts.winnerPhotoUrl ?? null,
      recordedBy: opts.recordedBy,
    })
    .returning();
  return row;
}

export async function makeJudge(opts: Partial<typeof judges.$inferInsert> = {}) {
  const n = seq();
  const [row] = await testDb
    .insert(judges)
    .values({
      name: opts.name ?? `Test Judge ${n}`,
      contactEmail: opts.contactEmail,
      ...opts,
    })
    .returning();
  return row;
}

/** A judge assignment, built by assignmentValues (the only writer). Say the
 *  `kind`. Omitted, it is read from the show's classes AS THEY ARE NOW by the
 *  backfill's classifier, the way an unstated row is written in the app
 *  (src/lib/judging/legacy-kind.ts kindForUnstatedRow: no breed, no sex and no
 *  breed classes to judge = Junior Handling). `isSpecialAwardsClassesJudge:
 *  true` is shorthand for that kind. */
export async function makeJudgeAssignment(opts: {
  showId: string;
  judgeId: string;
  kind?: JudgeAssignmentKind;
  breedId?: string | null;
  sex?: 'dog' | 'bitch' | null;
  ringId?: string;
  breedGroupId?: string | null;
  judgeRoleId?: string | null;
  showClassId?: string | null;
  isSpecialAwardsClassesJudge?: boolean;
  subjectToRkcApproval?: boolean;
}) {
  let kind = opts.kind ?? (opts.isSpecialAwardsClassesJudge ? 'special_awards_classes' : undefined);
  if (!kind) {
    const classes = await testDb.query.showClasses.findMany({
      where: eq(showClasses.showId, opts.showId),
      columns: { breedId: true, sex: true },
      with: { classDefinition: { columns: { type: true, name: true } } },
    });
    const verdict = legacyKindFor({
      breedId: opts.breedId ?? null,
      sex: opts.sex ?? null,
      breedGroupId: opts.breedGroupId ?? null,
      judgeRoleId: opts.judgeRoleId ?? null,
      isSpecialAwardsClassesJudge: false,
    }, classes, null);
    const read = kindForUnstatedRow(verdict);
    if (!read) throw new Error(`makeJudgeAssignment: pass a kind — the show's classes make this row ${verdict.verdict}`);
    kind = read;
  }
  const [row] = await testDb
    .insert(judgeAssignments)
    .values(assignmentValues({
      showId: opts.showId,
      judgeId: opts.judgeId,
      kind,
      breedId: opts.breedId ?? null,
      sex: opts.sex ?? null,
      ringId: opts.ringId ?? null,
      breedGroupId: opts.breedGroupId ?? null,
      judgeRoleId: opts.judgeRoleId ?? null,
      showClassId: opts.showClassId ?? null,
      subjectToRkcApproval: opts.subjectToRkcApproval,
    }))
    .returning();
  return row;
}

export async function makeSponsor(opts: Partial<typeof sponsors.$inferInsert> & { organisationId: string }) {
  const n = seq();
  const [row] = await testDb
    .insert(sponsors)
    .values({
      name: opts.name ?? `Test Sponsor ${n}`,
      organisationId: opts.organisationId,
      ...opts,
    })
    .returning();
  return row;
}

let backlogFeatureCounter = 1000;
export async function makeBacklogItem(opts: Partial<typeof backlog.$inferInsert> = {}) {
  const n = seq();
  const [row] = await testDb
    .insert(backlog)
    .values({
      featureNumber: opts.featureNumber ?? ++backlogFeatureCounter,
      title: opts.title ?? `Backlog item ${n}`,
      description: opts.description ?? `Description for backlog item ${n}`,
      ...opts,
    })
    .returning();
  return row;
}

export async function makePlan(opts: Partial<typeof plans.$inferInsert> = {}) {
  const n = seq();
  const [row] = await testDb
    .insert(plans)
    .values({
      name: opts.name ?? `Test Plan ${n}`,
      clubType: opts.clubType ?? 'single_breed',
      serviceTier: opts.serviceTier ?? 'diy',
      annualFeePence: opts.annualFeePence ?? 0,
      perShowFeePence: opts.perShowFeePence ?? 0,
      perEntryFeePence: opts.perEntryFeePence ?? 0,
      stripePriceId: opts.stripePriceId,
      ...opts,
    })
    .returning();
  return row;
}

export async function makeFeedback(opts: Partial<typeof feedback.$inferInsert> = {}) {
  const n = seq();
  const [row] = await testDb
    .insert(feedback)
    .values({
      resendEmailId: opts.resendEmailId ?? `em_test_${shortId()}_${n}`,
      fromEmail: opts.fromEmail ?? `sender${n}@test.local`,
      subject: opts.subject ?? `Feedback ${n}`,
      ...opts,
    })
    .returning();
  return row;
}

export async function makeAchievement(opts: {
  showId?: string;
  dogId: string;
  type: (typeof achievements.$inferInsert)['type'];
  date?: string;
}) {
  const [row] = await testDb
    .insert(achievements)
    .values({
      showId: opts.showId,
      dogId: opts.dogId,
      type: opts.type,
      date: opts.date ?? '2030-06-01',
    })
    .returning();
  return row;
}

export async function makeStewardAssignment(opts: {
  userId: string;
  showId: string;
  ringId?: string;
}) {
  const [row] = await testDb
    .insert(stewardAssignments)
    .values({ userId: opts.userId, showId: opts.showId, ringId: opts.ringId })
    .returning();
  return row;
}

export async function makeOrder(opts: {
  showId: string;
  exhibitorId: string;
  status?: OrderStatus;
  totalAmount?: number;
  /** Remi's booking fee on top of totalAmount (0 unless a test charges one). */
  platformFeePence?: number;
  donationPence?: number;
  // Every real Stripe checkout has this set from the moment the
  // PaymentIntent is created — show-metrics treats "paid + no
  // stripePaymentIntentId" as an offline (postal/cash/direct-to-club)
  // order collected outside Remi entirely. Most tests model a normal
  // online checkout and never cared about this field, so the default
  // below auto-generates a fake Stripe id to preserve that behaviour.
  // Pass `stripePaymentIntentId: null` explicitly to model an offline
  // (manual/postal/cash) order instead.
  stripePaymentIntentId?: string | null;
  regionalMembership?: string;
  regionalMembershipNumber?: string;
  discountGroupId?: string;
}) {
  const [row] = await testDb
    .insert(orders)
    .values({
      showId: opts.showId,
      exhibitorId: opts.exhibitorId,
      status: opts.status ?? 'pending_payment',
      totalAmount: opts.totalAmount ?? 1000,
      platformFeePence: opts.platformFeePence ?? 0,
      donationPence: opts.donationPence ?? 0,
      stripePaymentIntentId:
        opts.stripePaymentIntentId === null
          ? null
          : opts.stripePaymentIntentId ?? `pi_test_${randomUUID()}`,
      regionalMembership: opts.regionalMembership,
      regionalMembershipNumber: opts.regionalMembershipNumber,
      discountGroupId: opts.discountGroupId,
    })
    .returning();
  return row;
}

export async function makePayment(opts: {
  entryId?: string;
  orderId?: string;
  stripePaymentId: string;
  amount?: number;
  status?: PaymentStatus;
  type?: 'initial' | 'adjustment' | 'refund';
  feePence?: number | null;
  refundAmount?: number | null;
}) {
  const [row] = await testDb
    .insert(payments)
    .values({
      entryId: opts.entryId,
      orderId: opts.orderId,
      stripePaymentId: opts.stripePaymentId,
      amount: opts.amount ?? 1000,
      status: opts.status ?? 'pending',
      type: opts.type ?? 'initial',
      feePence: opts.feePence,
      refundAmount: opts.refundAmount,
    })
    .returning();
  return row;
}

export async function makeSundryItem(opts: {
  showId: string;
  name?: string;
  priceInPence?: number;
  /** Defaults to the guess from the name, like the startup backfill. */
  kind?: SundryKind;
}) {
  const n = seq();
  const name = opts.name ?? `Sundry ${n}`;
  const [row] = await testDb
    .insert(sundryItems)
    .values({
      showId: opts.showId,
      name,
      priceInPence: opts.priceInPence ?? 400,
      kind: opts.kind ?? inferSundryKindFromName(name),
    })
    .returning();
  return row;
}

export async function makeOrderSundryItem(opts: {
  orderId: string;
  sundryItemId: string;
  quantity?: number;
  unitPrice: number;
}) {
  const [row] = await testDb
    .insert(orderSundryItems)
    .values({
      orderId: opts.orderId,
      sundryItemId: opts.sundryItemId,
      quantity: opts.quantity ?? 1,
      unitPrice: opts.unitPrice,
    })
    .returning();
  return row;
}

type ShowStatus = (typeof showStatusEnum.enumValues)[number];

/** Flip a show's status — mirrors what the secretary UI does outside of show.create. */
export async function setShowStatus(showId: string, status: ShowStatus) {
  await testDb.update(shows).set({ status }).where(eq(shows.id, showId));
}

/** Simulate a published-and-locked show without going through publishResults. */
export async function lockShowResults(showId: string) {
  const now = new Date();
  await testDb
    .update(shows)
    .set({ resultsLockedAt: now, resultsPublishedAt: now })
    .where(eq(shows.id, showId));
}

/** Convenience: build a secretary user belonging to a fresh org. */
export async function makeSecretaryWithOrg() {
  const [user, org] = await Promise.all([
    makeUser({ role: 'secretary' }),
    makeOrg(),
  ]);
  await makeMembership({ userId: user.id, organisationId: org.id });
  return { user, org };
}

/** Same as makeSecretaryWithOrg + a fresh breed. Convenience for show-creation tests. */
export async function makeSecretaryWithOrgAndBreed() {
  const [{ user, org }, breed] = await Promise.all([
    makeSecretaryWithOrg(),
    makeBreed(),
  ]);
  return { user, org, breed };
}

/**
 * Settle a checkout order the way Stripe's payment_intent.succeeded webhook
 * does: order 'paid', its entries 'confirmed', its payment rows 'succeeded'.
 * `orders.checkout` leaves everything unpaid/pending until the webhook runs,
 * and an unpaid entry can't have its classes changed (src/lib/entry-edit-rules.ts)
 * nor hold a place on the regional scale — so any test that edits or counts a
 * checkout entry settles it first.
 */
export async function settleOrderLikeWebhook(orderId: string) {
  await testDb.update(orders).set({ status: 'paid' }).where(eq(orders.id, orderId));
  await testDb.update(entries).set({ status: 'confirmed' }).where(eq(entries.orderId, orderId));
  await testDb.update(payments).set({ status: 'succeeded' }).where(eq(payments.orderId, orderId));
}

/** A venue for `organisationId`. shows.create needs one since 28 Oct 2026 (Mandy: a show must not bypass choosing its venue). */
export async function makeVenue(opts: Partial<typeof venues.$inferInsert> & { organisationId: string }) {
  const [row] = await testDb
    .insert(venues)
    .values({ name: opts.name ?? `Test Venue ${seq()}`, ...opts })
    .returning();
  return row!;
}
