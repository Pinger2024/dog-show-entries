import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import { showTypeEnum, showScopeEnum, showStatusEnum, classSexArrangementEnum, showRulesetEnum } from './enums';

// ── Schedule data stored as JSONB on each show ──
export interface ScheduleData {
  // Location (determines docking statement wording)
  country?: 'england' | 'wales' | 'scotland' | 'northern_ireland';
  publicAdmission?: boolean;

  // Facilities
  wetWeatherAccommodation?: boolean;
  isBenched?: boolean;
  benchingRemovalTime?: string;

  // NFC policy
  acceptsNfc?: boolean;

  // Group system
  judgedOnGroupSystem?: boolean;

  // Show timing
  latestArrivalTime?: string;

  // People
  showManager?: string;
  /** Reserve Event Manager — a printed name on REGIONAL schedules only
   *  (Mandy 2026-10-09: "just a name"). */
  reserveShowManager?: string;
  guarantors?: { name: string; address?: string }[];
  officers?: { name: string; position: string }[];
  /** First aider name(s) — required to be on the schedule and catalogue
   *  per Amanda's RKC compliance ask 2026-05-14. One per single-breed
   *  show, sometimes 2+ on multi-breed shows. */
  firstAiders?: string[];

  // Awards & prizes
  awardsDescription?: string;
  prizeMoney?: string;

  // Sponsorship
  sponsorships?: { sponsorName: string; description: string }[];

  // Best award sponsorships (BOB, Best Dog, Best Bitch, etc.)
  awardSponsors?: {
    award: string;
    sponsorName: string;
    sponsorAffix?: string;
    trophyName?: string;
  }[];

  // Customisable best award names (e.g. Best in Show, Best Dog, Best Bitch, etc.)
  bestAwards?: string[];

  // Best Veteran in Show — RKC requires explicit eligibility criteria when offered
  /** Whether a Best Veteran in Show competition is being held at this show */
  hasBestVeteranInShow?: boolean;
  /** Eligibility criteria text — RKC mandates this be in the schedule if BVIS is held */
  bestVeteranInShowEligibility?: string;

  // Custom statements (e.g. "OUTSIDE ATTRACTION - KC RULE F(1) 16h WILL BE STRICTLY ENFORCED")
  customStatements?: string[];

  // Venue
  what3words?: string;

  // Optional text sections
  directions?: string;
  catering?: string;
  futureShowDates?: string;
  additionalNotes?: string;

  // Catalogue-specific text (set in Catalogue Settings, not Schedule Settings)
  /** Secretary's personal welcome note shown in the catalogue front matter */
  welcomeNote?: string;
  /** Whether the show has an outside attraction (RKC F(1) 16h) — surfaced on the catalogue cover */
  outsideAttraction?: boolean;

  // Post-show tracking
  /** ISO timestamp when the marked catalogue was submitted to RKC */
  rkcSubmittedAt?: string;
}

/** One position on the regional per-dog fee scale (pence). */
export interface RegionalFeeTierConfig {
  standardPence: number;
  memberPence: number;
}

/** A self-declared membership that unlocks a discounted rate on a regional
 *  show (taken on trust — never validated). Defaults to the BRG/League
 *  membership; clubs can add their own. If `tiers` is set, that membership
 *  uses its own per-dog schedule; otherwise it shares the config-level
 *  member column (Mandy 2026-07-05). */
export interface RegionalMembershipOption {
  label: string;
  /** Show a membership-number box when this option is ticked. */
  requiresNumber?: boolean;
  /** Optional membership-specific per-dog schedule. When absent, the member
   *  column of the config-level tiers applies. */
  tiers?: RegionalFeeTierConfig[];
}

/** Regional (SV/WUSV) entry-fee configuration — the BRG tiered per-dog scale
 *  with a member column, plus first-time-exhibitor and donation options. Fully
 *  editable per show by the club (Mandy 2026-07-02/05). Null on RKC shows.
 *  Priced by `lib/regional-fee-calc.ts`. */
export interface RegionalFeeConfig {
  /** Ordered per-dog schedule; the last tier applies to its position and every
   *  dog beyond it. */
  tiers: RegionalFeeTierConfig[];
  /** Membership options that unlock the member rate. Defaults to a single
   *  BRG/League membership when omitted. */
  memberships?: RegionalMembershipOption[];
  /** Offer a free/flat first-time-exhibitor entry. */
  firstTimeEnabled?: boolean;
  /** Flat per-dog fee for a first-time exhibitor (pence). Defaults to £0. */
  firstTimeFeePence?: number;
  /** Let exhibitors add an optional discretionary donation at checkout. */
  donationsEnabled?: boolean;
}
import { organisations } from './organisations';
import { users } from './users';
import { venues } from './venues';
import { breeds } from './breeds';
import { showClasses } from './show-classes';
import { entries } from './entries';
import { rings } from './rings';
import { judgeAssignments } from './judge-assignments';
import { judgeContracts } from './judge-contracts';
import { stewardAssignments } from './steward-assignments';
import { showChecklistItems } from './show-checklist';
import { sundryItems } from './sundry-items';
import { showSponsors } from './sponsors';
import { showDiscountGroups } from './show-discount-groups';
import { showBreeds } from './show-breeds';
import { critiqueDocuments } from './critique-documents';

export const shows = pgTable(
  'shows',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').unique(),
    showType: showTypeEnum('show_type').notNull(),
    showScope: showScopeEnum('show_scope').notNull(),
    showRuleset: showRulesetEnum('show_ruleset').notNull().default('rkc'),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    venueId: uuid('venue_id').references(() => venues.id),
    breedId: uuid('breed_id').references(() => breeds.id),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    endDate: date('end_date', { mode: 'string' }).notNull(),
    startTime: text('start_time'),
    endTime: text('end_time'),
    entriesOpenDate: timestamp('entries_open_date', { withTimezone: true }),
    entryCloseDate: timestamp('entry_close_date', { withTimezone: true }),
    /** The ORIGINAL online closing date, kept from the moment a club first
     *  extends it (RKC F(1)7.d, 2027: extending the online close date no
     *  longer needs permission). Null = never extended. Set, kept and
     *  cleared by `resolveEntryCloseExtension` in lib/entry-close-rules.ts —
     *  nothing else writes it. */
    entryCloseExtendedFrom: timestamp('entry_close_extended_from', { withTimezone: true }),
    postalCloseDate: timestamp('postal_close_date', { withTimezone: true }),
    status: showStatusEnum('status').notNull().default('draft'),
    kcLicenceNo: text('kc_licence_no'),
    scheduleUrl: text('schedule_url'),
    description: text('description'),
    secretaryUserId: uuid('secretary_user_id').references(() => users.id),
    secretaryEmail: text('secretary_email'),
    // When the hourly job handed this show's judges their critique
    // links (services/critique-invites.ts) — set once, so it never repeats.
    critiqueAutoInvitesAt: timestamp('critique_auto_invites_at', { withTimezone: true }),
    secretaryName: text('secretary_name'),
    secretaryAddress: text('secretary_address'),
    secretaryPhone: text('secretary_phone'),
    showOpenTime: text('show_open_time'),
    onCallVet: text('on_call_vet'),
    acceptsPostalEntries: boolean('accepts_postal_entries').notNull().default(false),
    classSexArrangement: classSexArrangementEnum('class_sex_arrangement'),
    scheduleData: jsonb('schedule_data').$type<ScheduleData>(),
    bannerImageUrl: text('banner_image_url'),
    bannerImageStorageKey: text('banner_image_storage_key'),
    firstEntryFee: integer('first_entry_fee'),
    subsequentEntryFee: integer('subsequent_entry_fee'),
    // First-entry fee bands for group / general shows (27 Nov 2026): a dog's
    // first class costs more in a breed with CCs (UK Toydog £31) and less when
    // it is only in stakes / Any Variety classes (Toydog £19, National Terrier
    // £15). Null = the same as firstEntryFee. Resolved ONLY by buildFeeContext
    // / firstEntryFeeForBand in lib/fee-calc.ts.
    firstEntryFeeCc: integer('first_entry_fee_cc'),
    firstEntryFeeVariety: integer('first_entry_fee_variety'),
    nfcEntryFee: integer('nfc_entry_fee'),
    juniorHandlerFee: integer('junior_handler_fee'),
    // Multi-dog package — when threshold paying dogs entered in one order,
    // the per-dog first-class fees are replaced by this flat package price.
    multiDogThreshold: integer('multi_dog_threshold'),
    multiDogPackagePence: integer('multi_dog_package_pence'),
    // Late online entry surcharge (27 Nov 2026, Mandy): "Add £__ per dog for
    // entries made after __". UK Toydog: "£2 surcharge" after the postal
    // close; National Terrier: "£2.00 for each first entry made online after
    // midnight on Tuesday 10th February". The date is stored as 00:00 UK time
    // on the day the secretary picked. Both null (every existing show) = no
    // surcharge; either one null = off. Read ONLY through
    // showLateEntrySurcharge (lib/fee-calc.ts).
    lateEntrySurchargePence: integer('late_entry_surcharge_pence'),
    lateEntrySurchargeFrom: timestamp('late_entry_surcharge_from', { withTimezone: true }),
    // Regional (SV/WUSV) tiered fee config — the BRG per-dog scale + member
    // column + first-time/donation options. Null on RKC shows, which keep the
    // firstEntryFee/subsequentEntryFee model above. Priced by regional-fee-calc.
    regionalFeeConfig: jsonb('regional_fee_config').$type<RegionalFeeConfig>(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    resultsPublishedAt: timestamp('results_published_at', { withTimezone: true }),
    resultsLockedAt: timestamp('results_locked_at', { withTimezone: true }),
    // Set when the secretary locks catalogue numbers for printing (or a print
    // order is placed). While null, numbers are provisional and re-sort on every
    // entry add/remove; once set, late entries append at the end instead.
    catalogueNumbersLockedAt: timestamp('catalogue_numbers_locked_at', { withTimezone: true }),
    // Where the catalogue numbers start and which are never issued — the
    // club's bibs (Mandy 2026-10-20: from 141, with 197, 212 and 216 missing).
    // Read only through lib/catalogue-number-rule.ts.
    catalogueNumberStart: integer('catalogue_number_start').notNull().default(1),
    catalogueNumberSkip: integer('catalogue_number_skip').array().notNull().default(sql`'{}'::integer[]`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('shows_organisation_id_idx').on(table.organisationId),
    index('shows_venue_id_idx').on(table.venueId),
    index('shows_start_date_idx').on(table.startDate),
    index('shows_status_idx').on(table.status),
  ]
);

export const showsRelations = relations(shows, ({ one, many }) => ({
  organisation: one(organisations, {
    fields: [shows.organisationId],
    references: [organisations.id],
  }),
  venue: one(venues, {
    fields: [shows.venueId],
    references: [venues.id],
  }),
  breed: one(breeds, {
    fields: [shows.breedId],
    references: [breeds.id],
  }),
  secretary: one(users, {
    fields: [shows.secretaryUserId],
    references: [users.id],
    relationName: 'showSecretary',
  }),
  showClasses: many(showClasses),
  showBreeds: many(showBreeds),
  entries: many(entries),
  rings: many(rings),
  judgeAssignments: many(judgeAssignments),
  judgeContracts: many(judgeContracts),
  critiqueDocuments: many(critiqueDocuments),
  stewardAssignments: many(stewardAssignments),
  checklistItems: many(showChecklistItems),
  sundryItems: many(sundryItems),
  showSponsors: many(showSponsors),
  discountGroups: many(showDiscountGroups),
}));
