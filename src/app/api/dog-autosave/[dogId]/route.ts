/**
 * Beacon-friendly autosave endpoint for the dog form's data-loss-prone
 * sections (Mandy 2026-07-11: an exhibitor filled in sire/dam registration
 * and health details but never pressed the second save button).
 *
 * Same design as /api/schedule-autosave (the 2026-04-22 lessons):
 * - Plain route (not tRPC) so `navigator.sendBeacon()` can deliver the
 *   final snapshot during unmount/navigation without being aborted.
 * - MERGE semantics — only keys present in the payload are written, so a
 *   partial snapshot can never drag unrelated fields to null.
 * - Wipe guard — a payload with no user content against a dog that already
 *   has content is refused (the unhydrated-form-defaults failure mode).
 *
 * Covers two groups, each optional per request:
 *   dog       — pedigree names, breeder location, microchip, coat type,
 *               sire/dam registration (columns on `dogs`)
 *   svProfile — the SV Health & Working Titles card (dog_sv_profile)
 *
 * Auth: the dog's account holder OR a linked co-owner (`dog_owners.user_id`)
 * — same rule as dogs.update / upsertSvProfile.
 */
import { NextRequest, NextResponse } from 'next/server';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { getImpersonatedUserId } from '@/lib/impersonation';
import { db } from '@/server/db';
import { dogs, dogSvProfile } from '@/server/db/schema';
import { dogAccessCondition } from '@/server/dog-access';
import {
  dogAutosaveFieldsSchema,
  svProfileInputSchema,
} from '@/server/trpc/routers/dogs';
import {
  PEDIGREE_FIELDS,
  findClearedPedigreeFields,
  pedigreeClearMessage,
} from '@/lib/dog-pedigree';
import { idFromLink } from '@/lib/slugify';

const payloadSchema = z.object({
  dog: dogAutosaveFieldsSchema.optional(),
  svProfile: svProfileInputSchema.optional(),
});

// Field lists derived from the schemas, so the wipe guards can never drift
// out of sync with what the payload may contain.
const DOG_FIELD_KEYS = Object.keys(dogAutosaveFieldsSchema.shape) as Array<
  keyof z.infer<typeof dogAutosaveFieldsSchema>
>;
const SV_FIELD_KEYS = Object.keys(svProfileInputSchema.shape) as Array<
  keyof z.infer<typeof svProfileInputSchema>
>;

const pick = (row: Record<string, unknown>, keys: readonly string[]) =>
  Object.fromEntries(keys.map((k) => [k, row[k]]));

/** Merge set: absent keys stay untouched; blank strings normalise to null. */
function toMergeSet(incoming: Record<string, unknown>): Record<string, unknown> {
  const set: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(incoming)) {
    if (v === undefined) continue;
    set[k] = typeof v === 'string' ? norm(v) : v;
  }
  return set;
}

/** Blank-ish string normaliser — the form round-trips DB nulls as ''. */
const norm = (v: string | null | undefined) => {
  const t = v?.trim();
  return t ? t : null;
};

/** Values that mean "the exhibitor hasn't told us anything yet". */
const SV_EMPTY = new Set([null, undefined, 'not_required', '']);

function dogGroupHasContent(g: Record<string, unknown>): boolean {
  return Object.values(g).some((v) => typeof v === 'string' && v.trim().length > 0);
}

function svGroupHasContent(g: Record<string, unknown>): boolean {
  return Object.entries(g).some(([, v]) => {
    if (typeof v === 'number') return true;
    // A ticked qualification (BH / AD / WB) is real data — false is merely the
    // default. Without this a dog whose ONLY SV data was its ticks read as
    // empty on BOTH sides of the wipe guard, so a blank pre-hydration payload
    // sailed past it and erased them (added with the fields, 2026-08-19).
    if (typeof v === 'boolean') return v;
    if (typeof v === 'string') return v.trim().length > 0 && !SV_EMPTY.has(v);
    return false;
  });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ dogId: string }> }
) {
  const dogId = idFromLink((await params).dogId);

  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  // Honour admin impersonation, exactly as the tRPC context does.
  //
  // This is a PLAIN route, so it never went through that context and used the
  // admin's own id — while every tRPC call on the same page used the
  // impersonated one. The page therefore loaded an exhibitor's dog perfectly
  // and then failed every autosave with "Couldn't save — check your
  // connection", which is not what went wrong at all. Mandy hit it trying to
  // add a working title to someone else's dog (2026-08-23); it would have hit
  // every self-saving section of the dog form the same way.
  //
  // The admin check has to be repeated here: getImpersonatedUserId only reads
  // a cookie and does no authorisation of its own — the gate lives in the
  // caller. Without it, anyone who sent that cookie by hand would act as any
  // user they named.
  let actingUserId = session.user.id;
  if ((session.user as { role?: string }).role === 'admin') {
    try {
      const impersonatedUserId = await getImpersonatedUserId();
      if (impersonatedUserId && impersonatedUserId !== session.user.id) {
        actingUserId = impersonatedUserId;
      }
    } catch {
      // Cookie read failed — carry on as the admin themselves.
    }
  }
  if (!db) {
    return NextResponse.json({ error: 'db unavailable' }, { status: 500 });
  }

  // 404 vs 403 needs a separate existence check first — folding the access
  // condition into one query would make "dog doesn't exist" and "dog
  // exists but isn't yours" indistinguishable.
  const dogExists = await db.query.dogs.findFirst({
    where: and(eq(dogs.id, dogId), isNull(dogs.deletedAt)),
    columns: { id: true },
  });
  if (!dogExists) return NextResponse.json({ error: 'not found' }, { status: 404 });

  const dog = await db.query.dogs.findFirst({
    where: and(eq(dogs.id, dogId), isNull(dogs.deletedAt), dogAccessCondition(db, actingUserId)),
    with: { svProfile: true },
  });
  if (!dog) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  let parsed: z.infer<typeof payloadSchema>;
  try {
    parsed = payloadSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: 'invalid payload' }, { status: 400 });
  }

  const skipped: string[] = [];
  // Which pedigree keys were refused, so the form can say which field it is
  // rather than just "something didn't save".
  let pedigreeRefused: string[] = [];

  if (parsed.dog) {
    const incoming = parsed.dog;
    const existing = pick(dog as unknown as Record<string, unknown>, DOG_FIELD_KEYS);
    if (!dogGroupHasContent(incoming) && dogGroupHasContent(existing)) {
      // Unhydrated-form-defaults shape against a populated dog — refuse.
      console.warn(`[dog-autosave] Refused suspicious dog-fields wipe for ${dogId}`);
      skipped.push('dog');
    } else {
      // The pedigree the catalogue prints can't be cleared once set — the
      // same rule dogs.update enforces. The wipe guard above only catches an
      // ALL-blank payload, so clearing one field while the rest stayed
      // populated used to be written straight through, and it then disarmed
      // dogs.update's guard by leaving nothing left to clear (Michael
      // 2026-09-11). Drop just the offending keys: this is a keystroke-level
      // autosave, so the rest of the edit must still save.
      const cleared = findClearedPedigreeFields(incoming, dog as unknown as Record<string, unknown>);
      const set = toMergeSet(incoming);
      for (const field of cleared) delete set[field.key];
      if (cleared.length > 0) {
        pedigreeRefused = cleared.map((f) => f.key);
        skipped.push('pedigree');
      }
      if (Object.keys(set).length > 0) {
        await db.update(dogs).set(set).where(eq(dogs.id, dogId));
      }
    }
  }

  if (parsed.svProfile) {
    const incoming = parsed.svProfile;
    const existing = pick((dog.svProfile ?? {}) as Record<string, unknown>, SV_FIELD_KEYS);
    if (!svGroupHasContent(incoming) && svGroupHasContent(existing)) {
      console.warn(`[dog-autosave] Refused suspicious sv-profile wipe for ${dogId}`);
      skipped.push('svProfile');
    } else {
      const set = toMergeSet(incoming);
      if (Object.keys(set).length > 0) {
        await db
          .insert(dogSvProfile)
          .values({ dogId, ...set })
          .onConflictDoUpdate({
            target: dogSvProfile.dogId,
            set: { ...set, updatedAt: new Date() },
          });
      }
    }
  }

  return NextResponse.json({
    ok: true,
    ...(skipped.length > 0 ? { skipped } : {}),
    ...(pedigreeRefused.length > 0
      ? { pedigreeRefused, message: pedigreeClearMessage(PEDIGREE_FIELDS.filter((f) => pedigreeRefused.includes(f.key))) }
      : {}),
  });
}
