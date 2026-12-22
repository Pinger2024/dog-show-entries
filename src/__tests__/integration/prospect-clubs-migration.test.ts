import { describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { migrateProspectClubs } from '@/server/db/startup-migrations';
import { testDb } from '../helpers/db';

const TABLES = ['prospect_contact_log', 'prospect_contacts', 'prospect_club_breeds', 'prospect_clubs'];
const TYPES = [
  'prospect_club_type',
  'prospect_entry_system',
  'prospect_contact_direction',
  'prospect_contact_channel',
  'prospect_contact_outcome',
];

async function shape() {
  const cols = await testDb.execute<{ t: string; c: string; ty: string; nn: boolean; d: string | null }>(sql`
    SELECT table_name AS t, column_name AS c, udt_name AS ty,
           (is_nullable = 'NO') AS nn, column_default AS d
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name IN ('prospect_clubs','prospect_club_breeds','prospect_contacts','prospect_contact_log')
     ORDER BY table_name, column_name`);
  const idx = await testDb.execute<{ i: string }>(sql`
    SELECT indexname AS i FROM pg_indexes
     WHERE schemaname = 'public' AND tablename IN ('prospect_clubs','prospect_club_breeds','prospect_contacts','prospect_contact_log')
       AND indexname NOT LIKE '%_pkey' ORDER BY indexname`);
  const enums = await testDb.execute<{ n: string; v: string }>(sql`
    SELECT t.typname AS n, string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) AS v
      FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
     WHERE t.typname LIKE 'prospect_%' GROUP BY t.typname ORDER BY t.typname`);
  const fks = await testDb.execute<{ t: string; def: string }>(sql`
    SELECT conrelid::regclass::text AS t, regexp_replace(pg_get_constraintdef(oid), '\s+', ' ', 'g') AS def
      FROM pg_constraint
     WHERE contype = 'f' AND conrelid::regclass::text LIKE 'prospect_%' ORDER BY 1, 2`);
  const pks = await testDb.execute<{ t: string; def: string }>(sql`
    SELECT conrelid::regclass::text AS t, pg_get_constraintdef(oid) AS def FROM pg_constraint
     WHERE contype = 'p' AND conrelid::regclass::text LIKE 'prospect_%' ORDER BY 1`);
  return { pks: [...pks], cols: [...cols], idx: [...idx], enums: [...enums], fks: [...fks] };
}

describe('startup migration: clubs to contact', () => {
  it('rebuilds the four tables and five enums, twice over, identical to the Drizzle schema', async () => {
    const fromDrizzle = await shape();
    expect(fromDrizzle.cols.length).toBeGreaterThan(30);

    for (const t of TABLES) await testDb.execute(sql.raw(`DROP TABLE IF EXISTS ${t} CASCADE`));
    for (const ty of TYPES) await testDb.execute(sql.raw(`DROP TYPE IF EXISTS ${ty}`));
    const gone = await testDb.execute<{ n: number }>(sql`
      SELECT COUNT(*)::int AS n FROM information_schema.tables WHERE table_name LIKE 'prospect_%'`);
    expect(gone[0].n).toBe(0);

    await migrateProspectClubs(testDb);
    await migrateProspectClubs(testDb); // second run is a no-op, not an error

    const fromMigration = await shape();
    expect(fromMigration.cols).toEqual(fromDrizzle.cols);
    expect(fromMigration.idx).toEqual(fromDrizzle.idx);
    expect(fromMigration.enums).toEqual(fromDrizzle.enums);
    // Same foreign keys and delete rules (names may differ, so compare definitions)
    expect(fromMigration.pks).toEqual(fromDrizzle.pks);
    expect(fromMigration.fks).toEqual(fromDrizzle.fks);
  });

  it('two services booting at once do not collide', async () => {
    await Promise.all([migrateProspectClubs(testDb), migrateProspectClubs(testDb)]);
  });
});
