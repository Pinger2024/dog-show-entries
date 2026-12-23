/**
 * The server's gate on which classes an entry may go in — the ONE place every
 * exhibitor path calls: orders.checkout, entries.create and Edit Classes
 * (priceEntryClassChange). The rules are lib/class-eligibility.ts,
 * lib/entry-requirements.ts and entryAgeError; this runs all of them.
 *
 * It REFUSES. The secretary's paths warn instead (Michael 2026-09-11), so they
 * do not call it; the one thing refused there too is an under-age dog.
 */
import { TRPCError } from '@trpc/server';
import { asc, eq } from 'drizzle-orm';
import type { db as Database } from '@/server/db';
import { dogSvProfile, judgeAssignments, showClasses, type breeds, type dogs } from '@/server/db/schema';
import { classClosedToEntry, classRefusal } from '@/lib/class-eligibility';
import { entryAgeError } from '@/lib/date-utils';
import { entryBlockedMessage, entryRequirements } from '@/lib/entry-requirements';
import { breedsShowTakes, isBreedClubShow, isVarietiesShow } from '@/lib/show-scope';

type GateClass = {
  sex: 'dog' | 'bitch' | null;
  svCoatType: 'stock' | 'long_stock' | null;
  breedId: string | null;
  classDefinition: { name: string; type: string; minAgeMonths: number | null; maxAgeMonths: number | null };
};

export type GateDog = typeof dogs.$inferSelect & { breed?: typeof breeds.$inferSelect | null };

/** Refuses a dog of a breed this breed club show does not take (breedsShowTakes), Not For Competition included. */
export async function assertBreedTaken(
  database: typeof Database,
  show: { id: string; showScope: string | null; breedId: string | null },
  entered: readonly GateDog[],
): Promise<void> {
  if (!isBreedClubShow(show)) return;
  const [classRows, judgeRows] = await Promise.all([
    database.query.showClasses.findMany({ where: eq(showClasses.showId, show.id), columns: { breedId: true }, with: { breed: { columns: { name: true } } }, orderBy: [asc(showClasses.sortOrder)] }),
    database.query.judgeAssignments.findMany({ where: eq(judgeAssignments.showId, show.id), columns: { breedId: true } }),
  ]);
  const taken = breedsShowTakes(show, classRows.map((c) => c.breedId), judgeRows.map((j) => j.breedId));
  const wrong = taken && entered.find((dog) => !taken.has(dog.breedId));
  if (!wrong) return;
  const only = isVarietiesShow(show)
    ? `in this show. It is only for ${new Intl.ListFormat('en-GB').format(new Set(classRows.flatMap((c) => (c.breed ? [c.breed.name] : []))))}.`
    : 'in this single-breed show. Only dogs of the show breed are eligible.';
  throw new TRPCError({
    code: 'BAD_REQUEST',
    message: `${wrong.registeredName ?? 'This dog'} (${wrong.breed?.name ?? 'its breed'}) cannot be entered ${only}`,
  });
}

export async function assertClassesOpenToEntry(
  database: typeof Database,
  params: {
    show: { startDate: string; showRuleset: string | null };
    entryType: string;
    isNfc: boolean;
    dog: GateDog | null;
    handlerDob?: string | null;
    /** The classes being entered. On a class change, only the ones being ADDED:
     *  a class the entry already holds is never a reason to refuse. */
    classes: readonly GateClass[];
  },
): Promise<void> {
  const { show, entryType, isNfc, dog, handlerDob, classes } = params;
  const refuse = (message: string): never => {
    throw new TRPCError({ code: 'BAD_REQUEST', message });
  };

  if (entryType !== 'standard' || !dog) {
    for (const cls of classes) {
      const refusal = classRefusal(cls, { entryType, handlerDob }, show.startDate);
      if (refusal) refuse(refusal);
    }
    return;
  }

  const svProfile =
    show.showRuleset === 'wusv'
      ? await database.query.dogSvProfile.findFirst({ where: eq(dogSvProfile.dogId, dog.id) })
      : undefined;

  for (const cls of classes) {
    const closed = classClosedToEntry(cls, {
      entryType,
      isNfc,
      dog: { ...dog, breedName: dog.breed?.name, workingTitle: svProfile?.workingTitle },
    });
    // A missing working title is reported below with everything else the
    // record still needs, so the exhibitor is told once.
    if (closed && closed.why !== 'needs_title') refuse(closed.message);
  }

  if (classes.length > 0) {
    // The regional half only. The catalogue pedigree is checkout's own check:
    // an entry already paid for must not be stuck over a missing sire.
    const { sv: missing } = entryRequirements({
      dog,
      svProfile,
      showRuleset: show.showRuleset,
      entryType,
      isNfc,
      classNames: classes.map((cls) => cls.classDefinition.name),
    });
    if (missing.length > 0) refuse(entryBlockedMessage(dog.registeredName, missing));
  }

  if (dog.dateOfBirth) {
    const ageError = entryAgeError({
      dogName: dog.registeredName ?? 'This dog',
      dob: new Date(dog.dateOfBirth),
      showDate: new Date(show.startDate),
      isNfc,
      classes: classes.map((cls) => cls.classDefinition),
    });
    if (ageError) refuse(ageError);
  }
}
