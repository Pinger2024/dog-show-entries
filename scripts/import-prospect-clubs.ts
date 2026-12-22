/**
 * Import the gathered list of clubs to contact.
 *
 *   DATABASE_URL=postgresql://.../remi_demo \
 *     npx tsx scripts/import-prospect-clubs.ts path/to/clubs.json --database-name=remi_demo
 *
 * REQUIRES --database-name=<name> equal to the database in DATABASE_URL (a guard
 * against writing to the wrong database). Safe to run twice: it only adds clubs
 * and fills empty fields. File shape: docs/prospect-club-file-shape.md.
 */
import fs from 'fs';
import { checkImportTarget } from '@/server/services/prospect-import-guard';

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) {
    console.error('Usage: import-prospect-clubs.ts <file.json> --database-name=<name>');
    process.exit(1);
  }
  const target = checkImportTarget(process.env.DATABASE_URL, args);
  if (!target.ok) {
    console.error(`Refusing to run: ${target.reason}`);
    process.exit(1);
  }

  // Imported only after the guard, so nothing connects to the wrong database first.
  const { db, dbClient } = await import('@/server/db');
  const { parseProspectFile, importProspectClubs } = await import('@/server/services/prospect-import');

  let parsed;
  try {
    parsed = parseProspectFile(JSON.parse(fs.readFileSync(file, 'utf-8')));
  } catch (err) {
    console.error('The file is not in the agreed shape. Nothing was written.');
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }

  const result = await importProspectClubs(db!, parsed);
  console.log(`Database: ${target.name}`);
  console.log(`Clubs in file: ${parsed.clubs.length}`);
  console.log(`Inserted: ${result.inserted}`);
  console.log(`Updated (empty fields filled / breeds or dates added): ${result.updated}`);
  console.log(`Unchanged: ${result.unchanged}`);
  console.log(`Unknown breeds (skipped): ${result.unknownBreeds.length ? result.unknownBreeds.join('; ') : 'none'}`);
  await dbClient?.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
