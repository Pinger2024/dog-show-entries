/**
 * One-shot idempotent SQL migrations applied at server startup.
 *
 * Why this pattern: Render's MCP doesn't expose DB credentials (by design),
 * so Claude can't run `drizzle-kit push` against production from outside.
 * Instead we bundle the migration into the server boot path — on the next
 * deploy the instrumentation hook runs it.
 *
 * Each migration MUST use `IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`
 * style guards so re-runs are no-ops. Log what actually changed so a
 * Render log tail shows whether work was done.
 *
 * Remove a migration once it has landed on all environments — the file
 * is not a historical ledger, just a pending queue.
 */
import { sql } from 'drizzle-orm';
import { db } from './index';
import type { Database } from './index';
import { SUNDRY_KINDS, inferSundryKindFromName } from '@/lib/sundry-kind';
import {
  prospectClubTypeEnum,
  prospectEntrySystemEnum,
  prospectContactDirectionEnum,
  prospectContactChannelEnum,
  prospectContactOutcomeEnum,
} from './schema/enums';
import { JUDGE_ASSIGNMENT_KINDS, type JudgeAssignmentKind } from '@/lib/judging/kinds';
import { legacyKindFor, type LegacyClassEvidence } from '@/lib/judging/legacy-kind';
import {
  KIND_SHAPE_CHECK_NAME,
  KIND_UNIQUE_KEY_NAME,
  LEGACY_UNIQUE_KEY_NAME,
  kindShapeCheckSql,
} from '@/lib/judging/shape';

/**
 * 2026-10-15: sundry_items.kind - what each extra IS, said once by the
 * secretary instead of guessed from its name in a dozen places (see
 * src/lib/sundry-kind.ts). Steps, each safe to repeat and safe if two
 * services (web + cron, same code) boot at the same moment:
 *   1. create the enum type (CREATE TYPE has no IF NOT EXISTS, so a DO block
 *      that swallows the duplicate error, which is also what the losing racer
 *      gets);
 *   2. add the column NULLABLE;
 *   3. fill rows still NULL from their name; `AND kind IS NULL` means a kind a
 *      secretary has chosen since is never overwritten by a re-run;
 *   4. only when no NULLs remain, set the default and NOT NULL.
 * Exported (taking the database) so the test can rehearse the real write.
 */
export async function migrateSundryKinds(database: NonNullable<Database>): Promise<number> {
  const values = SUNDRY_KINDS.map((k) => `'${k}'`).join(', ');
  await database.execute(sql.raw(`
    DO $$ BEGIN
      CREATE TYPE sundry_kind AS ENUM (${values});
    EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
    END $$;
  `));
  await database.execute(sql`
    ALTER TABLE sundry_items ADD COLUMN IF NOT EXISTS kind sundry_kind;
  `);
  const pending = await database.execute<{ id: string; name: string }>(sql`
    SELECT id, name FROM sundry_items WHERE kind IS NULL;
  `);
  let filled = 0;
  for (const row of pending) {
    const kind = inferSundryKindFromName(row.name);
    await database.execute(sql`
      UPDATE sundry_items SET kind = ${kind}::sundry_kind
       WHERE id = ${row.id} AND kind IS NULL;
    `);
    filled++;
  }
  const left = await database.execute<{ n: number }>(sql`
    SELECT COUNT(*)::int AS n FROM sundry_items WHERE kind IS NULL;
  `);
  if (Number(left[0]?.n ?? 0) === 0) {
    await database.execute(sql`ALTER TABLE sundry_items ALTER COLUMN kind SET DEFAULT 'other';`);
    await database.execute(sql`ALTER TABLE sundry_items ALTER COLUMN kind SET NOT NULL;`);
  }
  return filled;
}

/**
 * 2026-11-11: "Clubs to contact" (admin prospect list): four tables and five
 * enum types. Every statement is safe to repeat and safe if two services boot
 * together: CREATE TYPE sits in a DO block that swallows the duplicate error
 * (also what a losing racer gets), tables and indexes use IF NOT EXISTS.
 * Enum values are read from the Drizzle enums so the two cannot drift.
 * Exported (taking the database) so the test can rehearse the real SQL.
 */
export async function migrateProspectClubs(database: NonNullable<Database>): Promise<void> {
  const enums: Array<[string, readonly string[]]> = [
    ['prospect_club_type', prospectClubTypeEnum.enumValues],
    ['prospect_entry_system', prospectEntrySystemEnum.enumValues],
    ['prospect_contact_direction', prospectContactDirectionEnum.enumValues],
    ['prospect_contact_channel', prospectContactChannelEnum.enumValues],
    ['prospect_contact_outcome', prospectContactOutcomeEnum.enumValues],
  ];
  for (const [name, values] of enums) {
    const list = values.map((v) => `'${v}'`).join(', ');
    await database.execute(sql.raw(`
      DO $$ BEGIN
        CREATE TYPE ${name} AS ENUM (${list});
      EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
      END $$;
    `));
  }

  await database.execute(sql`
    CREATE TABLE IF NOT EXISTS prospect_clubs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL,
      import_key text NOT NULL,
      club_type prospect_club_type NOT NULL DEFAULT 'breed_club',
      region text,
      country text,
      website text,
      facebook_url text,
      entry_system prospect_entry_system NOT NULL DEFAULT 'unknown',
      entry_system_note text,
      is_limited_company boolean,
      known_shows jsonb NOT NULL DEFAULT '[]'::jsonb,
      organisation_id uuid REFERENCES organisations(id) ON DELETE SET NULL,
      do_not_contact boolean NOT NULL DEFAULT false,
      do_not_contact_reason text,
      do_not_contact_at timestamptz,
      follow_up_on date,
      notes text,
      source_url text,
      source_checked_on date,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT prospect_clubs_import_key_unique UNIQUE (import_key)
    );
  `);
  await database.execute(sql`CREATE INDEX IF NOT EXISTS prospect_clubs_organisation_id_idx ON prospect_clubs (organisation_id);`);
  await database.execute(sql`CREATE INDEX IF NOT EXISTS prospect_clubs_follow_up_on_idx ON prospect_clubs (follow_up_on);`);

  await database.execute(sql`
    CREATE TABLE IF NOT EXISTS prospect_club_breeds (
      club_id uuid NOT NULL REFERENCES prospect_clubs(id) ON DELETE CASCADE,
      breed_id uuid NOT NULL REFERENCES breeds(id),
      CONSTRAINT prospect_club_breeds_club_id_breed_id_pk PRIMARY KEY (club_id, breed_id)
    );
  `);
  await database.execute(sql`CREATE INDEX IF NOT EXISTS prospect_club_breeds_breed_id_idx ON prospect_club_breeds (breed_id);`);

  await database.execute(sql`
    CREATE TABLE IF NOT EXISTS prospect_contacts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      club_id uuid NOT NULL REFERENCES prospect_clubs(id) ON DELETE CASCADE,
      name text NOT NULL,
      role text,
      email text,
      phone text,
      notes text,
      source text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  await database.execute(sql`CREATE INDEX IF NOT EXISTS prospect_contacts_club_id_idx ON prospect_contacts (club_id);`);

  await database.execute(sql`
    CREATE TABLE IF NOT EXISTS prospect_contact_log (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      club_id uuid NOT NULL REFERENCES prospect_clubs(id) ON DELETE CASCADE,
      contact_id uuid REFERENCES prospect_contacts(id) ON DELETE SET NULL,
      happened_on date NOT NULL,
      direction prospect_contact_direction NOT NULL,
      channel prospect_contact_channel NOT NULL,
      summary text NOT NULL,
      outcome prospect_contact_outcome,
      logged_by_id uuid REFERENCES users(id),
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  await database.execute(sql`CREATE INDEX IF NOT EXISTS prospect_contact_log_club_id_idx ON prospect_contact_log (club_id);`);
}

/**
 * 2026-12-16: Kennel Groups at regional shows (British Sieger;
 * src/lib/group-bookings.ts). Runs AFTER migrateSundryKinds, which creates
 * `sundry_kind` with every value on a fresh database; on one where the type
 * already exists, the new value is added here. ADD VALUE IF NOT EXISTS is
 * idempotent and, run outside a transaction block, allowed on PG >= 12. Then
 * the table, guarded so a re-run is a no-op. FKs: the order and the show
 * cascade (a group is part of its order); the sundry line cascades (a group's
 * money is that line); a staged payment going away just unstages.
 *
 * Progeny Groups were briefly bookable on an earlier build of this branch
 * (never on production). A database from it (the local demo) is brought to
 * the final shape: its progeny bookings and columns go, and any
 * 'progeny_group' extra is switched off - Postgres can't drop the enum value,
 * so it stays in the type but nothing offers, sells or writes it.
 * Exported (taking the database) so a test database can be brought up to date.
 */
export async function migrateGroupBookings(database: NonNullable<Database>): Promise<void> {
  for (const kind of SUNDRY_KINDS) {
    await database.execute(sql.raw(`ALTER TYPE sundry_kind ADD VALUE IF NOT EXISTS '${kind}';`));
  }
  await database.execute(sql`
    CREATE TABLE IF NOT EXISTS order_group_bookings (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      show_id UUID NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
      sundry_item_id UUID NOT NULL REFERENCES sundry_items(id),
      order_sundry_item_id UUID REFERENCES order_sundry_items(id) ON DELETE CASCADE,
      pending_payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
      coat coat_type NOT NULL,
      kennel_name TEXT NOT NULL,
      dogs JSONB NOT NULL DEFAULT '[]'::jsonb,
      placement INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  // The earlier build's shape (demo only): drop its progeny bookings, then
  // the progeny columns and their two enum types. Every step is guarded.
  await database.execute(sql`
    DO $$ BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'order_group_bookings' AND column_name = 'group_type'
      ) THEN
        DELETE FROM order_group_bookings WHERE group_type::text = 'progeny';
      END IF;
    END $$;
  `);
  await database.execute(sql`
    ALTER TABLE order_group_bookings
      DROP COLUMN IF EXISTS group_type,
      DROP COLUMN IF EXISTS parent_role,
      DROP COLUMN IF EXISTS parent_name;
  `);
  await database.execute(sql`DROP TYPE IF EXISTS group_booking_type;`);
  await database.execute(sql`DROP TYPE IF EXISTS group_parent_role;`);
  await database.execute(sql`
    ALTER TABLE order_group_bookings ALTER COLUMN coat SET NOT NULL, ALTER COLUMN kennel_name SET NOT NULL;
  `);
  await database.execute(sql`
    UPDATE sundry_items SET enabled = false WHERE kind::text = 'progeny_group' AND enabled = true;
  `);
  // A group the secretary added from a paper form (22 Dec 2026).
  await database.execute(sql`
    ALTER TABLE order_group_bookings
      ADD COLUMN IF NOT EXISTS paper_booker_name TEXT,
      ADD COLUMN IF NOT EXISTS paper_booker_email TEXT,
      ADD COLUMN IF NOT EXISTS paper_payment_method TEXT,
      ADD COLUMN IF NOT EXISTS recorded_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
  `);
  await database.execute(sql`
    CREATE INDEX IF NOT EXISTS order_group_bookings_order_id_idx ON order_group_bookings(order_id);
  `);
  await database.execute(sql`
    CREATE INDEX IF NOT EXISTS order_group_bookings_show_id_idx ON order_group_bookings(show_id);
  `);
  await database.execute(sql`
    CREATE INDEX IF NOT EXISTS order_group_bookings_order_sundry_item_id_idx ON order_group_bookings(order_sundry_item_id);
  `);
  await database.execute(sql`
    CREATE INDEX IF NOT EXISTS order_group_bookings_pending_payment_id_idx ON order_group_bookings(pending_payment_id);
  `);
}

/**
 * 2026-12-16: Progeny Groups at regional shows (British Sieger; Shirley and
 * Mandy; src/lib/progeny-groups.ts). They are found by the organisers, never
 * booked: each entry carries the owner's "happy for my dog to be in a
 * Progeny Group" tickbox (unticked by default). Guarded so a re-run is a
 * no-op. Exported (taking the database) so a test database can be brought up
 * to date.
 */
export async function migrateProgenyGroups(database: NonNullable<Database>): Promise<void> {
  await database.execute(sql`
    ALTER TABLE entries ADD COLUMN IF NOT EXISTS progeny_group_consent BOOLEAN NOT NULL DEFAULT false;
  `);
  await database.execute(sql`
    DO $$ BEGIN
      CREATE TYPE progeny_parent_role AS ENUM ('sire', 'dam');
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
  `);
  await database.execute(sql`
    CREATE TABLE IF NOT EXISTS show_progeny_groups (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      show_id UUID NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
      parent_role progeny_parent_role NOT NULL,
      parent_name TEXT NOT NULL,
      parent_registration_number TEXT,
      parent_key TEXT NOT NULL,
      confirmed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
  await database.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS show_progeny_groups_show_role_key_idx
      ON show_progeny_groups (show_id, parent_role, parent_key);
  `);
  await database.execute(sql`
    CREATE INDEX IF NOT EXISTS show_progeny_groups_show_id_idx ON show_progeny_groups (show_id);
  `);
}

/**
 * 2026-11-14: the standard terms on a judge's offer (RKC F(1).21.b wording; the
 * Society's own terms on an open show) stored exactly as sent, and the judge's
 * answer at acceptance about appointments already agreed. All nullable: NULL =
 * an offer sent before this, which renders exactly as it always did.
 */
export async function migrateJudgeOfferTerms(database: NonNullable<Database>): Promise<void> {
  await database.execute(sql`
    ALTER TABLE judge_contracts
      ADD COLUMN IF NOT EXISTS offer_terms JSONB,
      ADD COLUMN IF NOT EXISTS already_agreed_elsewhere BOOLEAN,
      ADD COLUMN IF NOT EXISTS already_agreed_details TEXT;
  `);
}

/**
 * 2026-11-15: where a judge lives. A judge who lives overseas gets the RKC's
 * F(1).21.b paragraphs only on an offer, never the Society's terms (Mandy, 15
 * Nov 2026). On the judge, not the show: judges are shared rows. Every
 * existing judge reads as living in the UK until a secretary ticks the box.
 */
export async function migrateJudgeLivesOverseas(database: NonNullable<Database>): Promise<void> {
  await database.execute(sql`
    ALTER TABLE judges
      ADD COLUMN IF NOT EXISTS lives_overseas BOOLEAN NOT NULL DEFAULT false;
  `);
}

/**
 * Rows the classifier cannot settle (AMBIGUOUS / ORPHAN — see
 * src/lib/judging/legacy-kind.ts), decided by hand per show with Mandy:
 * assignment id → its kind, or two kinds for a row that is really two roles
 * (the row keeps the first; a twin is inserted for the second). Empty: the
 * prod read-only checks of 27 Nov 2026 found every row classifies cleanly.
 */
export const LEGACY_KIND_DECISIONS: Record<string, JudgeAssignmentKind[]> = {};

export interface JudgeKindMigrationResult {
  filled: number;
  twins: number;
  undecided: Array<{ id: string; showId: string; reason: string }>;
  notNull: boolean;
  checkValidated: boolean;
  checkViolations: string[];
}

type PendingJudgeRow = {
  id: string;
  show_id: string;
  breed_id: string | null;
  sex: string | null;
  breed_group_id: string | null;
  judge_role_id: string | null;
  is_special_awards_classes_judge: boolean;
  role_name: string | null;
};

/**
 * 2026-11-27: judge_assignments.kind — what each row IS, said once (judge-
 * assignment redesign, slice 1; src/lib/judging/). Every step is safe to
 * repeat and safe if web + cron boot at once:
 *   1. create the enum type (DO block swallows the duplicate / racer error);
 *   2. add kind (NULLABLE), show_class_id (FK, cascade) and show_day_id;
 *   3. add the new one-row-per-role key, then drop the old (show, judge,
 *      breed, sex) key — BEFORE the backfill, because a SPLIT twin is a
 *      duplicate under the old key, and in the same deploy as the new
 *      onConflictDoNothing target in secretary.addAndAssignJudge;
 *   4. add the shape CHECK as NOT VALID (old rows are not checked yet);
 *   5. backfill rows still NULL, row by row, with the ONE classifier
 *      (legacyKindFor) the fixture loader and the test factory also use; a
 *      SPLIT's twin is inserted in the same statement as the update that
 *      claims the row, so two racers can never both insert it;
 *   6. only when no NULL kind remains: SET NOT NULL; then VALIDATE the CHECK,
 *      but only after counting violators — a violating row is logged and the
 *      CHECK left NOT VALID rather than letting VALIDATE throw and stop every
 *      migration after this one (the 2026-07-31 demo lesson above).
 * Exported (taking the database) so the test can rehearse it on a pushed DB.
 */
export async function migrateJudgeAssignmentKinds(database: NonNullable<Database>): Promise<JudgeKindMigrationResult> {
  const values = JUDGE_ASSIGNMENT_KINDS.map((k) => `'${k}'`).join(', ');
  await database.execute(sql.raw(`
    DO $$ BEGIN
      CREATE TYPE judge_assignment_kind AS ENUM (${values});
    EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
    END $$;
  `));
  await database.execute(sql`
    ALTER TABLE judge_assignments
      ADD COLUMN IF NOT EXISTS kind judge_assignment_kind,
      ADD COLUMN IF NOT EXISTS show_class_id UUID REFERENCES show_classes(id) ON DELETE CASCADE,
      ADD COLUMN IF NOT EXISTS show_day_id UUID;
  `);
  await database.execute(sql.raw(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '${KIND_UNIQUE_KEY_NAME}') THEN
        ALTER TABLE judge_assignments ADD CONSTRAINT ${KIND_UNIQUE_KEY_NAME}
          UNIQUE NULLS NOT DISTINCT (show_id, judge_id, kind, breed_id, sex, breed_group_id,
                                     show_class_id, judge_role_id, show_day_id);
      END IF;
    EXCEPTION WHEN duplicate_object OR duplicate_table OR unique_violation THEN NULL;
    END $$;
  `));
  await database.execute(sql.raw(`
    ALTER TABLE judge_assignments DROP CONSTRAINT IF EXISTS ${LEGACY_UNIQUE_KEY_NAME};
  `));
  await database.execute(sql.raw(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '${KIND_SHAPE_CHECK_NAME}') THEN
        ALTER TABLE judge_assignments ADD CONSTRAINT ${KIND_SHAPE_CHECK_NAME}
          CHECK (${kindShapeCheckSql()}) NOT VALID;
      END IF;
    EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
    END $$;
  `));

  const result: JudgeKindMigrationResult = {
    filled: 0, twins: 0, undecided: [], notNull: false, checkValidated: false, checkViolations: [],
  };

  const pending = await database.execute<PendingJudgeRow>(sql`
    SELECT ja.id, ja.show_id, ja.breed_id, ja.sex, ja.breed_group_id, ja.judge_role_id,
           ja.is_special_awards_classes_judge, jr.name AS role_name
      FROM judge_assignments ja
      LEFT JOIN judge_roles jr ON jr.id = ja.judge_role_id
     WHERE ja.kind IS NULL
     ORDER BY ja.show_id, ja.created_at, ja.id;
  `);

  const classesByShow = new Map<string, LegacyClassEvidence[]>();
  if (pending.length > 0) {
    const classRows = await database.execute<{
      show_id: string; breed_id: string | null; sex: string | null; type: string | null; name: string | null;
    }>(sql`
      SELECT sc.show_id, sc.breed_id, sc.sex, cd.type::text AS type, cd.name
        FROM show_classes sc
        JOIN class_definitions cd ON cd.id = sc.class_definition_id
       WHERE sc.show_id IN (SELECT DISTINCT show_id FROM judge_assignments WHERE kind IS NULL);
    `);
    for (const c of classRows) {
      const list = classesByShow.get(c.show_id) ?? [];
      list.push({ breedId: c.breed_id, sex: c.sex, classDefinition: { type: c.type, name: c.name } });
      classesByShow.set(c.show_id, list);
    }
  }

  for (const row of pending) {
    const decided = LEGACY_KIND_DECISIONS[row.id];
    const verdict = decided && decided.length > 0
      ? (decided.length > 1
        ? { verdict: 'split' as const, kind: decided[0]!, twinKind: decided[1]! }
        : { verdict: 'kind' as const, kind: decided[0]! })
      : legacyKindFor(
        {
          breedId: row.breed_id,
          sex: row.sex,
          breedGroupId: row.breed_group_id,
          judgeRoleId: row.judge_role_id,
          isSpecialAwardsClassesJudge: row.is_special_awards_classes_judge,
        },
        classesByShow.get(row.show_id) ?? [],
        row.role_name ? { name: row.role_name } : null,
      );

    if (verdict.verdict === 'ambiguous' || verdict.verdict === 'orphan') {
      result.undecided.push({ id: row.id, showId: row.show_id, reason: `${verdict.verdict}: ${verdict.reason}` });
      continue;
    }
    // The CHECK is NOT VALID, but Postgres still checks every row written, so
    // a row whose old shape cannot carry its kind (an SAC row with a sex, a
    // panel row naming a breed) fails here: log it with the undecided and
    // carry on, never stop the chain.
    try {
      if (verdict.verdict === 'kind') {
        const updated = await database.execute(sql`
          UPDATE judge_assignments
             SET kind = ${verdict.kind}::judge_assignment_kind,
                 is_special_awards_classes_judge = (${verdict.kind}::judge_assignment_kind = 'special_awards_classes')
           WHERE id = ${row.id} AND kind IS NULL
          RETURNING id;
        `);
        result.filled += updated.length;
        continue;
      }
      // SPLIT: claim the row as the first kind and, in the SAME statement,
      // insert its twin with the second — copying the results-approval token
      // and state, because results approval collects every row sharing a token.
      const [split] = await database.execute<{ claimed: number; twins: number }>(sql`
        WITH claimed AS (
          UPDATE judge_assignments
             SET kind = ${verdict.kind}::judge_assignment_kind,
                 is_special_awards_classes_judge = (${verdict.kind}::judge_assignment_kind = 'special_awards_classes')
           WHERE id = ${row.id} AND kind IS NULL
          RETURNING *
        ), twin AS (
          INSERT INTO judge_assignments (
            show_id, judge_id, kind, breed_id, breed_group_id, judge_role_id, ring_id, sex,
            is_special_awards_classes_judge, subject_to_rkc_approval,
            approval_token, approval_status, approval_sent_at, approved_at, approval_note,
            created_at, updated_at)
          SELECT show_id, judge_id, ${verdict.twinKind}::judge_assignment_kind, breed_id, breed_group_id,
                 judge_role_id, ring_id, sex,
                 (${verdict.twinKind}::judge_assignment_kind = 'special_awards_classes'), subject_to_rkc_approval,
                 approval_token, approval_status, approval_sent_at, approved_at, approval_note,
                 created_at, NOW()
            FROM claimed
          ON CONFLICT DO NOTHING
          RETURNING id
        )
        SELECT (SELECT COUNT(*) FROM claimed)::int AS claimed, (SELECT COUNT(*) FROM twin)::int AS twins;
      `);
      // A racer that lost claims nothing, so it inserts no twin either.
      result.filled += Number(split?.claimed ?? 0);
      result.twins += Number(split?.twins ?? 0);
    } catch (err) {
      const e = err as { code?: string; cause?: { code?: string } };
      if ((e.code ?? e.cause?.code) !== '23514') throw err;
      result.undecided.push({
        id: row.id, showId: row.show_id, reason: `shape: the row does not fit kind ${verdict.kind}`,
      });
    }
  }

  const left = await database.execute<{ n: number }>(sql`
    SELECT COUNT(*)::int AS n FROM judge_assignments WHERE kind IS NULL;
  `);
  if (Number(left[0]?.n ?? 0) === 0) {
    await database.execute(sql`ALTER TABLE judge_assignments ALTER COLUMN kind SET NOT NULL;`);
    result.notNull = true;
    const violators = await database.execute<{ id: string }>(sql.raw(`
      SELECT id FROM judge_assignments WHERE NOT (${kindShapeCheckSql()});
    `));
    result.checkViolations = violators.map((v) => v.id);
    if (violators.length === 0) {
      const state = await database.execute<{ convalidated: boolean }>(sql.raw(`
        SELECT convalidated FROM pg_constraint WHERE conname = '${KIND_SHAPE_CHECK_NAME}';
      `));
      if (state[0] && !state[0].convalidated) {
        await database.execute(sql.raw(`ALTER TABLE judge_assignments VALIDATE CONSTRAINT ${KIND_SHAPE_CHECK_NAME};`));
      }
      result.checkValidated = true;
    }
  }
  return result;
}

/**
 * 2026-12-23: Baby Puppy starts a new show's classes, before Minor Puppy, as in
 * seed.ts. It was stored with the regional classes (500), after Open, so a show
 * built from the class list numbered it there. Existing shows keep their order.
 */
export async function migrateBabyPuppyOrder(database: NonNullable<Database>): Promise<void> {
  await database.execute(sql`UPDATE class_definitions SET sort_order = 5 WHERE name = 'Baby Puppy' AND sort_order = 500;`);
}

export async function runStartupMigrations() {
  if (!db) {
    console.warn('[startup-migrations] db client unavailable, skipping');
    return;
  }

  console.log('[startup-migrations] starting');
  const started = Date.now();

  // ── 2026-04-20: payout bank details + payouts ledger (merchant-of-
  // record pivot away from Stripe Connect) ──
  await db.execute(sql`
    ALTER TABLE organisations
      ADD COLUMN IF NOT EXISTS payout_account_name TEXT,
      ADD COLUMN IF NOT EXISTS payout_sort_code TEXT,
      ADD COLUMN IF NOT EXISTS payout_account_number TEXT;
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS payouts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      organisation_id UUID NOT NULL REFERENCES organisations(id),
      show_id UUID REFERENCES shows(id),
      amount_pence INTEGER NOT NULL,
      bank_reference TEXT,
      notes TEXT,
      paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      paid_by_user_id UUID NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS payouts_organisation_id_idx ON payouts(organisation_id);
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS payouts_show_id_idx ON payouts(show_id);
  `);

  // ── 2026-04-20 evening: add Paula Ingham as active member of BAGSD so
  // Amanda can set up the Monday go-live show with Paula as secretary.
  // Idempotent: the inner SELECT returns no rows if the membership
  // already exists, so re-runs are no-ops. The user/org EXISTS guards keep
  // this prod-data-specific insert from FK-aborting the whole migration
  // chain on databases without those rows (it took the demo DB's migrations
  // down on 2026-07-31 — everything after this entry silently never ran).
  await db.execute(sql`
    INSERT INTO memberships (user_id, organisation_id, status)
    SELECT
      '72293d40-8ea5-4bf3-b0b8-f458deed8e0d'::uuid,
      '6f3b14d4-c0b8-4bca-bce6-706b8fc38ba5'::uuid,
      'active'
    WHERE NOT EXISTS (
      SELECT 1 FROM memberships
      WHERE user_id = '72293d40-8ea5-4bf3-b0b8-f458deed8e0d'::uuid
        AND organisation_id = '6f3b14d4-c0b8-4bca-bce6-706b8fc38ba5'::uuid
    )
    AND EXISTS (SELECT 1 FROM users WHERE id = '72293d40-8ea5-4bf3-b0b8-f458deed8e0d'::uuid)
    AND EXISTS (SELECT 1 FROM organisations WHERE id = '6f3b14d4-c0b8-4bca-bce6-706b8fc38ba5'::uuid);
  `);

  // ── 2026-04-21: judge-contract PDF archive for RKC audit compliance.
  // Snapshots the agreed contract to R2 at judge-acceptance time.
  await db.execute(sql`
    ALTER TABLE judge_contracts
      ADD COLUMN IF NOT EXISTS contract_pdf_key TEXT,
      ADD COLUMN IF NOT EXISTS contract_pdf_generated_at TIMESTAMPTZ;
  `);

  // ── 2026-07-31: judge critique upload (Mandy) — one row per (show,
  // judge) critique document; a token-gated magic link lets the judge
  // submit without a login.
  await db.execute(sql`
    DO $$ BEGIN
      CREATE TYPE critique_doc_status AS ENUM ('invited', 'submitted', 'published');
    EXCEPTION
      WHEN duplicate_object THEN NULL;
    END $$;
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS critique_documents (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      show_id UUID NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
      judge_id UUID NOT NULL REFERENCES judges(id),
      upload_token UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
      status critique_doc_status NOT NULL DEFAULT 'invited',
      invited_email TEXT,
      invited_at TIMESTAMPTZ,
      original_filename TEXT,
      storage_key TEXT,
      raw_text TEXT,
      parsed_json JSONB,
      overview_text TEXT,
      submitted_at TIMESTAMPTZ,
      published_at TIMESTAMPTZ,
      published_by UUID REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS critique_documents_show_judge_uniq
      ON critique_documents(show_id, judge_id);
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS critique_documents_upload_token_idx
      ON critique_documents(upload_token);
  `);

  // ── 2026-08-05: pre-paid parking pass (Mandy) — the cron stamps the
  // order once its week-before email has gone so ticks never double-send ──
  await db.execute(sql`
    ALTER TABLE orders
      ADD COLUMN IF NOT EXISTS parking_pass_emailed_at TIMESTAMPTZ;
  `);

  // ── 2026-08-05: show_breeds — per-breed, per-show config (all-breed
  // groundwork, landed with the critique branch; demo was hand-patched,
  // this converges prod and any future env) ──
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS show_breeds (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      show_id UUID NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
      breed_id UUID NOT NULL REFERENCES breeds(id),
      cc_offered BOOLEAN NOT NULL DEFAULT FALSE,
      display_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT show_breeds_show_breed_key UNIQUE (show_id, breed_id)
    );
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS show_breeds_show_id_idx ON show_breeds(show_id);
  `);

  // ── 2026-08-10: RKC registration flags on entries (Mandy) — NAF/TAF/CNAF
  // printed after the dog's name in the catalogue. Per ENTRY, not per dog:
  // the RKC judges the status as at the entry closing date. ──
  await db.execute(sql`
    ALTER TABLE entries
      ADD COLUMN IF NOT EXISTS naf BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS taf BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS cnaf BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS atc_number TEXT;
  `);

  // ── 2026-08-12: per-class attendance (Mandy) — a dog can be absent from
  // her breed class but shown in a Special Award class at the same show, so
  // one absent flag per entry can't represent it. `entry_classes.absent`
  // becomes the authoritative per-class flag; `entries.absent` stays as the
  // whole-show roll-up (kept in sync by steward.markAbsent going forward).
  // The backfill from entries.absent must run ONLY the moment the column is
  // created — re-running it on every boot would stomp a secretary's later
  // per-class correction back to the old whole-show value. Guarded by
  // checking column existence BEFORE adding it (mirrors the once-only
  // membership-insert guard above), all inside one DO block so the check
  // and the ALTER can't race apart.
  await db.execute(sql`
    DO $$
    DECLARE
      column_already_existed BOOLEAN;
    BEGIN
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'entry_classes' AND column_name = 'absent'
      ) INTO column_already_existed;

      IF NOT column_already_existed THEN
        ALTER TABLE entry_classes ADD COLUMN absent BOOLEAN NOT NULL DEFAULT FALSE;

        UPDATE entry_classes ec
        SET absent = true
        FROM entries e
        WHERE ec.entry_id = e.id AND e.absent = true;
      END IF;
    END $$;
  `);

  // ── 2026-08-12 (later): class-transfer marker — a dog catalogued in the
  // wrong class stays listed there as printed, with "Transferred to <class>"
  // on the marked catalogue; her result lives on a row in the correct class.
  // Plain nullable column, no backfill needed.
  await db.execute(sql`
    ALTER TABLE entry_classes
      ADD COLUMN IF NOT EXISTS transferred_to_show_class_id UUID;
  `);

  // ── 2026-08-19: Other Qualifications on the SV profile — the GSDL-BRG
  // exhibit data form's "BH / AD / WB (Character Assessment) / Other" row,
  // which Remi had no field for (Mandy). Recorded, never required: no
  // regional class gates on them, and `hasWorkingTitle` deliberately keeps
  // them out of the Working-class routing. Plain additive columns, no
  // backfill — a dog with none is FALSE, which is the truth for every
  // existing row.
  await db.execute(sql`
    ALTER TABLE dog_sv_profile
      ADD COLUMN IF NOT EXISTS bh BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS ad BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS wb BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS other_qualifications TEXT;
  `);

  // ── 2026-08-26: document_render_jobs — catalogue PDFs move off the web
  // request process. A heavy render OOM-killed the single prod web
  // instance mid-entries (2026-08-15); rendering now happens in a
  // separate worker process from a closed-show snapshot captured at
  // enqueue time. See src/server/services/catalogue-snapshot.ts and
  // src/server/workers/document-render-worker.ts.
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS document_render_jobs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      show_id UUID NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
      document_type TEXT NOT NULL,
      format TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      error TEXT,
      requested_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      snapshot JSONB NOT NULL,
      snapshot_hash TEXT NOT NULL,
      file_sha256 TEXT,
      storage_key TEXT,
      page_count INTEGER,
      file_bytes INTEGER,
      preflight JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      started_at TIMESTAMPTZ,
      finished_at TIMESTAMPTZ
    );
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS document_render_jobs_status_created_idx
      ON document_render_jobs(status, created_at);
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS document_render_jobs_show_format_hash_idx
      ON document_render_jobs(show_id, format, snapshot_hash);
  `);

  await db.execute(sql`
    ALTER TABLE print_order_items
      ADD COLUMN IF NOT EXISTS render_job_id UUID REFERENCES document_render_jobs(id) ON DELETE SET NULL;
  `);

  // ── 2026-09-21: add-extras-to-entry (Mandy) — extras bought after entry
  // get their own audit action instead of masquerading as 'classes_changed'.
  // ADD VALUE is idempotent with IF NOT EXISTS; PG ≥ 12 allows it here. ──
  await db.execute(sql`
    ALTER TYPE entry_audit_action ADD VALUE IF NOT EXISTS 'extras_added';
  `);

  // ── 2026-12-02: Best Opposite Sex as an award a club can tick (Mandy).
  // Appended to the end of achievement_type, matching ACHIEVEMENT_TYPES in
  // lib/placements.ts. Idempotent with IF NOT EXISTS. ──
  await db.execute(sql`
    ALTER TYPE achievement_type ADD VALUE IF NOT EXISTS 'best_opposite_sex';
  `);

  // ── 2026-12-22: the group round of a group or all-breed show
  // (lib/award-plan.ts). Same rules: appended, idempotent. ──
  for (const type of ['best_avnsc', 'best_avnsc_puppy', 'best_imported_register', 'best_imported_register_puppy', 'puppy_group_placement', 'reserve_best_puppy_in_show']) {
    await db.execute(sql.raw(`ALTER TYPE achievement_type ADD VALUE IF NOT EXISTS '${type}'`));
  }

  // ── 2026-12-23: Reserve Best of Breed, and the Special Beginners' and
  // veterans' groups (lib/award-plan.ts). Same rules: appended, idempotent. ──
  for (const type of [
    'reserve_best_of_breed', 'best_special_beginner_in_breed', 'best_special_beginner_in_show',
    'reserve_best_special_beginner_in_show', 'veteran_group_placement', 'special_beginner_group_placement',
  ]) {
    await db.execute(sql.raw(`ALTER TYPE achievement_type ADD VALUE IF NOT EXISTS '${type}'`));
  }

  // ── 2026-12-22: a breed club's show with several varieties, each judged as
  // its own breed (lib/show-scope.ts). Same rules: appended, idempotent. ──
  await db.execute(sql`
    ALTER TYPE show_scope ADD VALUE IF NOT EXISTS 'sub_group';
  `);
  await migrateBabyPuppyOrder(db);

  // ── 2026-09-30: SV height and chest depth per entry (Mandy) — every dog
  // from Junior upwards at a regional; onto the League's Results for SV sheet. ──
  await db.execute(sql`
    ALTER TABLE entries
      ADD COLUMN IF NOT EXISTS sv_height_cm NUMERIC(4,1),
      ADD COLUMN IF NOT EXISTS sv_depth_cm NUMERIC(4,1);
  `);

  // ── 2026-10-05: results an owner adds by hand show on the dog's public
  // page, marked "added by owner" (Mandy). New ones are published when added
  // (dogs.addExternalResult); this publishes the ones added before. Only
  // rows still unpublished are touched, so it's safe to run every boot. ──
  await db.execute(sql`
    UPDATE achievements
       SET published_at = created_at
     WHERE published_at IS NULL
       AND show_id IS NULL
       AND details->>'selfReported' = 'true';
  `);

  // ── 2026-09-30: critique links sent by Remi itself (Mandy) — two weeks after
  // the show to the judges (not Junior Handling), one reminder four weeks later. ──
  await db.execute(sql`
    ALTER TABLE shows ADD COLUMN IF NOT EXISTS critique_auto_invites_at TIMESTAMPTZ;
  `);
  await db.execute(sql`
    ALTER TABLE critique_documents ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ;
  `);

  // ── 2026-10-20: where a show's catalogue numbers start and which are left
  // out — the club's bibs (Mandy: from 141, with 197, 212 and 216 missing).
  // Defaults keep every existing show numbering 1, 2, 3 … ──
  await db.execute(sql`
    ALTER TABLE shows
      ADD COLUMN IF NOT EXISTS catalogue_number_start INTEGER NOT NULL DEFAULT 1,
      ADD COLUMN IF NOT EXISTS catalogue_number_skip INTEGER[] NOT NULL DEFAULT '{}'::integer[];
  `);

  // ── 2026-10-27: the original online closing date, so an extended show can
  // say so publicly (RKC F(1)7.d for 2027 — extending the ONLINE close date
  // no longer needs the RKC's permission; the postal one still does). Null on
  // every existing show, which is correct: none has been extended. ──
  await db.execute(sql`
    ALTER TABLE shows ADD COLUMN IF NOT EXISTS entry_close_extended_from TIMESTAMPTZ;
  `);

  // ── 2026-11-27: first-entry fee bands for group / general shows — a CC
  // breed price and a stakes-or-Any-Variety-only price, on the show and on
  // each discount group. Nullable, no default: null means "same as the normal
  // first entry fee", so every existing show prices exactly as before. ──
  await db.execute(sql`
    ALTER TABLE shows
      ADD COLUMN IF NOT EXISTS first_entry_fee_cc INTEGER,
      ADD COLUMN IF NOT EXISTS first_entry_fee_variety INTEGER;
  `);
  await db.execute(sql`
    ALTER TABLE show_discount_groups
      ADD COLUMN IF NOT EXISTS first_entry_fee_cc_pence INTEGER,
      ADD COLUMN IF NOT EXISTS first_entry_fee_variety_pence INTEGER;
  `);

  // ── 2026-11-27: late online entry surcharge — "£__ per dog for entries made
  // online from __" on the show, and what each order paid of it. Show columns
  // nullable, no default: null = no surcharge, so every existing show prices
  // exactly as before. The order column defaults to 0 (nothing paid). ──
  await db.execute(sql`
    ALTER TABLE shows
      ADD COLUMN IF NOT EXISTS late_entry_surcharge_pence INTEGER,
      ADD COLUMN IF NOT EXISTS late_entry_surcharge_from TIMESTAMPTZ;
  `);
  await db.execute(sql`
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS late_entry_surcharge_total_pence INTEGER NOT NULL DEFAULT 0;
  `);

  // -- 2026-11-14: judge-offer terms + the judge's answer (see migrateJudgeOfferTerms above) --
  await migrateJudgeOfferTerms(db);

  // -- 2026-11-15: judges.lives_overseas (see migrateJudgeLivesOverseas above) --
  await migrateJudgeLivesOverseas(db);

  // -- 2026-11-27: judge_assignments.kind (see migrateJudgeAssignmentKinds above) --
  const judgeKinds = await migrateJudgeAssignmentKinds(db);
  if (judgeKinds.filled > 0 || judgeKinds.twins > 0) {
    console.log(`[startup-migrations] judge kind backfilled on ${judgeKinds.filled} row(s), ${judgeKinds.twins} twin(s) inserted`);
  }
  for (const u of judgeKinds.undecided) {
    console.warn(`[startup-migrations] judge assignment ${u.id} (show ${u.showId}) left without a kind (${u.reason}); add it to LEGACY_KIND_DECISIONS. kind stays NULLABLE until then.`);
  }
  if (judgeKinds.checkViolations.length > 0) {
    console.warn(`[startup-migrations] ${KIND_SHAPE_CHECK_NAME} left NOT VALID: rows ${judgeKinds.checkViolations.join(', ')} do not fit their kind`);
  }

  // -- 2026-10-15: sundry kind (see migrateSundryKinds above) --
  const sundryFilled = await migrateSundryKinds(db);
  if (sundryFilled > 0) console.log(`[startup-migrations] sundry kind backfilled on ${sundryFilled} row(s)`);

  // -- 2026-11-11: Clubs to contact (see migrateProspectClubs above) --
  await migrateProspectClubs(db);

  // -- 2026-12-16: Kennel Groups (see migrateGroupBookings above).
  // After migrateSundryKinds: it creates the sundry_kind type this extends. --
  await migrateGroupBookings(db);

  // -- 2026-12-16: Progeny Groups (see migrateProgenyGroups above). --
  await migrateProgenyGroups(db);

  console.log(`[startup-migrations] done in ${Date.now() - started}ms`);
}
