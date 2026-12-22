import { z } from 'zod';

/**
 * "Clubs to contact": the fixed choices on a club (type, entry system, show
 * type), their plain-words labels, and the zod shapes for dates and show dates
 * shared by the admin router and the importer. The values mirror the Postgres
 * enums in server/db/schema/enums.ts (a test fails if they drift).
 * Where a club STANDS is not here: that is src/lib/prospect-stage.ts.
 */

export const PROSPECT_CLUB_TYPES = ['breed_club', 'regional_group', 'breed_council', 'general_society', 'other'] as const;
export type ProspectClubType = (typeof PROSPECT_CLUB_TYPES)[number];
export const PROSPECT_CLUB_TYPE_LABELS: Record<ProspectClubType, string> = {
  breed_club: 'Breed club',
  regional_group: 'Regional group',
  breed_council: 'Breed council',
  general_society: 'General society',
  other: 'Other',
};

export const PROSPECT_ENTRY_SYSTEMS = [
  'unknown', 'fossedata', 'higham_press', 'mbj_zooza', 'online_show_entry', 'dog_biz', 'arena', 'postal_only', 'remi', 'other',
] as const;
export type ProspectEntrySystem = (typeof PROSPECT_ENTRY_SYSTEMS)[number];
export const PROSPECT_ENTRY_SYSTEM_LABELS: Record<ProspectEntrySystem, string> = {
  unknown: 'Not known',
  fossedata: 'Fosse Data',
  higham_press: 'Higham Press',
  mbj_zooza: 'MBJ / Zooza',
  online_show_entry: 'Online Show Entry',
  dog_biz: 'Dog Biz',
  arena: 'Arena',
  postal_only: 'Postal entries only',
  remi: 'Remi',
  other: 'Other',
};

export const PROSPECT_SHOW_TYPES = ['championship', 'open', 'limited', 'premier_open', 'regional', 'unknown'] as const;
export type ProspectShowType = (typeof PROSPECT_SHOW_TYPES)[number];
export const PROSPECT_SHOW_TYPE_LABELS: Record<ProspectShowType, string> = {
  championship: 'Championship show',
  open: 'Open show',
  limited: 'Limited show',
  premier_open: 'Premier open show',
  regional: 'Regional show',
  unknown: 'Type not known',
};

/** A real calendar date, YYYY-MM-DD. */
export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-04-11')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'That is not a real date');

export const knownShowSchema = z.object({
  date: isoDateSchema,
  type: z.enum(PROSPECT_SHOW_TYPES),
  note: z.string().trim().max(300).nullish().transform((v) => (v ? v : null)),
});
export type KnownShowInput = z.infer<typeof knownShowSchema>;

/** One entry per date, earliest first. The first entry given for a date wins. */
export function normaliseKnownShows<T extends { date: string }>(shows: ReadonlyArray<T>): T[] {
  const byDate = new Map<string, T>();
  for (const s of shows) if (!byDate.has(s.date)) byDate.set(s.date, s);
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Blank or whitespace-only text becomes null (for optional text columns). */
export function blankToNull(v: string | null | undefined): string | null {
  const t = v?.trim();
  return t ? t : null;
}

/** A web address: blank is allowed (null); anything else must be http(s). A
 *  missing scheme gets https:// so "club.org.uk" works. Never javascript: etc. */
export const webAddressSchema = z
  .string()
  .trim()
  .max(500)
  .nullish()
  .transform((v, ctx) => {
    if (v === undefined) return undefined; // not supplied: an update leaves the field alone
    if (!v) return null;
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
    try {
      const u = new URL(withScheme);
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
    } catch {
      /* fall through */
    }
    ctx.addIssue({ code: 'custom', message: 'That does not look like a web address' });
    return z.NEVER;
  });
