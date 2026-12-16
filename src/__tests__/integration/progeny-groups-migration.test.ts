/**
 * Startup migrations for Progeny Groups (16 Dec 2026). Prod and demo get
 * their tables from runStartupMigrations, not drizzle-kit:
 *  - migrateGroupBookings: Kennel Groups only. The earlier build's shape
 *    (group_type / parent_role / parent_name + their enum types; on demo
 *    only) is taken down, its progeny bookings deleted, and any 'progeny_group'
 *    extra switched off.
 *  - migrateProgenyGroups: entries.progeny_group_consent and
 *    show_progeny_groups.
 * Both run twice without complaint.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { migrateGroupBookings, migrateProgenyGroups } from '@/server/db/startup-migrations';
import { testDb } from '../helpers/db';
import { makeOrder, makeSecretaryWithOrg, makeShow, makeUser } from '../helpers/factories';

async function columnsOf(table: string) {
  const rows = await testDb.execute<{ column_name: string; data_type: string; is_nullable: string; udt_name: string }>(sql`
    SELECT column_name, data_type, is_nullable, udt_name FROM information_schema.columns
     WHERE table_name = ${table} ORDER BY column_name`);
  return [...rows];
}

async function typeExists(name: string) {
  const rows = await testDb.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM pg_type WHERE typname = ${name}`);
  return [...rows][0]!.n > 0;
}

afterEach(async () => {
  // Leave the test database in the final shape.
  await migrateGroupBookings(testDb);
  await migrateProgenyGroups(testDb);
});

describe('migrateProgenyGroups', () => {
  it('creates the tickbox column and the confirmed-groups table on a database without them; a second run is a no-op', async () => {
    await testDb.execute(sql`DROP TABLE IF EXISTS show_progeny_groups`);
    await testDb.execute(sql`DROP TYPE IF EXISTS progeny_parent_role`);
    await testDb.execute(sql`ALTER TABLE entries DROP COLUMN IF EXISTS progeny_group_consent`);

    await migrateProgenyGroups(testDb);
    await migrateProgenyGroups(testDb);

    expect((await columnsOf('entries')).find((c) => c.column_name === 'progeny_group_consent')).toMatchObject({
      data_type: 'boolean', is_nullable: 'NO',
    });
    expect((await columnsOf('show_progeny_groups')).map((c) => [c.column_name, c.is_nullable])).toEqual([
      ['confirmed_by_user_id', 'YES'],
      ['created_at', 'NO'],
      ['id', 'NO'],
      ['parent_key', 'NO'],
      ['parent_name', 'NO'],
      ['parent_registration_number', 'YES'],
      ['parent_role', 'NO'],
      ['show_id', 'NO'],
      ['updated_at', 'NO'],
    ]);
    const idx = await testDb.execute<{ indexdef: string }>(sql`
      SELECT indexdef FROM pg_indexes WHERE indexname = 'show_progeny_groups_show_role_key_idx'`);
    expect([...idx][0]!.indexdef).toMatch(/UNIQUE INDEX .*\(show_id, parent_role, parent_key\)/);
  });
});

describe('migrateGroupBookings', () => {
  it("takes down the earlier build's Progeny Group booking shape, deleting its progeny bookings and switching off the extra", async () => {
    const { org } = await makeSecretaryWithOrg();
    const show = await makeShow({ organisationId: org.id, showRuleset: 'wusv' });
    const user = await makeUser({ role: 'exhibitor' });
    const order = await makeOrder({ showId: show.id, exhibitorId: user.id, status: 'paid' });

    // The earlier shape.
    await testDb.execute(sql`ALTER TYPE sundry_kind ADD VALUE IF NOT EXISTS 'progeny_group'`);
    await testDb.execute(sql`DO $$ BEGIN CREATE TYPE group_booking_type AS ENUM ('kennel', 'progeny'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
    await testDb.execute(sql`DO $$ BEGIN CREATE TYPE group_parent_role AS ENUM ('sire', 'dam'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
    await testDb.execute(sql`
      ALTER TABLE order_group_bookings
        ADD COLUMN group_type group_booking_type NOT NULL DEFAULT 'kennel',
        ADD COLUMN parent_role group_parent_role,
        ADD COLUMN parent_name TEXT,
        ALTER COLUMN coat DROP NOT NULL,
        ALTER COLUMN kennel_name DROP NOT NULL`);
    const items = await testDb.execute<{ id: string; kind: string }>(sql`
      INSERT INTO sundry_items (show_id, name, kind, price_in_pence, enabled)
      VALUES (${show.id}, 'Kennel Group', 'kennel_group', 0, true), (${show.id}, 'Progeny Group', 'progeny_group', 0, true)
      RETURNING id, kind::text AS kind`);
    const kennelItem = [...items].find((i) => i.kind === 'kennel_group')!;
    const progenyItem = [...items].find((i) => i.kind === 'progeny_group')!;
    await testDb.execute(sql`
      INSERT INTO order_group_bookings (order_id, show_id, sundry_item_id, group_type, coat, kennel_name, parent_role, parent_name)
      VALUES (${order.id}, ${show.id}, ${kennelItem.id}, 'kennel', 'stock', 'vom Haus', NULL, NULL),
             (${order.id}, ${show.id}, ${progenyItem.id}, 'progeny', NULL, NULL, 'sire', 'Arko')`);

    await migrateGroupBookings(testDb);
    await migrateGroupBookings(testDb);

    const cols = await columnsOf('order_group_bookings');
    expect(cols.some((c) => ['group_type', 'parent_role', 'parent_name'].includes(c.column_name))).toBe(false);
    expect(cols.find((c) => c.column_name === 'coat')!.is_nullable).toBe('NO');
    expect(cols.find((c) => c.column_name === 'kennel_name')!.is_nullable).toBe('NO');
    expect(await typeExists('group_booking_type')).toBe(false);
    expect(await typeExists('group_parent_role')).toBe(false);

    const left = await testDb.execute<{ kennel_name: string }>(sql`SELECT kennel_name FROM order_group_bookings WHERE show_id = ${show.id}`);
    expect([...left].map((r) => r.kennel_name)).toEqual(['vom Haus']);
    const enabled = await testDb.execute<{ kind: string; enabled: boolean }>(sql`
      SELECT kind::text AS kind, enabled FROM sundry_items WHERE show_id = ${show.id} ORDER BY kind::text`);
    expect([...enabled]).toEqual([
      { kind: 'kennel_group', enabled: true },
      { kind: 'progeny_group', enabled: false },
    ]);
  });
});
