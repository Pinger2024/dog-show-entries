'use client';

import { canonicalUrl } from '@/lib/app-url';
import { useState, useMemo, useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Dog,
  CheckCircle2,
  ChevronRight,
  ChevronLeft,
  Check,
  CreditCard,
  Info,
  Link as LinkIcon,
  Loader2,
  Minus,
  PawPrint,
  ListChecks,
  ClipboardCheck,
  PartyPopper,
  Share2,
  ShoppingCart,
  Plus,
  Pencil,
  Trash2,
  Users,
  CalendarDays,
  CalendarPlus,
  Mail,
  MapPin,
  Ticket,
  Star,
  Lock,
} from 'lucide-react';
import { differenceInMonths, format, parseISO } from 'date-fns';
import { toast } from 'sonner';
import { isWithinAgeRange, getAgeEligibilityDetail, handlerAgeYearsOnDate, formatCurrency, isAgeRestrictedClass, isOldEnoughForNfc, NFC_MIN_AGE_WEEKS } from '@/lib/date-utils';
import { entryDeclaration } from '@/lib/rkc-entry-declaration';
import { svAgeClassAllowed, hasWorkingTitle } from '@/lib/sv-entry-readiness';
import { entryRequirements } from '@/lib/entry-requirements';
import { displayShowTypeLabel } from '@/lib/show-types';
import { svCoatDisplayName } from '@/lib/class-labels';
import { trpc } from '@/lib/trpc/client';
import { formatDogName } from '@/lib/utils';
import { readReferralSource } from '@/lib/referral-source';
import { classPickerFeeHint, discountGroupFeeHint, LATE_ENTRY_CHARGE_LABEL, lateEntryChargeLine, lateEntrySurchargeSentence } from '@/lib/fee-wording';
import { computeOrderFees, buildFeeContext, classPricingInputs, calculatePlatformFee, amountChargedPence, entriesSubtotalPence, onlineCheckoutLateEntry, showLateEntrySurcharge, type DogEntryInput, type FeeBandShow } from '@/lib/fee-calc';
import {
  computeRegionalOrderFees,
  regionalClassFlatFee,
  resolveClassFlatFee,
  type RegionalDogEntryInput,
  type RegionalFeeContext,
  type RegionalFeeTier,
  regionalMembershipOptions,
} from '@/lib/regional-fee-calc';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { RegistrationFlagsField } from '@/components/shows/registration-flags-field';
import { atcAppliesToShow } from '@/lib/registration-flags';
import { ProgenyConsentCheckbox } from '@/components/progeny-groups/progeny-consent-checkbox';
import { progenyGroupConsentAsked } from '@/lib/progeny-groups';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { StripeProvider, stripePromise } from '@/components/providers/stripe-provider';
import { PaymentForm } from './payment-form';
import { CatalogueNote } from './catalogue-note';
import { cn } from '@/lib/utils';
import { isGsdOnlyClass, isGsdBreed } from '@/lib/class-templates';
import { catalogueNoteFor, includesParkingPass } from '@/lib/sundry-kind';
import { entryWindowOpen, showHref } from '@/lib/show-status';
import {
  useEntryCart,
  getPaymentKey,
  restoreActionForStatus,
  classCardFeePence,
  computeClassSelectionTotal,
  validateDiscountGroupId,
  isCompleteEntry,
  isExtrasOnlyCart,
  buyerDetailsValid,
  signedOutNeedsSignIn,
  entryTypeOptionCount,
  checkoutExtras,
  type WizardStep,
} from './use-entry-cart';
import { GroupExtrasPanel } from '@/components/group-bookings/group-extras-panel';
import { GroupBookingSummary } from '@/components/group-bookings/group-booking-form';
import { isGroupKind } from '@/lib/sundry-kind';
import { signInHref } from '@/lib/sign-in';
import { ExtrasOnlyConfirmation } from './extras-only-confirmation';
import { SecLabel, Chip, Eyebrow, SEButton, SECard, SEDarkPanel } from '@/components/show-experience/kit';
import { SE_H } from '@/components/show-experience/tokens';
import { Confetti } from '@/components/show-experience/confetti';

/** Read a club discount/membership label after "I am a …" — singularises a
 *  plural label ("Members" → "Member") so the sentence reads right, while
 *  leaving an already-singular label ("BRG member") untouched. Club labels are
 *  plain role nouns, so stripping a plural "s" (but not "ss") is enough
 *  (Mandy 2026-07-12: "a wee rogue S in members"). */
function asRole(label: string): string {
  const t = label.trim();
  return /[^s]s$/i.test(t) ? t.slice(0, -1) : t;
}

/* ─── Local keyframes ────────────────────────────────
 * Two one-off animations that don't belong in the shared kit (kit.tsx is
 * owned by a parallel workstream): the running-total "scale pop" when the
 * amount changes, and the confirmation check-disc "spring in". Both are
 * scoped with an `se-` prefix and respect prefers-reduced-motion themselves. */
function LocalKeyframes() {
  return (
    <style>{`
      @media (prefers-reduced-motion: no-preference) {
        @keyframes se-total-pop {
          0% { transform: scale(1); }
          50% { transform: scale(1.06); }
          100% { transform: scale(1); }
        }
        .se-total-pop { animation: se-total-pop 180ms ease-out; }

        @keyframes se-disc-spring-in {
          from { opacity: 0; transform: scale(0.6); }
          to { opacity: 1; transform: scale(1); }
        }
        .se-disc-spring-in { animation: se-disc-spring-in 260ms cubic-bezier(0.34, 1.56, 0.64, 1) both; }
      }
      @media (prefers-reduced-motion: reduce) {
        @keyframes se-disc-fade-in {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        .se-disc-spring-in { animation: se-disc-fade-in 260ms ease-out both; }
      }
    `}</style>
  );
}

const STEPS: { key: WizardStep; label: string; icon: React.ElementType }[] = [
  { key: 'entry_type', label: 'Type', icon: PawPrint },
  { key: 'select_dog', label: 'Dog', icon: Dog },
  { key: 'select_classes', label: 'Classes', icon: ListChecks },
  { key: 'cart_review', label: 'Review', icon: ShoppingCart },
  { key: 'payment', label: 'Payment', icon: CreditCard },
  { key: 'confirmation', label: 'Confirmed', icon: PartyPopper },
];

const EMPTY_GROUPED_CLASSES = {
  age: [] as never[],
  achievement: [] as never[],
  special: [] as never[],
  junior_handler: [] as never[],
  sv_age: [] as never[],
};

// Step heading — deliberately WITHOUT font-serif. `.show-exp` sets the page
// font to Hanken Grotesk, but `font-serif` resolves to `var(--font-inter)`
// globally (see globals.css), so using it here would silently opt each
// heading back out of Hanken and render Inter instead.
function StepHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-balance text-[22px] font-bold text-se-ink sm:text-[26px]">{children}</h2>
  );
}

// Shared "checked" state styling for the green-tick checkboxes used across
// the cart/sundry/declaration steps — each call site still supplies its own
// base size/rounding classes. The `[&_svg]:animate-in` tick (POLISH #7,
// 140ms scale-in) works for free here: Radix's Checkbox.Indicator only
// mounts the tick svg into the DOM once checked, so a plain entrance
// animation on it fires exactly on every check, no `data-state` gating
// needed. `duration-[140ms]` composes with tw-animate-css's `animate-in`
// the same way the shadcn dialog/dropdown already do in this codebase.
const SE_CHECKED_CHECKBOX_CLASS =
  'data-[state=checked]:border-se-green data-[state=checked]:bg-se-green data-[state=checked]:text-white [&_svg]:animate-in [&_svg]:zoom-in-50 [&_svg]:duration-[140ms] motion-reduce:[&_svg]:animate-none';

// Everything the payment screen needs to render itself again after a reload
// (mobile Safari evicting a backgrounded tab mid-3DS). Persisted to localStorage
// under getPaymentKey when we enter the payment step; reusing the same
// PaymentIntent on restore means a card can never be charged twice.
interface PaymentSnapshot {
  clientSecret: string;
  orderId: string | null;
  paymentAmount: number;
  subtotalAmount: number;
  platformFeePence: number;
  /** The late-entry surcharge inside subtotalAmount (server-priced). */
  lateEntrySurchargePence?: number;
}

function loadPaymentSnapshot(showId: string): PaymentSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(getPaymentKey(showId));
    return raw ? (JSON.parse(raw) as PaymentSnapshot) : null;
  } catch {
    return null;
  }
}

export default function EnterShowPage() {
  const params = useParams();
  const idOrSlug = params.id as string;

  const cart = useEntryCart(idOrSlug);
  // Buying extras with no dog (Mandy, 15 Oct 2026): DERIVED from the cart, not
  // a flag — on review / payment / confirmation, a cart with no complete entry
  // is an extras-only order. ONE owner: isExtrasOnlyCart (use-entry-cart.ts).
  const isExtrasOnly = isExtrasOnlyCart(cart.entries, cart.step);
  const { data: session, status: sessionStatus } = useSession();
  // Three states, never two: while the session is still loading we are NOT
  // signed out - a signed-in person on a slow load must never be sent down the
  // guest path (extras without a dog, slice 2).
  const signedIn = sessionStatus === 'authenticated';
  const signedOut = sessionStatus === 'unauthenticated';
  const sessionLoading = sessionStatus === 'loading';
  const router = useRouter();
  // Where "sign in" sends them, and back to this page afterwards.
  const loginHref = signInHref(`/shows/${idOrSlug}/enter`);
  // Rehydrate the payment screen after a payment-step reload. loadSavedState
  // keeps step:'payment' when this snapshot exists, so seeding these from it
  // means the card form, amount and fee breakdown all come back intact and the
  // exhibitor carries straight on with the same PaymentIntent.
  const [initialPayment] = useState(() => loadPaymentSnapshot(idOrSlug));
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
  const [isNfc, setIsNfc] = useState(false);
  const [healthDeclared, setHealthDeclared] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [withholdFromPublication, setWithholdFromPublication] = useState(false);
  const [clientSecret, setClientSecret] = useState<string | null>(initialPayment?.clientSecret ?? null);
  const [orderId, setOrderId] = useState<string | null>(initialPayment?.orderId ?? null);
  const [paymentAmount, setPaymentAmount] = useState(initialPayment?.paymentAmount ?? 0);
  // Subtotal and handling-fee breakdown — the club gets subtotalAmount,
  // Remi gets platformFeePence, exhibitor pays the sum (paymentAmount).
  const [subtotalAmount, setSubtotalAmount] = useState(initialPayment?.subtotalAmount ?? 0);
  const [platformFeePence, setPlatformFeePence] = useState(initialPayment?.platformFeePence ?? 0);
  const [paidLateSurchargePence, setPaidLateSurchargePence] = useState(initialPayment?.lateEntrySurchargePence ?? 0);
  const [shareCopied, setShareCopied] = useState(false);
  // Discount group declaration (e.g. "I am a Member") at checkout — the
  // group id, or null for the standard rate. Sent to the server with the
  // order so the fee-calc service can apply the group's first-class rate
  // and (if set) member-specific multi-dog package price.
  //
  // Lives on the CART (cart.discountGroupId / cart.setDiscountGroup), NOT
  // page useState — it used to be page state and reset to null on every
  // remount, so a reload, a Safari tab eviction, or the Add/Edit-dog detour
  // (`/dogs/new?returnTo=…` unmounts this page) silently un-ticked a
  // declared member while the rest of the cart survived in localStorage.
  // Paula Ingham paid £18 instead of £16 at the North Eastern GSD Club champ
  // show (28 Aug) this way.
  // Regional (SV/WUSV) checkout declarations — self-declared, on trust. Kept as
  // transient page state (not persisted with the cart) so a reload just resets
  // them to the standard rate rather than risking a stale membership sticking to
  // a different exhibitor.
  const [regionalMembership, setRegionalMembership] = useState<string | null>(null);
  const [regionalMembershipNumber, setRegionalMembershipNumber] = useState('');
  const [regionalFirstTime, setRegionalFirstTime] = useState(false);
  const [donationPounds, setDonationPounds] = useState('');
  const [donationAffix, setDonationAffix] = useState('');

  // JH form state
  const [jhName, setJhName] = useState('');
  const [jhDob, setJhDob] = useState('');
  const [jhKcNumber, setJhKcNumber] = useState('');

  // Restore JH form state when navigating back to the JH step
  useEffect(() => {
    if (cart.step === 'junior_handler' && cart.activeEntry) {
      if (cart.activeEntry.handlerName && !jhName) setJhName(cart.activeEntry.handlerName);
      if (cart.activeEntry.handlerDob && !jhDob) setJhDob(cart.activeEntry.handlerDob);
      if (cart.activeEntry.handlerKcNumber && !jhKcNumber) setJhKcNumber(cart.activeEntry.handlerKcNumber);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart.step]);

  // Start first entry automatically
  useEffect(() => {
    if (cart.entries.length === 0 && cart.step === 'entry_type') {
      cart.startNewEntry();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Safety net (Mandy 2026-06-26): if we ever land on a per-entry step with no
  // active entry — a stale/cleared activeEntryId after navigation, a removed
  // entry, or a dev hot-reload mid-flow — recover to the type chooser with a
  // fresh entry. Without this the page renders the wrong branch ("Choose
  // classes for the handler") with EVERY class, because no selected dog means
  // no sex/coat filter.
  useEffect(() => {
    const needsActiveEntry =
      cart.step === 'select_dog' ||
      cart.step === 'select_classes' ||
      cart.step === 'junior_handler';
    if (needsActiveEntry && !cart.activeEntry) {
      cart.startNewEntry();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart.step, cart.activeEntry]);

  // After a Stripe redirect (3-D Secure / bank auth) the return URL carries
  // payment_intent / redirect_status params. loadSavedState has already used
  // them to restore the cart at the confirmation (or review) step; strip them
  // from the URL now so a refresh doesn't re-run the redirect handling against
  // an already-cleared cart and bounce the user (Mandy 2026-06-17).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('payment_intent_client_secret') || params.has('redirect_status')) {
      for (const k of ['payment_intent', 'payment_intent_client_secret', 'redirect_status', 'source_type']) {
        params.delete(k);
      }
      const qs = params.toString();
      window.history.replaceState({}, '', window.location.pathname + (qs ? `?${qs}` : ''));
    }
  }, []);

  // Recover from a payment-step reload. If mobile Safari evicted the tab during
  // a 3-D Secure challenge, loadSavedState has already restored us — to the
  // payment screen (snapshot present) or cart review — instead of bouncing to
  // "add a dog". But the payment may actually have gone through in that lost
  // moment, so ask Stripe for the authoritative status of the saved
  // PaymentIntent: if it already succeeded (or is processing), jump straight to
  // confirmation. Otherwise leave them where they are to carry on / retry.
  useEffect(() => {
    // A cart of extras with no dog has no entries but IS a real payment.
    if (cart.entries.length === 0 && cart.extrasCount === 0) return;
    const snap = loadPaymentSnapshot(idOrSlug);
    if (!snap) return;
    let cancelled = false;
    stripePromise
      .then(async (stripe) => {
        if (!stripe || cancelled) return;
        const { paymentIntent } = await stripe.retrievePaymentIntent(snap.clientSecret);
        if (cancelled) return;
        // restoreActionForStatus encodes the succeeded/processing → confirmation,
        // canceled/dead → drop the stale snapshot & fall back to review, and
        // still-payable → stay decision (see use-entry-cart.ts; regression-
        // tested for the canceled-PI crash loop, April/BAGSD 2026-06-17).
        const action = restoreActionForStatus(paymentIntent?.status);
        if (action === 'confirmation') {
          try { localStorage.removeItem(getPaymentKey(idOrSlug)); } catch { /* private mode */ }
          cart.checkoutSuccess();
        } else if (action === 'review') {
          try { localStorage.removeItem(getPaymentKey(idOrSlug)); } catch { /* private mode */ }
          cart.setStep('cart_review');
        }
        // action === 'stay' → leave them on the restored payment screen.
      })
      .catch(() => { /* offline / Stripe unavailable — leave them as restored */ });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clear the persisted payment snapshot whenever we reach confirmation, by any
  // path (normal success, Stripe redirect return, or the recovery effect above).
  useEffect(() => {
    if (cart.step === 'confirmation') {
      try { localStorage.removeItem(getPaymentKey(idOrSlug)); } catch { /* private mode */ }
    }
  }, [cart.step, idOrSlug]);

  // Fetch data
  const utils = trpc.useUtils();
  const { data: show, isLoading: showLoading } = trpc.shows.getById.useQuery(
    { id: idOrSlug }
  );
  // Resolved UUID for tRPC calls that require it
  const showId = show?.id ?? '';
  // The show as the first-entry fee bands need it — the same CC breed list
  // checkout loads (ccBreedIdsAtShow, via shows.getById).
  const bandShow: FeeBandShow = {
    showScope: show?.showScope ?? null,
    showType: show?.showType ?? null,
    showRuleset: show?.showRuleset ?? null,
    ccBreedIds: show?.ccBreedIds ?? [],
  };

  const { data: dogs, isLoading: dogsLoading } = trpc.dogs.list.useQuery(undefined, { enabled: signedIn });

  // Refetch dogs list when user returns to this tab (e.g. after adding a new dog in another tab)
  useEffect(() => {
    if (!signedIn) return;
    function handleFocus() { utils.dogs.list.invalidate(); }
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [utils, signedIn]);

  // For single-breed shows, determine the allowed breed(s) from show classes or judge assignments
  const showBreedIds = useMemo(() => {
    if (!show || show.showScope !== 'single_breed') return null;
    const ids = new Set<string>();
    // Collect breed IDs from show classes
    for (const sc of show.showClasses ?? []) {
      if (sc.breed?.id) ids.add(sc.breed.id);
    }
    // Also collect from judge assignments (some single-breed shows set breed there)
    for (const ja of show.judgeAssignments ?? []) {
      if (ja.breed?.id) ids.add(ja.breed.id);
    }
    return ids.size > 0 ? ids : null;
  }, [show]);

  // Filter dogs to only those eligible for this show's breed (single-breed shows)
  const eligibleDogs = useMemo(() => {
    if (!dogs) return undefined;
    if (!showBreedIds) return dogs; // group/general shows: all dogs eligible
    return dogs.filter((d) => showBreedIds.has(d.breedId));
  }, [dogs, showBreedIds]);

  const selectedDog = dogs?.find((d) => d.id === cart.activeEntry?.dogId);

  // SV health profile — fetched only when we're on an SV show with a dog
  // selected, so we can client-side gate Yearling/Adult/Working entries
  // before the user gets all the way to checkout (Amanda 2026-05-21).
  const { data: selectedDogSvProfile } = trpc.dogs.getSvProfile.useQuery(
    { dogId: cart.activeEntry?.dogId ?? '' },
    { enabled: signedIn && !!cart.activeEntry?.dogId && show?.showRuleset === 'wusv' },
  );
  const selectedDogSex = selectedDog?.sex as 'dog' | 'bitch' | undefined;

  const breedIdForClasses =
    cart.activeEntry?.entryType === 'standard' ? selectedDog?.breedId : undefined;

  const { data: showClasses, isLoading: classesLoading } =
    trpc.shows.getClasses.useQuery(
      { showId, breedId: breedIdForClasses },
      { enabled: !!showId && cart.step === 'select_classes' }
    );

  // Check if show has JH classes (to conditionally show "Add Junior Handler" button)
  const { data: allShowClasses } = trpc.shows.getClasses.useQuery(
    { showId },
    { enabled: !!showId && (cart.step === 'entry_type' || cart.step === 'cart_review') }
  );
  const hasJhClasses = allShowClasses?.some(
    (sc) => sc.classDefinition.type === 'junior_handler'
  ) ?? false;

  // The show's extras — fetched from step 1 now, because whether the "Just
  // extras, no dog" card exists depends on whether the show sells any.
  const { data: sundryItemsData, isLoading: sundryItemsLoading } = trpc.shows.getSundryItems.useQuery(
    { showId },
    { enabled: !!showId && (cart.step === 'entry_type' || cart.step === 'select_classes' || cart.step === 'cart_review') }
  );
  // Extras can be bought on their own while entries are open (the same
  // entryWindowOpen the server checks, so nobody reaches "Show is not
  // accepting entries" at the end) and the show sells at least one.
  const extrasAvailable =
    !!show && entryWindowOpen(show) && (sundryItemsData?.length ?? 0) > 0;

  // Auto-skip entry type step only when there is exactly ONE option (standard
  // dog). With junior handling or extras on offer, the exhibitor chooses.
  useEffect(() => {
    if (
      signedIn &&
      cart.step === 'entry_type' &&
      allShowClasses &&
      !sundryItemsLoading &&
      entryTypeOptionCount({ hasJhClasses, extrasAvailable }) === 1
    ) {
      cart.setEntryType('standard');
    }
  }, [signedIn, cart.step, allShowClasses, hasJhClasses, extrasAvailable, sundryItemsLoading]); // eslint-disable-line react-hooks/exhaustive-deps

  // Signed out: the only thing they can do here is buy extras. Anything that
  // needs a dog (a dog step, a dog in the restored cart) or a show with no
  // extras on sale goes to sign in - exactly what the page did for everyone
  // before slice 2. Never runs while the session is loading.
  const signedOutNeedsLogin = signedOutNeedsSignIn({
    signedOut,
    step: cart.step,
    entries: cart.entries,
    showLoaded: !!show,
    extrasLoaded: sundryItemsData !== undefined,
    extrasAvailable,
  });
  useEffect(() => {
    if (signedOutNeedsLogin) router.replace(loginHref);
  }, [signedOutNeedsLogin, loginHref, router]);

  const addDogsButtons = (
    <div className="flex flex-col gap-2 sm:flex-row">
      <SEButton variant="ghost" size="sm" className="flex-1" onClick={handleAddAnother}>
        <Plus className="size-4" />
        Add Another Dog
      </SEButton>
      {hasJhClasses && (
        <SEButton variant="ghost" size="sm" className="flex-1" onClick={handleAddJuniorHandler}>
          <Users className="size-4" />
          Add Junior Handler
        </SEButton>
      )}
    </div>
  );

  // Pre-fetch sundry items from select_classes onwards so they're ready at cart_review
  // Dogs already entered at this show set where the regional scale starts, so
  // the quoted price matches what checkout charges (Mandy 2026-09-16).
  const { data: regionalPriorDogCount } = trpc.entries.regionalPriorDogCount.useQuery(
    { showId: showId as string },
    { enabled: signedIn && !!showId && show?.showRuleset === 'wusv' },
  );
  // Same for an RKC multi-dog package: dogs already entered in earlier paid
  // baskets count toward it, and what they cost comes off it (Mandy 2026-09-28).
  const { data: packagePriorStanding } = trpc.entries.packagePriorStanding.useQuery(
    { showId: showId as string },
    { enabled: signedIn && !!showId && show?.showRuleset !== 'wusv' && show?.multiDogThreshold != null },
  );

  // Late online entry surcharge: which of the basket's dogs are already at the
  // show (they never pay it twice) — the same owner checkout asks
  // (dogsAlreadyEnteredAtShow), so the price shown is the price charged.
  const showChargesLateEntry = show != null && showLateEntrySurcharge(show) != null;
  const basketDogIds = [...new Set(cart.entries.map((e) => e.dogId).filter((id): id is string => !!id))].sort();
  const { data: lateEntryStanding } = trpc.entries.lateEntryStanding.useQuery(
    { showId: showId as string, dogIds: basketDogIds },
    { enabled: signedIn && !!showId && showChargesLateEntry && basketDogIds.length > 0 },
  );

  // Show's discount groups (Members, Pensioners, etc.) — exhibitor declares
  // one at checkout. Empty list = feature disabled for this show.
  const { data: discountGroups } = trpc.shows.getDiscountGroups.useQuery(
    { showId },
    { enabled: !!showId && cart.step === 'cart_review' }
  );

  // Restore-validation: a discount group id restored from localStorage (a
  // reload, a Safari tab eviction, the Add/Edit-dog detour) might no longer
  // be one of the show's CURRENT groups if a secretary deleted it after the
  // exhibitor ticked it — orders.checkout 400s on a stale id, so once the
  // groups have actually loaded, drop anything that isn't among them back to
  // the standard rate rather than resubmit it blind.
  useEffect(() => {
    if (!discountGroups) return;
    const validated = validateDiscountGroupId(cart.discountGroupId, discountGroups);
    if (validated !== cart.discountGroupId) {
      cart.setDiscountGroup(validated);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [discountGroups, cart.discountGroupId]);

  // Regional (SV/WUSV) shows price on a tiered per-dog scale + member column
  // (project_regional_fee_structure). Null on RKC shows / regionals with no fee
  // config yet, which fall back to the standard fee model.
  const regionalCfg =
    show?.showRuleset === 'wusv' ? show.regionalFeeConfig ?? null : null;
  // ONE owner for the options (and the BRG/League default): lib/regional-fee-calc.
  const regionalMemberships = regionalMembershipOptions(regionalCfg);
  // The class-select total shows the FULL price; membership / first-time
  // discounts are chosen on the Review step. Flag it so the exhibitor isn't
  // startled by a higher number here (Amanda 2026-07-18).
  const regionalDiscountsAvailable =
    !!regionalCfg && (regionalMemberships.length > 0 || !!regionalCfg.firstTimeEnabled);
  // No donation box on an extras-only order — the box is part of the hidden
  // dog block, and the server ignores it too.
  const donationPence = regionalCfg?.donationsEnabled && !isExtrasOnly
    ? Math.round((parseFloat(donationPounds) || 0) * 100)
    : 0;
  // A membership that asks for a number must have one before checkout —
  // Mandy 2026-07-05 (still taken on trust, just not left blank).
  const selectedMembership = regionalMembership
    ? regionalMemberships.find((m) => m.label === regionalMembership)
    : undefined;
  const membershipNumberMissing =
    !isExtrasOnly && !!selectedMembership?.requiresNumber && !regionalMembershipNumber.trim();

  // Live fee preview — mirrors server-side computation so the exhibitor sees
  // the right total before paying. The server recomputes authoritatively at
  // checkout, so this is purely informational; mismatch would be caught there.
  const feePreview = useMemo(() => {
    // Regional tiered pricing — per distinct dog, with the member/first-time
    // switches. JH entries don't consume a dog position.
    if (regionalCfg) {
      const completeEntries = cart.entries.filter(
        (e) => e.classIds.length > 0 || e.isNfc,
      );
      if (completeEntries.length === 0) return null;
      const declared = regionalMembership
        ? regionalMemberships.find((m) => m.label === regionalMembership)
        : undefined;
      const ctx: RegionalFeeContext = {
        tiers: declared?.tiers ?? regionalCfg.tiers,
        isMember: !!declared && !declared.tiers,
        firstTimeExhibitor: regionalFirstTime && !!regionalCfg.firstTimeEnabled,
        firstTimeFeePence: regionalCfg.firstTimeFeePence ?? 0,
        juniorHandlerFeePence: show?.juniorHandlerFee ?? 0,
        priorPayingDogCount: regionalPriorDogCount ?? 0,
      };
      // Regional dogs sit in one class; a Baby Puppy class priced away from
      // the scale charges flat, outside the discount (Mandy 2026-07-10).
      const classById = new Map((allShowClasses ?? []).map((sc) => [sc.id, sc]));
      // Keyed by cart entry id so each dog's card can show its own price.
      const rEntries: RegionalDogEntryInput[] = completeEntries.map((e) => ({
        key: e.id,
        kind: e.entryType === 'junior_handler' ? 'junior_handler' : 'standard',
        flatFeePence: resolveClassFlatFee(e.classIds[0], classById, regionalCfg.tiers),
      }));
      const r = computeRegionalOrderFees(rEntries, ctx);
      return {
        total: r.entriesTotal,
        multiDogApplied: false,
        multiDogSavings: 0,
        payingDogCount: r.payingDogCount,
        showPayingDogCount: r.payingDogCount + (regionalPriorDogCount ?? 0),
        perEntry: r.perEntry,
        // Regional shows never charge the late-entry surcharge.
        lateEntrySurchargePence: 0,
        lateEntrySurchargeDogCount: 0,
      };
    }

    if (!show || show.firstEntryFee == null) return null;
    const selectedGroup = discountGroups?.find((g) => g.id === cart.discountGroupId) ?? null;
    // The SAME fee context the server checkout builds — ONE owner,
    // buildFeeContext (lib/fee-calc).
    const feeCtx = buildFeeContext({
      show,
      discountGroup: selectedGroup,
      prior: packagePriorStanding ?? null,
      // An online basket, priced as if checked out now (the browser's clock —
      // checkout re-prices on the server's, which is the one that charges).
      lateEntry: onlineCheckoutLateEntry(show, new Date(), lateEntryStanding?.alreadyEnteredDogIds ?? []),
    });
    const classTypeById = new Map(
      (allShowClasses ?? []).map((sc) => [sc.id, sc]),
    );
    const dogEntries: DogEntryInput[] = cart.entries
      .filter((e) => e.classIds.length > 0 || e.isNfc)
      // Keyed by cart entry id so each dog's card can show its own price.
      .map((e) => ({
        key: e.id,
        kind:
          e.entryType === 'junior_handler'
            ? 'junior_handler'
            : e.isNfc
              ? 'nfc'
              : 'standard',
        classCount: e.classIds.length,
        // Special Award Classes charge their own fee, every other class its
        // first-entry band — the same function checkout prices with, so the
        // preview total matches the charge. ONE owner: classPricingInputs.
        classPricing: classPricingInputs(e.classIds.map((cid) => classTypeById.get(cid)), bandShow),
        dogId: e.entryType === 'standard' ? e.dogId ?? null : null,
      }));
    if (dogEntries.length === 0) return null;
    return computeOrderFees(dogEntries, feeCtx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show, regionalCfg, regionalMembership, regionalFirstTime, regionalPriorDogCount, packagePriorStanding, lateEntryStanding, discountGroups, cart.discountGroupId, cart.entries, allShowClasses]);

  // Each dog's own price for its card on the Review step — straight from the
  // engine's per-entry breakdown above, so a card can't show £18 above a total
  // of £8 (28 Sept 2026). Falls back to the class-picker estimate only while
  // the preview is still loading.
  const reviewFeeByEntryId = new Map((feePreview?.perEntry ?? []).map((p) => [p.key, p.fee]));

  // Checkout preview totals. The club-collected subtotal is entries + add-ons +
  // donation — the exact base the server charges the platform fee on (orders
  // router), so the Grand Total shown here matches the Stripe charge to the
  // penny. Free entries (subtotal 0) carry no fee and stay free.
  // Entries + late-entry surcharge through the ONE sum checkout uses
  // (entriesSubtotalPence), so the two can never be added up differently.
  const previewSubtotal =
    (feePreview ? entriesSubtotalPence(feePreview) : cart.entriesTotal) + cart.sundryTotal + donationPence;
  const previewPlatformFee =
    previewSubtotal === 0 ? 0 : calculatePlatformFee(previewSubtotal);
  const previewGrandTotal = amountChargedPence(previewSubtotal, previewPlatformFee);

  // Sync cart sundry item prices/names with server data (handles secretary price changes)
  useEffect(() => {
    if (!sundryItemsData) return;
    for (const cartItem of cart.sundryItems) {
      const serverItem = sundryItemsData.find((s) => s.id === cartItem.sundryItemId);
      if (!serverItem) continue;
      if (
        serverItem.priceInPence !== cartItem.unitPrice ||
        serverItem.name !== cartItem.name ||
        serverItem.maxPerOrder !== cartItem.maxPerOrder ||
        serverItem.kind !== cartItem.kind
      ) {
        cart.setSundryItem({
          ...cartItem,
          unitPrice: serverItem.priceInPence,
          name: serverItem.name,
          maxPerOrder: serverItem.maxPerOrder,
          kind: serverItem.kind,
        });
      }
    }
    // Same for each Kennel Group in the basket.
    for (const group of cart.groupBookings) {
      const serverItem = sundryItemsData.find((s) => s.id === group.sundryItemId);
      if (!serverItem) continue;
      if (serverItem.priceInPence !== group.unitPrice || serverItem.name !== group.name) {
        cart.updateGroupBooking(group.id, { unitPrice: serverItem.priceInPence, name: serverItem.name });
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sundryItemsData]);

  // What each item in the basket IS. The basket carries the kind (so this
  // still works after a reload or a Stripe 3DS return, when the item list
  // isn't loaded); a basket saved before 15 Oct 2026 falls back to the list.
  const cartSundryKinds = cart.sundryItems.map(
    (s) => s.kind ?? sundryItemsData?.find((d) => d.id === s.sundryItemId)?.kind,
  );

  // Warn user before leaving the page if they have entries in the cart
  useEffect(() => {
    if ((cart.entries.length === 0 && cart.extrasCount === 0) || cart.step === 'confirmation') return;
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [cart.entries.length, cart.extrasCount, cart.step]);

  // Win summary for smart class recommendations — pass showId so suggestions
  // are filtered to classes actually in this show's schedule
  const { data: winSummary } = trpc.dogs.getWinSummary.useQuery(
    { dogId: cart.activeEntry?.dogId ?? '', showId },
    { enabled: signedIn && !!showId && !!cart.activeEntry?.dogId && cart.step === 'select_classes' }
  );

  // Profile completeness check
  const { data: profileCheck, refetch: refetchProfile } =
    trpc.entries.validateExhibitorForEntry.useQuery(undefined, { enabled: signedIn });
  const updateProfileMutation = trpc.users.updateProfile.useMutation({
    onSuccess: () => refetchProfile(),
  });
  const [profileName, setProfileName] = useState('');
  const [profileAddress, setProfileAddress] = useState('');

  const checkoutMutation = trpc.orders.checkout.useMutation();
  // Signed-out extras-only buyers go through guestCheckout (name + email, no
  // dog entries at all). Signed-in users keep `checkout`, unchanged.
  const guestCheckoutMutation = trpc.orders.guestCheckout.useMutation();
  const checkoutError = checkoutMutation.error ?? guestCheckoutMutation.error;
  const checkoutPending = checkoutMutation.isPending || guestCheckoutMutation.isPending;

  // Pre-populate class selection when editing
  useEffect(() => {
    if (cart.editingExisting && cart.activeEntry) {
      setSelectedClassIds(cart.activeEntry.classIds);
      setIsNfc(cart.activeEntry.isNfc);
    }
  }, [cart.editingExisting, cart.activeEntry]);

  // Group classes by type, filtering by the selected dog's sex
  const groupedClasses = useMemo(() => {
    if (!showClasses) return EMPTY_GROUPED_CLASSES;

    // Filter to only show classes matching the dog's sex (or unisex classes)
    const sexFiltered = selectedDogSex
      ? showClasses.filter((sc) => !sc.sex || sc.sex === selectedDogSex)
      : showClasses;

    // WUSV shows: filter by dog's coat type when set (stock vs long_stock)
    const selectedDogCoatType = selectedDog?.coatType as 'stock' | 'long_stock' | null | undefined;
    const coatFiltered = selectedDogCoatType
      ? sexFiltered.filter((sc) => !(sc as { svCoatType?: string | null }).svCoatType || (sc as { svCoatType?: string | null }).svCoatType === selectedDogCoatType)
      : sexFiltered;

    // "Special Long Coat" classes only apply to German Shepherd Dogs
    const isGsd = isGsdBreed(selectedDog?.breed?.name ?? '');

    // AVNSC and other groups' classes are already left out by shows.getClasses.
    const eligible = coatFiltered.filter((sc) => !isGsdOnlyClass(sc.classDefinition.name) || isGsd);

    const byCanonicalOrder = (a: (typeof eligible)[0], b: (typeof eligible)[0]) =>
      (a.classDefinition.sortOrder ?? 0) - (b.classDefinition.sortOrder ?? 0);

    // SV: the Working class (Gebrauchshundklasse) is only for dogs with a
    // working title — an adult without one enters Adult instead (Mandy
    // 2026-06-26). Hide it so the exhibitor can't pick a class they aren't
    // eligible for.
    const dogHasWorkingTitle = hasWorkingTitle(selectedDogSvProfile?.workingTitle);

    return {
      age: eligible.filter((sc) => sc.classDefinition.type === 'age').sort(byCanonicalOrder),
      achievement: eligible.filter((sc) => sc.classDefinition.type === 'achievement').sort(byCanonicalOrder),
      special: eligible.filter((sc) => sc.classDefinition.type === 'special').sort(byCanonicalOrder),
      junior_handler: eligible.filter((sc) => sc.classDefinition.type === 'junior_handler').sort(byCanonicalOrder),
      sv_age: eligible
        .filter((sc) => sc.classDefinition.type === 'sv_age')
        .filter((sc) => svAgeClassAllowed(sc.classDefinition.name, dogHasWorkingTitle))
        .sort(byCanonicalOrder),
    };
  }, [showClasses, selectedDogSex, selectedDog?.breed?.name, selectedDog?.coatType, selectedDogSvProfile?.workingTitle]);

  // Filter classes by entry type (and by handler age for JH entries)
  const availableClasses = useMemo(() => {
    if (cart.activeEntry?.entryType === 'junior_handler') {
      const handlerDob = cart.activeEntry?.handlerDob;
      if (!handlerDob) return groupedClasses.junior_handler;
      const handlerAgeMonths = differenceInMonths(
        show?.startDate ? new Date(show.startDate) : new Date(),
        new Date(handlerDob)
      );
      return groupedClasses.junior_handler.filter((sc) =>
        isWithinAgeRange(handlerAgeMonths, sc.classDefinition.minAgeMonths, sc.classDefinition.maxAgeMonths)
      );
    }
    return [
      ...groupedClasses.age,
      ...groupedClasses.sv_age,
      ...groupedClasses.achievement,
      ...groupedClasses.special,
    ];
  }, [cart.activeEntry?.entryType, cart.activeEntry?.handlerDob, groupedClasses, show?.startDate]);

  // Auto-select the single eligible JH class
  const jhAutoSelectedRef = useRef(false);
  useEffect(() => {
    if (cart.step !== 'select_classes') {
      jhAutoSelectedRef.current = false;
      return;
    }
    if (
      cart.activeEntry?.entryType === 'junior_handler' &&
      !cart.editingExisting &&
      availableClasses.length === 1 &&
      selectedClassIds.length === 0 &&
      !jhAutoSelectedRef.current
    ) {
      jhAutoSelectedRef.current = true;
      setSelectedClassIds([availableClasses[0].id]);
    }
  }, [cart.step, cart.activeEntry?.entryType, cart.editingExisting, availableClasses, selectedClassIds.length]);

  // Auto-select the single eligible SV age class for WUSV shows
  const wusvAutoSelectedRef = useRef(false);
  useEffect(() => {
    if (cart.step !== 'select_classes') {
      wusvAutoSelectedRef.current = false;
      return;
    }
    if (
      show?.showRuleset === 'wusv' &&
      cart.activeEntry?.entryType === 'standard' &&
      !cart.editingExisting &&
      groupedClasses.sv_age.length === 1 &&
      selectedClassIds.length === 0 &&
      !wusvAutoSelectedRef.current
    ) {
      wusvAutoSelectedRef.current = true;
      setSelectedClassIds([(groupedClasses.sv_age[0] as { id: string }).id]);
    }
  }, [cart.step, cart.activeEntry?.entryType, cart.editingExisting, groupedClasses.sv_age, selectedClassIds.length, show?.showRuleset]);

  // Calculate total for current selection using show-level fee tiers
  const isJuniorHandler = cart.activeEntry?.entryType === 'junior_handler';
  const selectedTotal = useMemo(() => {
    if (!showClasses || !show) return 0;
    const count = selectedClassIds.length;
    const nfcFeeAmount = show.nfcEntryFee;

    // NFC entries may have zero classes — charge flat NFC fee
    if (isNfc && nfcFeeAmount != null) {
      return count > 0 ? nfcFeeAmount * count : nfcFeeAmount;
    }

    // Junior handler entries use a flat fee regardless of class count
    if (isJuniorHandler && show.juniorHandlerFee != null) {
      return count > 0 ? show.juniorHandlerFee : 0;
    }

    // Regional (SV/WUSV) shows charge a tiered per-DOG fee based on how many
    // dogs the exhibitor enters — not per class. Show the standard rate for
    // THIS dog's position; member / first-time discounts apply at Review.
    if (regionalCfg && !isNfc && !isJuniorHandler) {
      if (count === 0) return 0;
      const classById = new Map((allShowClasses ?? []).map((sc) => [sc.id, sc]));
      const flatFeeFor = (classIds: string[]) =>
        resolveClassFlatFee(classIds[0], classById, regionalCfg.tiers);
      // Prior PAYING dogs that consume a tier position — Baby Puppies are
      // flat-priced and sit OUTSIDE the scale, so they never advance the
      // position (Mandy 2026-07-18: a baby puppy only "counts" as the 4th dog).
      const priorPaying = cart.entries.filter(
        (e) =>
          e.entryType === 'standard' &&
          (e.classIds.length > 0 || e.isNfc) &&
          e.id !== cart.activeEntryId &&
          flatFeeFor(e.classIds) == null,
      ).length;
      // Baby Puppy: charged the cheaper of its flat fee or the tier price at
      // its notional slot (so it's flat £10 here, and free as the 4th dog) —
      // mirrors computeRegionalOrderFees so the display matches the charge.
      const activeFlat = flatFeeFor(selectedClassIds);
      if (activeFlat != null) {
        const slotIdx = Math.min(priorPaying, regionalCfg.tiers.length - 1);
        const slotPrice = regionalCfg.tiers[slotIdx]?.standardPence ?? activeFlat;
        return Math.min(activeFlat, slotPrice);
      }
      const idx = Math.min(priorPaying, regionalCfg.tiers.length - 1);
      return regionalCfg.tiers[idx]?.standardPence ?? 0;
    }

    if (count === 0) return 0;

    // Use show-level fee tiers if available, otherwise fall back to per-class fees
    const firstFee = show.firstEntryFee;

    if (firstFee != null) {
      // Special Award Classes charge their own fee and every other class its
      // first-entry band (CC breed / other breed / stakes-or-AV) — the same
      // per-class pricing checkout uses, so this running total matches the
      // charge (Mandy 2026-07-21: it once showed the £20 tier rate for a £3
      // special). ONE owner: classPricingInputs.
      const classById = new Map((showClasses ?? []).map((sc) => [sc.id, sc]));
      return computeClassSelectionTotal(
        classPricingInputs(selectedClassIds.map((cid) => classById.get(cid)), bandShow),
        { ...show, firstEntryFee: firstFee },
      );
    }

    // Fallback: per-class fees from showClasses
    return showClasses
      .filter((sc) => selectedClassIds.includes(sc.id))
      .reduce((sum, sc) => sum + sc.entryFee, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showClasses, allShowClasses, selectedClassIds, show, isNfc, isJuniorHandler, regionalCfg, cart.entries, cart.activeEntryId]);

  // Age eligibility — uses date-anchored bounds so a dog whose 1st
  // birthday IS the show day is still eligible for Puppy (Amanda
  // 2026-05-28). Integer month math floors and would wrongly exclude
  // the anniversary day or include the 27 days after it.
  function getAgeEligibility(minMonths: number | null, maxMonths: number | null) {
    if (!selectedDog?.dateOfBirth) return null;
    const showDay = show?.startDate ? new Date(show.startDate) : new Date();
    const dob = new Date(selectedDog.dateOfBirth);
    const ageMonths = differenceInMonths(showDay, dob);
    const { eligible, failedBound } = getAgeEligibilityDetail(dob, showDay, minMonths, maxMonths);
    return { ageMonths, eligible, failedBound };
  }

  function toggleClass(classId: string) {
    setSelectedClassIds((prev) => {
      // WUSV / regional rule: one class per dog (Amanda 2026-05-26). Pick
      // semantics: clicking the selected class deselects it; clicking a
      // different class replaces the selection.
      if (show?.showRuleset === 'wusv') {
        return prev.includes(classId) ? [] : [classId];
      }
      return prev.includes(classId)
        ? prev.filter((id) => id !== classId)
        : [...prev, classId];
    });
  }

  function handleConfirmClasses() {
    // Build human-readable class names for cart review
    const names = (showClasses ?? [])
      .filter((sc) => selectedClassIds.includes(sc.id))
      .map((sc) => {
        const sex = sc.sex === 'dog' ? ' Dog' : sc.sex === 'bitch' ? ' Bitch' : '';
        return `${sc.classDefinition.name}${sex}`;
      });
    cart.setClasses(selectedClassIds, names, selectedTotal, isNfc);
    setSelectedClassIds([]);
    setIsNfc(false);
  }

  // Shared by the select_classes "Back" button and the dog-summary-card
  // "Change" link — both should send the exhibitor to the same place.
  function handleBackFromSelectClasses() {
    if (cart.editingExisting) {
      cart.setStep('cart_review');
    } else {
      cart.setStep(
        cart.activeEntry?.entryType === 'standard' ? 'select_dog' : 'junior_handler'
      );
    }
  }

  function handleAddAnother() {
    setSelectedClassIds([]);
    setIsNfc(false);
    cart.addAnotherDog();
  }

  function handleAddJuniorHandler() {
    setSelectedClassIds([]);
    setIsNfc(false);
    cart.addJuniorHandler();
  }

  async function handleProceedToPayment() {
    try {
      // Read the referral channel captured on the show page (if any) so the
      // resulting order row carries its provenance.
      const referralSource = readReferralSource(idOrSlug) ?? undefined;

      // Signed out + extras only: the guest path. No dog entries exist on it.
      // `showId` is the show's uuid (not the URL slug).
      const guest = signedOut && isExtrasOnly;
      if (guest && !buyerDetailsValid(cart.buyer)) return;
      // The extras and each Kennel Group's details - one owner.
      const extras = checkoutExtras(cart);
      const result = guest
        ? await guestCheckoutMutation.mutateAsync({
            showId,
            sundryItems: extras.sundryItems,
            groupBookings: extras.groupBookings,
            referralSource,
            buyer: { name: cart.buyer!.name.trim(), email: cart.buyer!.email.trim() },
            // Proof of this browser's last attempt, so the server can cancel
            // the abandoned payment (never someone else's).
            previousOrder: cart.lastCheckout ?? undefined,
          })
        : await checkoutMutation.mutateAsync({
        showId,
        catalogueRequested: false,
        withholdFromPublication: isExtrasOnly ? false : withholdFromPublication,
        // No dog = no entries: just the extras (Mandy, 15 Oct 2026).
        entries: cart.entries
          .filter((e) => isCompleteEntry(e))
          .map((e) => ({
            entryType: e.entryType,
            dogId: e.dogId,
            classIds: e.classIds,
            isNfc: e.isNfc,
            naf: e.naf ?? false,
            taf: e.taf ?? false,
            cnaf: e.cnaf ?? false,
            atcNumber: e.atcNumber || undefined,
            progenyGroupConsent: e.progenyGroupConsent ?? false,
            handlerName: e.handlerName,
            handlerDob: e.handlerDob,
            handlerKcNumber: e.handlerKcNumber,
          })),
        sundryItems: extras.sundryItems,
        groupBookings: extras.groupBookings,
        referralSource,
        discountGroupId: isExtrasOnly ? undefined : (cart.discountGroupId ?? undefined),
        regionalMembership: isExtrasOnly ? undefined : (regionalMembership ?? undefined),
        regionalMembershipNumber: !isExtrasOnly && regionalMembership
          ? regionalMembershipNumber.trim() || undefined
          : undefined,
        regionalFirstTimeExhibitor: isExtrasOnly ? false : regionalFirstTime,
        donationPence,
        donationAffix: donationPence > 0 ? donationAffix.trim() || undefined : undefined,
      });

      // Free entries (£0) — skip payment, go straight to success
      if (result.totalAmount === 0 || !result.clientSecret) {
        setOrderId(result.orderId);
        cart.checkoutSuccess();
        return;
      }

      // Guest: remember this attempt's proof so the next one can cancel it.
      // Kept when they press Back from payment; cleared on confirmation.
      if (guest) cart.setLastCheckout({ orderId: result.orderId, clientSecret: result.clientSecret });
      setClientSecret(result.clientSecret);
      setOrderId(result.orderId);
      // Paid branch of orders.checkout always returns totalAmount +
      // grossAmount + platformFeePence — the cast is because the full
      // union includes a free-entry variant without those fields, already
      // handled by the early return above.
      const paid = result as {
        totalAmount: number;
        platformFeePence: number;
        grossAmount: number;
        lateEntrySurchargeTotalPence?: number;
      };
      setSubtotalAmount(paid.totalAmount);
      setPlatformFeePence(paid.platformFeePence);
      setPaidLateSurchargePence(paid.lateEntrySurchargeTotalPence ?? 0);
      setPaymentAmount(paid.grossAmount);
      // Snapshot everything the payment screen shows, so a reload mid-3DS
      // restores the exact screen and reuses the SAME PaymentIntent (no second
      // charge) instead of bouncing the exhibitor (see loadPaymentSnapshot).
      try {
        localStorage.setItem(getPaymentKey(idOrSlug), JSON.stringify({
          clientSecret: result.clientSecret,
          orderId: result.orderId,
          paymentAmount: paid.grossAmount,
          subtotalAmount: paid.totalAmount,
          platformFeePence: paid.platformFeePence,
          lateEntrySurchargePence: paid.lateEntrySurchargeTotalPence ?? 0,
        } satisfies PaymentSnapshot));
      } catch { /* private mode */ }
      cart.setStep('payment');
    } catch {
      // Error is handled by tRPC
    }
  }

  function handlePaymentSuccess() {
    try { localStorage.removeItem(getPaymentKey(idOrSlug)); } catch { /* private mode */ }
    cart.checkoutSuccess();
  }

  // Find step index for indicator (skip JH step from display)
  const displaySteps = STEPS.filter((s) => {
    if (s.key === 'select_dog' && cart.activeEntry?.entryType === 'junior_handler') return false;
    // Extras only: Type → Review → Payment → Confirmed (no dog, no classes).
    if (isExtrasOnly && (s.key === 'select_dog' || s.key === 'select_classes')) return false;
    return true;
  });
  const stepIndex = displaySteps.findIndex((s) => s.key === cart.step);

  if (showLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!show) {
    return (
      <div className="container mx-auto py-8 text-center">
        <p className="text-muted-foreground">Show not found.</p>
      </div>
    );
  }

  // Profile completeness gate
  // Only on the dog / junior-handler path — not at step 1, and not for extras
  // only (Mandy, 15 Oct 2026): someone buying a catalogue shouldn't be asked
  // for a dog owner's name and address first.
  if (profileCheck && !profileCheck.valid && cart.step !== 'entry_type' && !isExtrasOnly) {
    return (
      <div className="container mx-auto max-w-lg px-4 py-8">
        <Card>
          <CardHeader>
            <CardTitle>Complete Your Profile</CardTitle>
            <CardDescription>
              Your profile needs updating before you can enter a show.
              Your name and address are required on every entry.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {profileCheck.issues.map((issue) => (
              <p key={issue} className="text-sm text-destructive">
                {issue}
              </p>
            ))}

            <div className="space-y-3 rounded-lg border p-4">
              <div>
                <Label htmlFor="profile-name">Full Name</Label>
                <Input
                  id="profile-name"
                  placeholder="Your full name"
                  value={profileName || profileCheck.user.name || ''}
                  onChange={(e) => setProfileName(e.target.value)}
                  className="h-11"
                />
              </div>
              <div>
                <Label htmlFor="profile-address">Address</Label>
                <Input
                  id="profile-address"
                  placeholder="Your full address"
                  value={profileAddress || profileCheck.user.address || ''}
                  onChange={(e) => setProfileAddress(e.target.value)}
                  className="h-11"
                />
              </div>
              <Button
                className="min-h-[2.75rem] w-full"
                onClick={() => {
                  const updates: Record<string, string> = {};
                  if (profileName) updates.name = profileName;
                  if (profileAddress) updates.address = profileAddress;
                  if (Object.keys(updates).length > 0) {
                    updateProfileMutation.mutate(updates);
                  }
                }}
                disabled={updateProfileMutation.isPending || (!profileName && !profileAddress)}
              >
                {updateProfileMutation.isPending && (
                  <Loader2 className="size-4 animate-spin" />
                )}
                Save & Continue
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="show-exp container mx-auto max-w-3xl px-3 py-6 pb-24 sm:px-4 sm:py-8 lg:px-6">
      <LocalKeyframes />
      {/* Header */}
      <div className="mb-6">
        <Link
          href={`/shows/${idOrSlug}`}
          className="inline-flex items-center gap-1 text-sm text-se-ink3 hover:text-se-ink"
        >
          <ChevronLeft className="size-4" />
          Back to show
        </Link>
        <h1 className="mt-2 text-balance text-lg font-bold text-se-ink sm:text-xl lg:text-2xl">{isExtrasOnly ? 'Extras for' : 'Enter'} {show.name}</h1>
        <p className="text-xs text-se-ink3 sm:text-sm">
          {format(parseISO(show.startDate), 'd MMMM yyyy')} &middot; {show.venue?.name ?? 'Venue TBC'}
        </p>
      </div>

      {/* Step indicator — slim segmented progress bar */}
      <nav className="mb-6 sm:mb-8" aria-label="Entry progress">
        <div className="flex items-center justify-between gap-2">
          {cart.step === 'select_classes' ? (
            <button
              type="button"
              onClick={handleBackFromSelectClasses}
              className="inline-flex items-center gap-1 text-[13.5px] font-medium text-se-ink2"
            >
              <ChevronLeft className="size-[18px]" />
              Back
            </button>
          ) : (
            <span className="text-xs font-semibold text-se-ink2">
              {displaySteps[Math.max(stepIndex, 0)]?.label}
            </span>
          )}
          <span className="text-[12.5px] font-semibold text-se-ink3">
            Step {Math.max(stepIndex, 0) + 1} of {displaySteps.length}
          </span>
        </div>
        <div className="mt-3 flex gap-[5px]">
          {displaySteps.map((s, i) => (
            <div
              key={s.key}
              className={cn(
                'h-1 flex-1 rounded-[3px] transition-colors',
                i <= Math.max(stepIndex, 0) ? 'bg-se-fresh' : 'bg-se-line2'
              )}
            />
          ))}
        </div>
      </nav>

      {/* Cart badge */}
      {(cart.entries.some(isCompleteEntry) || cart.extrasCount > 0) && cart.step !== 'cart_review' && cart.step !== 'payment' && cart.step !== 'confirmation' && (
        <div className="mb-4 flex items-center justify-between rounded-[13px] border border-se-line bg-se-surface px-3 py-2 sm:px-4">
          <div className="flex items-center gap-2 text-xs text-se-ink2 sm:text-sm">
            <ShoppingCart className="size-4" />
            <span>
              {cart.entries.filter(isCompleteEntry).length} entr
              {cart.entries.filter(isCompleteEntry).length !== 1 ? 'ies' : 'y'}
              {cart.extrasCount > 0 &&
                ` + ${cart.extrasCount} extra${cart.extrasCount !== 1 ? 's' : ''}`}{' '}
              in cart
            </span>
            {cart.grandTotal > 0 && (
              <Chip tone="fresh">{formatCurrency(cart.grandTotal)}</Chip>
            )}
          </div>
          <button
            type="button"
            onClick={() => cart.setStep('cart_review')}
            disabled={!cart.entries.some(isCompleteEntry) && cart.extrasCount === 0}
            className="text-xs font-semibold text-se-fresh-deep hover:underline disabled:opacity-40"
          >
            View Cart
          </button>
        </div>
      )}

      {/* Step: Entry Type */}
      {cart.step === 'entry_type' && (
        <div key={cart.step} className="space-y-4 animate-in fade-in slide-in-from-bottom-2 duration-[160ms] motion-reduce:animate-none">
          <StepHeading>What type of entry?</StepHeading>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => (signedOut ? router.push(loginHref) : cart.setEntryType('standard'))}
              disabled={sessionLoading}
              className="flex min-h-[44px] items-start gap-3 rounded-[18px] border border-se-line bg-se-surface p-4 text-left shadow-[0_1px_2px_rgba(27,36,29,0.04)] transition-colors hover:border-se-fresh-line disabled:opacity-60"
            >
              <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-se-fresh-soft">
                <Dog className="size-5 text-se-fresh-deep" />
              </div>
              <div>
                <p className="text-[15px] font-semibold text-se-ink">Enter a Dog</p>
                <p className="text-[13px] text-se-ink3">
                  Standard breed class entry for your registered dog.
                </p>
                {signedOut && <p className="mt-1 text-[13px] font-medium text-se-ink2">You&apos;ll sign in first</p>}
              </div>
            </button>

            {hasJhClasses && (
              <button
                type="button"
                onClick={() => (signedOut ? router.push(loginHref) : cart.setEntryType('junior_handler'))}
                disabled={sessionLoading}
                className="flex min-h-[44px] items-start gap-3 rounded-[18px] border border-se-line bg-se-surface p-4 text-left shadow-[0_1px_2px_rgba(27,36,29,0.04)] transition-colors hover:border-se-fresh-line disabled:opacity-60"
              >
                <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-se-honey-soft">
                  <Users className="size-5 text-se-honey-deep" />
                </div>
                <div>
                  <p className="text-[15px] font-semibold text-se-ink">Junior Handler</p>
                  <p className="text-[13px] text-se-ink3">
                    Young handler entry — judged on handling skill, not the dog.
                  </p>
                  {signedOut && <p className="mt-1 text-[13px] font-medium text-se-ink2">You&apos;ll sign in first</p>}
                </div>
              </button>
            )}

            {/* Extras with no dog — a catalogue, parking pass etc. (Mandy,
                15 Oct 2026, from Shirley at GSDL-BRG). Straight to Review. */}
            {extrasAvailable && (
              <button
                type="button"
                onClick={() => cart.setStep('cart_review')}
                className="flex min-h-[44px] items-start gap-3 rounded-[18px] border border-se-line bg-se-surface p-4 text-left shadow-[0_1px_2px_rgba(27,36,29,0.04)] transition-colors hover:border-se-fresh-line"
              >
                <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-se-paper2">
                  <ShoppingCart className="size-5 text-se-ink2" />
                </div>
                <div>
                  <p className="text-[15px] font-semibold text-se-ink">Just extras, no dog</p>
                  <p className="text-[13px] text-se-ink3">
                    Buy a catalogue, parking pass or other extras without entering a dog.
                  </p>
                </div>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Step: Select Dog */}
      {cart.step === 'select_dog' && (() => {
        // Determine the show breed name for informational messages
        const showBreedName = show?.showScope === 'single_breed'
          ? (show.showClasses ?? []).find((sc) => sc.breed?.name)?.breed?.name
            ?? (show.judgeAssignments ?? []).find((ja) => ja.breed?.name)?.breed?.name
            ?? null
          : null;
        const filteredOutCount = dogs && eligibleDogs
          ? dogs.length - eligibleDogs.length
          : 0;

        return (
        <div key={cart.step} className="space-y-4 animate-in fade-in slide-in-from-bottom-2 duration-[160ms] motion-reduce:animate-none">
          <StepHeading>Which dog are you entering?</StepHeading>

          {/* Single breed show info banner */}
          {show?.showScope === 'single_breed' && showBreedName && (
            <div className="flex gap-3 rounded-[14px] border border-se-line bg-se-surface p-3">
              <Info className="mt-0.5 size-4 shrink-0 text-se-fresh-deep" />
              <p className="text-sm text-se-ink2">
                This is a <span className="font-medium text-se-ink">{showBreedName}</span> breed show.
                Only dogs of this breed can be entered.
                {filteredOutCount > 0 && (
                  <span className="block mt-1 text-xs text-se-ink3">
                    {filteredOutCount} of your dog{filteredOutCount !== 1 ? 's are' : ' is'} a different breed and not shown below.
                  </span>
                )}
              </p>
            </div>
          )}

          {dogsLoading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="size-6 animate-spin text-se-ink3" />
            </div>
          ) : eligibleDogs && eligibleDogs.length > 0 ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {eligibleDogs.map((dog) => {
                const alreadyInCart = cart.entries.some(
                  (e) => e.dogId === dog.id && e.classIds.length > 0
                );

                // RKC age validation on show day
                const showDate = show?.startDate ? new Date(show.startDate) : null;
                const dob = dog.dateOfBirth ? new Date(dog.dateOfBirth) : null;
                const ageMonths = showDate && dob ? differenceInMonths(showDate, dob) : null;
                // ONE owner — src/lib/date-utils.ts (CLAUDE.md, "One owner
                // per rule").
                const tooYoungForAll = showDate && dob ? !isOldEnoughForNfc(dob, showDate) : false;
                // A sub-6-month pup isn't "NFC only" if the show runs an age
                // class she qualifies for (e.g. Baby Puppy, 4–6 months).
                // Amanda 2026-07-18 (North East Regional).
                const eligibleAgeClassName =
                  dob && showDate
                    ? (showClasses ?? []).find((sc) => {
                        const cd = sc.classDefinition;
                        const restricted = isAgeRestrictedClass(cd);
                        return (
                          restricted &&
                          getAgeEligibilityDetail(
                            dob,
                            showDate,
                            cd.minAgeMonths,
                            cd.maxAgeMonths,
                          ).eligible
                        );
                      })?.classDefinition.name ?? null
                    : null;
                const tooYoungForCompetition =
                  ageMonths !== null &&
                  ageMonths < 6 &&
                  !tooYoungForAll &&
                  !eligibleAgeClassName;

                return (
                  <button
                    key={dog.id}
                    type="button"
                    onClick={() => {
                      if (tooYoungForAll) return; // Block entirely
                      cart.setDog(
                        dog.id,
                        formatDogName(dog),
                        dog.breed?.name ?? ''
                      );
                    }}
                    disabled={tooYoungForAll}
                    className={cn(
                      'flex min-h-[44px] items-start gap-3 rounded-[18px] border p-4 text-left shadow-[0_1px_2px_rgba(27,36,29,0.04)] transition-colors',
                      tooYoungForAll && 'cursor-not-allowed opacity-50',
                      alreadyInCart
                        ? 'border-se-fresh-line bg-se-fresh-soft'
                        : !tooYoungForAll && 'border-se-line bg-se-surface hover:border-se-fresh-line',
                      tooYoungForAll && 'border-se-line bg-se-surface',
                      tooYoungForCompetition && !alreadyInCart && 'border-se-honey bg-se-surface'
                    )}
                  >
                    <div className={cn(
                      'flex size-10 shrink-0 items-center justify-center rounded-full overflow-hidden',
                      tooYoungForAll
                        ? 'bg-destructive/10'
                        : tooYoungForCompetition
                          ? 'bg-se-honey-soft'
                          : 'bg-se-fresh-soft'
                    )}>
                      {tooYoungForAll ? (
                        <AlertTriangle className="size-5 text-destructive" />
                      ) : (dog as { primaryPhotoUrl?: string | null }).primaryPhotoUrl ? (
                        <img
                          src={(dog as { primaryPhotoUrl?: string | null }).primaryPhotoUrl!}
                          alt={formatDogName(dog)}
                          className="size-10 object-cover"
                        />
                      ) : (
                        <Dog className={cn(
                          'size-5',
                          tooYoungForCompetition ? 'text-se-honey-deep' : 'text-se-fresh-deep'
                        )} />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="font-semibold text-se-ink">{formatDogName(dog)}</p>
                        {alreadyInCart && <Chip tone="fresh">In cart</Chip>}
                      </div>
                      <p className="text-sm text-se-ink3">
                        {dog.breed?.name}
                      </p>
                      {dog.kcRegNumber && (
                        <p className="text-xs text-se-ink3">
                          RKC: {dog.kcRegNumber}
                        </p>
                      )}
                      {ageMonths !== null && show?.startDate && (
                        <p className="mt-1 text-xs text-se-ink3">
                          Age on show day: {ageMonths} months
                        </p>
                      )}
                      {tooYoungForAll && (
                        <p className="mt-1 text-xs font-medium text-destructive">
                          Too young to enter — must be at least {NFC_MIN_AGE_WEEKS} weeks old
                        </p>
                      )}
                      {tooYoungForCompetition && (
                        <div className="mt-1.5 flex gap-1.5 items-start">
                          <AlertTriangle className="mt-0.5 size-3 shrink-0 text-se-honey-deep" />
                          <p className="text-xs text-se-honey-deep">
                            Under 6 months — eligible for NFC (Not For Competition) only
                          </p>
                        </div>
                      )}
                      {eligibleAgeClassName && ageMonths !== null && ageMonths < 6 && !tooYoungForAll && (
                        <div className="mt-1.5 flex gap-1.5 items-start">
                          <CheckCircle2 className="mt-0.5 size-3 shrink-0 text-se-fresh-deep" />
                          <p className="text-xs text-se-fresh-deep">
                            Eligible for {eligibleAgeClassName}
                          </p>
                        </div>
                      )}
                      {show?.showType === 'limited' && (
                        <LimitedShowDogWarning dogId={dog.id} />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : dogs && dogs.length > 0 && show?.showScope === 'single_breed' ? (
            // User has dogs but none match the show's breed
            <SECard className="py-8 text-center">
              <AlertTriangle className="mx-auto mb-3 size-10 text-se-honey-deep" />
              <p className="font-medium text-se-ink">No eligible dogs</p>
              <p className="mb-4 text-sm text-se-ink3">
                This is a {showBreedName ?? 'single breed'} show. None of your registered dogs are this breed.
              </p>
              <SEButton asChild variant="ghost" size="sm">
                <Link href={`/dogs/new?returnTo=${encodeURIComponent(`/shows/${idOrSlug}/enter`)}`}>Register a {showBreedName ?? 'new'} dog</Link>
              </SEButton>
            </SECard>
          ) : (
            <SECard className="py-8 text-center">
              <Dog className="mx-auto mb-3 size-10 text-se-ink3" />
              <p className="font-medium text-se-ink">No dogs registered yet</p>
              <p className="mb-4 text-sm text-se-ink3">
                You need to add a dog before entering a show.
              </p>
              <SEButton asChild variant="fresh" size="sm">
                <Link href={`/dogs/new?returnTo=${encodeURIComponent(`/shows/${idOrSlug}/enter`)}`}>Add a Dog</Link>
              </SEButton>
            </SECard>
          )}

          {eligibleDogs && eligibleDogs.length > 0 && (
            <Link
              href={`/dogs/new?returnTo=${encodeURIComponent(`/shows/${idOrSlug}/enter`)}`}
              className="inline-flex items-center gap-1 text-sm font-semibold text-se-fresh-deep hover:underline"
            >
              + Add a new dog
            </Link>
          )}

          <div className="flex justify-start pt-4">
            {hasJhClasses ? (
              <SEButton variant="ghost" size="sm" onClick={() => cart.setStep('entry_type')}>
                <ChevronLeft className="size-4" />
                Back
              </SEButton>
            ) : (
              <SEButton asChild variant="ghost" size="sm">
                <Link href={`/shows/${idOrSlug}`}>
                  <ChevronLeft className="size-4" />
                  Back to Show
                </Link>
              </SEButton>
            )}
          </div>
        </div>
        );
      })()}

      {/* Step: Junior Handler Details */}
      {cart.step === 'junior_handler' && (() => {
        const jhAgeMonths = jhDob && show?.startDate
          ? differenceInMonths(new Date(show.startDate), new Date(jhDob))
          : null;
        const jhAgeYears = jhDob && show?.startDate
          ? handlerAgeYearsOnDate(jhDob, show.startDate)
          : null;
        const jhTooYoung = jhAgeMonths !== null && jhAgeMonths < 72;
        const jhTooOld = jhAgeMonths !== null && jhAgeMonths >= 300;
        const jhHasMatchingClasses = jhAgeMonths !== null && !jhTooYoung && !jhTooOld
          ? (groupedClasses.junior_handler ?? []).some((sc) =>
              isWithinAgeRange(jhAgeMonths, sc.classDefinition.minAgeMonths, sc.classDefinition.maxAgeMonths)
            )
          : true;
        const jhAgeError = jhTooYoung
          ? 'Handler must be at least 6 years old on the day of the show.'
          : jhTooOld
            ? 'Handler must be under 25 years old on the day of the show.'
            : null;

        return (
          <div key={cart.step} className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-[160ms] motion-reduce:animate-none">
            <StepHeading>Junior Handler Details</StepHeading>

            <div className="flex gap-3 rounded-[14px] border border-se-line bg-se-surface p-3">
              <Info className="mt-0.5 size-4 shrink-0 text-se-fresh-deep" />
              <p className="text-sm text-se-ink2">
                Junior handling classes are judged on the handler&apos;s skill in presenting and moving their dog — not on the dog itself. Age is calculated on the first day of the show.
              </p>
            </div>

            <SECard className="space-y-4 p-4 sm:p-5">
              <div>
                <Label htmlFor="jh-name">Handler Name</Label>
                <Input
                  id="jh-name"
                  value={jhName}
                  onChange={(e) => setJhName(e.target.value)}
                  placeholder="Full name of handler"
                  className="mt-1 h-11"
                />
                <p className="mt-1 text-xs text-se-ink3">
                  The name of the person handling the dog in the ring.
                </p>
              </div>

              <div>
                <Label htmlFor="jh-dob">Date of Birth</Label>
                <Input
                  id="jh-dob"
                  type="date"
                  value={jhDob}
                  onChange={(e) => setJhDob(e.target.value)}
                  className="mt-1 h-11"
                />
                {jhAgeYears !== null && !jhAgeError && (
                  <Chip tone="fresh" className="mt-2">Age on show day: {jhAgeYears} years</Chip>
                )}
                {jhAgeError && (
                  <p className="mt-2 text-sm font-medium text-destructive">
                    {jhAgeError}
                  </p>
                )}
                {!jhAgeError && jhAgeMonths !== null && !jhHasMatchingClasses && (
                  <div className="mt-2 flex gap-2 rounded-[10px] border border-se-honey bg-se-honey-soft p-2">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0 text-se-honey-deep" />
                    <p className="text-sm text-se-honey-ink">
                      No handling classes at this show match the handler&apos;s age.
                    </p>
                  </div>
                )}
              </div>

              <div>
                <Label htmlFor="jh-kc">Membership Number</Label>
                <Input
                  id="jh-kc"
                  value={jhKcNumber}
                  onChange={(e) => setJhKcNumber(e.target.value)}
                  placeholder="YKC or JHA number"
                  className="mt-1 h-11"
                />
                <p className="mt-1 text-xs text-se-ink3">
                  YKC or JHA membership number, if applicable.
                </p>
              </div>
            </SECard>

            <div className="flex gap-2 pt-4">
              <SEButton variant="ghost" className="flex-1 sm:flex-none" size="sm" onClick={() => cart.setStep('entry_type')}>
                <ChevronLeft className="size-4" />
                Back
              </SEButton>
              <SEButton
                variant="fresh"
                className="flex-1 sm:flex-none"
                size="sm"
                onClick={() => {
                  cart.setJHDetails(jhName, jhDob, jhKcNumber || undefined);
                  setJhName('');
                  setJhDob('');
                  setJhKcNumber('');
                }}
                disabled={!jhName || !jhDob || !!jhAgeError}
              >
                Next
                <ChevronRight className="size-4" />
              </SEButton>
            </div>
          </div>
        );
      })()}

      {/* Step: Select Classes */}
      {cart.step === 'select_classes' && (() => {
        // Check if selected dog is under 6 months on show day
        // Under 6 months blocks competition — UNLESS every selected class is an
        // age class she's eligible for (e.g. Baby Puppy, 4–6mo). Mirrors the
        // server age gate (getCompetitionAgeError) so the Review button and the
        // RKC "too young" banner don't wrongly block a valid Baby Puppy.
        // Amanda 2026-07-18.
        const dogUnder6Months = (() => {
          if (cart.activeEntry?.entryType !== 'standard' || !selectedDog?.dateOfBirth || !show?.startDate) return false;
          const dob = new Date(selectedDog.dateOfBirth);
          const showDay = new Date(show.startDate);
          if (differenceInMonths(showDay, dob) >= 6) return false;
          const selected = (showClasses ?? []).filter((sc) => selectedClassIds.includes(sc.id));
          const eligibleForSelectedAgeClass =
            selected.length > 0 &&
            selected.every((sc) => {
              const cd = sc.classDefinition;
              const isAgeClass = isAgeRestrictedClass(cd);
              return (
                isAgeClass &&
                getAgeEligibilityDetail(dob, showDay, cd.minAgeMonths, cd.maxAgeMonths).eligible
              );
            });
          return !eligibleForSelectedAgeClass;
        })();

        // What this entry still needs — lib/entry-requirements.ts decides, the
        // same function checkout, entries.create and the secretary's manual
        // entry call, so the wizard can never let through what the server
        // refuses or refuse what it accepts. The wizard only chooses how to
        // SHOW it: the SV lines on one consolidated warning that blocks the
        // entry (Mandy 2026-06-26), and the catalogue pedigree the SV lines
        // don't already cover on its own card (on a regional entry that
        // leaves only the colour; on every other show it is the whole
        // pedigree, NFC dogs included — they print in the catalogue too).
        const svStandard =
          show?.showRuleset === 'wusv' && cart.activeEntry?.entryType === 'standard';
        const requirements =
          selectedDog && cart.activeEntry?.entryType === 'standard'
            ? entryRequirements({
                dog: selectedDog,
                svProfile: selectedDogSvProfile,
                showRuleset: show?.showRuleset,
                entryType: 'standard',
                isNfc,
                classNames: (showClasses ?? [])
                  .filter((sc) => selectedClassIds.includes(sc.id))
                  .map((sc) => sc.classDefinition?.name)
                  .filter((n): n is string => !!n),
              })
            : null;
        const svMissing = requirements?.sv ?? [];
        // Working is hidden from the class picker without a working title
        // (svAgeClassAllowed); this flag drives that picker's explanation.
        const svNoWorkingTitle =
          svStandard && !hasWorkingTitle(selectedDogSvProfile?.workingTitle);
        const svBlocked = svMissing.length > 0;
        const baseMissingAll = requirements?.pedigree ?? [];
        const baseMissing = requirements?.pedigreeNotInSv ?? [];
        const entryBlocked = svBlocked || baseMissingAll.length > 0;

        const dogAgeMonths =
          selectedDog?.dateOfBirth && show?.startDate
            ? differenceInMonths(new Date(show.startDate), new Date(selectedDog.dateOfBirth))
            : null;

        return (
        <div key={cart.step} className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-[160ms] motion-reduce:animate-none">
          <div>
            <h2 className={cn(SE_H, 'mt-3.5 text-balance text-[25px] text-se-ink')}>Select classes</h2>
            <p className="text-xs text-se-ink3 sm:text-sm">
              {cart.activeEntry?.entryType === 'standard'
                ? `Choose classes for ${cart.activeEntry?.dogName ?? 'your dog'}`
                : `Choose classes for ${cart.activeEntry?.handlerName ?? 'the handler'}`}
            </p>
          </div>

          {/* Dog summary card — wiring task: Change reuses the Back handler */}
          {cart.activeEntry?.entryType === 'standard' && cart.activeEntry?.dogName && (
            <SECard className="flex items-center gap-[10px] rounded-xl p-[10px_13px]">
              <Dog className="size-5 shrink-0 text-se-fresh-deep" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-bold leading-[1.1] tracking-[-0.015em] text-se-ink">{cart.activeEntry.dogName}</p>
                <p className="truncate text-xs text-se-ink3">
                  {[
                    selectedDog?.breed?.name,
                    selectedDog?.sex === 'dog' ? 'Dog' : selectedDog?.sex === 'bitch' ? 'Bitch' : null,
                    dogAgeMonths !== null ? `${dogAgeMonths} months on show day` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <button
                type="button"
                onClick={handleBackFromSelectClasses}
                className="shrink-0 text-xs font-semibold text-se-fresh-deep hover:underline"
              >
                Change
              </button>
            </SECard>
          )}

          {dogUnder6Months && show?.showRuleset !== 'wusv' && (
            <div className="flex gap-3 rounded-[14px] border border-se-honey-line bg-se-honey-soft p-3">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-se-honey-deep" />
              <div className="text-sm text-se-honey-ink">
                <p className="font-medium">This dog is under 6 months old on show day</p>
                <p className="mt-0.5 text-xs">
                  Per RKC regulations, dogs must be at least 6 months old for competition classes.
                  You can still enter Not For Competition (NFC) — tick the NFC checkbox below.
                </p>
              </div>
            </div>
          )}

          {/* One consolidated SV readiness warning (Mandy 2026-06-26): coat
              type + health tests in a single block at the top, with the entry
              blocked until they're done — replaces the separate coat and health
              warnings that used to sit in different places on the page. */}
          {svStandard && svMissing.length > 0 && (
            <div className="flex gap-3 rounded-[14px] border border-se-honey-line bg-se-honey-soft p-3">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-se-honey-deep" />
              <div className="text-sm text-se-honey-ink">
                <p className="font-medium">
                  {selectedDog?.registeredName ?? 'This dog'} isn&apos;t ready to enter yet
                </p>
                <p className="mt-0.5 text-xs">
                  SV/WUSV rules need the following recorded on this dog&apos;s
                  profile before it can be entered:
                </p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                  {svMissing.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                {cart.activeEntry?.dogId && (
                  <SEButton
                    asChild
                    variant="ghost"
                    size="sm"
                    className="mt-2 h-9 min-h-0 border border-se-honey bg-white px-3 text-xs text-se-honey-ink shadow-none hover:bg-se-honey-soft"
                  >
                    <Link href={`/dogs/${cart.activeEntry.dogId}/edit?returnTo=${encodeURIComponent(`/shows/${idOrSlug}/enter`)}`}>
                      Complete {cart.activeEntry.dogName ?? 'this dog'}&apos;s profile
                    </Link>
                  </SEButton>
                )}
              </div>
            </div>
          )}

          {/* Baseline pedigree warning — every show, not just SV/WUSV.
              Reuses the same card pattern as the SV warning above. */}
          {baseMissing.length > 0 && (
            <div className="flex gap-3 rounded-[14px] border border-se-honey-line bg-se-honey-soft p-3">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-se-honey-deep" />
              <div className="text-sm text-se-honey-ink">
                <p className="font-medium">
                  {selectedDog?.registeredName ?? 'This dog'} isn&apos;t ready to enter yet
                </p>
                <p className="mt-0.5 text-xs">
                  These details print in the show catalogue, so they&apos;re needed before this dog can be entered:
                </p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                  {baseMissing.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                {cart.activeEntry?.dogId && (
                  <SEButton
                    asChild
                    variant="ghost"
                    size="sm"
                    className="mt-2 h-9 min-h-0 border border-se-honey bg-white px-3 text-xs text-se-honey-ink shadow-none hover:bg-se-honey-soft"
                  >
                    <Link href={`/dogs/${cart.activeEntry.dogId}/edit?returnTo=${encodeURIComponent(`/shows/${idOrSlug}/enter`)}`}>
                      Complete {cart.activeEntry.dogName ?? 'this dog'}&apos;s profile
                    </Link>
                  </SEButton>
                )}
              </div>
            </div>
          )}

          {classesLoading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <>
              {/* Render class groups */}
              {cart.activeEntry?.entryType === 'standard' ? (
                <>
                  {winSummary && (groupedClasses.age.length > 0 || groupedClasses.achievement.length > 0) && (() => {
                    const rec = winSummary.recommendation;
                    // Multi-class copy: when the server offers a runner-up
                    // (achievement suggestions only — age-class suggestions
                    // never do; and never a Long Coat class for a stock-coat
                    // dog, that rule is the server's), phrase it as "we
                    // suggest X or Y". Single-class + the reason string stay
                    // as the fallback.
                    const isAchievementSuggestion = !!rec.suggested && rec.eligible.includes(rec.suggested);
                    const second = rec.alternatives[0];
                    return (
                      <div className="flex gap-2.5 rounded-[12px] border border-se-honey-line bg-se-honey-soft p-[11px_13px]">
                        <Star className="mt-0.5 size-[18px] shrink-0 text-se-honey-deep" />
                        <div>
                          <p className="text-[13px] font-bold text-se-honey-deep">
                            Recommended for {cart.activeEntry?.dogName ?? 'your dog'}
                          </p>
                          <p className="mt-1 text-[12.5px] leading-relaxed text-se-ink2">
                            {rec.suggested ? (
                              isAchievementSuggestion && second ? (
                                <>We suggest <b className="text-se-ink">{rec.suggested}</b> or <b className="text-se-ink">{second}</b>.</>
                              ) : (
                                <>Suggested class: <b className="text-se-ink">{rec.suggested}</b>.</>
                              )
                            ) : (
                              'Eligible for all achievement classes.'
                            )}{' '}
                            {rec.reason}
                          </p>
                        </div>
                      </div>
                    );
                  })()}
                  {groupedClasses.sv_age.length > 0 && (
                    <>
                      {/* Coat type now lives in the consolidated readiness
                          warning at the top. Here we only explain the absent
                          Working class for a dog with no working title (it's
                          filtered out of the list above). Mandy 2026-06-26. */}
                      {svNoWorkingTitle && (
                        <div className="flex gap-3 rounded-[14px] border border-se-line bg-se-surface p-3">
                          <Info className="mt-0.5 size-4 shrink-0 text-se-fresh-deep" />
                          <p className="text-xs text-se-ink3">
                            The <span className="font-medium text-se-ink2">Working</span> class isn&apos;t shown — it needs a working title recorded on{' '}
                            <span className="font-medium text-se-ink2">{selectedDog?.registeredName ?? 'this dog'}</span>&apos;s profile. Without one, this dog enters the Adult class.
                          </p>
                        </div>
                      )}
                      {groupedClasses.sv_age.length === 1 && selectedClassIds.length === 1 && (
                        <div className="flex gap-3 rounded-[14px] border border-se-fresh-line bg-se-fresh-soft p-3">
                          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-se-fresh-deep" />
                          <p className="text-sm text-se-ink2">
                            Based on your dog&apos;s age and coat type, they are eligible for{' '}
                            <span className="font-medium text-se-ink">{(groupedClasses.sv_age[0] as { classDefinition: { name: string } }).classDefinition.name}</span>.
                            This has been automatically selected.
                          </p>
                        </div>
                      )}
                      <ClassGroup
                        title="SV Age Classes"
                        classes={groupedClasses.sv_age}
                        selectedIds={selectedClassIds}
                        onToggle={toggleClass}
                        getAgeEligibility={getAgeEligibility}
                        dogName={selectedDog?.registeredName}
                        hideFee={show?.showRuleset === 'wusv'}
                        regionalTiers={regionalCfg?.tiers ?? null}
                      />
                    </>
                  )}
                  {groupedClasses.age.length > 0 && (
                    <ClassGroup
                      title="Age Classes"
                      classes={groupedClasses.age}
                      feeFor={(sc) => classCardFeePence(sc, bandShow, show)}
                      selectedIds={selectedClassIds}
                      onToggle={toggleClass}
                      getAgeEligibility={getAgeEligibility}
                      suggestedClassName={winSummary?.recommendation.suggested}
                      dogName={selectedDog?.registeredName}
                    />
                  )}
                  {groupedClasses.achievement.length > 0 && (
                    <ClassGroup
                      title="Achievement Classes"
                      classes={groupedClasses.achievement}
                      feeFor={(sc) => classCardFeePence(sc, bandShow, show)}
                      selectedIds={selectedClassIds}
                      onToggle={toggleClass}
                      getAgeEligibility={getAgeEligibility}
                      eligibleClassNames={winSummary?.recommendation.eligible}
                      suggestedClassName={winSummary?.recommendation.suggested}
                    />
                  )}
                  {groupedClasses.special.length > 0 && (
                    <ClassGroup
                      title="Special Classes"
                      classes={groupedClasses.special}
                      feeFor={(sc) => classCardFeePence(sc, bandShow, show)}
                      selectedIds={selectedClassIds}
                      onToggle={toggleClass}
                      getAgeEligibility={getAgeEligibility}
                    />
                  )}
                </>
              ) : (
                <>
                  {availableClasses.length === 1 && selectedClassIds.length === 1 && (
                    <div className="flex gap-3 rounded-[14px] border border-se-fresh-line bg-se-fresh-soft p-3">
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-se-fresh-deep" />
                      <p className="text-sm text-se-ink2">
                        Based on the handler&apos;s age, they are eligible for{' '}
                        <span className="font-medium text-se-ink">{availableClasses[0].classDefinition.name}</span>.
                        This has been automatically selected.
                      </p>
                    </div>
                  )}
                  {availableClasses.length > 0 ? (
                    <ClassGroup
                      title="Junior Handler Classes"
                      classes={availableClasses}
                      selectedIds={selectedClassIds}
                      onToggle={toggleClass}
                      getAgeEligibility={null}
                      feeOverride={show.juniorHandlerFee ?? undefined}
                    />
                  ) : (
                    <div className="flex gap-3 rounded-[14px] border border-se-honey-line bg-se-honey-soft p-3">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-se-honey-deep" />
                      <p className="text-sm text-se-honey-ink">
                        No handling classes match the handler&apos;s age. Go back and check the date of birth.
                      </p>
                    </div>
                  )}
                </>
              )}

              {/* Fee-tier explainer — RKC shows only (SV/WUSV uses a flat
                  per-dog-per-class fee, no first/subsequent tier). */}
              {cart.activeEntry?.entryType === 'standard' &&
                show?.showRuleset !== 'wusv' &&
                show != null &&
                classPickerFeeHint(show, discountGroups ?? []) != null && (
                  <div className="mt-3 flex items-center justify-center gap-2 text-center text-[12.5px] text-se-ink3">
                    <Info className="size-3.5 shrink-0" />
                    {/* ONE owner for fee wording (fee bands): lib/fee-wording. */}
                    {classPickerFeeHint(show, discountGroups ?? [])}
                  </div>
                )}
              {/* Late online entry surcharge — said BEFORE the review step so
                  it is never a surprise (lib/fee-wording). */}
              {cart.activeEntry?.entryType === 'standard' &&
                show != null &&
                lateEntrySurchargeSentence(show) != null && (
                  <div className="mt-1 flex items-center justify-center gap-2 text-center text-[12.5px] text-se-ink3">
                    <Info className="size-3.5 shrink-0" />
                    {lateEntrySurchargeSentence(show)}
                  </div>
                )}

              {/* NFC option — RKC-only concept. Hidden for SV shows
                  (Amanda 2026-05-20). */}
              {cart.activeEntry?.entryType === 'standard' && show?.showRuleset !== 'wusv' && (
                <>
                  <Separator className="bg-se-line" />
                  <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-[14px] border border-se-line bg-se-surface p-3">
                    <Checkbox
                      checked={isNfc}
                      onCheckedChange={(checked) => setIsNfc(checked === true)}
                    />
                    <div>
                      <span className="font-medium text-se-ink">Not For Competition (NFC)</span>
                      <p className="text-sm text-se-ink3">
                        Enter classes for experience only, not competing for awards.
                      </p>
                    </div>
                  </label>
                </>
              )}
            </>
          )}

          {/* Running total */}
          <div className="sticky bottom-16 md:bottom-0 rounded-none border-0 border-t border-se-line2 bg-se-surface px-4 pt-3 pb-1.5 shadow-none">
            <div className="flex items-center gap-3">
              <div>
                <p className="text-xs text-se-ink3">
                  {selectedClassIds.length} class
                  {selectedClassIds.length !== 1 ? 'es' : ''}
                  {cart.activeEntry?.dogName ? ` · ${cart.activeEntry.dogName}` : ''}
                </p>
                <p key={selectedTotal} className="se-total-pop text-[26px] font-bold leading-none tracking-[-0.015em] text-se-ink">{formatCurrency(selectedTotal)}</p>
                {regionalDiscountsAvailable && !isNfc && !isJuniorHandler && selectedTotal > 0 && (
                  <p className="mt-1 text-[11px] leading-tight text-se-ink3">
                    Any membership discount is applied on the next page
                  </p>
                )}
              </div>
              <SEButton
                variant="fresh"
                className="ml-auto max-w-[200px] flex-1"
                onClick={handleConfirmClasses}
                disabled={
                  (selectedClassIds.length === 0 && !isNfc) ||
                  (dogUnder6Months && !isNfc) ||
                  entryBlocked
                }
              >
                {cart.editingExisting ? 'Update' : 'Review entry'}
                <ArrowRight className="size-[17px]" />
              </SEButton>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Step: Cart Review */}
      {cart.step === 'cart_review' && (
        <div key={cart.step} className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-[160ms] motion-reduce:animate-none">
          <StepHeading>{isExtrasOnly ? 'Choose your extras' : 'Review your entries'}</StepHeading>

          {/* Show info — rich summary */}
          <SECard className="p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-base font-bold text-se-ink">{show.name}</p>
                {show.showType && (
                  <Chip className="mt-1">{displayShowTypeLabel(show.showType, show.showRuleset)}</Chip>
                )}
              </div>
            </div>
            <div className="mt-3 space-y-1.5 text-sm text-se-ink2">
              <div className="flex items-center gap-2">
                <CalendarDays className="size-3.5 shrink-0 text-se-ink3" />
                {format(parseISO(show.startDate), 'EEEE d MMMM yyyy')}
              </div>
              {show.venue && (
                <div className="flex items-center gap-2">
                  <MapPin className="size-3.5 shrink-0 text-se-ink3" />
                  {show.venue.name}{show.venue.postcode ? `, ${show.venue.postcode}` : ''}
                </div>
              )}
              {show.organisation && (
                <div className="flex items-center gap-2">
                  <Ticket className="size-3.5 shrink-0 text-se-ink3" />
                  {(show.organisation as { name?: string }).name}
                </div>
              )}
              {show.secretaryEmail && (
                <a
                  href={`mailto:${show.secretaryEmail}?subject=Entry query — ${show.name}`}
                  className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-se-fresh-deep hover:underline"
                >
                  <Mail className="size-3" />
                  Contact show secretary
                </a>
              )}
            </div>
          </SECard>

          {/* Cart entries */}
          {cart.entries
            .filter((e) => e.classIds.length > 0 || e.isNfc)
            .map((entry) => (
              <SECard key={entry.id} className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-base font-bold text-se-ink">
                      {entry.entryType === 'standard'
                        ? entry.dogName ?? 'Dog'
                        : `Junior Handler: ${entry.handlerName}`}
                    </p>
                    {entry.breedName && (
                      <p className="text-sm text-se-ink3">{entry.breedName}</p>
                    )}
                  </div>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      aria-label="Edit entry"
                      className="flex size-11 shrink-0 items-center justify-center rounded-full text-se-ink2 hover:bg-se-paper2"
                      onClick={() => cart.editEntry(entry.id)}
                    >
                      <Pencil className="size-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Remove entry"
                      className="flex size-11 shrink-0 items-center justify-center rounded-full text-destructive hover:bg-se-paper2"
                      onClick={() => cart.removeEntry(entry.id)}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                </div>
                <div className="mt-2 space-y-2 text-sm">
                  {entry.entryType === 'junior_handler' && entry.handlerDob && show?.startDate && (
                    <div className="flex flex-wrap gap-2">
                      <Chip tone="fresh">
                        Age on show day: {handlerAgeYearsOnDate(entry.handlerDob, show.startDate)} years
                      </Chip>
                      {entry.handlerKcNumber && (
                        <Chip>Membership: {entry.handlerKcNumber}</Chip>
                      )}
                    </div>
                  )}
                  {entry.classNames.length > 0 ? (
                    <ul className="space-y-0.5 text-se-ink3">
                      {entry.classNames.map((name, i) => (
                        <li key={i}>{name}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-se-ink3">
                      {entry.classIds.length} class
                      {entry.classIds.length !== 1 ? 'es' : ''}
                    </p>
                  )}
                  {entry.isNfc && (
                    <p className="text-xs font-semibold text-se-honey-deep">NOT FOR COMPETITION</p>
                  )}
                  {/* RKC paperwork still pending — this dog, this show only */}
                  {entry.entryType === 'standard' && (
                    <RegistrationFlagsField
                      idPrefix={`regflags-${entry.id}`}
                      showAtc={atcAppliesToShow(show?.showRuleset)}
                      value={{
                        naf: entry.naf ?? false,
                        taf: entry.taf ?? false,
                        cnaf: entry.cnaf ?? false,
                        atcNumber: entry.atcNumber ?? '',
                      }}
                      onChange={(next) => cart.setRegistrationFlags(entry.id, next)}
                    />
                  )}
                  {/* Regional shows: may this dog be in its sire's or dam's
                      Progeny Group? Unticked unless they tick it. */}
                  {progenyGroupConsentAsked({
                    showRuleset: show?.showRuleset,
                    entryType: entry.entryType,
                    hasDog: !!entry.dogId,
                  }) && (
                    <ProgenyConsentCheckbox
                      id={`progeny-${entry.id}`}
                      checked={entry.progenyGroupConsent ?? false}
                      onChange={(consent) => cart.setProgenyConsent(entry.id, consent)}
                    />
                  )}
                  <p className="font-bold text-se-ink">{formatCurrency(reviewFeeByEntryId.get(entry.id) ?? entry.totalFee)}</p>
                </div>
              </SECard>
            ))}

          {/* Add another — not when buying extras with no dog */}
          {!isExtrasOnly && addDogsButtons}

          {/* Sundry items (catalogues, memberships, donations, etc.) — shown BEFORE total.
              Wrapped in an accent panel so the add-ons (esp. the catalogue) aren't
              missed in the entry flow (Mandy/Michael, 2026-06-25). */}
          {isExtrasOnly && sundryItemsData && sundryItemsData.length === 0 && (
            <SECard className="p-4 text-sm text-se-ink2">
              There are no extras on sale for this show at the moment.
            </SECard>
          )}
          {sundryItemsData && sundryItemsData.length > 0 && (
            <div className="space-y-3 rounded-[14px] border-2 border-se-fresh-line bg-se-fresh-soft p-4 shadow-sm">
              <h3 className="text-base font-bold text-se-ink">{isExtrasOnly ? 'Extras for this show' : 'Add to your entry'}</h3>
              <p className="-mt-1 text-xs text-se-ink3">
                {isExtrasOnly
                  ? 'Tick what you would like, or use the + and − buttons to choose how many.'
                  : "Optional extras for this show — don't forget to pre-order your catalogue. You won't be able to add these after you've paid."}
              </p>
              {sundryItemsData.map((item) => {
                // Kennel Groups: each group is its own basket line
                // with its dogs, added through the group form.
                if (isGroupKind(item.kind)) {
                  return (
                    <GroupExtrasPanel
                      key={item.id}
                      item={item}
                      groups={cart.groupBookings.filter((g) => g.sundryItemId === item.id)}
                      onAdd={(details) =>
                        cart.addGroupBooking({ sundryItemId: item.id, name: item.name, unitPrice: item.priceInPence, details })
                      }
                      onUpdate={(id, details) => cart.updateGroupBooking(id, { details })}
                      onRemove={(id) => cart.removeGroupBooking(id)}
                    />
                  );
                }
                const inCart = cart.sundryItems.find((s) => s.sundryItemId === item.id);
                const isCheckbox = item.maxPerOrder === 1;

                if (isCheckbox) {
                  return (
                    <label key={item.id} className="flex cursor-pointer items-start gap-3 rounded-[14px] border border-se-line bg-se-surface p-3">
                      <Checkbox
                        checked={!!inCart}
                        onCheckedChange={(checked) => {
                          if (checked) {
                            cart.setSundryItem({
                              sundryItemId: item.id,
                              name: item.name,
                              quantity: 1,
                              unitPrice: item.priceInPence,
                              maxPerOrder: item.maxPerOrder,
                              kind: item.kind,
                            });
                          } else {
                            cart.removeSundryItem(item.id);
                          }
                        }}
                        className={cn('mt-0.5 rounded-[6px] border-se-line2', SE_CHECKED_CHECKBOX_CLASS)}
                      />
                      <div className="flex-1">
                        <span className="text-sm font-medium text-se-ink">{item.name}</span>
                        <span className="ml-2 text-sm text-se-ink3">
                          {formatCurrency(item.priceInPence)}
                        </span>
                        {item.description && (
                          <p className="text-xs text-se-ink3 mt-0.5">{item.description}</p>
                        )}
                      </div>
                    </label>
                  );
                }

                // Quantity stepper for items with maxPerOrder > 1 or unlimited
                const qty = inCart?.quantity ?? 0;
                const max = item.maxPerOrder;

                return (
                  <div key={item.id} className="flex items-center justify-between gap-3 rounded-[14px] border border-se-line bg-se-surface p-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-se-ink">{item.name}</p>
                      {item.description && (
                        <p className="text-xs text-se-ink3 mt-0.5">{item.description}</p>
                      )}
                      <p className="text-xs text-se-ink3">
                        {formatCurrency(item.priceInPence)} each
                        {max ? ` · max ${max}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="Decrease quantity"
                        disabled={qty === 0}
                        className="flex size-10 shrink-0 items-center justify-center rounded-full text-se-ink2 shadow-[inset_0_0_0_1px_#d7cfba] disabled:opacity-40"
                        onClick={() => {
                          if (qty <= 1) {
                            cart.removeSundryItem(item.id);
                          } else {
                            cart.setSundryItem({
                              sundryItemId: item.id,
                              name: item.name,
                              quantity: qty - 1,
                              unitPrice: item.priceInPence,
                              maxPerOrder: item.maxPerOrder,
                              kind: item.kind,
                            });
                          }
                        }}
                      >
                        <Minus className="size-4" />
                      </button>
                      <span className="w-6 text-center text-sm font-medium text-se-ink">{qty}</span>
                      <button
                        type="button"
                        aria-label="Increase quantity"
                        disabled={max != null && qty >= max}
                        className="flex size-10 shrink-0 items-center justify-center rounded-full text-se-ink2 shadow-[inset_0_0_0_1px_#d7cfba] disabled:opacity-40"
                        onClick={() => {
                          cart.setSundryItem({
                            sundryItemId: item.id,
                            name: item.name,
                            quantity: qty + 1,
                            unitPrice: item.priceInPence,
                            maxPerOrder: item.maxPerOrder,
                            kind: item.kind,
                          });
                        }}
                      >
                        <Plus className="size-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Discount group declaration — only when the show offers groups */}
          {!isExtrasOnly && !regionalCfg && discountGroups && discountGroups.length > 0 && (
            <SECard className="p-4">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-se-ink">Are you eligible for a discount?</p>
                <p className="text-xs text-se-ink3">
                  Tick the option that applies to you. By checking it you confirm you qualify.
                </p>
              </div>
              <div className="mt-3 space-y-2">
                {discountGroups.map((g) => (
                  <label key={g.id} className="flex cursor-pointer items-start gap-3 rounded-[10px] border border-se-line p-3 hover:bg-se-paper2/60">
                    <input
                      type="radio"
                      name="discount-group"
                      checked={cart.discountGroupId === g.id}
                      onChange={() => cart.setDiscountGroup(g.id)}
                      className="mt-0.5 size-4 cursor-pointer accent-se-green"
                    />
                    <span className="text-sm">
                      <span className="font-medium text-se-ink">I am a {asRole(g.label)}</span>
                      <span className="ml-2 text-xs text-se-ink3">
                        {show && discountGroupFeeHint(show, discountGroups, g)}
                      </span>
                    </span>
                  </label>
                ))}
                <label className="flex cursor-pointer items-start gap-3 rounded-[10px] border border-se-line p-3 hover:bg-se-paper2/60">
                  <input
                    type="radio"
                    name="discount-group"
                    checked={cart.discountGroupId === null}
                    onChange={() => cart.setDiscountGroup(null)}
                    className="mt-0.5 size-4 cursor-pointer accent-se-green"
                  />
                  <span className="text-sm font-medium text-se-ink">None of the above (standard rate)</span>
                </label>
              </div>
            </SECard>
          )}

          {/* Regional (SV/WUSV) membership + first-time + donation. The tiered
              per-dog fees are applied automatically; these switches choose the
              member column / free first-time entry and add a donation. */}
          {regionalCfg && !isExtrasOnly && (
            <div className="space-y-4 rounded-lg border bg-card p-4">
              <div className="space-y-1">
                <p className="text-sm font-semibold">Membership &amp; extras</p>
                <p className="text-xs text-muted-foreground">
                  Tick anything that applies — by ticking you confirm you qualify.
                </p>
              </div>

              {/* Membership options → member rates */}
              <div className="space-y-2">
                {regionalMemberships.map((m) => (
                  <label
                    key={m.label}
                    className="flex min-h-[2.75rem] cursor-pointer items-start gap-3 rounded-md border p-3 hover:bg-muted/30"
                  >
                    <input
                      type="radio"
                      name="regional-membership"
                      checked={regionalMembership === m.label}
                      onChange={() => setRegionalMembership(m.label)}
                      className="mt-0.5 size-4 cursor-pointer"
                    />
                    <span className="text-sm font-medium">I am a {asRole(m.label)}</span>
                  </label>
                ))}
                <label className="flex min-h-[2.75rem] cursor-pointer items-start gap-3 rounded-md border p-3 hover:bg-muted/30">
                  <input
                    type="radio"
                    name="regional-membership"
                    checked={regionalMembership === null}
                    onChange={() => {
                      setRegionalMembership(null);
                      setRegionalMembershipNumber('');
                    }}
                    className="mt-0.5 size-4 cursor-pointer"
                  />
                  <span className="text-sm font-medium">Not a member (standard rate)</span>
                </label>
              </div>

              {/* Membership number — shown when the chosen membership needs one */}
              {regionalMembership &&
                regionalMemberships.find((m) => m.label === regionalMembership)?.requiresNumber && (
                  <div className="space-y-1">
                    <label className="text-xs font-medium">
                      {regionalMembership} number <span className="text-destructive">*</span>
                    </label>
                    <input
                      type="text"
                      value={regionalMembershipNumber}
                      onChange={(e) => setRegionalMembershipNumber(e.target.value)}
                      placeholder="Your membership number"
                      className={cn(
                        'h-11 w-full rounded-md border px-3 text-sm',
                        membershipNumberMissing && 'border-destructive',
                      )}
                    />
                    {membershipNumberMissing && (
                      <p className="text-xs text-destructive">
                        Please enter your membership number to use the member rate.
                      </p>
                    )}
                  </div>
                )}

              {/* First-time exhibitor */}
              {regionalCfg.firstTimeEnabled && (
                <label className="flex min-h-[2.75rem] cursor-pointer items-start gap-3 rounded-md border p-3 hover:bg-muted/30">
                  <input
                    type="checkbox"
                    checked={regionalFirstTime}
                    onChange={(e) => setRegionalFirstTime(e.target.checked)}
                    className="mt-0.5 size-4 cursor-pointer"
                  />
                  <span className="text-sm">
                    <span className="font-medium">This is my first time exhibiting</span>
                    <span className="ml-2 text-xs text-muted-foreground">
                      {(regionalCfg.firstTimeFeePence ?? 0) === 0
                        ? 'first dog free'
                        : `${formatCurrency(regionalCfg.firstTimeFeePence ?? 0)} for your first dog`}
                    </span>
                  </span>
                </label>
              )}

              {/* Discretionary donation */}
              {regionalCfg.donationsEnabled && (
                <div className="space-y-2 rounded-md border border-dashed p-3">
                  <p className="text-sm font-medium">Add a donation (optional)</p>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-muted-foreground">£</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.50"
                        value={donationPounds}
                        onChange={(e) => setDonationPounds(e.target.value)}
                        placeholder="0.00"
                        className="h-11 w-28 rounded-md border px-3 text-sm"
                      />
                    </div>
                    <input
                      type="text"
                      value={donationAffix}
                      onChange={(e) => setDonationAffix(e.target.value)}
                      placeholder="Kennel affix to thank (optional)"
                      className="h-11 flex-1 rounded-md border px-3 text-sm"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Multi-dog savings banner */}
          {feePreview?.multiDogApplied && feePreview.multiDogSavings > 0 && (
            <div className="rounded-[14px] border border-se-fresh-line bg-se-fresh-soft px-4 py-3 text-sm text-se-ink">
              <p className="font-medium">
                Multi-dog discount applied — saving {formatCurrency(feePreview.multiDogSavings)}
              </p>
              <p className="mt-0.5 text-xs text-se-ink2">
                {(packagePriorStanding?.payingDogCount ?? 0) > 0
                  ? `Your ${packagePriorStanding!.payingDogCount} ${packagePriorStanding!.payingDogCount === 1 ? 'dog' : 'dogs'} already entered count too — ${feePreview.showPayingDogCount} dogs at this show in total.`
                  : `You've entered ${feePreview.payingDogCount} dogs in paying classes.`}
              </p>
            </div>
          )}

          {/* Grand total with breakdown */}
          <div className="rounded-[16px] border border-se-line bg-se-paper2 p-3 sm:p-4">
            <div className="space-y-1.5">
              {!isExtrasOnly && (
              <div className="flex justify-between text-sm text-se-ink3">
                <span>
                  {cart.entries.filter((e) => e.classIds.length > 0 || e.isNfc).length} entr
                  {cart.entries.filter((e) => e.classIds.length > 0 || e.isNfc).length !== 1 ? 'ies' : 'y'}
                </span>
                <span>{formatCurrency(feePreview?.total ?? cart.entriesTotal)}</span>
              </div>
              )}
              {/* Visible rate — Paula Ingham ticked "I am a Member" but her
                  order still charged the standard rate (28 Aug) and nothing
                  on screen would have told her. Only shown when the show
                  actually offers discount groups, matching the tick-box
                  above. Calm, no nagging — a plain statement either way. */}
              {!isExtrasOnly && !regionalCfg && discountGroups && discountGroups.length > 0 && (
                <div className="flex justify-between text-sm">
                  {cart.discountGroupId ? (
                    <span className="font-medium text-se-green">
                      Member rate applied — {discountGroups.find((g) => g.id === cart.discountGroupId)?.label ?? ''}
                    </span>
                  ) : (
                    <span className="text-se-ink3">
                      Standard rate — tick &quot;I am a member&quot; above if that&apos;s you
                    </span>
                  )}
                </div>
              )}
              {/* Late online entry surcharge — its own line (lib/fee-wording). */}
              {!isExtrasOnly && (feePreview?.lateEntrySurchargePence ?? 0) > 0 && (
                <div className="flex justify-between gap-3 text-sm text-se-ink3">
                  <span className="min-w-0">
                    {lateEntryChargeLine(feePreview!.lateEntrySurchargePence, feePreview!.lateEntrySurchargeDogCount)}
                  </span>
                  <span className="shrink-0">{formatCurrency(feePreview!.lateEntrySurchargePence)}</span>
                </div>
              )}
              {cart.sundryTotal > 0 && (
                <div className="flex justify-between text-sm text-se-ink3">
                  <span>{isExtrasOnly ? 'Extras' : 'Add-ons'}</span>
                  <span>{formatCurrency(cart.sundryTotal)}</span>
                </div>
              )}
              {donationPence > 0 && (
                <div className="flex justify-between text-sm text-se-ink3">
                  <span>Donation</span>
                  <span>{formatCurrency(donationPence)}</span>
                </div>
              )}
              {previewPlatformFee > 0 && (
                <div className="flex justify-between text-sm text-se-ink3">
                  <span>
                    Platform fee <span className="text-xs opacity-75">(£1 + 1%)</span>
                  </span>
                  <span>{formatCurrency(previewPlatformFee)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-se-line2 pt-1.5 text-sm font-bold text-se-ink sm:text-base">
                <span>Grand Total</span>
                <span>{formatCurrency(previewGrandTotal)}</span>
              </div>
            </div>
          </div>

          {/* Signed out, buying extras only: who to send the receipt to. Name
              and email, no password (slice 2, Mandy 15 Oct 2026). */}
          {isExtrasOnly && signedOut && (
            <SECard className="space-y-3 p-4">
              <div>
                <h3 className="text-base font-bold text-se-ink">Your details</h3>
                <p className="mt-0.5 text-sm text-se-ink3">We&apos;ll email your receipt here.</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="buyer-name">Your name</Label>
                <Input
                  id="buyer-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  value={cart.buyer?.name ?? ''}
                  onChange={(e) => cart.setBuyer({ name: e.target.value, email: cart.buyer?.email ?? '' })}
                  className="h-11 text-base"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="buyer-email">Your email</Label>
                <Input
                  id="buyer-email"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  value={cart.buyer?.email ?? ''}
                  onChange={(e) => cart.setBuyer({ name: cart.buyer?.name ?? '', email: e.target.value })}
                  className="h-11 text-base"
                />
              </div>
              <p className="text-sm text-se-ink2">
                Already on Remi?{' '}
                <Link href={loginHref} className="font-semibold text-se-fresh-deep underline underline-offset-2">
                  Sign in
                </Link>
              </p>
            </SECard>
          )}

          {/* Second add-dog button — easier to find after scrolling through entries */}
          {!isExtrasOnly && cart.entries.length >= 2 && addDogsButtons}

          {/* Declaration — RKC wording for RKC shows, GSDL/WUSV placeholder
              wording for SV shows. Amanda 2026-05-20 will source the
              official SV declaration; until then a sensible placeholder
              that names the right ruleset. */}
          {!isExtrasOnly && (
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-se-ink">
              {show?.showRuleset === 'wusv' ? 'GSDL-BRG Declaration' : 'RKC Declaration'}
            </h3>
            <div className="max-h-40 overflow-y-auto rounded-[10px] border border-se-line bg-se-paper2 p-3 text-pretty text-xs leading-relaxed text-se-ink3">
              {entryDeclaration({
                isRegional: show?.showRuleset === 'wusv',
                startDate: show?.startDate,
              })}
            </div>
            <label className="flex cursor-pointer items-start gap-3">
              <Checkbox
                checked={healthDeclared && termsAccepted}
                onCheckedChange={(checked) => {
                  const val = checked === true;
                  setHealthDeclared(val);
                  setTermsAccepted(val);
                }}
                className={cn('mt-0.5 rounded-[6px] border-se-line2', SE_CHECKED_CHECKBOX_CLASS)}
              />
              <span className="text-sm font-medium leading-relaxed text-se-ink">
                I agree to the above declaration
              </span>
            </label>
          </div>
          )}

          {/* Privacy: right to withhold from catalogue — RKC F(1).11.b.(6)/(8).
              Not for extras only: no dog, so no catalogue entry to withhold. */}
          {!isExtrasOnly && (
          <SECard className="p-4">
            <label className="flex cursor-pointer items-start gap-3">
              <Checkbox
                checked={withholdFromPublication}
                onCheckedChange={(checked) => setWithholdFromPublication(checked === true)}
                className={cn('mt-0.5 rounded-[6px] border-se-line2', SE_CHECKED_CHECKBOX_CLASS)}
              />
              <span className="text-sm leading-relaxed">
                <span className="font-medium text-se-ink">Keep my name and address out of the catalogue</span>
                <span className="mt-1 block text-xs text-se-ink3">
                  Your dog&apos;s registered name and pedigree details will still appear — only your owner details will be withheld.
                  {show?.showRuleset !== 'wusv' && ' This is your right under Royal Kennel Club regulation F(1).11.b.'}
                </span>
              </span>
            </label>
          </SECard>
          )}

          {checkoutError && (
            <div className="rounded-[14px] bg-destructive/10 p-3 text-sm text-destructive">
              {checkoutError.message}
            </div>
          )}

          {/* Tell the user why the payment button is greyed out, so it never
              reads as a dead end (green review 2026-07-13). */}
          {!isExtrasOnly && (!termsAccepted || membershipNumberMissing) && (
            <p className="text-center text-xs text-se-ink3">
              {membershipNumberMissing
                ? 'Enter your membership number above to continue.'
                : 'Tick the box above to agree to the declaration, then you can continue.'}
            </p>
          )}

          <div className="flex gap-2">
            <SEButton
              variant="ghost"
              className="text-sm sm:text-base"
              onClick={() => {
                // Extras only: there is no dog to go back to — back to the
                // "What type of entry?" choice.
                if (isExtrasOnly) {
                  cart.setStep('entry_type');
                  return;
                }
                const lastEntry = cart.entries.filter((e) => e.classIds.length > 0 || e.isNfc).pop();
                if (lastEntry) {
                  cart.editEntry(lastEntry.id);
                }
              }}
            >
              <ChevronLeft className="size-4" />
              Back
            </SEButton>
            <SEButton
              variant="fresh"
              className="flex-1 text-sm sm:text-base"
              onClick={handleProceedToPayment}
              disabled={
                checkoutPending ||
                // Session still loading: don't guess which path we're on.
                sessionLoading ||
                // Signed out can only ever buy extras (the redirect effect
                // sends everything else to sign in).
                (signedOut && !isExtrasOnly) ||
                (signedOut && isExtrasOnly && !buyerDetailsValid(cart.buyer)) ||
                (isExtrasOnly
                  // Extras only: nothing to declare (no dog), so the only thing
                  // missing can be the extras themselves.
                  ? cart.extrasCount === 0
                  : !healthDeclared ||
                    !termsAccepted ||
                    // A membership that asks for a number must have one (regional).
                    membershipNumberMissing ||
                    // An entry is submittable if it has at least one class OR it's
                    // an NFC ("not for competition") entry — those deliberately have
                    // no classes. Mirrors the filter in handleProceedToPayment's
                    // mutation payload; previously they diverged and NFC-only carts
                    // were silently blocked here.
                    cart.entries.filter((e) => e.classIds.length > 0 || e.isNfc).length === 0)
              }
            >
              {checkoutPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Processing...
                </>
              ) : (
                <>
                  {/* Nothing ticked yet: say what to do, not "Free" — an empty
                      order isn't a free one. */}
                  {isExtrasOnly && cart.extrasCount === 0
                    ? 'Choose an extra above'
                    : signedOut && isExtrasOnly && !buyerDetailsValid(cart.buyer)
                      ? 'Add your name and email above'
                      : previewGrandTotal === 0
                      ? (isExtrasOnly ? 'Confirm Order — Free' : 'Confirm Entry — Free')
                      : <>Proceed to Payment &middot; {formatCurrency(previewGrandTotal)}</>}
                </>
              )}
            </SEButton>
          </div>
        </div>
      )}

      {/* Step: Payment — font-sans deliberately restores Inter here (the
          .show-exp wrapper's Hanken Grotesk otherwise cascades into every
          descendant); this whole block's markup is untouched, see notes. */}
      {cart.step === 'payment' && clientSecret && (
        <div className="space-y-6 font-sans">
          <h2 className="text-base font-semibold sm:text-lg">Payment</h2>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Pay {formatCurrency(paymentAmount)}
              </CardTitle>
              <CardDescription>Secure payment powered by Stripe</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {platformFeePence > 0 && (
                <div className="rounded-lg border bg-muted/30 p-3 text-sm">
                  <div className="flex justify-between text-muted-foreground">
                    <span>{isExtrasOnly ? 'Extras' : 'Entry fees'}</span>
                    <span>{formatCurrency(subtotalAmount - paidLateSurchargePence)}</span>
                  </div>
                  {paidLateSurchargePence > 0 && (
                    <div className="mt-1 flex justify-between text-muted-foreground">
                      <span>{LATE_ENTRY_CHARGE_LABEL}</span>
                      <span>{formatCurrency(paidLateSurchargePence)}</span>
                    </div>
                  )}
                  <div className="mt-1 flex justify-between text-muted-foreground">
                    <span>
                      Platform fee{' '}
                      <span className="text-xs opacity-75">(£1 + 1%)</span>
                    </span>
                    <span>{formatCurrency(platformFeePence)}</span>
                  </div>
                  <div className="mt-2 flex justify-between border-t pt-2 font-semibold text-foreground">
                    <span>Total</span>
                    <span>{formatCurrency(paymentAmount)}</span>
                  </div>
                </div>
              )}

              <StripeProvider clientSecret={clientSecret}>
                <PaymentForm
                  amount={paymentAmount}
                  onSuccess={handlePaymentSuccess}
                  onBack={() => {
                    cart.setStep('cart_review');
                    setClientSecret(null);
                    try { localStorage.removeItem(getPaymentKey(idOrSlug)); } catch { /* private mode */ }
                  }}
                />
              </StripeProvider>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Step: Confirmation */}
      {cart.step === 'confirmation' && isExtrasOnly && (
        <ExtrasOnlyConfirmation
          firstName={(session?.user?.name ?? cart.buyer?.name)?.trim().split(' ')[0]}
          userEmail={session?.user?.email ?? cart.buyer?.email?.trim()}
          signedIn={signedIn}
          showName={show.name}
          showSlugOrId={show.slug ?? idOrSlug}
          startDate={show.startDate}
          venueName={show.venue?.name}
          orderId={orderId}
          paymentAmount={paymentAmount}
          items={cart.sundryItems}
          groups={cart.groupBookings}
          catalogueNote={catalogueNoteFor(cartSundryKinds)}
          hasParking={includesParkingPass(cartSundryKinds)}
        />
      )}
      {cart.step === 'confirmation' && !isExtrasOnly && (() => {
        const confirmedEntries = cart.entries.filter((e) => e.classIds.length > 0 || e.isNfc);
        // First name / email come straight from the session, same pattern as
        // dashboard/page.tsx (`session?.user?.name?.split(' ')[0]`) — skipped
        // entirely if the session hasn't got them.
        const firstName = session?.user?.name?.split(' ')[0];
        const userEmail = session?.user?.email;
        // Existing, honest copy (no promised running-order email date — that
        // send doesn't exist). Show day only adds the doors time when the
        // show actually has one set.
        const timelineRows: [string, string][] = [
          ['Now', "You'll receive a confirmation email shortly with your entry details."],
          ['Before the show', 'Ring numbers and catalogue details will be emailed to you before the show.'],
          [
            'Show day',
            show.showOpenTime
              ? `Doors ${show.showOpenTime} — bring your entry confirmation.`
              : 'Bring your entry confirmation on show day.',
          ],
        ];

        return (
        <div key={cart.step} className="animate-in fade-in slide-in-from-bottom-2 duration-[160ms] motion-reduce:animate-none">
          {/* Confetti — one burst, fires once as this step mounts (POLISH #8).
              Self-contained: no-ops under prefers-reduced-motion and unmounts
              itself after ~1.2s. */}
          <Confetti />
          {/* Dark hero — full-bleed, no rounded corners */}
          <SEDarkPanel
            angle={178}
            className="px-5 pt-[10px] pb-[26px] text-center"
            glowPosition="-left-[50px] top-5"
            glowSize="size-[200px]"
            glowOpacity="opacity-25"
          >
            <div className="se-disc-spring-in relative mx-auto flex size-16 items-center justify-center rounded-full bg-se-fresh text-[#0e2c19] shadow-[0_16px_34px_-14px_rgba(0,0,0,0.55)]">
              <Check className="size-8" />
            </div>
            <h2 className={cn(SE_H, 'relative mt-3.5 text-balance text-[29px] text-se-cream')}>
              You&apos;re entered{firstName ? `, ${firstName}` : ''}!
            </h2>
            <p className="relative mt-1.5 text-[13.5px] text-se-cream/80">
              {confirmedEntries.length} {confirmedEntries.length === 1 ? 'entry' : 'entries'} &middot; {formatCurrency(paymentAmount)} paid
            </p>
            {userEmail && (
              <p className="relative mt-3 inline-flex items-center gap-1.5 text-xs text-se-cream/75">
                <Mail className="size-3.5" />
                Confirmation sent to {userEmail}
              </p>
            )}
          </SEDarkPanel>

          {/* Paper sheet — pulls up over the hero */}
          <div className="space-y-6 rounded-t-[22px] bg-se-paper px-4 pt-[18px] pb-7 -mt-0.5">
            {/* What happens next — timeline */}
            <div>
              <SecLabel>What happens next</SecLabel>
              <SECard className="px-[18px] py-1.5">
                {timelineRows.map(([k, t], i) => (
                  <div key={k} className={cn('flex items-baseline gap-[13px] py-3', i > 0 && 'border-t border-se-line')}>
                    <span className="w-[82px] shrink-0 text-[11px] font-bold uppercase tracking-[0.06em] text-se-honey-deep">
                      {k}
                    </span>
                    <span className="text-[13.5px] leading-[1.45] text-se-ink2">{t}</span>
                  </div>
                ))}
              </SECard>
            </div>

            {/* Share prompt — "Bring your ring-mates" */}
            {(() => {
              const standardEntries = cart.entries.filter(
                (e) => e.classIds.length > 0 && e.entryType === 'standard'
              );
              const dogLabel =
                standardEntries.length === 1
                  ? standardEntries[0]!.dogName ?? 'my dog'
                  : standardEntries.length > 1
                    ? 'my dogs'
                    : 'my entry';
              const showUrl = canonicalUrl(showHref({ id: idOrSlug, slug: show?.slug }));
              const shareText = `I've just entered ${dogLabel} into ${show?.name ?? 'a show'}! \u{1F415} ${showUrl}`;
              const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

              const trackShare = (channel: string) => {
                if (!show?.id) return;
                fetch('/api/share-events', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ showId: show.id, channel }),
                  keepalive: true,
                }).catch(() => {
                  // Fire-and-forget
                });
              };
              const fbShareUrl = `${showUrl}?src=facebook`;

              const clubName = show.organisation?.name ?? show.name;
              const clubInitials =
                clubName
                  .replace(/^(Mr|Mrs|Ms|Miss|Dr|Prof|Mx)\.?\s+/i, '')
                  .trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((p) => p[0]?.toUpperCase() ?? '')
                  .join('') || '?';
              const ringMatesHeadline = firstName
                ? `${firstName}'s going to the ${show.name}.`
                : `You're going to the ${show.name}.`;

              return (
                <div>
                  <SecLabel>Bring your ring-mates</SecLabel>
                  <SECard className="p-4">
                    <SEDarkPanel
                      angle={160}
                      className="rounded-[13px] p-[14px_16px]"
                      glowPosition="-right-[30px] -top-6"
                      glowSize="size-[120px]"
                      glowOpacity="opacity-30"
                    >
                      <div className="relative flex items-center gap-[9px]">
                        <span className="flex size-[30px] shrink-0 items-center justify-center overflow-hidden rounded-full shadow-[inset_0_0_0_1.5px_rgba(243,236,220,0.35)]">
                          {show.organisation?.logoUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={show.organisation.logoUrl} alt="" className="size-full object-cover" />
                          ) : (
                            <span className="text-[11px] font-bold text-se-cream">{clubInitials}</span>
                          )}
                        </span>
                        <Eyebrow className="text-se-fresh">{clubName}</Eyebrow>
                      </div>
                      <p className={cn(SE_H, 'relative mt-2.5 text-[19px]')}>{ringMatesHeadline}</p>
                      <p className="relative mt-[5px] text-xs text-se-cream/80">
                        {format(parseISO(show.startDate), 'd MMM yyyy')}
                        {show.venue?.name ? ` · ${show.venue.name}` : ''}
                        {show.entryCloseDate ? ` · entries close ${format(new Date(show.entryCloseDate), 'EEE d MMM')}` : ''}
                      </p>
                    </SEDarkPanel>

                    <div className="mt-3 flex gap-2">
                      <SEButton asChild variant="fresh" size="sm" className="flex-1">
                        <a
                          href={whatsappUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => trackShare('whatsapp')}
                        >
                          <svg className="size-[15px]" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
                          WhatsApp
                        </a>
                      </SEButton>
                      <SEButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="flex-1"
                        onClick={async () => {
                          trackShare('copy');
                          if (typeof navigator !== 'undefined' && navigator.share) {
                            try {
                              await navigator.share({
                                title: show?.name ?? 'Dog Show Entry',
                                text: `I've just entered ${dogLabel} into ${show?.name ?? 'a show'}! \u{1F415}`,
                                url: showUrl,
                              });
                              return;
                            } catch (e) {
                              if ((e as Error).name === 'AbortError') return;
                            }
                          }
                          try {
                            await navigator.clipboard.writeText(shareText);
                            // In-place label morph is the feedback (POLISH
                            // #9) — no toast, aligned with share-kit.tsx's
                            // copy-link button.
                            setShareCopied(true);
                            setTimeout(() => setShareCopied(false), 1600);
                          } catch {
                            toast.error('Could not copy to clipboard');
                          }
                        }}
                      >
                        {shareCopied ? (
                          <Check className="size-4" />
                        ) : (
                          <LinkIcon className="size-[14px]" />
                        )}
                        {shareCopied ? 'Copied ✓' : 'Copy Link'}
                      </SEButton>
                      <SEButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="flex-1"
                        onClick={async () => {
                          trackShare('facebook');
                          // Mobile: FB app hijacks facebook.com URLs and shows
                          // a blank screen — copy the link instead (years-old
                          // Meta bug, no client-side fix). Desktop: no app to
                          // intercept so the web sharer works fine.
                          const mobile =
                            typeof navigator !== 'undefined' &&
                            /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
                          if (mobile) {
                            try {
                              await navigator.clipboard.writeText(fbShareUrl);
                              toast.success('Link copied — paste it into your Facebook post or group');
                            } catch {
                              toast.error('Could not copy the link. Long-press to copy it manually.');
                            }
                            return;
                          }
                          window.open(
                            `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(fbShareUrl)}`,
                            '_blank',
                            'noopener,noreferrer'
                          );
                        }}
                      >
                        <svg className="size-4" viewBox="0 0 24 24" fill="currentColor">
                          <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073" />
                        </svg>
                        Facebook
                      </SEButton>
                    </div>

                    <p className="mt-3 flex gap-[7px] text-[11.5px] leading-[1.45] text-se-ink3">
                      <Lock className="mt-0.5 size-[13px] shrink-0" />
                      Entirely your choice — it shares only what you see here, never your dog&apos;s details.
                    </p>
                  </SECard>
                </div>
              );
            })()}

            {/* Add to calendar — route already exists */}
            <SEButton asChild variant="ghost" size="sm" full className="mx-auto max-w-md">
              <a href={`/api/shows/${show.id}/calendar`}>
                <CalendarPlus className="size-[15px]" />
                Add show day to calendar
              </a>
            </SEButton>

            {/* Order details — kept extra, moved below the calendar button
                to the end of the flow (DEVIATIONS 4b) */}
            <SECard className="p-4">
              <div className="space-y-3 text-sm">
                {orderId && (
                  <div className="flex justify-between">
                    <span className="text-se-ink3">Order Reference</span>
                    <span className="font-mono font-medium text-se-ink">
                      {orderId.slice(0, 8).toUpperCase()}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-se-ink3">Entries</span>
                  <span className="text-se-ink">{confirmedEntries.length}</span>
                </div>
                {confirmedEntries.map((entry) => (
                  <div key={entry.id} className="space-y-1">
                    <div className="flex justify-between">
                      <span className="font-medium text-se-ink">
                        {entry.entryType === 'standard'
                          ? entry.dogName
                          : `JH: ${entry.handlerName}`}
                      </span>
                      <span className="text-se-ink3">{entry.classIds.length} classes</span>
                    </div>
                    {entry.classNames.length > 0 && (
                      <ul className="ml-1 space-y-0.5 text-xs text-se-ink3">
                        {entry.classNames.map((name, i) => (
                          <li key={i}>{name}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
                {/* Kennel Groups booked with the entry, with their dogs. */}
                {cart.groupBookings.length > 0 && (
                  <div className="space-y-2 border-t border-se-line pt-3">
                    {cart.groupBookings.map((g) => (
                      <GroupBookingSummary key={g.id} details={g.details} />
                    ))}
                  </div>
                )}
                <div className="flex justify-between border-t border-se-line pt-3 text-base font-bold text-se-ink">
                  <span>Paid</span>
                  <span>{formatCurrency(paymentAmount)}</span>
                </div>
              </div>
            </SECard>

            <div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
              <SEButton asChild variant="fresh" size="sm">
                <Link href="/entries">View My Entries</Link>
              </SEButton>
              <SEButton
                variant="ghost"
                onClick={() => {
                  cart.reset();
                  setHealthDeclared(false);
                  setTermsAccepted(false);
                  setClientSecret(null);
                  setOrderId(null);
                  cart.startNewEntry();
                }}
              >
                Enter More Dogs
              </SEButton>
            </div>

            {/* Catalogue note — printed (collect on the day) or online (Michael,
                2026-06-25). One component and one rule (catalogueNoteFor) for
                this screen, the no-dog confirmation and the receipt email. */}
            <CatalogueNote note={catalogueNoteFor(cartSundryKinds)} />
          </div>
        </div>
        );
      })()}
    </div>
  );
}

// ── Reusable ClassGroup component ──────────────────────────────

interface ShowClassItem {
  id: string;
  entryFee: number;
  sex: 'dog' | 'bitch' | null;
  breedId: string | null;
  classDefinition: {
    name: string;
    type: string;
    sortOrder: number;
    description: string | null;
    minAgeMonths: number | null;
    maxAgeMonths: number | null;
  };
}

/** Humanizes a class age-bound (in months) for the ineligible-reason pill.
 *  Round multiples of a year — e.g. Veteran's 84-month minimum — read far
 *  more naturally as "7 years" than "84 months". Anything not year-aligned
 *  (Puppy/Junior/etc. bounds) stays in months. */
function formatAgeBoundForReason(months: number): string {
  if (months >= 24 && months % 12 === 0) {
    return `${months / 12} years`;
  }
  return `${months} months`;
}

function ClassGroup({
  title,
  classes,
  selectedIds,
  onToggle,
  getAgeEligibility,
  eligibleClassNames,
  suggestedClassName,
  feeOverride,
  feeFor,
  dogName,
  hideFee,
  regionalTiers,
}: {
  title: string;
  classes: ShowClassItem[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  /** REQUIRED (nullable): the dog's age-eligibility checker. Pass null ONLY
   *  when age cannot apply (e.g. Junior Handler classes, which gate on the
   *  HANDLER'S age upstream). Optional would let a section silently skip the
   *  age lock — that is exactly the bug the secretary caught on the Special
   *  Classes section, so every ClassGroup must now state its choice. */
  getAgeEligibility: ((
    min: number | null,
    max: number | null
  ) => { ageMonths: number; eligible: boolean; failedBound: 'min' | 'max' | null } | null) | null;
  eligibleClassNames?: string[];
  suggestedClassName?: string | null;
  feeOverride?: number | null;
  /** What a class costs this dog when that is not simply the class's own
   *  price — first-entry fee bands (classCardFeePence). */
  feeFor?: (sc: ShowClassItem) => number;
  dogName?: string | null;
  /** Hide the per-class price — regional shows charge a tiered per-dog fee, not
   *  a per-class one, so a per-class amount here is misleading (Mandy 2026-07-05).
   *  Flat-priced special classes (Baby Puppy) are the exception — their price
   *  still shows when `regionalTiers` is provided (Mandy 2026-07-10). */
  hideFee?: boolean;
  regionalTiers?: RegionalFeeTier[] | null;
}) {
  const [showAllLocked, setShowAllLocked] = useState(false);

  // Split age-restricted classes into ones the dog is age-eligible for
  // (selectable, as before) and ones it isn't (shown locked-with-reason
  // rather than silently hidden). Any class carrying a min/max age band is
  // age-restricted regardless of type — a banded Special Award class (e.g.
  // "Special Yearling") is just as restricted as an 'age'/'sv_age' class
  // (see isAgeRestrictedClass). Sex/coat/AVNSC/JH-age filtering all happen
  // upstream (groupedClasses / availableClasses) before classes ever reach
  // this component, so those stay completely hidden — only age-based
  // ineligibility becomes a visible locked row here.
  const unlockedClasses: ShowClassItem[] = [];
  const lockedClasses: Array<{ sc: ShowClassItem; reason: string }> = [];
  for (const sc of classes) {
    const isAgeType = isAgeRestrictedClass(sc.classDefinition);
    const elig = isAgeType && getAgeEligibility
      ? getAgeEligibility(sc.classDefinition.minAgeMonths, sc.classDefinition.maxAgeMonths)
      : null;
    if (!elig || elig.eligible) {
      unlockedClasses.push(sc);
      continue;
    }
    const { minAgeMonths, maxAgeMonths } = sc.classDefinition;
    const reason = elig.failedBound === 'min'
      ? `Under ${formatAgeBoundForReason(minAgeMonths ?? 0)} on show day`
      : `Over ${formatAgeBoundForReason(maxAgeMonths ?? 0)} on show day`;
    lockedClasses.push({ sc, reason });
  }

  if (unlockedClasses.length === 0 && lockedClasses.length === 0) return null;

  const LOCKED_COLLAPSE_THRESHOLD = 4;
  const shouldCollapseLocked = lockedClasses.length > LOCKED_COLLAPSE_THRESHOLD;
  const visibleLocked = shouldCollapseLocked && !showAllLocked ? [] : lockedClasses;

  return (
    <div>
      <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-se-ink3">
        {title}
      </h3>
      <div className="rounded-[14px] border border-se-line bg-se-surface px-3.5 py-0.5">
        {unlockedClasses.map((sc, i) => {
          const isSelected = selectedIds.includes(sc.id);
          const isSuggested = suggestedClassName === sc.classDefinition.name;
          const isIneligible = eligibleClassNames && !eligibleClassNames.includes(sc.classDefinition.name);
          // A flat-priced special class (Baby Puppy) shows its price even on
          // regional shows where scale-priced classes hide theirs.
          const regionalFlatFee =
            hideFee && regionalTiers
              ? regionalClassFlatFee(
                  {
                    className: sc.classDefinition.name,
                    classType: sc.classDefinition.type,
                    entryFee: sc.entryFee,
                  },
                  regionalTiers,
                )
              : null;
          return (
            <label
              key={sc.id}
              className={cn(
                'flex cursor-pointer items-center gap-3 py-[11px]',
                i > 0 && 'border-t border-se-line',
                isIneligible && 'opacity-50',
              )}
            >
              <Checkbox
                checked={isSelected}
                onCheckedChange={() => onToggle(sc.id)}
                className={cn(
                  'size-6 sm:size-6 shrink-0 rounded-[7px] border-0 shadow-[inset_0_0_0_1.5px_var(--color-se-line2)] data-[state=checked]:shadow-none [&_svg]:size-[15px]',
                  SE_CHECKED_CHECKBOX_CLASS,
                )}
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <span className={cn('text-[14.5px]', isSelected ? 'font-semibold text-se-ink' : 'font-medium text-se-ink')}>
                    {sc.classDefinition.name.replace(/^SV\s+/, '')}
                    {sc.sex && (
                      <span className="ml-1">
                        {sc.sex === 'dog' ? 'Dog' : 'Bitch'}
                      </span>
                    )}
                    {/* Surface coat type on SV classes so secretaries +
                        exhibitors can distinguish the otherwise-identical
                        Adult Bitch (stock) and Adult Bitch (long_stock)
                        rows. Amanda 2026-05-20. */}
                    {(sc as { svCoatType?: 'stock' | 'long_stock' | null }).svCoatType && (
                      <span className="ml-1 text-se-ink3">
                        — {svCoatDisplayName((sc as { svCoatType?: 'stock' | 'long_stock' | null }).svCoatType)}
                      </span>
                    )}
                  </span>
                  {isIneligible && (
                    <span className="rounded-full px-2 py-0.5 text-[10.5px] text-se-ink3 shadow-[inset_0_0_0_1px_#e7e1d3]">
                      May not be eligible
                    </span>
                  )}
                </div>
                {isSuggested && (
                  <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-se-honey-soft px-2 py-0.5 text-[10.5px] font-bold text-se-honey-deep">
                    <Star className="size-[11px]" />
                    Recommended
                  </span>
                )}
                {sc.classDefinition.description && (
                  <p className="text-sm text-se-ink3">
                    {sc.classDefinition.description}
                  </p>
                )}
              </div>
              {(!hideFee || regionalFlatFee != null) && (
                <span className={cn('shrink-0 text-[14.5px] font-bold transition-colors duration-150', isSelected ? 'text-se-fresh-deep' : 'text-se-ink3')}>
                  {formatCurrency(regionalFlatFee ?? feeOverride ?? feeFor?.(sc) ?? sc.entryFee)}
                </span>
              )}
            </label>
          );
        })}

        {/* Age-ineligible classes: locked-with-reason rather than hidden,
            so exhibitors can see why a class is missing. Never selectable,
            never priced, never counted toward the total. */}
        {shouldCollapseLocked && (
          <button
            type="button"
            onClick={() => setShowAllLocked((v) => !v)}
            className={cn(
              'w-full py-2.5 text-left text-[12.5px] font-semibold text-se-ink3 underline underline-offset-2',
              unlockedClasses.length > 0 && 'border-t border-se-line',
            )}
          >
            {showAllLocked
              ? 'Hide'
              : `Show ${lockedClasses.length} classes ${dogName ?? 'this dog'} isn't eligible for`}
          </button>
        )}
        {visibleLocked.map(({ sc, reason }, i) => (
          <div
            key={sc.id}
            className={cn(
              'flex items-center gap-3 py-[11px] opacity-50',
              (i > 0 || unlockedClasses.length > 0 || (shouldCollapseLocked && showAllLocked)) &&
                'border-t border-se-line',
            )}
          >
            <div className="flex size-6 shrink-0 items-center justify-center rounded-[7px] shadow-[inset_0_0_0_1.5px_var(--color-se-line2)]">
              <Lock className="size-3 text-se-ink3" />
            </div>
            <div className="min-w-0 flex-1">
              <span className="text-[14.5px] font-medium text-se-ink3">
                {sc.classDefinition.name.replace(/^SV\s+/, '')}
                {sc.sex && <span className="ml-1">{sc.sex === 'dog' ? 'Dog' : 'Bitch'}</span>}
              </span>
            </div>
            <span className="shrink-0 whitespace-nowrap rounded-full bg-se-paper2 px-2.5 py-0.5 text-[11px] font-semibold text-se-ink3">
              {reason}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Limited show eligibility warning ──────────────────────────
function LimitedShowDogWarning({ dogId }: { dogId: string }) {
  const { status } = useSession();
  const { data } = trpc.dogs.checkLimitedShowEligibility.useQuery(
    { dogId },
    { enabled: status === 'authenticated' && !!dogId }
  );

  if (!data?.ineligible) return null;

  return (
    <div className="mt-1.5 flex gap-1.5 items-start">
      <AlertTriangle className="mt-0.5 size-3 shrink-0 text-destructive" />
      <p className="text-xs font-medium text-destructive">
        {data.reason}
      </p>
    </div>
  );
}
