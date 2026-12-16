import {
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';
import { orders } from './orders';
import { orderSundryItems } from './order-sundry-items';
import { sundryItems } from './sundry-items';
import { payments } from './payments';
import { shows } from './shows';
import { coatTypeEnum } from './enums';
import { GROUP_TYPES, PARENT_ROLES, type GroupDog } from '@/lib/group-bookings';

/** Kennel Group or Progeny Group. Meaning lives in src/lib/group-bookings.ts. */
export const groupBookingTypeEnum = pgEnum('group_booking_type', GROUP_TYPES);
export const groupParentRoleEnum = pgEnum('group_parent_role', PARENT_ROLES);

/**
 * The details of each Kennel Group / Progeny Group booked at a regional show
 * (British Sieger, Dec 2026). The money is the sundry line it belongs to
 * (`order_sundry_items`); this row is what the group IS. Written ONLY by
 * src/server/services/group-bookings.ts (guarded).
 *
 * A row counts as booked once `order_sundry_item_id` is set AND its order is
 * paid. Extras paid for after entry are staged first (`pending_payment_id`
 * set, no sundry line yet) and linked by the Stripe webhook on success, so an
 * abandoned top-up never prints in the catalogue.
 */
export const orderGroupBookings = pgTable(
  'order_group_bookings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    showId: uuid('show_id')
      .notNull()
      .references(() => shows.id, { onDelete: 'cascade' }),
    sundryItemId: uuid('sundry_item_id')
      .notNull()
      .references(() => sundryItems.id),
    orderSundryItemId: uuid('order_sundry_item_id').references(() => orderSundryItems.id, {
      onDelete: 'cascade',
    }),
    pendingPaymentId: uuid('pending_payment_id').references(() => payments.id, {
      onDelete: 'set null',
    }),
    groupType: groupBookingTypeEnum('group_type').notNull(),
    coat: coatTypeEnum('coat'),
    kennelName: text('kennel_name'),
    parentRole: groupParentRoleEnum('parent_role'),
    parentName: text('parent_name'),
    dogs: jsonb('dogs').$type<GroupDog[]>().notNull().default([]),
    /** Reserved for the judging slice - not written yet. */
    placement: integer('placement'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('order_group_bookings_order_id_idx').on(table.orderId),
    index('order_group_bookings_show_id_idx').on(table.showId),
    index('order_group_bookings_order_sundry_item_id_idx').on(table.orderSundryItemId),
    index('order_group_bookings_pending_payment_id_idx').on(table.pendingPaymentId),
  ],
);

export const orderGroupBookingsRelations = relations(orderGroupBookings, ({ one }) => ({
  order: one(orders, {
    fields: [orderGroupBookings.orderId],
    references: [orders.id],
  }),
  show: one(shows, {
    fields: [orderGroupBookings.showId],
    references: [shows.id],
  }),
  sundryItem: one(sundryItems, {
    fields: [orderGroupBookings.sundryItemId],
    references: [sundryItems.id],
  }),
  orderSundryItem: one(orderSundryItems, {
    fields: [orderGroupBookings.orderSundryItemId],
    references: [orderSundryItems.id],
  }),
}));
