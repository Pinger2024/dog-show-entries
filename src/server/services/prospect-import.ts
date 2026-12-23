import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '@/server/db';
import { breeds, prospectClubBreeds, prospectClubs, type ProspectKnownShow } from '@/server/db/schema';
import { prospectClubKey } from '@/lib/prospect-stage';
import {
  PROSPECT_CLUB_TYPES,
  PROSPECT_ENTRY_SYSTEMS,
  isoDateSchema,
  knownShowSchema,
  normaliseKnownShows,
  webAddressSchema,
} from '@/lib/prospect-options';

/**
 * Bulk-load clubs to contact from a gathered JSON file.
 * The file shape is documented in docs/prospect-club-file-shape.md.
 *
 * Rules (a re-import must never undo a founder's hand work):
 *  - a club is matched by import_key = prospectClubKey(name);
 *  - a new club is inserted with everything in the row;
 *  - an existing club only has EMPTY fields filled (null, or `unknown` for the
 *    entry system); show dates and breeds are ADDED, never removed;
 *  - name, notes, club type, flags, follow-up, organisation link, people and
 *    log entries are never touched;
 *  - a breed name must match a breed exactly; an unknown name is skipped and
 *    reported.
 * No people, ever: the schema is strict, so a row carrying an email, phone,
 * contact or any other unknown field (including the old single `breed`) is
 * rejected.
 */

const nullableText = z.string().trim().min(1).nullable();
// The same rule as the admin router (webAddressSchema): http(s) only, a bare
// domain gets https://. These values are rendered as links.
const nullableWebAddress = z
  .string()
  .nullable()
  .pipe(webAddressSchema as unknown as z.ZodType<string | null, string | null>);

const clubRowSchema = z
  .object({
    name: z.string().trim().min(1),
    breeds: z.array(z.string().trim().min(1)),
    clubType: z.enum(PROSPECT_CLUB_TYPES),
    region: nullableText,
    country: nullableText,
    website: nullableWebAddress,
    facebookUrl: nullableWebAddress,
    entrySystem: z.enum(PROSPECT_ENTRY_SYSTEMS),
    entrySystemNote: nullableText,
    isLimitedCompany: z.boolean().nullable(),
    shows: z.array(knownShowSchema),
    sourceUrl: nullableWebAddress.refine((v) => v !== null, 'sourceUrl is required'),
    sourceCheckedOn: isoDateSchema.nullable(),
    notes: nullableText,
  })
  .strict();

export const prospectFileSchema = z
  .object({
    generatedOn: isoDateSchema,
    clubs: z.array(clubRowSchema),
    skipped: z.array(z.object({ source: z.string(), reason: z.string() }).strict()).optional(),
  })
  .strict();

export type ProspectFile = z.infer<typeof prospectFileSchema>;
export type ProspectFileClub = ProspectFile['clubs'][number];

export function parseProspectFile(raw: unknown): ProspectFile {
  return prospectFileSchema.parse(raw);
}

export interface ProspectImportResult {
  inserted: number;
  updated: number;
  unchanged: number;
  unknownBreeds: string[];
}

type Db = NonNullable<Database>;

export async function importProspectClubs(database: Db, file: ProspectFile): Promise<ProspectImportResult> {
  return database.transaction(async (tx) => {
    const breedRows = await tx.select({ id: breeds.id, name: breeds.name }).from(breeds);
    const breedIdByName = new Map<string, string>();
    for (const b of [...breedRows].sort((x, y) => x.id.localeCompare(y.id))) {
      if (!breedIdByName.has(b.name)) breedIdByName.set(b.name, b.id);
    }

    const existing = await tx.select().from(prospectClubs);
    const byKey = new Map(existing.map((c) => [c.importKey, c]));
    const links = await tx.select().from(prospectClubBreeds);
    const linkedBreeds = new Map<string, Set<string>>();
    for (const l of links) {
      const set = linkedBreeds.get(l.clubId) ?? new Set<string>();
      set.add(l.breedId);
      linkedBreeds.set(l.clubId, set);
    }

    const unknown = new Set<string>();
    let inserted = 0;
    let updated = 0;
    let unchanged = 0;

    for (const row of file.clubs) {
      const key = prospectClubKey(row.name);
      if (!key) continue;

      const wantedBreedIds: string[] = [];
      for (const name of row.breeds) {
        const id = breedIdByName.get(name);
        if (id) wantedBreedIds.push(id);
        else unknown.add(name);
      }
      const shows: ProspectKnownShow[] = normaliseKnownShows(row.shows);

      const club = byKey.get(key);
      if (!club) {
        const [created] = await tx
          .insert(prospectClubs)
          .values({
            name: row.name,
            importKey: key,
            clubType: row.clubType,
            region: row.region,
            country: row.country,
            website: row.website,
            facebookUrl: row.facebookUrl,
            entrySystem: row.entrySystem,
            entrySystemNote: row.entrySystemNote,
            isLimitedCompany: row.isLimitedCompany,
            knownShows: shows,
            sourceUrl: row.sourceUrl,
            sourceCheckedOn: row.sourceCheckedOn,
            notes: row.notes,
          })
          .returning();
        const ids = [...new Set(wantedBreedIds)];
        if (ids.length) await tx.insert(prospectClubBreeds).values(ids.map((breedId) => ({ clubId: created.id, breedId })));
        byKey.set(key, created);
        linkedBreeds.set(created.id, new Set(ids));
        inserted++;
        continue;
      }

      // Existing club: fill only what is empty.
      const fill: Partial<typeof prospectClubs.$inferInsert> = {};
      if (club.region == null && row.region != null) fill.region = row.region;
      if (club.country == null && row.country != null) fill.country = row.country;
      if (club.website == null && row.website != null) fill.website = row.website;
      if (club.facebookUrl == null && row.facebookUrl != null) fill.facebookUrl = row.facebookUrl;
      if (club.entrySystem === 'unknown' && row.entrySystem !== 'unknown') fill.entrySystem = row.entrySystem;
      if (club.entrySystemNote == null && row.entrySystemNote != null) fill.entrySystemNote = row.entrySystemNote;
      if (club.isLimitedCompany == null && row.isLimitedCompany != null) fill.isLimitedCompany = row.isLimitedCompany;
      if (club.sourceUrl == null && row.sourceUrl != null) fill.sourceUrl = row.sourceUrl;
      if (club.sourceCheckedOn == null && row.sourceCheckedOn != null) fill.sourceCheckedOn = row.sourceCheckedOn;

      // Show dates: add dates we do not have; an existing date is never changed.
      const haveDates = new Set(club.knownShows.map((s) => s.date));
      const newShows = shows.filter((s) => !haveDates.has(s.date));
      if (newShows.length) fill.knownShows = normaliseKnownShows<ProspectKnownShow>([...club.knownShows, ...newShows]);

      // Breeds: add the missing ones, never remove.
      const have = linkedBreeds.get(club.id) ?? new Set<string>();
      const missing = [...new Set(wantedBreedIds)].filter((id) => !have.has(id));

      if (Object.keys(fill).length === 0 && missing.length === 0) {
        unchanged++;
        continue;
      }
      let current = club;
      if (Object.keys(fill).length) {
        const [row2] = await tx.update(prospectClubs).set(fill).where(eq(prospectClubs.id, club.id)).returning();
        current = row2;
        byKey.set(key, current);
      }
      if (missing.length) {
        await tx.insert(prospectClubBreeds).values(missing.map((breedId) => ({ clubId: club.id, breedId })));
        for (const id of missing) have.add(id);
        linkedBreeds.set(club.id, have);
      }
      updated++;
    }

    return { inserted, updated, unchanged, unknownBreeds: [...unknown].sort() };
  });
}
