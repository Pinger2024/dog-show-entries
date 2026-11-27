/**
 * The startup migration that gives every judge_assignments row its kind
 * (migrateJudgeAssignmentKinds, src/server/db/startup-migrations.ts),
 * rehearsed on the pushed test DB.
 *
 * The pushed schema is already the finished shape. Each backfill test puts the
 * table back into its PRE-migration shape — old (show, judge, breed, sex) key,
 * no kind key, no CHECK, kind nullable — inserts legacy-shaped rows with raw
 * SQL (kind NULL, as every row on prod is today), runs the real migration, and
 * checks what it did. afterEach runs it again, which must leave the table in
 * the finished shape whatever the test did.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { testDb } from '../helpers/db';
import { migrateJudgeAssignmentKinds, LEGACY_KIND_DECISIONS } from '@/server/db/startup-migrations';
import {
  KIND_SHAPE_CHECK_NAME,
  KIND_UNIQUE_KEY_NAME,
  LEGACY_UNIQUE_KEY_NAME,
} from '@/lib/judging/shape';
import {
  makeBreed, makeBreedGroup, makeClassDef, makeJudge, makeShow, makeShowClass, makeSecretaryWithOrg,
} from '../helpers/factories';

async function constraints() {
  const rows = await testDb.execute<{ conname: string; convalidated: boolean }>(sql`
    SELECT conname, convalidated FROM pg_constraint WHERE conrelid = 'judge_assignments'::regclass`);
  return new Map(rows.map((r) => [r.conname, r.convalidated]));
}
async function kindNullable() {
  const [col] = await testDb.execute<{ is_nullable: string }>(sql`
    SELECT is_nullable FROM information_schema.columns
     WHERE table_name = 'judge_assignments' AND column_name = 'kind'`);
  return col?.is_nullable === 'YES';
}

/** The table as it is on prod before this deploy. */
async function toPreMigrationShape() {
  await testDb.execute(sql.raw(`ALTER TABLE judge_assignments DROP CONSTRAINT IF EXISTS ${KIND_UNIQUE_KEY_NAME}`));
  await testDb.execute(sql.raw(`ALTER TABLE judge_assignments DROP CONSTRAINT IF EXISTS ${KIND_SHAPE_CHECK_NAME}`));
  await testDb.execute(sql`ALTER TABLE judge_assignments ALTER COLUMN kind DROP NOT NULL`);
  await testDb.execute(sql.raw(`ALTER TABLE judge_assignments ADD CONSTRAINT ${LEGACY_UNIQUE_KEY_NAME}
    UNIQUE NULLS NOT DISTINCT (show_id, judge_id, breed_id, sex)`));
}

async function legacyRow(r: {
  showId: string; judgeId: string; breedId?: string | null; sex?: string | null; sac?: boolean;
  roleId?: string | null; groupId?: string | null; token?: string | null; approvalStatus?: string | null;
}): Promise<string> {
  const [row] = await testDb.execute<{ id: string }>(sql`
    INSERT INTO judge_assignments (show_id, judge_id, breed_id, sex, is_special_awards_classes_judge,
                                   judge_role_id, breed_group_id, approval_token, approval_status, kind)
    VALUES (${r.showId}, ${r.judgeId}, ${r.breedId ?? null}, ${r.sex ?? null}, ${r.sac ?? false},
            ${r.roleId ?? null}, ${r.groupId ?? null}, ${r.token ?? null}, ${r.approvalStatus ?? null}, NULL)
    RETURNING id`);
  return row!.id;
}

async function rowsOf(showId: string) {
  return testDb.execute<{
    id: string; kind: string | null; breed_id: string | null; sex: string | null;
    is_special_awards_classes_judge: boolean; approval_token: string | null; approval_status: string | null;
  }>(sql`SELECT id, kind::text AS kind, breed_id, sex, is_special_awards_classes_judge, approval_token, approval_status
           FROM judge_assignments WHERE show_id = ${showId} ORDER BY kind::text`);
}

async function role(name: string, isGroupLevel: boolean) {
  const [r] = await testDb.execute<{ id: string }>(sql`
    INSERT INTO judge_roles (name, is_group_level, is_custom) VALUES (${name}, ${isGroupLevel}, false)
    ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`);
  return r!.id;
}

/** A single-breed show: Dog and Bitch classes on every show, plus the
 *  sex-NULL classes asked for — Junior Handling, a mixed Veteran, or the
 *  Special Award classes — each with no breed unless `breedOn` puts the
 *  show's breed on that one (as Winter Spectacular's JH, BAGSD's Veteran). */
async function showWith(opts: { jh?: boolean; veteran?: boolean; sac?: boolean; breedOn?: 'jh' | 'veteran' }) {
  const { org } = await makeSecretaryWithOrg();
  const breed = await makeBreed();
  const show = await makeShow({ organisationId: org.id, breedId: breed.id, showScope: 'single_breed' });
  const open = await makeClassDef({ name: `Open ${Math.random()}`, type: 'achievement' });
  await makeShowClass({ showId: show.id, classDefinitionId: open.id, sex: 'dog' });
  await makeShowClass({ showId: show.id, classDefinitionId: open.id, sex: 'bitch' });
  if (opts.jh) {
    const jh = await makeClassDef({ name: `Junior Handler ${Math.random()}`, type: 'junior_handler' });
    await makeShowClass({ showId: show.id, classDefinitionId: jh.id, sex: null, breedId: opts.breedOn === 'jh' ? breed.id : undefined });
  }
  if (opts.veteran) {
    const vet = await makeClassDef({ name: `Veteran ${Math.random()}`, type: 'age' });
    await makeShowClass({ showId: show.id, classDefinitionId: vet.id, sex: null, breedId: opts.breedOn === 'veteran' ? breed.id : undefined });
  }
  if (opts.sac) {
    const sac = await makeClassDef({ name: `Special Award Class Junior ${Math.random()}`, type: 'special' });
    await makeShowClass({ showId: show.id, classDefinitionId: sac.id, sex: null });
  }
  return { show, breed };
}

describe('migrateJudgeAssignmentKinds', () => {
  afterEach(async () => {
    for (const k of Object.keys(LEGACY_KIND_DECISIONS)) delete LEGACY_KIND_DECISIONS[k];
    await testDb.execute(sql`DELETE FROM judge_assignments WHERE kind IS NULL`);
    await migrateJudgeAssignmentKinds(testDb);
    const c = await constraints();
    expect(c.get(KIND_UNIQUE_KEY_NAME)).toBe(true);
    expect(c.get(KIND_SHAPE_CHECK_NAME)).toBe(true);
    expect(c.has(LEGACY_UNIQUE_KEY_NAME)).toBe(false);
    expect(await kindNullable()).toBe(false);
  });

  it('on the pushed schema with finished rows, changes nothing', async () => {
    const { show } = await showWith({ jh: true });
    const judge = await makeJudge();
    await testDb.execute(sql`INSERT INTO judge_assignments (show_id, judge_id, kind)
                             VALUES (${show.id}, ${judge.id}, 'junior_handling')`);
    const before = await rowsOf(show.id);
    const r = await migrateJudgeAssignmentKinds(testDb);
    expect(r).toMatchObject({ filled: 0, twins: 0, undecided: [], notNull: true, checkValidated: true });
    expect(await rowsOf(show.id)).toEqual(before);
  });

  it('backfills every legacy shape from the show’s classes, then locks the column and validates the CHECK', async () => {
    await toPreMigrationShape();
    const judge = await makeJudge();
    const judge2 = await makeJudge();

    // No breed, no sex, over Junior Handling classes only → junior_handling.
    const jhShow = await showWith({ jh: true, sac: true });
    const jh = await legacyRow({ showId: jhShow.show.id, judgeId: judge.id });
    // The Special Awards Classes judge (no breed, no sex, the flag) → special_awards_classes.
    const sac = await legacyRow({ showId: jhShow.show.id, judgeId: judge2.id, sac: true });
    // Sex set → breed.
    const dogs = await legacyRow({ showId: jhShow.show.id, judgeId: judge2.id, sex: 'dog' });

    // No breed, no sex, over a mixed breed class and no Junior Handling → breed (both sexes).
    const vetShow = await showWith({ veteran: true });
    const both = await legacyRow({ showId: vetShow.show.id, judgeId: judge.id });

    // Winter Spectacular: breed set, sex NULL, over JH classes that carry the breed → junior_handling, breed KEPT.
    const ws = await showWith({ jh: true, breedOn: 'jh' });
    const wsRow = await legacyRow({ showId: ws.show.id, judgeId: judge.id, breedId: ws.breed.id });

    // Breed set, sex NULL, over a mixed class of that breed (BAGSD's Veteran) → breed.
    const bagsd = await showWith({ jh: true, veteran: true, breedOn: 'veteran' });
    const bagsdRow = await legacyRow({ showId: bagsd.show.id, judgeId: judge2.id, breedId: bagsd.breed.id });

    // SPLIT: no breed, no sex, over Junior Handling AND a mixed breed class, both with no breed.
    const split = await showWith({ jh: true, veteran: true });
    const token = '11111111-2222-4333-8444-555555555555';
    const splitRow = await legacyRow({
      showId: split.show.id, judgeId: judge.id, token, approvalStatus: 'pending',
    });

    // Panel rows by judge_roles name; a custom role.
    const group = await makeBreedGroup();
    const bisRole = await role('Best in Show Judge', false);
    const groupRole = await role('Group Judge', true);
    const customRole = await role(`Stud Dog Judge ${Math.random()}`, true);
    // (One judge each: the OLD key let a judge hold only one no-breed-no-sex row.)
    const bis = await legacyRow({ showId: split.show.id, judgeId: (await makeJudge()).id, roleId: bisRole });
    const grp = await legacyRow({ showId: split.show.id, judgeId: (await makeJudge()).id, roleId: groupRole, groupId: group.id });
    const custom = await legacyRow({ showId: split.show.id, judgeId: (await makeJudge()).id, roleId: customRole });

    const r = await migrateJudgeAssignmentKinds(testDb);
    expect(r.undecided).toEqual([]);
    expect(r.twins).toBe(1);
    expect(r.filled).toBe(10);
    expect(r.notNull).toBe(true);
    expect(r.checkValidated).toBe(true);

    const kindOf = async (id: string) =>
      (await testDb.execute<{ kind: string; breed_id: string | null; flag: boolean }>(sql`
        SELECT kind::text AS kind, breed_id, is_special_awards_classes_judge AS flag FROM judge_assignments WHERE id = ${id}`))[0];
    expect((await kindOf(jh))!.kind).toBe('junior_handling');
    expect(await kindOf(sac)).toMatchObject({ kind: 'special_awards_classes', flag: true });
    expect((await kindOf(dogs))!.kind).toBe('breed');
    expect((await kindOf(both))!.kind).toBe('breed');
    expect(await kindOf(wsRow)).toMatchObject({ kind: 'junior_handling', breed_id: ws.breed.id });
    expect((await kindOf(bagsdRow))!.kind).toBe('breed');
    expect((await kindOf(bis))!.kind).toBe('best_in_show');
    expect((await kindOf(grp))!.kind).toBe('group');
    expect((await kindOf(custom))!.kind).toBe('custom');

    // The SPLIT row keeps its id as the breed judge; its twin is the Junior
    // Handling judge and carries the same results-approval token and state.
    const splitRows = (await rowsOf(split.show.id)).filter((x) => x.approval_token === token);
    expect(splitRows.map((x) => x.kind)).toEqual(['breed', 'junior_handling']);
    expect(splitRows.find((x) => x.kind === 'breed')!.id).toBe(splitRow);
    expect(splitRows.every((x) => x.approval_status === 'pending')).toBe(true);

    // Second run: nothing left to do.
    expect(await migrateJudgeAssignmentKinds(testDb)).toMatchObject({ filled: 0, twins: 0 });
  });

  it('two services booting at once insert one twin, not two', async () => {
    await toPreMigrationShape();
    const judge = await makeJudge();
    const split = await showWith({ jh: true, veteran: true });
    await legacyRow({ showId: split.show.id, judgeId: judge.id });
    const [a, b] = await Promise.all([migrateJudgeAssignmentKinds(testDb), migrateJudgeAssignmentKinds(testDb)]);
    expect(a.twins + b.twins).toBe(1);
    expect((await rowsOf(split.show.id)).map((x) => x.kind)).toEqual(['breed', 'junior_handling']);
  });

  it('an ORPHAN or AMBIGUOUS row is logged and left NULL, NOT NULL is skipped, the chain is not stopped', async () => {
    await toPreMigrationShape();
    const judge = await makeJudge();
    const { show } = await showWith({}); // Dog and Bitch classes only
    const orphan = await legacyRow({ showId: show.id, judgeId: judge.id });
    const group = await makeBreedGroup();
    const ambiguous = await legacyRow({ showId: show.id, judgeId: (await makeJudge()).id, groupId: group.id });
    const r = await migrateJudgeAssignmentKinds(testDb);
    expect(r.undecided.map((u) => u.id).sort()).toEqual([orphan, ambiguous].sort());
    expect(r.undecided.find((u) => u.id === orphan)!.reason).toMatch(/^orphan/);
    expect(r.undecided.find((u) => u.id === ambiguous)!.reason).toMatch(/^ambiguous/);
    expect(r.notNull).toBe(false);
    expect(await kindNullable()).toBe(true);
    // The key swap still happened: the new onConflictDoNothing target works.
    const c = await constraints();
    expect(c.has(KIND_UNIQUE_KEY_NAME)).toBe(true);
    expect(c.has(LEGACY_UNIQUE_KEY_NAME)).toBe(false);
    expect(c.get(KIND_SHAPE_CHECK_NAME)).toBe(false); // NOT VALID until every row has a kind

    // Settled by hand: a decision for each finishes the job.
    LEGACY_KIND_DECISIONS[orphan] = ['breed'];
    LEGACY_KIND_DECISIONS[ambiguous] = ['group'];
    const again = await migrateJudgeAssignmentKinds(testDb);
    expect(again).toMatchObject({ filled: 2, undecided: [], notNull: true, checkValidated: true });
  });

  it('a row whose old shape cannot carry its kind is logged, not thrown', async () => {
    await toPreMigrationShape();
    const judge = await makeJudge();
    const { show } = await showWith({});
    // A Special Awards Classes row that also names a sex: SAC rows have none.
    const bad = await legacyRow({ showId: show.id, judgeId: judge.id, sex: 'dog', sac: true });
    const good = await legacyRow({ showId: show.id, judgeId: judge.id, sex: 'bitch' });
    const r = await migrateJudgeAssignmentKinds(testDb);
    expect(r.undecided).toEqual([{ id: bad, showId: show.id, reason: 'shape: the row does not fit kind special_awards_classes' }]);
    expect(r.filled).toBe(1);
    expect(r.notNull).toBe(false);
    const [g] = await testDb.execute<{ kind: string }>(sql`SELECT kind::text AS kind FROM judge_assignments WHERE id = ${good}`);
    expect(g!.kind).toBe('breed');
  });
});
