/**
 * Progeny Groups at a regional (WUSV) show - the ONE module that knows what
 * one is (British Sieger; Shirley and Mandy, 16 Dec 2026). Pure - no database.
 *
 * Owners never book a Progeny Group. The organisers look through the entries
 * for sires and dams with enough offspring entered, then contact the parent's
 * owner to ask whether they want a group. So:
 *  - each dog on a regional entry carries a tickbox, UNTICKED by default:
 *    PROGENY_CONSENT_LABEL. An unticked dog is never put in a group, but the
 *    secretary sees it as a possible member, so she can ask its owner;
 *  - findProgenyGroupCandidates works out, from the show's entries, which
 *    sires and dams could have a group;
 *  - the secretary confirms the ones that go ahead (show_progeny_groups,
 *    written only by services/progeny-groups.ts); their offspring are worked
 *    out live from the ticked entries every time, so a late entry joins and a
 *    dog whose owner unticks drops out;
 *  - Progeny Groups are free and not placed by the judge.
 */
import { entryWindowOpen } from '@/lib/show-status';
import { nameMatchKey } from '@/lib/critique-match';

// ── The tickbox ─────────────────────────────────────────────────────────

/** The heading over the tickbox, so nobody skims past what it is for (Mandy,
 *  22 Dec 2026: "a title that's really obvious that this is for Progeny
 *  eligibility"). */
export const PROGENY_CONSENT_TITLE = 'Progeny Group eligibility';

/** The words beside the tickbox, everywhere it appears. */
export const PROGENY_CONSENT_LABEL =
  "If my dog's sire or dam has a Progeny Group at this show, I'm happy for my dog to be in it.";

/** One plain line under it. */
export const PROGENY_CONSENT_HELP =
  "The show organisers may ask the sire's or dam's owner about a Progeny Group. It's free, and the judge doesn't place Progeny Groups.";

type ConsentContext = {
  showRuleset: string | null | undefined;
  entryType: 'standard' | 'junior_handler' | string;
  /** Whether the entry has a dog (a junior handler entry has none). */
  hasDog: boolean;
};

/** Whether the tickbox applies to this entry at all: a dog's entry at a
 *  regional show. Never on an RKC show, never for a junior handler. */
export function progenyGroupConsentAsked(ctx: ConsentContext): boolean {
  return ctx.showRuleset === 'wusv' && ctx.entryType === 'standard' && ctx.hasDog;
}

/**
 * The value EVERY path that creates an entry stores (checkout, manual entry,
 * entries.create, the test-data generator - guarded): what the person ticked,
 * but only where the question applies; false everywhere else, whatever was
 * sent. Unticked unless someone ticked it.
 */
export function progenyGroupConsentToStore(ctx: ConsentContext, ticked: boolean | null | undefined): boolean {
  return progenyGroupConsentAsked(ctx) && ticked === true;
}

/**
 * Why the EXHIBITOR can't change the tickbox on an entry now, or null if
 * they can. Until entries close (entryWindowOpen - the same rule as changing
 * classes or a Kennel Group); after that the secretary can still change it.
 * A withdrawn or cancelled entry has nothing to change.
 */
export type ProgenyConsentChangeBlock = 'not_asked' | 'not_live' | 'entries_closed';

export function exhibitorProgenyConsentBlock(
  entry: { status: string; entryType: string; dogId: string | null },
  show: { showRuleset: string | null | undefined } & Parameters<typeof entryWindowOpen>[0],
): ProgenyConsentChangeBlock | null {
  if (!progenyGroupConsentAsked({ showRuleset: show.showRuleset, entryType: entry.entryType, hasDog: !!entry.dogId })) {
    return 'not_asked';
  }
  if (entry.status === 'withdrawn' || entry.status === 'cancelled') return 'not_live';
  if (!entryWindowOpen(show)) return 'entries_closed';
  return null;
}

export const PROGENY_CONSENT_CHANGE_MESSAGES: Record<ProgenyConsentChangeBlock, string> = {
  not_asked: 'Progeny Groups are only at regional shows.',
  not_live: 'This entry has been withdrawn, so there is nothing to change.',
  entries_closed:
    'Entries have closed, so only the show secretary can change this now. Please contact them.',
};

// ── Possible groups: who could have one? ────────────────────────────────

export const PARENT_ROLES = ['sire', 'dam'] as const;
export type ParentRole = (typeof PARENT_ROLES)[number];

export const PARENT_ROLE_LABELS: Record<ParentRole, string> = {
  sire: 'Sire group',
  dam: 'Dam group',
};

/**
 * The schedule's rule (Mandy, 16 Dec 2026): a sire group is at least 5 of his
 * offspring from at least 3 different dams; a dam group at least 5 of her
 * offspring from at least 2 different sires. Only offspring whose owners
 * ticked the box count towards a group that is ready.
 */
export const PROGENY_GROUP_RULE: Record<ParentRole, { offspring: number; otherParents: number }> = {
  sire: { offspring: 5, otherParents: 3 },
  dam: { offspring: 5, otherParents: 2 },
};

/** A registration number with case, spaces and punctuation ignored:
 *  "AT 00843504", "at00843504" and "AT-008/43504" are one number. */
export function normaliseRegistrationNumber(reg: string | null | undefined): string {
  return (reg ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** One entered dog, as the catalogue prints it (catalogueEntriesWhere), with
 *  what this needs to know. Owner details are for the SECRETARY only. */
export type ProgenyEntryInput = {
  entryId: string;
  dogId: string;
  registeredName: string;
  /** The dog's own registration number - to spot a parent that is itself entered. */
  registrationNumber: string | null;
  sex: 'dog' | 'bitch' | string | null;
  catalogueNumber: string | null;
  sireName: string | null;
  sireRegistrationNumber: string | null;
  damName: string | null;
  damRegistrationNumber: string | null;
  /** The entry's Progeny Group tickbox. */
  consent: boolean;
  ownerName: string | null;
  ownerEmail: string | null;
};

/** A group the secretary has confirmed (show_progeny_groups): the parent only. */
export type ConfirmedProgenyGroupInput = {
  id: string;
  parentRole: ParentRole;
  parentName: string;
  parentRegistrationNumber: string | null;
};

export type ProgenyOffspring = {
  entryId: string;
  dogId: string;
  catalogueNumber: string | null;
  registeredName: string;
  consented: boolean;
  ownerName: string | null;
  /** The other parent as typed on this dog (its dam in a sire group). */
  otherParentName: string | null;
};

export type ProgenyCandidateStatus = 'ready' | 'potential' | 'short';

export type ProgenyCandidate = {
  /** Stable for this parent: 'sire:reg:AT00843504' or 'dam:name:...'. Also
   *  the stored group's unique key (show_progeny_groups.parent_key). */
  key: string;
  role: ParentRole;
  /** The spelling most of the entries use. */
  parentName: string;
  parentRegistrationNumber: string | null;
  /** ready: meets the rule with ticked offspring only. potential: would if
   *  the unticked ones were included. short: neither (listed only when
   *  already confirmed). */
  status: ProgenyCandidateStatus;
  /** The confirmed group(s) this parent is (normally one), oldest first. */
  confirmedIds: string[];
  /** Ticked first, then by catalogue number, then name. */
  offspring: ProgenyOffspring[];
  consentedCount: number;
  totalCount: number;
  /** Different dams (sire group) / sires (dam group). */
  consentedOtherParents: number;
  totalOtherParents: number;
  rule: { offspring: number; otherParents: number };
  /** The parent itself, when it is entered at this show - so the secretary
   *  can contact its owner. Secretary only. */
  parentEntered: {
    entryId: string;
    registeredName: string;
    catalogueNumber: string | null;
    ownerName: string | null;
    ownerEmail: string | null;
  } | null;
};

/** Plain union-find over string ids. */
class DisjointSet {
  private parent = new Map<string, string>();
  add(x: string) {
    if (!this.parent.has(x)) this.parent.set(x, x);
  }
  find(x: string): string {
    let root = x;
    while (this.parent.get(root) !== root) root = this.parent.get(root)!;
    let cur = x;
    while (this.parent.get(cur) !== root) {
      const next = this.parent.get(cur)!;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }
  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
}

type ParentRef = { name: string; reg: string; rawReg: string | null };

function tidy(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Who a parent IS, for one role: a parent typed two ways is one parent when
 * the registration numbers match (normaliseRegistrationNumber) OR the names
 * match (nameMatchKey - the same matcher as the group dogs, the critique
 * matcher and Find a Dog), merged transitively. A blank name or number never
 * matches anything.
 */
class ParentIdentity {
  private set = new DisjointSet();
  private byName = new Map<string, string>();
  /** Adds a reference; returns its node, or null when it names no one. A
   *  reference with a number IS that number's node (so one number is one
   *  parent); its name then joins it to any other node with the same name. */
  add(ref: ParentRef): string | null {
    const nameKey = ref.name ? nameMatchKey(ref.name) : '';
    if (!ref.reg && !nameKey) return null;
    const node = ref.reg ? `reg:${ref.reg}` : `name:${nameKey}`;
    this.set.add(node);
    if (nameKey) {
      const seen = this.byName.get(nameKey);
      if (seen) this.set.union(seen, node);
      else this.byName.set(nameKey, node);
    }
    return node;
  }
  cluster(node: string): string {
    return this.set.find(node);
  }
}

function mostCommon(values: readonly string[]): string | null {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: string | null = null;
  let bestCount = 0;
  for (const [v, c] of counts) {
    if (c > bestCount || (c === bestCount && best !== null && v.localeCompare(best, 'en-GB') < 0)) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

function numberRank(n: string | null): number {
  const v = n == null ? NaN : Number(n);
  return Number.isFinite(v) ? v : Number.MAX_SAFE_INTEGER;
}

/**
 * ONE owner for "which sires and dams at this show could have a Progeny
 * Group". Takes the show's catalogue entries (and the groups the secretary
 * has confirmed) and returns, per parent:
 *  - the offspring entered (ticked or not), the counts, the status;
 *  - the parent's own entry and owner when the parent is entered too.
 * Lists every parent that is ready or potential, and every confirmed one
 * (whatever its status now - its offspring are always the live, ticked ones).
 * Parents with nowhere near enough offspring are left out.
 *
 * One dog with two entry rows is one offspring (ticked if any of its live
 * entries is ticked). Junior handler entries have no dog and are not passed in.
 */
export function findProgenyGroupCandidates(
  entries: readonly ProgenyEntryInput[],
  confirmed: readonly ConfirmedProgenyGroupInput[] = [],
): ProgenyCandidate[] {
  // One record per dog.
  const dogs = new Map<string, ProgenyEntryInput>();
  for (const e of entries) {
    const seen = dogs.get(e.dogId);
    if (!seen) {
      dogs.set(e.dogId, e);
      continue;
    }
    dogs.set(e.dogId, {
      ...(seen.catalogueNumber ? seen : e),
      consent: seen.consent || e.consent,
    });
  }

  const refOf = (d: ProgenyEntryInput, role: ParentRole): ParentRef => {
    const name = tidy(role === 'sire' ? d.sireName : d.damName);
    const rawReg = tidy(role === 'sire' ? d.sireRegistrationNumber : d.damRegistrationNumber) || null;
    return { name, reg: normaliseRegistrationNumber(rawReg), rawReg };
  };

  const identity: Record<ParentRole, ParentIdentity> = { sire: new ParentIdentity(), dam: new ParentIdentity() };
  const nodeOf = new Map<string, Record<ParentRole, string | null>>();
  for (const d of dogs.values()) {
    nodeOf.set(d.dogId, { sire: identity.sire.add(refOf(d, 'sire')), dam: identity.dam.add(refOf(d, 'dam')) });
  }
  const confirmedNode = new Map<string, string | null>();
  for (const c of confirmed) {
    const rawReg = tidy(c.parentRegistrationNumber) || null;
    confirmedNode.set(
      c.id,
      identity[c.parentRole].add({ name: tidy(c.parentName), reg: normaliseRegistrationNumber(rawReg), rawReg }),
    );
  }

  const candidates: ProgenyCandidate[] = [];
  for (const role of PARENT_ROLES) {
    const other: ParentRole = role === 'sire' ? 'dam' : 'sire';
    const ids = identity[role];
    const otherIds = identity[other];

    // Offspring and references per cluster.
    const clusters = new Map<string, { dogs: ProgenyEntryInput[]; names: string[]; regs: string[]; confirmed: ConfirmedProgenyGroupInput[] }>();
    const clusterFor = (root: string) => {
      let c = clusters.get(root);
      if (!c) {
        c = { dogs: [], names: [], regs: [], confirmed: [] };
        clusters.set(root, c);
      }
      return c;
    };
    for (const d of dogs.values()) {
      const node = nodeOf.get(d.dogId)![role];
      if (!node) continue;
      const c = clusterFor(ids.cluster(node));
      const ref = refOf(d, role);
      c.dogs.push(d);
      if (ref.name) c.names.push(ref.name);
      if (ref.rawReg) c.regs.push(ref.rawReg);
    }
    for (const g of confirmed) {
      if (g.parentRole !== role) continue;
      const node = confirmedNode.get(g.id);
      if (!node) continue;
      const c = clusterFor(ids.cluster(node));
      c.confirmed.push(g);
    }

    for (const c of clusters.values()) {
      const rule = PROGENY_GROUP_RULE[role];
      const otherOf = (d: ProgenyEntryInput) => {
        const n = nodeOf.get(d.dogId)![other];
        return n ? otherIds.cluster(n) : null;
      };
      const consented = c.dogs.filter((d) => d.consent);
      const distinct = (list: ProgenyEntryInput[]) => new Set(list.map(otherOf).filter((x): x is string => x !== null)).size;
      const consentedOtherParents = distinct(consented);
      const totalOtherParents = distinct(c.dogs);
      const meets = (count: number, others: number) => count >= rule.offspring && others >= rule.otherParents;
      const status: ProgenyCandidateStatus = meets(consented.length, consentedOtherParents)
        ? 'ready'
        : meets(c.dogs.length, totalOtherParents)
          ? 'potential'
          : 'short';
      if (status === 'short' && c.confirmed.length === 0) continue;

      // A confirmed group with no entered offspring keeps its stored name.
      const rawReg = mostCommon(c.regs) ?? (tidy(c.confirmed[0]?.parentRegistrationNumber) || null);
      // Only a number typed for this parent: show the number.
      const parentName = mostCommon(c.names) ?? (tidy(c.confirmed[0]?.parentName) || rawReg || '');
      const regKey = normaliseRegistrationNumber(rawReg);
      const key = `${role}:${regKey ? `reg:${regKey}` : `name:${nameMatchKey(parentName)}`}`;

      // The parent itself, if entered: a dog of the right sex whose own
      // registration number or name is this parent's. Never guessed between two.
      const regs = new Set(c.regs.map(normaliseRegistrationNumber).concat(regKey ? [regKey] : []).filter(Boolean));
      const nameKeys = new Set(c.names.concat(parentName ? [parentName] : []).map(nameMatchKey).filter(Boolean));
      const wantSex = role === 'sire' ? 'dog' : 'bitch';
      const sexOk = (d: ProgenyEntryInput) => !d.sex || d.sex === wantSex;
      const byReg = [...dogs.values()].filter((d) => sexOk(d) && regs.has(normaliseRegistrationNumber(d.registrationNumber)));
      const byName = [...dogs.values()].filter((d) => sexOk(d) && nameKeys.has(nameMatchKey(d.registeredName)));
      const hit = byReg.length === 1 ? byReg[0]! : byReg.length === 0 && byName.length === 1 ? byName[0]! : null;

      const offspring: ProgenyOffspring[] = c.dogs
        .map((d) => ({
          entryId: d.entryId,
          dogId: d.dogId,
          catalogueNumber: d.catalogueNumber,
          registeredName: d.registeredName,
          consented: d.consent,
          ownerName: d.ownerName,
          otherParentName: tidy(other === 'sire' ? d.sireName : d.damName) || null,
        }))
        .sort(
          (a, b) =>
            Number(b.consented) - Number(a.consented) ||
            numberRank(a.catalogueNumber) - numberRank(b.catalogueNumber) ||
            a.registeredName.localeCompare(b.registeredName, 'en-GB'),
        );

      candidates.push({
        key,
        role,
        parentName,
        parentRegistrationNumber: rawReg,
        status,
        confirmedIds: c.confirmed.map((g) => g.id),
        offspring,
        consentedCount: consented.length,
        totalCount: c.dogs.length,
        consentedOtherParents,
        totalOtherParents,
        rule,
        parentEntered: hit
          ? {
              entryId: hit.entryId,
              registeredName: hit.registeredName,
              catalogueNumber: hit.catalogueNumber,
              ownerName: hit.ownerName,
              ownerEmail: hit.ownerEmail,
            }
          : null,
      });
    }
  }

  const statusRank: Record<ProgenyCandidateStatus, number> = { ready: 0, potential: 1, short: 2 };
  return candidates.sort(
    (a, b) =>
      Number(b.confirmedIds.length > 0) - Number(a.confirmedIds.length > 0) ||
      statusRank[a.status] - statusRank[b.status] ||
      (a.role === b.role ? 0 : a.role === 'sire' ? -1 : 1) ||
      a.parentName.localeCompare(b.parentName, 'en-GB', { sensitivity: 'base' }),
  );
}

/**
 * The three lists a secretary works from - the ONE definition of "waiting for
 * her to confirm it", shared by the Kennel & Progeny Groups page, the number
 * in the show menu and the reminders, so they always agree.
 */
export function progenyGroupLists<T extends Pick<ProgenyCandidate, 'confirmedIds' | 'status'>>(
  groups: readonly T[],
): { confirmed: T[]; ready: T[]; potential: T[] } {
  const waiting = groups.filter((g) => g.confirmedIds.length === 0);
  return {
    confirmed: groups.filter((g) => g.confirmedIds.length > 0),
    ready: waiting.filter((g) => g.status === 'ready'),
    potential: waiting.filter((g) => g.status === 'potential'),
  };
}

/** The confirmed groups as the catalogue prints them: sire groups first, by
 *  parent name; each with its TICKED offspring only, by catalogue number.
 *  A confirmed group with no ticked offspring left prints nothing. */
export function progenyGroupsForCatalogue(candidates: readonly ProgenyCandidate[]): Array<{
  role: ParentRole;
  parentName: string;
  offspring: Array<{ catalogueNumber: string | null; registeredName: string }>;
}> {
  return candidates
    .filter((c) => c.confirmedIds.length > 0)
    .map((c) => ({
      role: c.role,
      parentName: c.parentName,
      offspring: c.offspring
        .filter((o) => o.consented)
        .sort((a, b) => numberRank(a.catalogueNumber) - numberRank(b.catalogueNumber) || a.registeredName.localeCompare(b.registeredName, 'en-GB'))
        .map((o) => ({ catalogueNumber: o.catalogueNumber, registeredName: o.registeredName })),
    }))
    .filter((g) => g.offspring.length > 0)
    .sort(
      (a, b) =>
        (a.role === b.role ? 0 : a.role === 'sire' ? -1 : 1) ||
        a.parentName.localeCompare(b.parentName, 'en-GB', { sensitivity: 'base' }),
    );
}
