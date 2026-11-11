/**
 * The import script writes to whatever DATABASE_URL points at, so it makes the
 * operator say which database they mean: `--database-name=<name>` must equal the
 * database name in DATABASE_URL, or the script refuses to run.
 */
export function databaseNameFromUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
    return name || null;
  } catch {
    return null;
  }
}

export function checkImportTarget(databaseUrl: string | undefined, args: string[]): { ok: true; name: string } | { ok: false; reason: string } {
  const flag = args.find((a) => a.startsWith('--database-name='));
  const wanted = flag ? flag.slice('--database-name='.length) : '';
  if (!wanted) return { ok: false, reason: 'Missing --database-name=<name>. Say which database you mean to write to.' };
  const actual = databaseNameFromUrl(databaseUrl);
  if (!actual) return { ok: false, reason: 'DATABASE_URL is not set or has no database name.' };
  if (wanted !== actual) {
    return { ok: false, reason: `--database-name=${wanted} does not match the database in DATABASE_URL ("${actual}"). Nothing was written.` };
  }
  return { ok: true, name: actual };
}
