'use client';

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Check,
  ChevronsUpDown,
  ChevronRight,
  Clock,
  ExternalLink,
  Eye,
  Heart,
  Info,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Save,
  Shield,
  Stethoscope,
  Trophy,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import type { ScheduleData } from '@/server/db/schema/shows';
import {
  isRkcJudgesWelfareStatement,
  RKC_STATEMENTS,
  RKC_STATEMENT_CATEGORIES,
} from '@/lib/rkc-statements';
import { arrivalAfterJudging, SHOW_TIMES } from '@/lib/show-times';
import { saveProblem } from '@/lib/save-problem';
import { buildBestAwards } from '@/lib/best-awards';
import { scheduleDefaultsNote } from '@/lib/schedule-defaults';
import { AwardsPicker } from '@/components/awards/awards-picker';
import { InlineHelp, type SectionHelpContent } from './section-help';
import { SE_H } from '@/components/show-experience/tokens';

const SECTION_HELP: Record<SectionId, SectionHelpContent> = {
  showday: {
    what: 'The timings for the day of the show. When the doors open, the deadline by which everyone must have arrived, when judging starts, and the vet on call if needed.',
    todo: [
      'Pick the time the show opens. This is when exhibitors can start arriving and finding their ring.',
      'Set the latest arrival time. After this, latecomers may not be allowed in to compete (RKC rules).',
      'Pick the time judging starts.',
      'Add the on-call vet contact (a vet who has agreed to be available during the show).',
    ],
    benefit: 'Set the times here and they flow straight through to the schedule, the catalogue, the entry confirmation emails, and the show page exhibitors see online. Change one time and it updates everywhere in seconds. No more correcting half a dozen documents because the hall booking shifted by an hour.',
    tip: 'These times go on the printed schedule, so exhibitors know when to turn up and when judging begins.',
  },
  people: {
    what: 'The people running the show. The officers (Chairman, Secretary, Treasurer, etc.) and the guarantors who underwrite the show financially. The RKC requires at least one guarantor on the schedule.',
    todo: [
      'Add the show manager (the person in overall charge on the day).',
      'Add the club officers, picking from your club roster or typing them in.',
      'Tick the box next to any officers who are guarantors. Champ shows need at least three; other shows need at least one.',
    ],
    benefit: 'Your club roster is remembered between shows. When you run the next one, the officers are already there waiting to be ticked. We also count the guarantors and warn you if you are below the RKC minimum, so the show licence does not come back rejected.',
    tip: 'If you have run shows before, the roster pre-fills the people you have used previously. You can add new ones any time.',
  },
  awards: {
    what: 'A description of the prizes and awards on offer at your show. This is the friendly summary that appears in the schedule, so exhibitors know what they could win.',
    todo: [
      'Write a short summary of what is on offer. For example, "Rosettes 1st to VHC. Trophies for Best of Breed, Best Puppy and Best Veteran."',
      'Add prize money if you offer it.',
      'If you are running a Best Veteran in Show competition, tick the box and write the eligibility wording (the RKC needs this in the schedule).',
    ],
    benefit: 'Type the awards once and they appear on the schedule, the catalogue, and any prize cards we print for you. Sponsors and trophies you set up elsewhere also flow through automatically, so there is no risk of one document saying something different from another.',
    tip: 'You do not need to list every sponsor or trophy here. There is a separate Sponsors section for that.',
  },
  venue: {
    what: 'How exhibitors find the venue and what they will find when they arrive. Directions, catering, what3words, future show dates, anything else worth knowing.',
    todo: [
      'Add directions or a postcode that helps people find the venue.',
      'Note any catering on site (a cafe, food trucks, etc).',
      'List any other shows your club has coming up. Exhibitors love knowing what is next.',
    ],
    benefit: 'Add the venue details once and exhibitors get them in three places: on the schedule, on the show page, and in their booking confirmation. No more answering the same "where exactly is the hall?" question by email a dozen times in the week before the show.',
    tip: 'What3words is a free service that gives any spot a three-word address. It is great for venues without a street address. Just type the three words separated by dots.',
  },
  regulations: {
    what: 'The official rules that apply to your show. Most of these are RKC rules that have to be on the schedule by law. Tick the ones that apply.',
    todo: [
      'Pick the country the show is in. This sets the right RKC docking statement.',
      'Tick whether the public can come in (free admission, paid, or no public).',
      'Tick if there is wet weather cover (indoor space if it rains).',
      'Tick if dogs will be benched. If yes, add the time they can be removed.',
      'Tick if you accept NFC (Not For Competition) entries.',
    ],
    benefit: 'The RKC wording is long, fiddly, and changes from time to time. We keep the latest version and add the right paragraphs to your schedule based on a few tick boxes. If the RKC updates the wording, your next schedule picks it up automatically. No more cross-referencing PDFs from the RKC website.',
    tip: 'When you are not sure, the RKC website has guidance on each of these. The wording on the schedule is generated for you so you do not have to write it.',
  },
};

// SV/WUSV regional shows run under GSDL British Regional Group / WUSV rules, not
// the RKC — so the help wording drops RKC-specific references (licences,
// guarantors, F-regulations) for those sections. Falls back to SECTION_HELP.
const SECTION_HELP_WUSV: Partial<Record<SectionId, SectionHelpContent>> = {
  showday: {
    ...SECTION_HELP.showday,
    todo: [
      'Pick the time the show opens. This is when exhibitors can start arriving and finding their ring.',
      'Set the latest arrival time. After this, latecomers may not be allowed in to compete.',
      'Pick the time judging starts.',
      'Add the on-call vet contact (a vet who has agreed to be available during the show).',
    ],
  },
  people: {
    what: 'The people running the show. The officers (Chairman, Secretary, Treasurer, etc.) and the event manager in overall charge on the day.',
    todo: [
      'Add the event manager (the person in overall charge on the day).',
      'Add the club officers, picking from your club roster or typing them in.',
    ],
    benefit: 'Your club roster is remembered between shows. When you run the next one, the officers are already there waiting to be ticked.',
    tip: 'If you have run shows before, the roster pre-fills the people you have used previously. You can add new ones any time.',
  },
  regulations: {
    what: 'The official rules that apply to your show. Tick the ones that apply and we add the right wording to your schedule.',
    todo: [
      'Pick the country the show is in.',
      'Tick whether the public can come in (free admission, paid, or no public).',
      'Tick if there is wet weather cover (indoor space if it rains).',
      'Tick if dogs will be benched. If yes, add the time they can be removed.',
    ],
    benefit: 'The required wording is long and fiddly. We keep the latest version and add the right paragraphs to your schedule based on a few tick boxes, so you do not have to write them.',
    tip: 'The wording on the schedule is generated for you, so you do not have to write it.',
  },
};

function sectionHelp(id: SectionId, isWusv: boolean): SectionHelpContent {
  return (isWusv && SECTION_HELP_WUSV[id]) || SECTION_HELP[id];
}

interface OfficerWithGuarantor {
  name: string;
  position: string;
  isGuarantor: boolean;
  address?: string;
}

interface ScheduleSettingsFormProps {
  showId: string;
  onSaved?: () => void;
}

// ── Section type ─────────────────────────────────────
type SectionId = 'showday' | 'people' | 'awards' | 'venue' | 'regulations';

const SECTIONS: { id: SectionId; label: string; icon: React.ElementType }[] = [
  { id: 'showday', label: 'Show Day', icon: Clock },
  { id: 'people', label: 'People', icon: Users },
  { id: 'awards', label: 'Awards', icon: Trophy },
  { id: 'venue', label: 'Venue & Info', icon: MapPin },
  { id: 'regulations', label: 'Regulations', icon: Shield },
];

const OFFICER_POSITIONS = [
  'President', 'Vice President', 'Chairman', 'Vice Chairman',
  'Honorary Secretary', 'Honorary Treasurer', 'Committee Member',
  'Show Manager', 'Show Secretary', 'Assistant Secretary',
  'Chief Steward', 'Ring Steward', 'Veterinary Surgeon',
  'Health & Safety Officer', 'First Aid Officer', 'Trophy Steward', 'Field Officer',
];

const COUNTRY_LABELS: Record<string, string> = {
  england: 'England',
  wales: 'Wales',
  scotland: 'Scotland',
  northern_ireland: 'Northern Ireland',
};

export function ScheduleSettingsForm({ showId, onSaved }: ScheduleSettingsFormProps) {
  const { data: existing, isLoading, isError: existingError } =
    trpc.secretary.getScheduleData.useQuery({ showId }, { retry: 2 });
  const { data: showData } = trpc.shows.getById.useQuery({ id: showId });
  const isWusvShow =
    (showData as { showRuleset?: 'rkc' | 'wusv' } | undefined)?.showRuleset === 'wusv';

  // Derive existing schedule data from showData as fallback if getScheduleData fails.
  // We must NOT use `existing ?? fallback` here — when the server legitimately returns
  // `null` (brand-new show, no scheduleData yet), `null ?? undefined` collapses to
  // `undefined`, the load effect treats it as "still loading", `hasLoaded` never flips
  // true, and autosave is silently disabled forever. Use an explicit undefined check
  // so null (a valid resolved value) flows through unchanged.
  const effectiveExisting =
    existing !== undefined
      ? existing
      : existingError
        ? ((showData?.scheduleData as typeof existing) ?? null)
        : undefined;

  const { data: previousData } = trpc.secretary.getPreviousScheduleData.useQuery(
    { showId },
    { enabled: effectiveExisting === null }  // Only fetch if this show definitively has no schedule data
  );
  const updateMutation = trpc.secretary.updateScheduleData.useMutation();
  const utils = trpc.useUtils();

  // Club people for roster picker
  const orgId = showData?.organisationId;
  const { data: clubPeople } = trpc.secretary.listOrgPeople.useQuery(
    { organisationId: orgId ?? '' },
    { enabled: !!orgId }
  );
  const [clubPickerOpen, setClubPickerOpen] = useState(false);

  // Which section is currently being edited (null = all summaries)
  const [editingSection, setEditingSection] = useState<SectionId | null>(null);

  // ── Form state ──
  const [country, setCountry] = useState<string>('england');
  const [publicAdmission, setPublicAdmission] = useState(false);
  const [wetWeather, setWetWeather] = useState(false);
  const [isBenched, setIsBenched] = useState(false);
  const [benchingRemovalTime, setBenchingRemovalTime] = useState('');
  const [acceptsNfc, setAcceptsNfc] = useState(true);
  const [judgedOnGroupSystem, setJudgedOnGroupSystem] = useState(false);
  const [latestArrivalTime, setLatestArrivalTime] = useState('');
  const [showOpenTime, setShowOpenTime] = useState('');
  const [judgingStartTime, setJudgingStartTime] = useState('');
  const [onCallVet, setOnCallVet] = useState('');
  const [firstAiders, setFirstAiders] = useState<string[]>([]);
  const [what3words, setWhat3words] = useState('');
  const [showManager, setShowManager] = useState('');
  const [reserveShowManager, setReserveShowManager] = useState('');
  const [officers, setOfficers] = useState<OfficerWithGuarantor[]>([]);
  const [bestAwards, setBestAwards] = useState<string[]>([]);
  const [awardsDescription, setAwardsDescription] = useState('');
  const [prizeMoney, setPrizeMoney] = useState('');
  const [directions, setDirections] = useState('');
  const [catering, setCatering] = useState('');
  const [futureShowDates, setFutureShowDates] = useState('');
  const [additionalNotes, setAdditionalNotes] = useState('');
  const [welcomeNote, setWelcomeNote] = useState('');
  const [outsideAttraction, setOutsideAttraction] = useState(false);
  const [hasBestVeteranInShow, setHasBestVeteranInShow] = useState(false);
  const [bestVeteranInShowEligibility, setBestVeteranInShowEligibility] = useState('');
  const [customStatements, setCustomStatements] = useState<string[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [appliedDefaults, setAppliedDefaults] = useState(false);

  // Load existing data OR smart defaults from previous show
  useEffect(() => {
    if (hasLoaded) return;
    if (!showData) return;
    // Wait for existing to resolve (undefined = still loading, null = no data)
    if (effectiveExisting === undefined) return;
    // If no saved data, wait for previous show defaults to load before proceeding
    if (effectiveExisting === null && previousData === undefined) return;

    // Source: this show's saved data, or previous show as defaults
    const sd = (effectiveExisting ?? previousData?.scheduleData) as ScheduleData | null | undefined;

    setCountry(sd?.country ?? 'england');
    setPublicAdmission(sd?.publicAdmission ?? false);
    setWetWeather(sd?.wetWeatherAccommodation ?? false);
    setIsBenched(sd?.isBenched ?? false);
    setBenchingRemovalTime(sd?.benchingRemovalTime ?? '');
    setAcceptsNfc(sd?.acceptsNfc ?? true);
    setJudgedOnGroupSystem(sd?.judgedOnGroupSystem ?? false);
    setLatestArrivalTime(sd?.latestArrivalTime ?? '');
    // Show-level fields: always prefer current show's data, fall back to previous show
    setShowOpenTime(showData?.showOpenTime ?? previousData?.showOpenTime ?? '');
    setJudgingStartTime(showData?.startTime ?? previousData?.startTime ?? '');
    setOnCallVet(showData?.onCallVet ?? previousData?.onCallVet ?? '');
    setWhat3words(sd?.what3words ?? '');
    setShowManager(sd?.showManager ?? '');
    setReserveShowManager(sd?.reserveShowManager ?? '');

    const existingOfficers = sd?.officers ?? [];
    const existingGuarantors = sd?.guarantors ?? [];
    const guarantorNames = new Set(existingGuarantors.map((g) => g.name));
    const guarantorAddresses = new Map(
      existingGuarantors.map((g) => [g.name, g.address ?? ''])
    );
    setOfficers(
      existingOfficers.map((o) => ({
        name: o.name,
        position: o.position,
        isGuarantor: guarantorNames.has(o.name),
        address: guarantorAddresses.get(o.name) ?? '',
      }))
    );

    setFirstAiders(sd?.firstAiders ?? []);
    // Which awards are given — pre-fill with the show-type canonical
    // defaults (src/lib/best-awards.ts, same source the catalogue/judges
    // book/results page draw from) so a never-configured show arrives with
    // the usual list already ticked, exactly what Mandy asked for
    // (2026-08-11). A previous show's saved list (via `sd` falling back to
    // previousData) wins when there is one, same as every other field here.
    setBestAwards(
      sd?.bestAwards && sd.bestAwards.length > 0
        ? sd.bestAwards
        : buildBestAwards(showData.showType, [], showData.showRuleset)
    );
    setAwardsDescription(sd?.awardsDescription ?? '');
    setPrizeMoney(sd?.prizeMoney ?? '');
    setDirections(sd?.directions ?? '');
    setCatering(sd?.catering ?? '');
    setFutureShowDates(sd?.futureShowDates ?? '');
    setAdditionalNotes(sd?.additionalNotes ?? '');
    setWelcomeNote(sd?.welcomeNote ?? '');
    setOutsideAttraction(sd?.outsideAttraction ?? false);
    setHasBestVeteranInShow(sd?.hasBestVeteranInShow ?? false);
    setBestVeteranInShowEligibility(sd?.bestVeteranInShowEligibility ?? '');
    setCustomStatements(sd?.customStatements ?? []);

    if (!effectiveExisting && previousData) {
      setAppliedDefaults(true);
    }

    setHasLoaded(true);
  }, [effectiveExisting, showData, previousData, hasLoaded]);

  // Belt-and-braces: if the main load useEffect raced past showData
  // (hasLoaded flipped true before the server column values arrived
  // from shows.getById), adopt the server values for show-level
  // fields on first showData tick. Uses a functional update so user
  // edits made in the meantime are preserved.
  const initialShowLevelHydratedRef = useRef(false);
  useEffect(() => {
    if (initialShowLevelHydratedRef.current) return;
    if (!showData) return;
    if (showData.showOpenTime) setShowOpenTime((prev) => prev || showData.showOpenTime!);
    if (showData.startTime) setJudgingStartTime((prev) => prev || showData.startTime!);
    if (showData.onCallVet) setOnCallVet((prev) => prev || showData.onCallVet!);
    initialShowLevelHydratedRef.current = true;
  }, [showData]);

  // ── Autosave ──
  // Two-pronged save:
  //   1. Debounced tRPC mutation while the form is mounted — gives us
  //      the Saving…/Saved status indicator and proper React Query
  //      cache invalidation on success.
  //   2. navigator.sendBeacon() to a dedicated REST endpoint on
  //      unmount — guaranteed delivery even when navigating away,
  //      because beacons survive page tear-down whereas tRPC's
  //      AbortController-backed fetch gets cancelled when the
  //      mutation observer is destroyed.
  // The debounce is short (350ms) so the loss window in the rare
  // case where neither path fires (network drop, browser crash) is
  // very small.
  const [lastAutoSavedAt, setLastAutoSavedAt] = useState<Date | null>(null);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'pending' | 'saving' | 'saved' | 'error'>('idle');
  /** What the server said when it refused a save, shown until one succeeds. */
  const [refusal, setRefusal] = useState<string | null>(null);
  const latestPayloadRef = useRef<{
    showOpenTime: string | undefined;
    judgingStartTime: string | undefined;
    onCallVet: string | undefined;
    scheduleData: ScheduleData;
  } | null>(null);
  // Track the last guarantor count we invalidated blockers for.
  // getPhaseBlockers / getChecklistAutoDetect are DB-heavy (5+ queries
  // each) and the only form field that actually moves the needle on
  // those queries is guarantor count. Without this gate, every 350ms
  // debounce tick re-invalidates and refetches both views while the
  // user types.
  const prevGuarantorCountRef = useRef<number | null>(null);

  useEffect(() => {
    const data: ScheduleData = {
      ...effectiveExisting,
      country: country as ScheduleData['country'],
      publicAdmission,
      wetWeatherAccommodation: wetWeather,
      isBenched,
      benchingRemovalTime: benchingRemovalTime || undefined,
      acceptsNfc,
      judgedOnGroupSystem,
      latestArrivalTime: latestArrivalTime || undefined,
      showManager: showManager || undefined,
      // Sent as-is (even '') so clearing it reaches the server — both save
      // paths MERGE, and an omitted key would leave the old name in place.
      reserveShowManager,
      officers: officers
        .filter((o) => o.name)
        .map((o) => ({ name: o.name, position: o.position })),
      guarantors: officers
        .filter((o) => o.name && o.isGuarantor)
        .map((o) => ({ name: o.name, address: o.address || undefined })),
      firstAiders: firstAiders.filter((n) => n.trim()).length > 0
        ? firstAiders.filter((n) => n.trim()).map((n) => n.trim())
        : undefined,
      bestAwards,
      awardsDescription: awardsDescription || undefined,
      prizeMoney: prizeMoney || undefined,
      what3words: what3words || undefined,
      directions: directions || undefined,
      catering: catering || undefined,
      futureShowDates: futureShowDates || undefined,
      additionalNotes: additionalNotes || undefined,
      welcomeNote: welcomeNote || undefined,
      outsideAttraction: outsideAttraction || undefined,
      hasBestVeteranInShow: hasBestVeteranInShow || undefined,
      bestVeteranInShowEligibility: hasBestVeteranInShow && bestVeteranInShowEligibility.trim()
        ? bestVeteranInShowEligibility.trim()
        : undefined,
      customStatements: customStatements.filter((s) => s.trim() && (isWusvShow || !isRkcJudgesWelfareStatement(s))).length > 0
        ? customStatements.filter((s) => s.trim() && (isWusvShow || !isRkcJudgesWelfareStatement(s)))
        : undefined,
    };
    const payload = {
      showOpenTime: showOpenTime || undefined,
      judgingStartTime: judgingStartTime || undefined,
      onCallVet: onCallVet || undefined,
      scheduleData: data,
    };
    if (!hasLoaded) return;

    // Only populate the ref AFTER initial hydration. If we set it
    // earlier, the unmount beacon can fire with the blank default
    // form state (officers=[], no showManager, etc.) when a user
    // navigates away mid-load — wiping their saved data. This bit
    // everyone on 2026-04-22 when Amanda's championship show lost
    // its officers list despite her having generated the schedule
    // PDF hours earlier.
    latestPayloadRef.current = payload;

    setAutoSaveStatus('pending');
    const guarantorCount = payload.scheduleData.guarantors?.length ?? 0;
    const timer = setTimeout(() => {
      setAutoSaveStatus('saving');
      updateMutation.mutateAsync({ showId, ...payload })
        .then(() => {
          setLastAutoSavedAt(new Date());
          setAutoSaveStatus('saved');
          setRefusal(null);
          // Keep the React Query cache in lockstep with what we just
          // wrote. Without this, navigating to /sponsors and back
          // rehydrates the form from stale cache → awards/prize-money
          // appear blank → next autosave propagates the blanks back
          // to the DB. See the matching setQueryData in the beacon
          // unmount cleanup below.
          utils.secretary.getScheduleData.setData({ showId }, payload.scheduleData);
          // Blocker views depend only on guarantor count from this
          // form — gate the invalidation so typing in other fields
          // doesn't refetch them repeatedly.
          if (prevGuarantorCountRef.current !== guarantorCount) {
            prevGuarantorCountRef.current = guarantorCount;
            utils.secretary.getPhaseBlockers.invalidate({ showId });
            utils.secretary.getChecklistAutoDetect.invalidate({ showId });
          }
        })
        .catch((err: unknown) => {
          setAutoSaveStatus('error');
          setRefusal(saveProblem(err));
        });
    }, 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hasLoaded, country, publicAdmission, wetWeather, isBenched, benchingRemovalTime,
    acceptsNfc, judgedOnGroupSystem, latestArrivalTime, showOpenTime, judgingStartTime,
    onCallVet, what3words, showManager, reserveShowManager, officers, firstAiders, bestAwards, isWusvShow, awardsDescription, prizeMoney,
    directions, catering, futureShowDates, additionalNotes, welcomeNote,
    outsideAttraction, hasBestVeteranInShow, bestVeteranInShowEligibility, customStatements,
  ]);

  // Flush the latest snapshot via navigator.sendBeacon when the form
  // unmounts (e.g. user clicks through to Sponsors). Beacons are
  // delivered by the browser even during navigation tear-down — they
  // bypass the AbortController abort that kills our normal tRPC
  // fetch when the React Query mutation observer is destroyed.
  useEffect(() => {
    return () => {
      const payload = latestPayloadRef.current;
      if (!payload) return;
      // Critical: mirror the beacon write into the React Query cache
      // synchronously. The beacon is fire-and-forget so we never get
      // a callback to invalidate; without this, when the user comes
      // back to /schedule the cached (stale) scheduleData wins the
      // hydration race and overwrites whatever they just typed.
      try {
        utils.secretary.getScheduleData.setData({ showId }, payload.scheduleData);
      } catch {
        // setData on an unmounted utils ref shouldn't throw, but
        // guard against edge cases — the beacon itself is what
        // actually persists the data.
      }
      if (typeof navigator === 'undefined' || !navigator.sendBeacon) return;
      try {
        const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
        navigator.sendBeacon(`/api/schedule-autosave/${showId}`, blob);
      } catch {
        // Beacon is best-effort; if it fails the user has already
        // navigated and we can't show anything anyway.
      }
    };
  }, [showId, utils]);

  // ── Derived counts ──
  const officerCount = officers.filter((o) => o.name).length;
  const guarantorCount = officers.filter((o) => o.isGuarantor).length;

  // ── Section completion checks ──
  const hasBeenSaved = !!effectiveExisting;
  const sectionStatus = useMemo(() => {
    if (!hasBeenSaved) {
      // Nothing saved yet — nothing is complete
      return { showday: false, people: false, awards: false, venue: false, regulations: false };
    }
    const showday = !!(showOpenTime && judgingStartTime);
    const people = !!(showManager && officerCount > 0);
    const awards = !!awardsDescription;
    const venue = !!(directions || what3words || catering);
    const regulations = !!country;
    return { showday, people, awards, venue, regulations };
  }, [hasBeenSaved, showOpenTime, judgingStartTime, showManager, officerCount, awardsDescription, directions, what3words, catering, country]);

  // Build the payload from current form state. Extracted so
  // both the explicit "Save Settings" button and the silent
  // save-on-section-close path can share it.
  const buildPayload = useCallback(() => {
    const data: ScheduleData = {
      ...effectiveExisting,
      country: country as ScheduleData['country'],
      publicAdmission,
      wetWeatherAccommodation: wetWeather,
      isBenched,
      benchingRemovalTime: benchingRemovalTime || undefined,
      acceptsNfc,
      judgedOnGroupSystem,
      latestArrivalTime: latestArrivalTime || undefined,
      showManager: showManager || undefined,
      // Sent as-is (even '') so clearing it reaches the server — both save
      // paths MERGE, and an omitted key would leave the old name in place.
      reserveShowManager,
      officers: officers
        .filter((o) => o.name)
        .map((o) => ({ name: o.name, position: o.position })),
      guarantors: officers
        .filter((o) => o.name && o.isGuarantor)
        .map((o) => ({ name: o.name, address: o.address || undefined })),
      firstAiders: firstAiders.filter((n) => n.trim()).length > 0
        ? firstAiders.filter((n) => n.trim()).map((n) => n.trim())
        : undefined,
      bestAwards,
      awardsDescription: awardsDescription || undefined,
      prizeMoney: prizeMoney || undefined,
      what3words: what3words || undefined,
      directions: directions || undefined,
      catering: catering || undefined,
      futureShowDates: futureShowDates || undefined,
      additionalNotes: additionalNotes || undefined,
      welcomeNote: welcomeNote || undefined,
      outsideAttraction: outsideAttraction || undefined,
      hasBestVeteranInShow: hasBestVeteranInShow || undefined,
      bestVeteranInShowEligibility: hasBestVeteranInShow && bestVeteranInShowEligibility.trim()
        ? bestVeteranInShowEligibility.trim()
        : undefined,
      customStatements: customStatements.filter((s) => s.trim() && (isWusvShow || !isRkcJudgesWelfareStatement(s))).length > 0
        ? customStatements.filter((s) => s.trim() && (isWusvShow || !isRkcJudgesWelfareStatement(s)))
        : undefined,
    };
    return {
      showId,
      showOpenTime: showOpenTime || undefined,
      judgingStartTime: judgingStartTime || undefined,
      onCallVet: onCallVet || undefined,
      scheduleData: data,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    effectiveExisting, country, publicAdmission, wetWeather, isBenched,
    benchingRemovalTime, acceptsNfc, judgedOnGroupSystem, latestArrivalTime,
    showOpenTime, judgingStartTime, onCallVet, what3words, showManager, reserveShowManager,
    officers, firstAiders, bestAwards, isWusvShow, awardsDescription, prizeMoney, directions, catering,
    futureShowDates, additionalNotes, welcomeNote, outsideAttraction,
    hasBestVeteranInShow, bestVeteranInShowEligibility,
    customStatements, showId,
  ]);

  /** Silent commit used when the user collapses / switches section.
   *  No toasts, no validation — just persists whatever they've entered
   *  so nothing is lost if they navigate to Sponsors next. */
  const saveSectionSilent = useCallback(async () => {
    if (!hasLoaded) return;
    try {
      const payload = buildPayload();
      await updateMutation.mutateAsync(payload);
      utils.secretary.getScheduleData.invalidate({ showId });
      utils.shows.getById.invalidate({ id: showId });
      const newGuarantorCount = payload.scheduleData.guarantors?.length ?? 0;
      if (prevGuarantorCountRef.current !== newGuarantorCount) {
        prevGuarantorCountRef.current = newGuarantorCount;
        utils.secretary.getPhaseBlockers.invalidate({ showId });
        utils.secretary.getChecklistAutoDetect.invalidate({ showId });
      }
    } catch {
      // swallow — user sees the in-form autosave indicator; a real
      // failure will also surface on the explicit Save Settings click
    }
  }, [hasLoaded, buildPayload, updateMutation, utils, showId]);

  async function handleSave() {
    if (!showOpenTime) {
      toast.error('Show opens at time is required');
      setEditingSection('showday');
      return;
    }
    if (!judgingStartTime) {
      toast.error('Judging commences time is required');
      setEditingSection('showday');
      return;
    }

    try {
      await updateMutation.mutateAsync(buildPayload());
      await Promise.all([
        utils.secretary.getScheduleData.invalidate({ showId }),
        utils.shows.getById.invalidate({ id: showId }),
        orgId ? utils.secretary.listOrgPeople.invalidate({ organisationId: orgId }) : Promise.resolve(),
      ]);
      toast.success('Schedule settings saved');
      setEditingSection(null);
      onSaved?.();
    } catch (err) {
      const problem = saveProblem(err);
      setRefusal(problem);
      toast.error(problem ?? 'Failed to save schedule settings');
    }
  }

  // ── Officer helpers ──
  function addOfficer() {
    setOfficers([...officers, { name: '', position: '', isGuarantor: false, address: '' }]);
  }
  function removeOfficer(idx: number) {
    setOfficers(officers.filter((_, i) => i !== idx));
  }
  function updateOfficer(idx: number, field: keyof OfficerWithGuarantor, value: string | boolean) {
    setOfficers(officers.map((o, i) => (i === idx ? { ...o, [field]: value } : o)));
  }
  function addFromClub(person: NonNullable<typeof clubPeople>[number]) {
    setOfficers([
      ...officers,
      {
        name: person.name,
        position: person.position ?? '',
        isGuarantor: person.isGuarantor,
        address: person.address ?? '',
      },
    ]);
    setClubPickerOpen(false);
  }

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 py-12 text-muted-foreground justify-center">
        <Loader2 className="size-4 animate-spin" />
        Loading schedule settings...
      </div>
    );
  }

  // Derived counts — used below and passed to child components
  // (defined earlier, near sectionStatus which depends on officerCount)
  const requiredGuarantors = showData?.showType === 'championship' ? 6 : 3;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className={cn(SE_H, 'text-lg')}>Schedule Settings</h2>
          <p className="text-sm text-muted-foreground">
            Configure your show schedule PDF.
            <span className="hidden sm:inline"> {isWusvShow ? 'The standard statements are auto-included.' : 'Mandatory RKC statements are auto-included.'}</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <AutoSaveIndicator status={autoSaveStatus} lastAutoSavedAt={lastAutoSavedAt} />
          <Button variant="outline" size="sm" asChild>
            <a href={`/api/schedule/${showId}`} target="_blank" rel="noopener noreferrer">
              <Eye className="size-4" />
              Preview PDF
            </a>
          </Button>
        </div>
      </div>

      {autoSaveStatus === 'error' && refusal && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-se-honey-line bg-se-honey-soft px-3 py-2.5 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-se-honey-deep" />
          <p className="text-se-honey-deep">
            <span className="font-semibold">Your changes are not saved yet.</span> {refusal} Please change it, and Remi will save everything on this page.
          </p>
        </div>
      )}

      <InlineHelp
        label="What is the schedule?"
        content={{
          what: 'The schedule is the official document you send to exhibitors before the show. It tells them the date, venue, classes, judges, fees, and the rules of the show. We create the PDF for you from the information you enter on this page.',
          todo: [
            'Click any section below to open it and fill in the details.',
            'Each section saves on its own as you type, so you can come back at any time.',
            'When you are happy, click Preview PDF at the top to see how it will look.',
            'Share the PDF link on social media or send it by email so exhibitors can read it.',
          ],
          benefit: 'No more sending Word files to the printer and waiting days for a proof. No more marking up paper copies in red pen. No more posting schedules out at your own cost. You type the details once and a polished PDF is ready to download or share in seconds. Spot a typo a week later? Fix it and the PDF updates the moment you save.',
          tip: 'The mandatory RKC statements (declarations, rules, regulations) are added automatically. You only need to fill in the parts specific to your show.',
        }}
      />

      {/* Smart defaults notice */}
      {appliedDefaults && showData && (
        <div className="flex items-start gap-2 rounded-lg border border-se-honey-line bg-se-honey-soft px-3 py-2.5 text-sm">
          <Info className="mt-0.5 size-4 shrink-0 text-se-honey-deep" />
          <p className="text-se-honey-deep">
            {scheduleDefaultsNote({
              awardsFromAnotherShow: previousData?.awardsFromAnotherShow ?? false,
              showType: showData.showType,
              showRuleset: showData.showRuleset,
            })}
          </p>
        </div>
      )}

      {/* Sections */}
      <div className="space-y-2">
        {SECTIONS.map((section) => {
          const isEditing = editingSection === section.id;
          const isComplete = sectionStatus[section.id];
          const Icon = section.icon;

          return (
            <div key={section.id} className="rounded-xl border bg-card">
              {/* Section header — always visible */}
              <button
                type="button"
                className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/50"
                onClick={async () => {
                  // Commit current section before collapsing or switching.
                  if (editingSection) await saveSectionSilent();
                  setEditingSection(isEditing ? null : section.id);
                }}
              >
                <div className={cn(
                  'flex size-8 items-center justify-center rounded-full',
                  isComplete && !isEditing
                    ? 'bg-se-fresh-soft text-se-fresh-deep'
                    : 'bg-muted text-muted-foreground',
                )}>
                  {isComplete && !isEditing ? (
                    <Check className="size-4" />
                  ) : (
                    <Icon className="size-4" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">{section.label}</p>
                  {!isEditing && (
                    <SectionSummary
                      section={section.id}
                      showOpenTime={showOpenTime}
                      judgingStartTime={judgingStartTime}
                      latestArrivalTime={latestArrivalTime}
                      onCallVet={onCallVet}
                      showManager={showManager}
                      officers={officers}
                      guarantorCount={guarantorCount}
                      requiredGuarantors={requiredGuarantors}
                      awardsDescription={awardsDescription}
                      prizeMoney={prizeMoney}
                      directions={directions}
                      what3words={what3words}
                      catering={catering}
                      country={country}
                      acceptsNfc={acceptsNfc}
                      isBenched={isBenched}
                      wetWeather={wetWeather}
                    />
                  )}
                </div>
                {isEditing ? (
                  <Badge variant="secondary" className="shrink-0 text-xs">Editing</Badge>
                ) : (
                  <Pencil className="size-3.5 shrink-0 text-muted-foreground" />
                )}
              </button>

              {/* Section content — only when editing */}
              {isEditing && (
                <div className="border-t px-4 pb-4 pt-4">
                  <div className="mb-3">
                    <InlineHelp content={sectionHelp(section.id, isWusvShow)} />
                  </div>
                  {section.id === 'showday' && (
                    <ShowDaySection
                      showOpenTime={showOpenTime} setShowOpenTime={setShowOpenTime}
                      latestArrivalTime={latestArrivalTime} setLatestArrivalTime={setLatestArrivalTime}
                      judgingStartTime={judgingStartTime} setJudgingStartTime={setJudgingStartTime}
                      onCallVet={onCallVet} setOnCallVet={setOnCallVet}
                      firstAiders={firstAiders} setFirstAiders={setFirstAiders}
                    />
                  )}
                  {section.id === 'people' && (
                    <PeopleSection
                      showManager={showManager} setShowManager={setShowManager}
                      reserveShowManager={reserveShowManager} setReserveShowManager={setReserveShowManager}
                      officers={officers}
                      addOfficer={addOfficer}
                      removeOfficer={removeOfficer}
                      updateOfficer={updateOfficer}
                      clubPeople={clubPeople ?? null}
                      clubPickerOpen={clubPickerOpen}
                      setClubPickerOpen={setClubPickerOpen}
                      addFromClub={addFromClub}
                      guarantorCount={guarantorCount}
                      requiredGuarantors={requiredGuarantors}
                      showType={showData?.showType ?? 'open'}
                      isWusvShow={isWusvShow}
                    />
                  )}
                  {section.id === 'awards' && (
                    <AwardsSection
                      bestAwards={bestAwards} setBestAwards={setBestAwards}
                      showType={showData?.showType}
                      breedName={showData?.breed?.name}
                      awardsDescription={awardsDescription} setAwardsDescription={setAwardsDescription}
                      prizeMoney={prizeMoney} setPrizeMoney={setPrizeMoney}
                      hasBestVeteranInShow={hasBestVeteranInShow} setHasBestVeteranInShow={setHasBestVeteranInShow}
                      bestVeteranInShowEligibility={bestVeteranInShowEligibility} setBestVeteranInShowEligibility={setBestVeteranInShowEligibility}
                      showId={showId}
                      isWusvShow={isWusvShow}
                    />
                  )}
                  {section.id === 'venue' && (
                    <VenueSection
                      directions={directions} setDirections={setDirections}
                      what3words={what3words} setWhat3words={setWhat3words}
                      catering={catering} setCatering={setCatering}
                      futureShowDates={futureShowDates} setFutureShowDates={setFutureShowDates}
                      additionalNotes={additionalNotes} setAdditionalNotes={setAdditionalNotes}
                      outsideAttraction={outsideAttraction} setOutsideAttraction={setOutsideAttraction}
                      isWusvShow={isWusvShow}
                    />
                  )}
                  {section.id === 'regulations' && (
                    <RegulationsSection
                      country={country} setCountry={setCountry}
                      publicAdmission={publicAdmission} setPublicAdmission={setPublicAdmission}
                      wetWeather={wetWeather} setWetWeather={setWetWeather}
                      isBenched={isBenched} setIsBenched={setIsBenched}
                      benchingRemovalTime={benchingRemovalTime} setBenchingRemovalTime={setBenchingRemovalTime}
                      acceptsNfc={acceptsNfc} setAcceptsNfc={setAcceptsNfc}
                      judgedOnGroupSystem={judgedOnGroupSystem} setJudgedOnGroupSystem={setJudgedOnGroupSystem}
                      customStatements={customStatements} setCustomStatements={setCustomStatements}
                      isWusvShow={isWusvShow}
                    />
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Save bar */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end pb-4">
        {lastAutoSavedAt && (
          <p className="text-xs text-muted-foreground sm:mr-auto">
            Auto-saved at {lastAutoSavedAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
          </p>
        )}
        <Button variant="outline" asChild className="w-full sm:w-auto min-h-[2.75rem]">
          <a href={`/api/schedule/${showId}`} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="size-4" />
            Open Schedule PDF
          </a>
        </Button>
        <Button
          onClick={handleSave}
          disabled={updateMutation.isPending}
          className="w-full sm:w-auto min-h-[2.75rem]"
        >
          {updateMutation.isPending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Save className="size-4" />
          )}
          Save Settings
        </Button>
      </div>
    </div>
  );
}

// ── Section Summaries ────────────────────────────────

function SectionSummary({
  section, showOpenTime, judgingStartTime, latestArrivalTime, onCallVet,
  showManager, officers, guarantorCount, requiredGuarantors,
  awardsDescription, prizeMoney, directions, what3words, catering,
  country, acceptsNfc, isBenched, wetWeather,
}: {
  section: SectionId;
  showOpenTime: string; judgingStartTime: string; latestArrivalTime: string; onCallVet: string;
  showManager: string; officers: OfficerWithGuarantor[]; guarantorCount: number; requiredGuarantors: number;
  awardsDescription: string; prizeMoney: string;
  directions: string; what3words: string; catering: string;
  country: string; acceptsNfc: boolean; isBenched: boolean; wetWeather: boolean;
}) {
  switch (section) {
    case 'showday': {
      const parts: string[] = [];
      if (showOpenTime) parts.push(`Opens ${showOpenTime}`);
      if (judgingStartTime) parts.push(`Judging ${judgingStartTime}`);
      if (onCallVet) parts.push('Vet confirmed');
      return parts.length > 0 ? (
        <p className="text-xs text-muted-foreground truncate">{parts.join(' · ')}</p>
      ) : (
        <p className="text-xs text-se-honey-deep">Set show times</p>
      );
    }
    case 'people': {
      const parts: string[] = [];
      if (showManager) parts.push(showManager);
      if (officers.length > 0) parts.push(`${officers.length} officer${officers.length !== 1 ? 's' : ''}`);
      if (guarantorCount > 0) parts.push(`${guarantorCount}/${requiredGuarantors} guarantors`);
      return parts.length > 0 ? (
        <p className="text-xs text-muted-foreground truncate">{parts.join(' · ')}</p>
      ) : (
        <p className="text-xs text-se-honey-deep">Add show manager & officers</p>
      );
    }
    case 'awards':
      return awardsDescription ? (
        <p className="text-xs text-muted-foreground truncate">
          {awardsDescription.slice(0, 80)}{awardsDescription.length > 80 ? '...' : ''}
          {prizeMoney ? ` · ${prizeMoney}` : ''}
        </p>
      ) : (
        <p className="text-xs text-se-honey-deep">Describe awards & rosettes</p>
      );
    case 'venue': {
      const parts: string[] = [];
      if (directions) parts.push('Directions set');
      if (what3words) parts.push(what3words);
      if (catering) parts.push('Catering info');
      return parts.length > 0 ? (
        <p className="text-xs text-muted-foreground truncate">{parts.join(' · ')}</p>
      ) : (
        <p className="text-xs text-muted-foreground">Optional. Directions, catering, etc.</p>
      );
    }
    case 'regulations': {
      const tags: string[] = [COUNTRY_LABELS[country] ?? country];
      if (acceptsNfc) tags.push('NFC');
      if (isBenched) tags.push('Benched');
      if (wetWeather) tags.push('Wet weather');
      return <p className="text-xs text-muted-foreground truncate">{tags.join(' · ')}</p>;
    }
    default:
      return null;
  }
}

// ── Show Day Section ─────────────────────────────────

function ShowDaySection({
  showOpenTime, setShowOpenTime,
  latestArrivalTime, setLatestArrivalTime,
  judgingStartTime, setJudgingStartTime,
  onCallVet, setOnCallVet,
  firstAiders, setFirstAiders,
}: {
  showOpenTime: string; setShowOpenTime: (v: string) => void;
  latestArrivalTime: string; setLatestArrivalTime: (v: string) => void;
  judgingStartTime: string; setJudgingStartTime: (v: string) => void;
  onCallVet: string; setOnCallVet: (v: string) => void;
  firstAiders: string[]; setFirstAiders: (v: string[]) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 grid-cols-1 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label className="text-xs">Show opens at <span className="text-destructive">*</span></Label>
          <Select value={showOpenTime} onValueChange={setShowOpenTime}>
            <SelectTrigger className={cn('min-h-[2.75rem]', !showOpenTime && 'border-destructive/50')}><SelectValue placeholder="Select time" /></SelectTrigger>
            <SelectContent>
              {SHOW_TIMES.map((t) => (
                <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Latest time dogs received</Label>
          <Select value={latestArrivalTime} onValueChange={setLatestArrivalTime}>
            <SelectTrigger className="min-h-[2.75rem]"><SelectValue placeholder="Select time" /></SelectTrigger>
            <SelectContent>
              {SHOW_TIMES.map((t) => (
                <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Judging commences <span className="text-destructive">*</span></Label>
          <Select value={judgingStartTime} onValueChange={setJudgingStartTime}>
            <SelectTrigger className={cn('min-h-[2.75rem]', !judgingStartTime && 'border-destructive/50')}><SelectValue placeholder="Select time" /></SelectTrigger>
            <SelectContent>
              {SHOW_TIMES.map((t) => (
                <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {arrivalAfterJudging(latestArrivalTime, judgingStartTime) && (
        <p role="status" className="flex items-start gap-2 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-se-honey-deep" />
          <span>
            Judging starts at {judgingStartTime}, but dogs can arrive until {latestArrivalTime}. If that&rsquo;s right for your show, leave it as it is. If not, change one of the times.
          </span>
        </p>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="onCallVet" className="text-xs">Veterinary surgeon on call</Label>
        <Input id="onCallVet" value={onCallVet} onChange={(e) => setOnCallVet(e.target.value)} placeholder="e.g. Westport Vets, Unit 42, Mill Road, Linlithgow EH49 7SF" className="min-h-[2.75rem]" />
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label className="text-xs">First Aider on the day</Label>
          {firstAiders.length < 3 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 text-xs"
              onClick={() => setFirstAiders([...firstAiders, ''])}
            >
              <Plus className="size-3" />
              Add another
            </Button>
          )}
        </div>
        {firstAiders.length === 0 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-[2.75rem] w-full"
            onClick={() => setFirstAiders([''])}
          >
            <Plus className="size-3.5" />
            Add a first aider
          </Button>
        ) : (
          <div className="space-y-2">
            {firstAiders.map((name, idx) => (
              <div key={idx} className="flex gap-2">
                <Input
                  value={name}
                  onChange={(e) => {
                    const next = [...firstAiders];
                    next[idx] = e.target.value;
                    setFirstAiders(next);
                  }}
                  placeholder="Name"
                  className="min-h-[2.75rem] flex-1"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 text-destructive hover:text-destructive"
                  onClick={() => setFirstAiders(firstAiders.filter((_, i) => i !== idx))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          Required on the schedule and catalogue. Add a second name if a multi-breed show has more than one cover.
        </p>
      </div>
    </div>
  );
}

// ── People Section ───────────────────────────────────

function AutoSaveIndicator({
  status,
  lastAutoSavedAt,
}: {
  status: 'idle' | 'pending' | 'saving' | 'saved' | 'error';
  lastAutoSavedAt: Date | null;
}) {
  if (status === 'idle') return null;
  if (status === 'pending' || status === 'saving') {
    return (
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="size-3 animate-spin" />
        Saving…
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className="flex items-center gap-1.5 text-xs text-se-honey-deep">
        <AlertTriangle className="size-3" />
        Couldn&apos;t save
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1.5 text-xs text-se-fresh-deep">
      <Check className="size-3" />
      Saved {lastAutoSavedAt ? lastAutoSavedAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''}
    </span>
  );
}

function PeopleSection({
  showManager, setShowManager, reserveShowManager, setReserveShowManager, officers,
  addOfficer, removeOfficer, updateOfficer,
  clubPeople, clubPickerOpen, setClubPickerOpen, addFromClub,
  guarantorCount, requiredGuarantors, showType, isWusvShow,
}: {
  showManager: string; setShowManager: (v: string) => void;
  reserveShowManager: string; setReserveShowManager: (v: string) => void;
  officers: OfficerWithGuarantor[];
  addOfficer: () => void;
  removeOfficer: (idx: number) => void;
  updateOfficer: (idx: number, field: keyof OfficerWithGuarantor, value: string | boolean) => void;
  clubPeople: NonNullable<ReturnType<typeof trpc.secretary.listOrgPeople.useQuery>['data']> | null;
  clubPickerOpen: boolean; setClubPickerOpen: (v: boolean) => void;
  addFromClub: (person: NonNullable<typeof clubPeople>[number]) => void;
  guarantorCount: number; requiredGuarantors: number; showType: string;
  isWusvShow: boolean;
}) {
  const met = guarantorCount >= requiredGuarantors;

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="showManager" className="text-xs">
          {isWusvShow ? 'Event Manager' : 'Show Manager'} <span className="text-destructive">*</span>
        </Label>
        <Input id="showManager" value={showManager} onChange={(e) => setShowManager(e.target.value)} placeholder="Full name" className="min-h-[2.75rem]" />
      </div>

      {/* Regionals only, just a printed name (Mandy 2026-10-09). */}
      {isWusvShow && (
        <div className="space-y-1.5">
          <Label htmlFor="reserveShowManager" className="text-xs">Reserve Event Manager</Label>
          <Input id="reserveShowManager" value={reserveShowManager} onChange={(e) => setReserveShowManager(e.target.value)} placeholder="Full name" className="min-h-[2.75rem]" />
        </div>
      )}

      {/* Officers */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <Label className="text-xs">{isWusvShow ? 'Officers' : 'Officers & Guarantors'}</Label>
          <div className="flex gap-1.5">
            {clubPeople && clubPeople.length > 0 && (
              <Popover open={clubPickerOpen} onOpenChange={setClubPickerOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="h-8 text-xs">
                    <Users className="size-3" />
                    Club Roster
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[--radix-popover-trigger-width] max-w-[calc(100vw-2rem)] p-0" align="end">
                  <Command>
                    <CommandInput placeholder="Search..." />
                    <CommandList className="max-h-[40vh] sm:max-h-[300px]">
                      <CommandEmpty>No people found.</CommandEmpty>
                      <CommandGroup>
                        {clubPeople.map((person) => {
                          const alreadyAdded = officers.some(
                            (o) => o.name.toLowerCase() === person.name.toLowerCase()
                          );
                          return (
                            <CommandItem
                              key={person.id}
                              value={person.name}
                              disabled={alreadyAdded}
                              onSelect={() => { if (!alreadyAdded) addFromClub(person); }}
                              className={alreadyAdded ? 'opacity-40' : ''}
                            >
                              <span className="truncate font-medium">
                                {person.name}
                              </span>
                              <span className="ml-auto text-xs text-muted-foreground truncate">
                                {person.position ?? ''}
                                {alreadyAdded ? ' ✓' : ''}
                              </span>
                            </CommandItem>
                          );
                        })}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            )}
            <Button variant="outline" size="sm" className="h-8 text-xs" onClick={addOfficer}>
              <Plus className="size-3" />
              Add
            </Button>
          </div>
        </div>

        {officers.length > 0 && (
          <div className="rounded-lg border divide-y">
            {officers.map((officer, idx) => (
              <div key={idx} className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center">
                {/* Name + Position */}
                <div className="grid flex-1 grid-cols-1 gap-1.5 sm:grid-cols-2 min-w-0">
                  <Input
                    placeholder="Name"
                    value={officer.name}
                    onChange={(e) => updateOfficer(idx, 'name', e.target.value)}
                    onBlur={(e) => {
                      // Soft-merge from Club Roster: if a manually-typed name
                      // matches someone in the club roster who is flagged as a
                      // guarantor, pre-tick the Guarantor box (and fill address
                      // if blank). Only promotes false→true and empty→filled;
                      // never overwrites explicit user choices.
                      if (!clubPeople) return;
                      const typed = e.target.value.trim().toLowerCase();
                      if (!typed) return;
                      const match = clubPeople.find((p) => p.name.trim().toLowerCase() === typed);
                      if (!match) return;
                      if (!officer.isGuarantor && match.isGuarantor) {
                        updateOfficer(idx, 'isGuarantor', true);
                      }
                      if (!officer.address && match.address) {
                        updateOfficer(idx, 'address', match.address);
                      }
                    }}
                    list={`club-people-${idx}`}
                    className="h-10 text-sm"
                  />
                  {clubPeople && clubPeople.length > 0 && (
                    <datalist id={`club-people-${idx}`}>
                      {clubPeople.map((p) => (
                        <option key={p.id} value={p.name} />
                      ))}
                    </datalist>
                  )}
                  <Select value={officer.position} onValueChange={(v) => updateOfficer(idx, 'position', v)}>
                    <SelectTrigger className="h-10 text-sm"><SelectValue placeholder="Position" /></SelectTrigger>
                    <SelectContent>
                      {OFFICER_POSITIONS.map((pos) => (
                        <SelectItem key={pos} value={pos}>{pos}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-2 sm:gap-3">
                  {/* Guarantor checkbox — RKC concept only, hidden for SV
                      regional shows (Amanda 2026-05-19). */}
                  {!isWusvShow && (
                    <label className="flex items-center gap-2 text-sm font-medium cursor-pointer select-none whitespace-nowrap">
                      <Checkbox
                        checked={officer.isGuarantor}
                        onCheckedChange={(checked) => updateOfficer(idx, 'isGuarantor', checked === true)}
                        className="size-5"
                      />
                      Guarantor
                    </label>
                  )}
                  <Button variant="ghost" size="icon" className="shrink-0 size-8" onClick={() => removeOfficer(idx)}>
                    <X className="size-3.5 text-muted-foreground" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Guarantor count banner — RKC-only artefact (SV/WUSV regional
            shows aren't licensed under the RKC F-rules framework that
            requires guarantors). Hidden for SV shows per Amanda 2026-05-19. */}
        {!isWusvShow && (
          <div
            className={cn(
              'rounded-lg border px-3 py-2 text-sm flex items-start gap-2',
              met
                ? 'border-se-fresh-line bg-se-fresh-soft text-se-fresh-deep'
                : 'border-se-honey-line bg-se-honey-soft text-se-honey-deep',
            )}
          >
            {met ? <Check className="size-4 mt-0.5 shrink-0" /> : <AlertTriangle className="size-4 mt-0.5 shrink-0" />}
            <div>
              <p className="font-medium">{guarantorCount} of {requiredGuarantors} guarantors</p>
              {!met && (
                <p className="text-xs mt-0.5 opacity-80">
                  Tick the &quot;Guarantor&quot; box next to each officer who is acting as a guarantor for this show. {showType === 'championship' ? 'Championship' : 'Open'} shows need {requiredGuarantors}.
                </p>
              )}
            </div>
          </div>
        )}
      </div>

    </div>
  );
}

// ── Awards Section ───────────────────────────────────

function AwardsSection({
  bestAwards, setBestAwards, showType, breedName,
  awardsDescription, setAwardsDescription, prizeMoney, setPrizeMoney,
  hasBestVeteranInShow, setHasBestVeteranInShow,
  bestVeteranInShowEligibility, setBestVeteranInShowEligibility,
  showId, isWusvShow,
}: {
  bestAwards: string[]; setBestAwards: (v: string[]) => void;
  showType: string | null | undefined;
  breedName: string | null | undefined;
  awardsDescription: string; setAwardsDescription: (v: string) => void;
  prizeMoney: string; setPrizeMoney: (v: string) => void;
  hasBestVeteranInShow: boolean; setHasBestVeteranInShow: (v: boolean) => void;
  bestVeteranInShowEligibility: string; setBestVeteranInShowEligibility: (v: string) => void;
  showId: string;
  isWusvShow: boolean;
}) {
  const { data: sponsors } = trpc.secretary.listShowSponsors.useQuery({ showId });
  const sponsorCount = sponsors?.length ?? 0;

  return (
    <div className="space-y-4">
      {/* Regional (SV/WUSV) shows have their OWN fixed tick-list (Best Dog/
          Bitch, Most Promising Dog/Bitch — see REGIONAL_BEST_AWARDS in
          lib/best-awards.ts) rather than being hidden — this used to be
          hidden entirely (Mandy 2026-08-11) on the theory a regional's
          awards are fixed and don't need editing, but the Sponsors page's
          own picker was never hidden and offered the wrong (RKC
          championship) list there, so a secretary had no correct way to
          adjust a regional's awards (Mandy, 21 Sept 2026). Both pages now
          show the same picker with the same regional-aware defaults. */}
      <div className="space-y-1.5">
        <Label className="text-xs">Which awards are you giving?</Label>
        <p className="text-xs text-muted-foreground">
          Tick the awards your show gives out. This is what the sponsors table and results recording page use.
        </p>
        <AwardsPicker value={bestAwards} onChange={setBestAwards} showType={showType} showRuleset={isWusvShow ? 'wusv' : 'rkc'} breedName={breedName} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="awards" className="text-xs">Awards description text for the schedule</Label>
        <p className="text-xs text-muted-foreground">The rosettes/trophies wording printed in the schedule — separate from the awards list above.</p>
        <Textarea id="awards" value={awardsDescription} onChange={(e) => setAwardsDescription(e.target.value)} placeholder="e.g. Rosettes to VHC in all classes. Trophies for Best in Show, Reserve Best in Show, Best Puppy in Show." rows={3} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="prizeMoney" className="text-xs">Prize Money</Label>
        <p className="text-xs text-muted-foreground">Leave blank if no prize money is offered</p>
        <Input id="prizeMoney" value={prizeMoney} onChange={(e) => setPrizeMoney(e.target.value)} placeholder="e.g. No prize money offered" className="min-h-[2.75rem]" />
      </div>

      {/* Best Veteran in Show — RKC requires explicit eligibility criteria
          when offered. SV regional shows don't have a Veteran class so the
          block is hidden entirely (Amanda 2026-05-19). */}
      {!isWusvShow && (
        <div className="space-y-2 rounded-lg border p-3">
          <div className="flex items-center justify-between">
            <div>
              <Label className="text-xs">Best Veteran in Show</Label>
              <p className="text-xs text-muted-foreground">RKC requires the eligibility criteria to be printed in the schedule</p>
            </div>
            <Switch checked={hasBestVeteranInShow} onCheckedChange={setHasBestVeteranInShow} />
          </div>
          {hasBestVeteranInShow && (
            <div className="space-y-1.5 pt-1">
              <Label htmlFor="bvisEligibility" className="text-xs">Eligibility criteria</Label>
              <Textarea
                id="bvisEligibility"
                value={bestVeteranInShowEligibility}
                onChange={(e) => setBestVeteranInShowEligibility(e.target.value)}
                placeholder="Leave blank to use the standard wording (Best Veteran of Sex from each breed). Override only if your club has different rules."
                rows={3}
              />
            </div>
          )}
        </div>
      )}

      {/* Sponsors link */}
      <Link
        href={`/secretary/shows/${showId}/sponsors`}
        className="flex items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-accent/50"
      >
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent">
          <Heart className="size-4 text-accent-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Show Sponsors</p>
          <p className="text-xs text-muted-foreground">
            {sponsorCount > 0
              ? `${sponsorCount} sponsor${sponsorCount !== 1 ? 's' : ''}. These will appear in your schedule`
              : 'Add sponsors so they appear in your schedule'}
          </p>
        </div>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </div>
  );
}

// ── Venue & Info Section ─────────────────────────────

function VenueSection({
  directions, setDirections, what3words, setWhat3words,
  catering, setCatering, futureShowDates, setFutureShowDates,
  additionalNotes, setAdditionalNotes,
  outsideAttraction, setOutsideAttraction, isWusvShow,
}: {
  directions: string; setDirections: (v: string) => void;
  what3words: string; setWhat3words: (v: string) => void;
  catering: string; setCatering: (v: string) => void;
  futureShowDates: string; setFutureShowDates: (v: string) => void;
  additionalNotes: string; setAdditionalNotes: (v: string) => void;
  outsideAttraction: boolean; setOutsideAttraction: (v: boolean) => void;
  isWusvShow: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="directions" className="text-xs">Directions to Venue</Label>
        <Textarea id="directions" value={directions} onChange={(e) => setDirections(e.target.value)} placeholder="Directions, parking information, etc." rows={2} />
      </div>
      <div className="grid gap-3 grid-cols-1 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="what3words" className="text-xs">What3Words</Label>
          <Input id="what3words" value={what3words} onChange={(e) => setWhat3words(e.target.value)} placeholder="e.g. ///filled.count.soap" className="min-h-[2.75rem]" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="catering" className="text-xs">Catering</Label>
          <Input id="catering" value={catering} onChange={(e) => setCatering(e.target.value)} placeholder="e.g. Light refreshments available" className="min-h-[2.75rem]" />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="futureShows" className="text-xs">Future Show Dates</Label>
        <Input id="futureShows" value={futureShowDates} onChange={(e) => setFutureShowDates(e.target.value)} placeholder="e.g. Next show: 15th September 2026" className="min-h-[2.75rem]" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="additionalNotes" className="text-xs">Additional Notes</Label>
        <Textarea id="additionalNotes" value={additionalNotes} onChange={(e) => setAdditionalNotes(e.target.value)} placeholder="Any other information to include in the schedule" rows={2} />
      </div>
      {/* Outside Attraction is an RKC F(1) 16h schedule notice — not used on
          SV/WUSV regionals (Mandy 2026-07-08). */}
      {!isWusvShow && (
        <div className="flex items-center justify-between rounded-lg border p-3">
          <div>
            <Label className="text-xs">Outside Attraction</Label>
            <p className="text-xs text-muted-foreground">
              Displays notice: &quot;RKC Regulation F(1) 16H will be strictly enforced&quot;
            </p>
          </div>
          <Switch checked={outsideAttraction} onCheckedChange={setOutsideAttraction} />
        </div>
      )}
    </div>
  );
}

// ── Regulations Section ──────────────────────────────

function RegulationsSection({
  country, setCountry, publicAdmission, setPublicAdmission,
  wetWeather, setWetWeather, isBenched, setIsBenched,
  benchingRemovalTime, setBenchingRemovalTime,
  acceptsNfc, setAcceptsNfc, judgedOnGroupSystem, setJudgedOnGroupSystem,
  customStatements, setCustomStatements, isWusvShow,
}: {
  country: string; setCountry: (v: string) => void;
  publicAdmission: boolean; setPublicAdmission: (v: boolean) => void;
  wetWeather: boolean; setWetWeather: (v: boolean) => void;
  isBenched: boolean; setIsBenched: (v: boolean) => void;
  benchingRemovalTime: string; setBenchingRemovalTime: (v: string) => void;
  acceptsNfc: boolean; setAcceptsNfc: (v: boolean) => void;
  judgedOnGroupSystem: boolean; setJudgedOnGroupSystem: (v: boolean) => void;
  customStatements: string[]; setCustomStatements: (v: string[]) => void;
  isWusvShow: boolean;
}) {
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        {isWusvShow
          ? 'The standard schedule statements are auto-included. These settings control show-specific regulations.'
          : 'Mandatory RKC statements are auto-included. These settings control show-specific regulations.'}
      </p>

      <div className="grid gap-4 grid-cols-1 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="country" className="text-xs">Country</Label>
          <Select value={country} onValueChange={setCountry}>
            <SelectTrigger id="country" className="min-h-[2.75rem]"><SelectValue /></SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="england">England</SelectItem>
              <SelectItem value="wales">Wales</SelectItem>
              <SelectItem value="scotland">Scotland</SelectItem>
              <SelectItem value="northern_ireland">Northern Ireland</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* These toggles are RKC schedule concepts (public admission, wet
            weather, NFC, group-system judging, benching) — not used on SV/WUSV
            regionals (Mandy 2026-07-08). Country + custom statements stay. */}
        {!isWusvShow && (
          <>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <Label className="text-xs">Public admission fee</Label>
              <Switch checked={publicAdmission} onCheckedChange={setPublicAdmission} />
            </div>

            <div className="flex items-center justify-between rounded-lg border p-3">
              <Label className="text-xs">Wet weather accommodation</Label>
              <Switch checked={wetWeather} onCheckedChange={setWetWeather} />
            </div>

            <div className="flex items-center justify-between rounded-lg border p-3">
              <Label className="text-xs">NFC entries accepted</Label>
              <Switch checked={acceptsNfc} onCheckedChange={setAcceptsNfc} />
            </div>

            <div className="flex items-center justify-between rounded-lg border p-3">
              <Label className="text-xs">Group system judging</Label>
              <Switch checked={judgedOnGroupSystem} onCheckedChange={setJudgedOnGroupSystem} />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between rounded-lg border p-3">
                <Label className="text-xs">Benched show</Label>
                <Switch checked={isBenched} onCheckedChange={setIsBenched} />
              </div>
              {isBenched && (
                <Input value={benchingRemovalTime} onChange={(e) => setBenchingRemovalTime(e.target.value)} placeholder="e.g. Dogs may be removed after Best in Show" className="min-h-[2.75rem]" />
              )}
            </div>
          </>
        )}
      </div>

      {/* Optional extra statements */}
      <div className="space-y-3">
        <Label className="text-xs">Additional Schedule Statements</Label>

        {/* RKC preset F-regulation statements — not applicable to SV/WUSV
            regionals (they run under GSDL-BRG/WUSV rules). Custom statements
            below stay available for regionals. */}
        {!isWusvShow && (
        <>
          <div className="flex items-start gap-2 rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs text-foreground">
            <Shield className="mt-0.5 size-4 shrink-0" />
            <p>The judges&apos; welfare commitment is mandatory and is included automatically near the front of every RKC schedule.</p>
          </div>
          <div className="space-y-2 max-h-48 overflow-y-auto rounded-lg border p-3">
            {RKC_STATEMENT_CATEGORIES.map((category) => {
              const statementsInCategory = RKC_STATEMENTS.filter((s) => s.category === category);
              return (
                <div key={category}>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">{category}</p>
                  <div className="space-y-0.5">
                    {statementsInCategory.map((stmt) => {
                      const isSelected = customStatements.includes(stmt.text);
                      return (
                        <label key={stmt.id} className="flex items-start gap-2 rounded-md px-2 py-1 cursor-pointer hover:bg-accent text-xs">
                          <Checkbox checked={isSelected} onCheckedChange={(checked) => {
                            if (checked) setCustomStatements([...customStatements, stmt.text]);
                            else setCustomStatements(customStatements.filter((s) => s !== stmt.text));
                          }} className="mt-0.5" />
                          <span className="leading-snug">
                            {stmt.text}
                            {stmt.regulation && <span className="ml-1 text-muted-foreground">({stmt.regulation})</span>}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </>
        )}

        {customStatements.filter((s) => !RKC_STATEMENTS.some((r) => r.text === s) && (isWusvShow || !isRkcJudgesWelfareStatement(s))).length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Custom statements</p>
            {customStatements
              .map((stmt, i) => ({ stmt, i }))
              .filter(({ stmt }) => !RKC_STATEMENTS.some((r) => r.text === stmt) && (isWusvShow || !isRkcJudgesWelfareStatement(stmt)))
              .map(({ stmt, i }) => (
                <div key={i} className="flex gap-2">
                  <Input value={stmt} onChange={(e) => {
                    const updated = [...customStatements];
                    updated[i] = e.target.value;
                    setCustomStatements(updated);
                  }} placeholder="Enter statement..." className="flex-1 text-xs min-h-[2.75rem]" />
                  <Button type="button" variant="ghost" size="icon" className="shrink-0 size-10 text-destructive hover:text-destructive" onClick={() => setCustomStatements(customStatements.filter((_, idx) => idx !== i))}>
                    <X className="size-4" />
                  </Button>
                </div>
              ))}
          </div>
        )}
        <Button type="button" variant="outline" size="sm" className="min-h-[2.75rem]" onClick={() => setCustomStatements([...customStatements, ''])}>
          <Plus className="size-4" />
          Add Custom Statement
        </Button>
      </div>
    </div>
  );
}
