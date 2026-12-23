import {
  boolean,
  date,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';
import {
  prospectClubTypeEnum,
  prospectEntrySystemEnum,
  prospectContactDirectionEnum,
  prospectContactChannelEnum,
  prospectContactOutcomeEnum,
} from './enums';
import { breeds } from './breeds';
import { organisations } from './organisations';
import { users } from './users';

/** A show date we have seen on a club's own pages. */
export interface ProspectKnownShow {
  /** YYYY-MM-DD */
  date: string;
  type: 'championship' | 'open' | 'limited' | 'premier_open' | 'regional' | 'unknown';
  note?: string | null;
}

/**
 * Clubs the founders plan to contact (distinct from `organisations`, the clubs
 * already on Remi). A record only: nothing here sends anything. The stage of a
 * club ("contacted", "interested" ...) is NOT a column: it is decided in one
 * place, src/lib/prospect-stage.ts.
 */
export const prospectClubs = pgTable(
  'prospect_clubs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    /** prospectClubKey(name), set on create, never changed. */
    importKey: text('import_key').notNull().unique(),
    clubType: prospectClubTypeEnum('club_type').notNull().default('breed_club'),
    region: text('region'),
    country: text('country'),
    website: text('website'),
    facebookUrl: text('facebook_url'),
    entrySystem: prospectEntrySystemEnum('entry_system').notNull().default('unknown'),
    entrySystemNote: text('entry_system_note'),
    isLimitedCompany: boolean('is_limited_company'),
    knownShows: jsonb('known_shows').$type<ProspectKnownShow[]>().notNull().default([]),
    organisationId: uuid('organisation_id').references(() => organisations.id, {
      onDelete: 'set null',
    }),
    doNotContact: boolean('do_not_contact').notNull().default(false),
    doNotContactReason: text('do_not_contact_reason'),
    doNotContactAt: timestamp('do_not_contact_at', { withTimezone: true }),
    followUpOn: date('follow_up_on', { mode: 'string' }),
    notes: text('notes'),
    sourceUrl: text('source_url'),
    sourceCheckedOn: date('source_checked_on', { mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('prospect_clubs_organisation_id_idx').on(table.organisationId),
    index('prospect_clubs_follow_up_on_idx').on(table.followUpOn),
  ]
);

/** The breeds (or varieties) a club covers: none, one or several. */
export const prospectClubBreeds = pgTable(
  'prospect_club_breeds',
  {
    clubId: uuid('club_id')
      .notNull()
      .references(() => prospectClubs.id, { onDelete: 'cascade' }),
    breedId: uuid('breed_id')
      .notNull()
      .references(() => breeds.id),
  },
  (table) => [
    primaryKey({ columns: [table.clubId, table.breedId] }),
    index('prospect_club_breeds_breed_id_idx').on(table.breedId),
  ]
);

/** People at a club. Added by hand; never imported. */
export const prospectContacts = pgTable(
  'prospect_contacts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    clubId: uuid('club_id')
      .notNull()
      .references(() => prospectClubs.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    role: text('role'),
    email: text('email'),
    phone: text('phone'),
    notes: text('notes'),
    /** Where we got these details, e.g. "club website". */
    source: text('source'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [index('prospect_contacts_club_id_idx').on(table.clubId)]
);

/** Every contact made (or received). */
export const prospectContactLog = pgTable(
  'prospect_contact_log',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    clubId: uuid('club_id')
      .notNull()
      .references(() => prospectClubs.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id').references(() => prospectContacts.id, {
      onDelete: 'set null',
    }),
    happenedOn: date('happened_on', { mode: 'string' }).notNull(),
    direction: prospectContactDirectionEnum('direction').notNull(),
    channel: prospectContactChannelEnum('channel').notNull(),
    summary: text('summary').notNull(),
    outcome: prospectContactOutcomeEnum('outcome'),
    loggedById: uuid('logged_by_id').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('prospect_contact_log_club_id_idx').on(table.clubId)]
);

export const prospectClubsRelations = relations(prospectClubs, ({ one, many }) => ({
  breeds: many(prospectClubBreeds, { relationName: 'prospectClubBreedLinks' }),
  organisation: one(organisations, {
    fields: [prospectClubs.organisationId],
    references: [organisations.id],
  }),
  contacts: many(prospectContacts, { relationName: 'prospectClubContacts' }),
  log: many(prospectContactLog, { relationName: 'prospectClubLog' }),
}));

export const prospectContactsRelations = relations(prospectContacts, ({ one, many }) => ({
  club: one(prospectClubs, {
    fields: [prospectContacts.clubId],
    references: [prospectClubs.id],
    relationName: 'prospectClubContacts',
  }),
  log: many(prospectContactLog, { relationName: 'prospectContactLogContact' }),
}));

export const prospectContactLogRelations = relations(prospectContactLog, ({ one }) => ({
  club: one(prospectClubs, {
    fields: [prospectContactLog.clubId],
    references: [prospectClubs.id],
    relationName: 'prospectClubLog',
  }),
  contact: one(prospectContacts, {
    fields: [prospectContactLog.contactId],
    references: [prospectContacts.id],
    relationName: 'prospectContactLogContact',
  }),
  loggedBy: one(users, { fields: [prospectContactLog.loggedById], references: [users.id] }),
}));

export const prospectClubBreedsRelations = relations(prospectClubBreeds, ({ one }) => ({
  club: one(prospectClubs, {
    fields: [prospectClubBreeds.clubId],
    references: [prospectClubs.id],
    relationName: 'prospectClubBreedLinks',
  }),
  breed: one(breeds, { fields: [prospectClubBreeds.breedId], references: [breeds.id] }),
}));
