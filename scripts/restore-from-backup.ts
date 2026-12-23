/**
 * scripts/restore-from-backup.ts
 *
 * Download an encrypted off-site R2 backup (made by backup-db.ts), DECRYPT it,
 * restore it into a target database, and sanity-check it. This is the half of a
 * backup that actually counts: proof we can recover, not just a file in a bucket.
 *
 * SAFETY: refuses to restore into any render.com host (never overwrite prod),
 * and refuses non-local targets unless --force is passed.
 *
 * Usage:
 *   npx tsx scripts/restore-from-backup.ts [--key=<r2 key>|latest] --target=<postgres url> [--force]
 *
 * Env: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, BACKUP_ENCRYPTION_KEY,
 *      BACKUP_R2_BUCKET (default remi), BACKUP_R2_PREFIX (default db-backups),
 *      PG_RESTORE_PATH, PSQL_PATH (optional overrides).
 *
 * WHY IT GOES THROUGH psql: Render's Postgres stamps new columns with a private
 * option (pg_attver) that stock Postgres rejects. A plain pg_restore then loses
 * the WHOLE table, `entries` among them (found 22 Dec 2026). So the backup is
 * written out as SQL, those lines are left out, and the rows of every table are
 * counted on the way past and compared with what landed. One row short is a failure.
 */
import 'dotenv/config';
import { spawn } from 'node:child_process';
import { Transform, type TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createDecipheriv, createHash } from 'node:crypto';
import { existsSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import postgres from 'postgres';

const parsed = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] ?? 'true'] : [a, 'true'];
  }),
) as Record<string, string>;

const accountId = process.env.R2_ACCOUNT_ID;
const bucket = process.env.BACKUP_R2_BUCKET || 'remi';
const prefix = (process.env.BACKUP_R2_PREFIX || 'db-backups').replace(/\/$/, '');
const encKeyHex = process.env.BACKUP_ENCRYPTION_KEY || '';
const keyArg = parsed.key || 'latest';
const target = parsed.target || 'postgresql://postgres@127.0.0.1:5432/remi_test';
const force = parsed.force === 'true';

function fail(msg: string): never {
  console.error(`✗ restore failed: ${msg}`);
  process.exit(1);
}

const PG_RESTORE =
  process.env.PG_RESTORE_PATH ||
  (existsSync('/opt/homebrew/opt/postgresql@18/bin/pg_restore')
    ? '/opt/homebrew/opt/postgresql@18/bin/pg_restore'
    : 'pg_restore');

const PSQL =
  process.env.PSQL_PATH ||
  (existsSync('/opt/homebrew/opt/postgresql@18/bin/psql') ? '/opt/homebrew/opt/postgresql@18/bin/psql' : 'psql');

/** Render's private column option, which only Render's own Postgres accepts. */
const RENDER_ONLY = /^ALTER TABLE (ONLY )?\S+ ALTER COLUMN \S+ SET \(pg_attver=\d+\);$/;

/**
 * Leaves out Render's private lines and counts each table's rows. Works on raw
 * bytes, line by line, and never touches a line of data: only lines outside a
 * COPY block can be left out.
 */
class RestoreFilter extends Transform {
  readonly rows = new Map<string, number>();
  skipped = 0;
  private rest: Buffer = Buffer.alloc(0);
  private table: string | null = null;

  override _transform(chunk: Buffer, _enc: BufferEncoding, done: TransformCallback) {
    const data = this.rest.length ? Buffer.concat([this.rest, chunk]) : chunk;
    const keep: Buffer[] = [];
    let from = 0;
    for (let end = data.indexOf(10, from); end !== -1; end = data.indexOf(10, from)) {
      const line = data.subarray(from, end + 1);
      if (this.keeps(line)) keep.push(line);
      from = end + 1;
    }
    this.rest = data.subarray(from);
    done(null, Buffer.concat(keep));
  }

  override _flush(done: TransformCallback) {
    done(null, this.rest);
  }

  private keeps(line: Buffer): boolean {
    if (this.table) {
      if (line.length === 3 && line[0] === 92 && line[1] === 46) this.table = null; // "\."
      else this.rows.set(this.table, this.rows.get(this.table)! + 1);
      return true;
    }
    const text = line.toString('utf8').trimEnd();
    const copy = text.match(/^COPY (\S+) \(.*\) FROM stdin;$/);
    if (copy) {
      this.table = copy[1]!;
      this.rows.set(this.table, 0);
      return true;
    }
    if (!RENDER_ONLY.test(text)) return true;
    this.skipped++;
    return false;
  }
}

function safetyCheck(url: string) {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    fail('invalid --target url');
  }
  if (/render\.com$/i.test(host)) {
    fail(`refusing to restore into a render.com host (${host}) — never overwrite prod`);
  }
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (!isLocal && !force) {
    fail(`target ${host} is not local; pass --force if you really mean it`);
  }
}

/** Reverse of backup-db.ts encrypt(): [iv(12)][tag(16)][ciphertext]. */
function decrypt(blob: Buffer, keyHex: string): Buffer {
  const key = Buffer.from(keyHex, 'hex');
  if (key.length !== 32) throw new Error('BACKUP_ENCRYPTION_KEY must be 64 hex chars (32 bytes)');
  const iv = blob.subarray(0, 12);
  const tag = blob.subarray(12, 28);
  const ciphertext = blob.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

async function pgRestore(file: string, dbUrl: string): Promise<RestoreFilter> {
  const read = spawn(PG_RESTORE, ['--clean', '--if-exists', '--no-owner', '--no-privileges', '--file=-', file], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const load = spawn(PSQL, ['--no-psqlrc', '--quiet', '--output=/dev/null', '--set=ON_ERROR_STOP=1', `--dbname=${dbUrl}`], {
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  const ended = (child: typeof read | typeof load, name: string) =>
    new Promise<void>((resolve, reject) => {
      let stderr = '';
      child.stderr!.on('data', (d) => (stderr += d.toString()));
      child.on('error', reject);
      child.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error(`${name} exited ${code}: ${stderr.trim().slice(0, 2000)}`)),
      );
    });
  const filter = new RestoreFilter();
  const [loaded, readAll, piped] = await Promise.allSettled([
    ended(load, 'psql'),
    ended(read, 'pg_restore'),
    pipeline(read.stdout!, filter, load.stdin!),
  ]);
  // psql's own words first: when it stops, the other two only say the pipe closed.
  for (const r of [loaded, readAll, piped]) if (r.status === 'rejected') throw r.reason;
  return filter;
}

async function bodyToBuffer(body: unknown): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<Uint8Array>) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function main() {
  if (!accountId) fail('R2_ACCOUNT_ID must be set');
  if (!encKeyHex) fail('BACKUP_ENCRYPTION_KEY must be set');
  safetyCheck(target);

  const s3 = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID ?? '',
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? '',
    },
  });

  let key = keyArg;
  let expectedSha: string | undefined;
  if (keyArg === 'latest') {
    const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: `${prefix}/_meta/latest.json` }));
    const meta = JSON.parse(await r.Body!.transformToString());
    key = meta.key;
    expectedSha = meta.sha256;
    console.log(
      `• latest = ${key} (${(meta.plainBytes / 1024 / 1024).toFixed(1)} MB plaintext, ${meta.createdAt})`,
    );
  }

  const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const blob = await bodyToBuffer(obj.Body);
  console.log(`• downloaded ${(blob.length / 1024 / 1024).toFixed(1)} MB ciphertext — decrypting`);
  const plain = decrypt(blob, encKeyHex);

  if (expectedSha) {
    const sha = createHash('sha256').update(plain).digest('hex');
    if (sha !== expectedSha) fail(`sha256 mismatch after decrypt — corrupt (${sha} != ${expectedSha})`);
    console.log(`• integrity OK (sha256 ${sha.slice(0, 12)}…)`);
  }

  const tmp = join(tmpdir(), `remi-restore-${Date.now()}.dump`);
  writeFileSync(tmp, plain);

  console.log(`• restoring into ${new URL(target).host} with ${PG_RESTORE}`);
  const t0 = Date.now();
  let restored: RestoreFilter;
  try {
    restored = await pgRestore(tmp, target);
  } finally {
    // It holds everybody's details in the clear: never leave it behind.
    unlinkSync(tmp);
  }
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  if (restored.skipped) console.log(`• left out ${restored.skipped} line(s) only Render's Postgres understands`);

  // The proof: every table in the backup is here, with every row.
  const sql = postgres(target, { max: 1 });
  const short: string[] = [];
  let total = 0;
  try {
    for (const [table, expected] of restored.rows) {
      const [row] = await sql.unsafe(`SELECT count(*)::int AS c FROM ${table}`).catch(() => [{ c: -1 }]);
      if (row!.c !== expected) short.push(`${table}: ${row!.c < 0 ? 'missing' : row!.c} of ${expected}`);
      total += expected;
    }
  } finally {
    await sql.end();
  }
  if (!restored.rows.size) fail('the backup holds no tables');
  if (short.length) fail(`${short.length} table(s) did not come back whole:\n    ${short.join('\n    ')}`);

  console.log(`✓ restored in ${secs}s: all ${restored.rows.size} tables, all ${total} rows. Among them:`);
  for (const t of ['organisations', 'shows', 'entries', 'orders', 'dogs', 'users']) {
    console.log(`    ${t.padEnd(16)} ${restored.rows.get(`public.${t}`) ?? '(absent)'}`);
  }
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
