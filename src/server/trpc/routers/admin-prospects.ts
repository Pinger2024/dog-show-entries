import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { and, asc, desc, eq, exists, ilike, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { adminProcedure } from '../procedures';
import { createTRPCRouter } from '../init';
import {
  breeds,
  organisations,
  prospectClubBreeds,
  prospectClubs,
  prospectContactLog,
  prospectContacts,
  shows,
  users,
} from '@/server/db/schema';
import {
  PROSPECT_STAGES,
  latestLogEntry,
  nextKnownShow,
  prospectClubKey,
  prospectStage,
  type ProspectStage,
} from '@/lib/prospect-stage';
import {
  PROSPECT_CLUB_TYPES,
  PROSPECT_ENTRY_SYSTEMS,
  blankToNull,
  isoDateSchema,
  knownShowSchema,
  normaliseKnownShows,
  webAddressSchema,
} from '@/lib/prospect-options';
import { todayInLondon } from '@/lib/date-utils';
import type { Database } from '@/server/db';

/**
 * "Clubs to contact": the founders' record of which breed clubs they have
 * approached, who they spoke to and what was said. Nothing here sends
 * anything. Where a club STANDS is never stored or re-derived here: every
 * stage comes from prospectStage() (src/lib/prospect-stage.ts).
 */

const uuid = z.string().uuid();
const text = (max = 2000) => z.string().trim().max(max);
// undefined stays undefined (an update leaves that field alone); null or blank clears it.
const optionalText = (max = 2000) =>
  text(max).nullish().transform((v) => (v === undefined ? undefined : blankToNull(v)));

const detailsShape = {
  name: text(200).min(1, 'A club needs a name'),
  breedIds: z.array(uuid).max(30),
  clubType: z.enum(PROSPECT_CLUB_TYPES),
  region: optionalText(200),
  country: optionalText(100),
  website: webAddressSchema,
  facebookUrl: webAddressSchema,
  entrySystem: z.enum(PROSPECT_ENTRY_SYSTEMS),
  entrySystemNote: optionalText(300),
  isLimitedCompany: z.boolean().nullable(),
  notes: optionalText(5000),
  sourceUrl: webAddressSchema,
  sourceCheckedOn: isoDateSchema.nullable(),
};

const contactShape = {
  name: text(200).min(1, 'A person needs a name'),
  role: optionalText(200),
  email: optionalText(200),
  phone: optionalText(60),
  notes: optionalText(2000),
  source: optionalText(300),
};

type Db = NonNullable<Database>;

async function requireClub(db: Db, id: string) {
  const [club] = await db.select().from(prospectClubs).where(eq(prospectClubs.id, id)).limit(1);
  if (!club) throw new TRPCError({ code: 'NOT_FOUND', message: 'That club is not on the list' });
  return club;
}

/** Replace a club's set of breeds (inside the caller's transaction). */
async function setClubBreeds(db: Pick<Db, 'select' | 'insert' | 'delete'>, clubId: string, breedIds: string[]) {
  const wanted = [...new Set(breedIds)];
  if (wanted.length) {
    const found = await db.select({ id: breeds.id }).from(breeds).where(inArray(breeds.id, wanted));
    if (found.length !== wanted.length) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'One of those breeds is not in the breed list' });
    }
  }
  await db.delete(prospectClubBreeds).where(eq(prospectClubBreeds.clubId, clubId));
  if (wanted.length) {
    await db.insert(prospectClubBreeds).values(wanted.map((breedId) => ({ clubId, breedId })));
  }
}

async function breedsForClubs(db: Db, clubIds: string[]) {
  const byClub = new Map<string, Array<{ id: string; name: string }>>();
  if (!clubIds.length) return byClub;
  const rows = await db
    .select({ clubId: prospectClubBreeds.clubId, id: breeds.id, name: breeds.name })
    .from(prospectClubBreeds)
    .innerJoin(breeds, eq(breeds.id, prospectClubBreeds.breedId))
    .where(inArray(prospectClubBreeds.clubId, clubIds));
  for (const r of rows) {
    const list = byClub.get(r.clubId) ?? [];
    list.push({ id: r.id, name: r.name });
    byClub.set(r.clubId, list);
  }
  for (const list of byClub.values()) list.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  return byClub;
}

function emptyStageCounts(): Record<ProspectStage, number> {
  return Object.fromEntries(PROSPECT_STAGES.map((s) => [s, 0])) as Record<ProspectStage, number>;
}

export const adminProspectsRouter = createTRPCRouter({
  list: adminProcedure
    .input(
      z.object({
        breedId: uuid.optional(),
        stage: z.enum(PROSPECT_STAGES).optional(),
        search: z.string().trim().max(200).optional(),
        followUpDue: z.boolean().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const today = todayInLondon();
      const where = and(
        input.breedId
          ? exists(
              ctx.db
                .select({ one: sql`1` })
                .from(prospectClubBreeds)
                .where(and(eq(prospectClubBreeds.clubId, prospectClubs.id), eq(prospectClubBreeds.breedId, input.breedId))),
            )
          : undefined,
        input.search ? ilike(prospectClubs.name, `%${input.search}%`) : undefined,
        input.followUpDue
          ? and(isNotNull(prospectClubs.followUpOn), lte(prospectClubs.followUpOn, today))
          : undefined,
      );
      const rows = await ctx.db
        .select({ club: prospectClubs })
        .from(prospectClubs)
        .where(where);
      const breedsByClub = await breedsForClubs(ctx.db, rows.map((r) => r.club.id));

      const logRows = rows.length
        ? await ctx.db
            .select({
              clubId: prospectContactLog.clubId,
              happenedOn: prospectContactLog.happenedOn,
              createdAt: prospectContactLog.createdAt,
              direction: prospectContactLog.direction,
              channel: prospectContactLog.channel,
              outcome: prospectContactLog.outcome,
            })
            .from(prospectContactLog)
            .where(inArray(prospectContactLog.clubId, rows.map((r) => r.club.id)))
        : [];
      const logByClub = new Map<string, typeof logRows>();
      for (const l of logRows) {
        const list = logByClub.get(l.clubId);
        if (list) list.push(l);
        else logByClub.set(l.clubId, [l]);
      }

      const stageCounts = emptyStageCounts();
      const clubs = rows.map(({ club }) => {
        const log = logByClub.get(club.id) ?? [];
        const stage = prospectStage(club, log);
        stageCounts[stage]++;
        const last = latestLogEntry(log);
        const next = nextKnownShow(club.knownShows, today);
        return {
          id: club.id,
          name: club.name,
          breedNames: (breedsByClub.get(club.id) ?? []).map((b) => b.name),
          region: club.region,
          stage,
          lastContact: last ? { happenedOn: last.happenedOn, channel: last.channel } : null,
          followUpOn: club.followUpOn,
          followUpDue: club.followUpOn != null && club.followUpOn <= today,
          nextShow: next ? { date: next.date, type: next.type } : null,
        };
      });

      const shown = (input.stage ? clubs.filter((c) => c.stage === input.stage) : clubs).sort(
        (a, b) =>
          Number(b.followUpDue) - Number(a.followUpDue) ||
          a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
      );
      return { clubs: shown, stageCounts, total: clubs.length };
    }),

  get: adminProcedure.input(z.object({ id: uuid })).query(async ({ ctx, input }) => {
    const club = await requireClub(ctx.db, input.id);
    const clubBreeds = (await breedsForClubs(ctx.db, [club.id])).get(club.id) ?? [];
    const [organisation] = club.organisationId
      ? await ctx.db
          .select({ id: organisations.id, name: organisations.name })
          .from(organisations)
          .where(eq(organisations.id, club.organisationId))
      : [];
    const contacts = await ctx.db
      .select()
      .from(prospectContacts)
      .where(eq(prospectContacts.clubId, club.id))
      .orderBy(asc(prospectContacts.name));
    const log = await ctx.db
      .select({
        id: prospectContactLog.id,
        clubId: prospectContactLog.clubId,
        contactId: prospectContactLog.contactId,
        contactName: prospectContacts.name,
        happenedOn: prospectContactLog.happenedOn,
        direction: prospectContactLog.direction,
        channel: prospectContactLog.channel,
        summary: prospectContactLog.summary,
        outcome: prospectContactLog.outcome,
        loggedById: prospectContactLog.loggedById,
        loggedByName: users.name,
        createdAt: prospectContactLog.createdAt,
      })
      .from(prospectContactLog)
      .leftJoin(prospectContacts, eq(prospectContacts.id, prospectContactLog.contactId))
      .leftJoin(users, eq(users.id, prospectContactLog.loggedById))
      .where(eq(prospectContactLog.clubId, club.id))
      .orderBy(desc(prospectContactLog.happenedOn), desc(prospectContactLog.createdAt));
    return {
      club,
      breeds: clubBreeds,
      organisation: organisation ?? null,
      contacts,
      log,
      stage: prospectStage(club, log),
    };
  }),

  create: adminProcedure
    .input(
      z.object({
        name: detailsShape.name,
        breedIds: detailsShape.breedIds.default([]),
        clubType: detailsShape.clubType.default('breed_club'),
        region: detailsShape.region,
        website: detailsShape.website,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const importKey = prospectClubKey(input.name);
      if (!importKey) throw new TRPCError({ code: 'BAD_REQUEST', message: 'A club needs a name' });
      const [existing] = await ctx.db
        .select({ id: prospectClubs.id, name: prospectClubs.name })
        .from(prospectClubs)
        .where(eq(prospectClubs.importKey, importKey))
        .limit(1);
      if (existing) {
        throw new TRPCError({ code: 'CONFLICT', message: `"${existing.name}" is already on the list` });
      }
      return ctx.db.transaction(async (tx) => {
        const [club] = await tx
          .insert(prospectClubs)
          .values({
            name: input.name,
            importKey,
            clubType: input.clubType,
            region: input.region,
            website: input.website,
          })
          .returning();
        await setClubBreeds(tx, club.id, input.breedIds);
        return club;
      });
    }),

  update: adminProcedure
    .input(z.object(detailsShape).partial().extend({ id: uuid }))
    .mutation(async ({ ctx, input }) => {
      await requireClub(ctx.db, input.id);
      const { id, breedIds, ...changes } = input;
      const set = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
      // import_key is set on create and never changed, so a rename keeps it.
      return ctx.db.transaction(async (tx) => {
        const [club] = Object.keys(set).length
          ? await tx.update(prospectClubs).set(set).where(eq(prospectClubs.id, id)).returning()
          : await tx.select().from(prospectClubs).where(eq(prospectClubs.id, id));
        if (breedIds) await setClubBreeds(tx, id, breedIds);
        return club;
      });
    }),

  // People, log entries and breed links go with the club (database cascades).
  deleteClub: adminProcedure.input(z.object({ id: uuid })).mutation(async ({ ctx, input }) => {
    const deleted = await ctx.db.delete(prospectClubs).where(eq(prospectClubs.id, input.id)).returning({ id: prospectClubs.id });
    if (!deleted.length) throw new TRPCError({ code: 'NOT_FOUND', message: 'That club is not on the list' });
    return { ok: true };
  }),

  setFollowUp: adminProcedure
    .input(z.object({ id: uuid, followUpOn: isoDateSchema.nullable() }))
    .mutation(async ({ ctx, input }) => {
      await requireClub(ctx.db, input.id);
      const [club] = await ctx.db
        .update(prospectClubs)
        .set({ followUpOn: input.followUpOn })
        .where(eq(prospectClubs.id, input.id))
        .returning();
      return club;
    }),

  setDoNotContact: adminProcedure
    .input(z.object({ id: uuid, on: z.boolean(), reason: optionalText(500) }))
    .mutation(async ({ ctx, input }) => {
      await requireClub(ctx.db, input.id);
      const [club] = await ctx.db
        .update(prospectClubs)
        .set(
          input.on
            ? { doNotContact: true, doNotContactReason: input.reason ?? null, doNotContactAt: new Date() }
            : { doNotContact: false, doNotContactReason: null, doNotContactAt: null },
        )
        .where(eq(prospectClubs.id, input.id))
        .returning();
      return club;
    }),

  linkOrganisation: adminProcedure
    .input(z.object({ id: uuid, organisationId: uuid.nullable() }))
    .mutation(async ({ ctx, input }) => {
      await requireClub(ctx.db, input.id);
      if (input.organisationId) {
        const [org] = await ctx.db
          .select({ id: organisations.id })
          .from(organisations)
          .where(eq(organisations.id, input.organisationId))
          .limit(1);
        if (!org) throw new TRPCError({ code: 'NOT_FOUND', message: 'That club is not on Remi' });
      }
      const [club] = await ctx.db
        .update(prospectClubs)
        .set({ organisationId: input.organisationId })
        .where(eq(prospectClubs.id, input.id))
        .returning();
      return club;
    }),

  setKnownShows: adminProcedure
    .input(z.object({ id: uuid, shows: z.array(knownShowSchema).max(100) }))
    .mutation(async ({ ctx, input }) => {
      await requireClub(ctx.db, input.id);
      const [club] = await ctx.db
        .update(prospectClubs)
        .set({ knownShows: normaliseKnownShows(input.shows) })
        .where(eq(prospectClubs.id, input.id))
        .returning();
      return club;
    }),

  addContact: adminProcedure
    .input(z.object({ clubId: uuid, ...contactShape }))
    .mutation(async ({ ctx, input }) => {
      await requireClub(ctx.db, input.clubId);
      const [person] = await ctx.db.insert(prospectContacts).values(input).returning();
      return person;
    }),

  updateContact: adminProcedure
    .input(z.object({ id: uuid, ...contactShape }))
    .mutation(async ({ ctx, input }) => {
      const { id, ...changes } = input;
      const [person] = await ctx.db
        .update(prospectContacts)
        .set(changes)
        .where(eq(prospectContacts.id, id))
        .returning();
      if (!person) throw new TRPCError({ code: 'NOT_FOUND', message: 'That person is not on the list' });
      return person;
    }),

  // Their log entries stay (contact_id is set null by the database).
  deleteContact: adminProcedure.input(z.object({ id: uuid })).mutation(async ({ ctx, input }) => {
    const deleted = await ctx.db.delete(prospectContacts).where(eq(prospectContacts.id, input.id)).returning({ id: prospectContacts.id });
    if (!deleted.length) throw new TRPCError({ code: 'NOT_FOUND', message: 'That person is not on the list' });
    return { ok: true };
  }),

  addLogEntry: adminProcedure
    .input(
      z.object({
        clubId: uuid,
        happenedOn: isoDateSchema.optional(),
        direction: z.enum(['out', 'in']),
        channel: z.enum(['phone', 'letter', 'email', 'facebook', 'in_person', 'other']),
        summary: text(5000).min(1, 'Say what was said or sent'),
        outcome: z.enum(['interested', 'not_now', 'not_interested']).nullish(),
        contactId: uuid.nullish(),
        followUpOn: isoDateSchema.nullish(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await requireClub(ctx.db, input.clubId);
      if (input.contactId) {
        const [person] = await ctx.db
          .select({ clubId: prospectContacts.clubId })
          .from(prospectContacts)
          .where(eq(prospectContacts.id, input.contactId))
          .limit(1);
        if (!person || person.clubId !== input.clubId) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'That person is not at this club' });
        }
      }
      return ctx.db.transaction(async (tx) => {
        const [entry] = await tx
          .insert(prospectContactLog)
          .values({
            clubId: input.clubId,
            contactId: input.contactId ?? null,
            happenedOn: input.happenedOn ?? todayInLondon(),
            direction: input.direction,
            channel: input.channel,
            summary: input.summary,
            outcome: input.outcome ?? null,
            loggedById: ctx.session.user.id,
          })
          .returning();
        if (input.followUpOn) {
          await tx
            .update(prospectClubs)
            .set({ followUpOn: input.followUpOn })
            .where(eq(prospectClubs.id, input.clubId));
        }
        return entry;
      });
    }),

  deleteLogEntry: adminProcedure.input(z.object({ id: uuid })).mutation(async ({ ctx, input }) => {
    const deleted = await ctx.db.delete(prospectContactLog).where(eq(prospectContactLog.id, input.id)).returning({ id: prospectContactLog.id });
    if (!deleted.length) throw new TRPCError({ code: 'NOT_FOUND', message: 'That entry is not in the log' });
    return { ok: true };
  }),

  // Prod has duplicate organisation names, so the number of shows is how the
  // admin tells two apart.
  organisationOptions: adminProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db
      .select({
        id: organisations.id,
        name: organisations.name,
        showCount: sql<number>`count(${shows.id})::int`,
      })
      .from(organisations)
      .leftJoin(shows, eq(shows.organisationId, organisations.id))
      .groupBy(organisations.id, organisations.name)
      .orderBy(asc(organisations.name));
    return rows;
  }),
});
