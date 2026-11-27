/**
 * ONE owner for what a secretary's manual entry costs — used by
 * secretary.createManualEntry (what Remi records) and
 * secretary.previewManualEntryFee (what the "Add entry" dialog shows), so the
 * two can never disagree. Before 28 Sept 2026 the dialog showed the plain sum
 * of each class's own fee while the entry was priced through the fee engine
 * (subsequent-class rate, the regional scale, the multi-dog package and the
 * exhibitor's earlier dogs) — a secretary saw one figure and Remi recorded
 * another.
 *
 * `exhibitorId` null = price for someone with nothing entered at the show yet
 * (the dialog before an email is typed).
 */
import type { db as Database } from '@/server/db';
import type { shows } from '@/server/db/schema';
import { computeOrderFees, buildFeeContext, classPricingInputs, LATE_ENTRY_EXEMPT } from '@/lib/fee-calc';
import { computeRegionalOrderFees, regionalClassFlatFee } from '@/lib/regional-fee-calc';
import { feeBandShow } from './show-cc-breeds';
import { countPriorRegionalPayingDogs } from './regional-pricing';
import { priorPackageStanding } from './package-pricing';
import { NO_MEMBERSHIP, type ResolvedMembership } from './entry-membership';

export type ManualEntryClass = {
  entryFee: number;
  /** For the first-entry fee band (CC breed / other breed / stakes-AV). */
  breedId: string | null;
  classDefinition?: { type: string | null; name: string | null } | null;
};

export async function priceManualEntry(
  database: typeof Database,
  params: {
    show: typeof shows.$inferSelect;
    exhibitorId: string | null;
    /** The dog's classes, in the order they will be stored. */
    selectedClasses: ManualEntryClass[];
    isNfc: boolean;
    /** The member choice on the Add Entry dialog — resolveEntryMembership,
     *  the same owner online checkout uses. */
    membership?: ResolvedMembership;
  },
): Promise<{ classFee: number; perClassFees: number[] | null }> {
  const { show, exhibitorId, selectedClasses } = params;
  const membership = params.membership ?? NO_MEMBERSHIP;
  // Price through the SAME fee engine the online checkout uses, so a
  // postal/cash entry costs exactly what the identical dog + classes would
  // cost online: first-class fee + subsequent-class fee per extra class.
  // Summing each class's entryFee (every class carries the first-class
  // rate) previously charged the first-class fee for EVERY class, so a
  // 3-class entry was billed 3× the first fee instead of first + 2×
  // subsequent — overcharging the exhibitor and inflating club revenue
  // reports (bug hunt #2). Legacy shows with no show-level fee keep the
  // per-class fallback, matching orders.checkout.
  // ONE owner for the fee context: buildFeeContext (lib/fee-calc).
  const feeCtx = buildFeeContext({
    show,
    discountGroup: membership.discountGroup,
    // The exhibitor's dogs already at this show count toward the multi-dog
    // package, same as checkout (Mandy 2026-09-28). ONE owner:
    // priorPackageStanding.
    prior: exhibitorId
      ? await priorPackageStanding(database, { showId: show.id, exhibitorId, show })
      : null,
    // A manual entry is a POSTAL (or cash / direct-to-club) entry, and postal
    // entries never pay the late online entry surcharge — both real schedules
    // charge it on entries made ONLINE only (National Terrier, UK Toydog).
    // Exempt by name, not by omission; no "charge it anyway" tick box yet
    // (Mandy, 27 Nov 2026).
    lateEntry: LATE_ENTRY_EXEMPT.postalManualEntry,
  });
  // Regional (SV/WUSV) shows price on the tiered per-dog scale, NOT the RKC
  // first/subsequent-class fees — and until 2026-09-16 this path used the RKC
  // engine regardless, so a manually-keyed regional dog was charged full
  // price with no multi-dog scale at all (found on the NE Regional: four
  // dogs keyed in one at a time, £20 each, when the scale says £20/£20/£16/£0).
  //
  // Membership: the Add Entry dialog's member choice, priced exactly as the
  // same choice online (Mandy, 30 Sept 2026: "yes add member now" — reversing
  // her 16 Sept decision after Ann Robinson's North Eastern entry was keyed at
  // the non-member rate).
  const regionalCfg =
    show.showRuleset === 'wusv' ? show.regionalFeeConfig : null;
  // A manual entry is always one dog in one class — there is no junior-handler
  // or NFC variant on this path (regionals take no NFC entries at all).
  const regionalFeeResult = regionalCfg
    ? computeRegionalOrderFees(
        [
          {
            key: 'manual',
            kind: 'standard' as const,
            flatFeePence: regionalClassFlatFee(
              {
                className: selectedClasses[0]?.classDefinition?.name,
                classType: selectedClasses[0]?.classDefinition?.type,
                entryFee: selectedClasses[0]?.entryFee ?? null,
              },
              regionalCfg.tiers,
            ),
          },
        ],
        {
          tiers: membership.regionalTiers ?? regionalCfg.tiers,
          isMember: membership.regionalIsMember,
          firstTimeExhibitor: false,
          firstTimeFeePence: regionalCfg.firstTimeFeePence ?? 0,
          juniorHandlerFeePence: show.juniorHandlerFee ?? 0,
          // Same rule as checkout: the dogs this exhibitor already has at
          // this show set the starting position on the scale.
          priorPayingDogCount: exhibitorId
            ? await countPriorRegionalPayingDogs(database, { showId: show.id, exhibitorId })
            : 0,
        },
      )
    : null;

  const feeResult =
    regionalFeeResult != null || show.firstEntryFee == null
      ? null
      : computeOrderFees(
          [{
            key: 'manual',
            kind: params.isNfc ? 'nfc' : 'standard',
            classCount: selectedClasses.length,
            // Special Award Classes charge their own fee, every other class
            // its first-entry band — the same as checkout. ONE owner:
            // classPricingInputs. Aligned to selectedClasses order
            // (perClassFees[i] matches it).
            classPricing: classPricingInputs(selectedClasses, await feeBandShow(database, show)),
          }],
          feeCtx,
        );
  const perClassFees =
    regionalFeeResult?.perEntry[0]?.perClassFees ?? feeResult?.perEntry[0]?.perClassFees ?? null;
  const classFee = regionalFeeResult
    ? regionalFeeResult.entriesTotal
    : feeResult
      ? feeResult.total
      : selectedClasses.reduce((sum, sc) => sum + sc.entryFee, 0);
  return { classFee, perClassFees };
}
