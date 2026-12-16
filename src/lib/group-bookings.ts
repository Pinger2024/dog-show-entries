/**
 * Kennel Groups and Progeny Groups at a regional (WUSV) show - the ONE module
 * that knows what a group booking is: its shape, the rules text exhibitors
 * see, the soft warnings, and the words used for it everywhere (basket,
 * emails, reports, catalogue). Pure - no database. The single writer is
 * src/server/services/group-bookings.ts.
 *
 * Mandy, Dec 2026 (British Sieger):
 *  - the price is the sundry item's own price, set by the secretary per show
 *    (it may be £0) - this module never prices anything;
 *  - the dogs are named when the group is booked, as free text;
 *  - the schedule's rules (3-5 dogs, one coat, mothers/fathers ...) are shown
 *    as guidance and soft warnings only - never a hard block;
 *  - exhibitors are never shown other people's entered dogs.
 */
import { z } from 'zod';
import { svCoatDisplayName } from '@/lib/class-labels';
import type { SundryKind } from '@/lib/sundry-kind';

export const GROUP_TYPES = ['kennel', 'progeny'] as const;
export type GroupType = (typeof GROUP_TYPES)[number];

/** The same coat values (and words, via svCoatDisplayName) as SV classes. */
export const GROUP_COATS = ['long_stock', 'stock'] as const;
export type GroupCoat = (typeof GROUP_COATS)[number];

export const PARENT_ROLES = ['sire', 'dam'] as const;
export type ParentRole = (typeof PARENT_ROLES)[number];

/** Upper bounds only stop a runaway form; they are not the schedule's rules. */
export const MAX_GROUP_DOGS = 30;
const NAME_MAX = 200;

export type GroupDog = { name: string; entryId?: string };

export function groupTypeForKind(kind: SundryKind | null | undefined): GroupType | null {
  if (kind === 'kennel_group') return 'kennel';
  if (kind === 'progeny_group') return 'progeny';
  return null;
}

export const GROUP_TYPE_LABELS: Record<GroupType, string> = {
  kennel: 'Kennel Group',
  progeny: 'Progeny Group',
};

export const PARENT_ROLE_LABELS: Record<ParentRole, string> = {
  sire: 'Sire group',
  dam: 'Dam group',
};

export function groupCoatLabel(coat: GroupCoat | null | undefined): string | null {
  return svCoatDisplayName(coat ?? null);
}

/** How many dog-name boxes the form opens with (Mandy: name them at booking). */
export const STARTING_DOG_FIELDS: Record<GroupType, number> = { kennel: 3, progeny: 5 };

/**
 * The schedule's rules in plain words - the guidance text on the booking
 * form, and the default description when a secretary adds the item.
 * Kept under the sundry description's 500-character limit (tested).
 */
export const GROUP_RULES_TEXT: Record<GroupType, string> = {
  kennel:
    'Entered by the breeder. A Kennel Group is 3 to 5 dogs, all of one coat (Long Coat or Short Coat), ' +
    'all bred by your kennel, from at least 2 different mothers and 3 different fathers. ' +
    'You can book more than one group, for example one Long Coat and one Short Coat.',
  progeny:
    "Entered by the owner of the sire or dam. A Progeny Group is at least 5 of the parent's offspring, " +
    'and the coats may be mixed. A sire group should come from at least 3 different mothers, ' +
    'a dam group from at least 2 different fathers. Progeny Groups are not placed by the judge.',
};

/** What the secretary's form fills in when she picks a group kind. */
export function defaultSundryForGroupKind(kind: SundryKind): { name: string; description: string } | null {
  const type = groupTypeForKind(kind);
  if (!type) return null;
  return { name: GROUP_TYPE_LABELS[type], description: GROUP_RULES_TEXT[type] };
}

// ── Input shape ─────────────────────────────────────────────────────────

const nameText = z.string().max(NAME_MAX);
const dogInput = z.object({
  name: nameText,
  /** Reserved: matched to a catalogue entry in a later slice. Never sent by the booking form. */
  entryId: z.string().uuid().optional(),
});

const kennelGroupInput = z.object({
  sundryItemId: z.string().uuid(),
  groupType: z.literal('kennel'),
  kennelName: nameText,
  coat: z.enum(GROUP_COATS),
  dogs: z.array(dogInput).max(MAX_GROUP_DOGS),
});

const progenyGroupInput = z.object({
  sundryItemId: z.string().uuid(),
  groupType: z.literal('progeny'),
  parentRole: z.enum(PARENT_ROLES),
  parentName: nameText,
  dogs: z.array(dogInput).max(MAX_GROUP_DOGS),
});

/** One group as a checkout / add-extras call sends it. */
export const groupBookingInputSchema = z.discriminatedUnion('groupType', [kennelGroupInput, progenyGroupInput]);
export type GroupBookingInput = z.infer<typeof groupBookingInputSchema>;

/** The same details without the item - what a secretary edit sends. */
export const groupBookingDetailsSchema = z.discriminatedUnion('groupType', [
  kennelGroupInput.omit({ sundryItemId: true }),
  progenyGroupInput.omit({ sundryItemId: true }),
]);
export type GroupBookingDetails = z.infer<typeof groupBookingDetailsSchema>;

/** A group as stored - both shapes in one row. */
export type GroupBookingRecord = {
  groupType: GroupType;
  coat: GroupCoat | null;
  kennelName: string | null;
  parentRole: ParentRole | null;
  parentName: string | null;
  dogs: GroupDog[];
};

function tidy(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Trim every name, collapse inner spaces, drop blank dog boxes. Returns
 * the row to store, or an error message when the group has no kennel /
 * parent name (the one thing the catalogue cannot print without).
 */
export function normaliseGroupBooking(
  input: GroupBookingDetails,
): { ok: true; record: GroupBookingRecord } | { ok: false; message: string } {
  const dogs: GroupDog[] = input.dogs
    .map((d) => ({ ...d, name: tidy(d.name) }))
    .filter((d) => d.name.length > 0)
    .map((d) => (d.entryId ? { name: d.name, entryId: d.entryId } : { name: d.name }));
  if (input.groupType === 'kennel') {
    const kennelName = tidy(input.kennelName);
    if (!kennelName) return { ok: false, message: 'Please give the kennel name for each Kennel Group.' };
    return {
      ok: true,
      record: { groupType: 'kennel', coat: input.coat, kennelName, parentRole: null, parentName: null, dogs },
    };
  }
  const parentName = tidy(input.parentName);
  if (!parentName) {
    return { ok: false, message: 'Please give the name of the sire or dam for each Progeny Group.' };
  }
  return {
    ok: true,
    record: { groupType: 'progeny', coat: null, kennelName: null, parentRole: input.parentRole, parentName, dogs },
  };
}

/**
 * Gentle reminders of the schedule's rules - shown beside the form and on
 * the secretary's report, NEVER a reason to refuse a booking (Mandy).
 */
export function groupBookingWarnings(group: Pick<GroupBookingRecord, 'groupType' | 'dogs'>): string[] {
  const names = group.dogs.map((d) => tidy(d.name)).filter(Boolean);
  const warnings: string[] = [];
  if (names.length === 0) {
    warnings.push('No dogs named yet. Please add their registered names.');
  } else if (group.groupType === 'kennel') {
    if (names.length < 3) warnings.push(`A Kennel Group is usually 3 to 5 dogs. You have named ${names.length}.`);
    if (names.length > 5) warnings.push(`A Kennel Group is usually 3 to 5 dogs. You have named ${names.length}.`);
  } else if (names.length < 5) {
    warnings.push(`A Progeny Group is usually at least 5 dogs. You have named ${names.length}.`);
  }
  const seen = new Set<string>();
  for (const n of names) {
    const key = n.toLowerCase();
    if (seen.has(key)) {
      warnings.push(`${n} is named twice.`);
      break;
    }
    seen.add(key);
  }
  return warnings;
}

/** One-line title: "Kennel Group: Vom Haus (Long Coat)" / "Progeny Group: Sire group - Arko". */
export function groupBookingTitle(
  group: Pick<GroupBookingRecord, 'groupType' | 'coat' | 'kennelName' | 'parentRole' | 'parentName'>,
): string {
  if (group.groupType === 'kennel') {
    const coat = groupCoatLabel(group.coat);
    return `Kennel Group: ${group.kennelName ?? ''}${coat ? ` (${coat})` : ''}`;
  }
  const role = group.parentRole ? PARENT_ROLE_LABELS[group.parentRole] : 'Group';
  return `Progeny Group: ${role} - ${group.parentName ?? ''}`;
}

/**
 * The sundry lines a set of groups adds up to: one line per item, quantity =
 * how many groups. The basket sends these alongside the group details, and
 * the server checks the two agree.
 */
export function sundryLinesForGroups(
  groups: ReadonlyArray<{ sundryItemId: string }>,
): Array<{ sundryItemId: string; quantity: number }> {
  const qty = new Map<string, number>();
  for (const g of groups) qty.set(g.sundryItemId, (qty.get(g.sundryItemId) ?? 0) + 1);
  return [...qty].map(([sundryItemId, quantity]) => ({ sundryItemId, quantity }));
}

/**
 * What a checkout or an add-extras sends: the ordinary lines, one more line
 * per group ITEM (quantity = how many groups of it), and each group's
 * details with its item. ONE owner, used by the entry basket (checkout and
 * guest checkout) and the add-extras page, so the lines and the details the
 * server matches up (services/group-bookings.ts) are always built alike.
 */
export function groupCheckoutPayload(
  lines: ReadonlyArray<{ sundryItemId: string; quantity: number }>,
  groups: ReadonlyArray<{ sundryItemId: string; details: GroupBookingDetails }>,
): {
  sundryItems: Array<{ sundryItemId: string; quantity: number }>;
  groupBookings: GroupBookingInput[];
} {
  return {
    sundryItems: [
      ...lines.map((l) => ({ sundryItemId: l.sundryItemId, quantity: l.quantity })),
      ...sundryLinesForGroups(groups),
    ],
    groupBookings: groups.map((g) => ({ ...g.details, sundryItemId: g.sundryItemId }) as GroupBookingInput),
  };
}

/**
 * The order groups print in: Kennel Groups first, Long Coat before Short Coat
 * (as the SV classes run), then by kennel name; then Progeny Groups, sire
 * groups before dam groups, by parent name. Stable for equal keys.
 */
export function sortGroupsForCatalogue<T extends Pick<GroupBookingRecord, 'groupType' | 'coat' | 'kennelName' | 'parentRole' | 'parentName'>>(
  groups: readonly T[],
): T[] {
  const typeRank = (g: T) => (g.groupType === 'kennel' ? 0 : 1);
  const subRank = (g: T) =>
    g.groupType === 'kennel' ? (g.coat === 'long_stock' ? 0 : g.coat === 'stock' ? 1 : 2) : g.parentRole === 'sire' ? 0 : 1;
  const name = (g: T) => (g.groupType === 'kennel' ? g.kennelName : g.parentName) ?? '';
  return groups
    .map((g, i) => ({ g, i }))
    .sort(
      (a, b) =>
        typeRank(a.g) - typeRank(b.g) ||
        subRank(a.g) - subRank(b.g) ||
        name(a.g).localeCompare(name(b.g), 'en-GB', { sensitivity: 'base' }) ||
        a.i - b.i,
    )
    .map(({ g }) => g);
}
