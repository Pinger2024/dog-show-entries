import { index, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';
import { shows } from './shows';
import { users } from './users';
import { PARENT_ROLES } from '@/lib/progeny-groups';

export const progenyParentRoleEnum = pgEnum('progeny_parent_role', PARENT_ROLES);

/**
 * A Progeny Group the show secretary has confirmed (British Sieger; Mandy,
 * 16 Dec 2026). Progeny Groups are free and never booked: the organisers find
 * them from the entries (lib/progeny-groups.ts)
 * and confirm the ones that will run. Only the PARENT is stored - the
 * offspring are worked out live from the entries each time, so a late entry
 * joins and an owner who unticks the box leaves, without anyone editing the
 * group. Written ONLY by src/server/services/progeny-groups.ts (guarded).
 */
export const showProgenyGroups = pgTable(
  'show_progeny_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    showId: uuid('show_id')
      .notNull()
      .references(() => shows.id, { onDelete: 'cascade' }),
    parentRole: progenyParentRoleEnum('parent_role').notNull(),
    /** As the entries spelled it when the group was confirmed. */
    parentName: text('parent_name').notNull(),
    parentRegistrationNumber: text('parent_registration_number'),
    /** Who this parent is: the candidate key at confirmation ('reg:...' or
     *  'name:...'), so one parent can't be confirmed twice. */
    parentKey: text('parent_key').notNull(),
    confirmedByUserId: uuid('confirmed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex('show_progeny_groups_show_role_key_idx').on(table.showId, table.parentRole, table.parentKey),
    index('show_progeny_groups_show_id_idx').on(table.showId),
  ],
);

export const showProgenyGroupsRelations = relations(showProgenyGroups, ({ one }) => ({
  show: one(shows, { fields: [showProgenyGroups.showId], references: [shows.id] }),
  confirmedBy: one(users, { fields: [showProgenyGroups.confirmedByUserId], references: [users.id] }),
}));
