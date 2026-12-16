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

// ── The tickbox ─────────────────────────────────────────────────────────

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
