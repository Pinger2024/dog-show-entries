import type { ClassBlock } from '@/lib/class-order';

/**
 * Shared type definitions for catalogue rendering.
 *
 * Previously these lived inside `catalogue-standard.tsx`, which caused a
 * circular import between that renderer and `catalogue-front-matter.tsx`
 * (each imported types from the other). They also made it impossible to
 * delete `catalogue-standard.tsx` when that format was retired, because
 * every other renderer still needed the types.
 *
 * Living in their own file means renderers depend on *types* rather than
 * on each other, so individual renderers can be removed or added freely.
 */

export interface CatalogueEntry {
  catalogueNumber: string | null;
  dogName: string | null;
  breed: string | undefined;
  breedId?: string | undefined;
  group: string | undefined;
  groupSortOrder: number | undefined;
  sex: string | undefined;
  dateOfBirth: string | null | undefined;
  kcRegNumber: string | null | undefined;
  /** Microchip / ID number — printed on SV regional catalogues alongside
   *  the KC reg number (Amanda 2026-05-22). */
  microchipNumber?: string | null;
  /** SV/WUSV health profile — hips, elbows, DNA, koerung. Surfaced on
   *  the SV catalogue's per-entry line ("Hips Normal · Elbows Normal").
   *  Only present when the dog has been entered in a WUSV-ruleset show. */
  svProfile?: {
    hipGrade: string | null;
    hipScore: string | null;
    hipScoreOther: string | null;
    elbowGrade: string | null;
    elbowScore: string | null;
    elbowScoreOther: string | null;
    dna: string | null;
    koerung: string | null;
    /** Working title, Körung and the BH / AD / WB qualifications compose the
     *  string printed after the dog's name — "IGP1 Current Year Kkl WB, BH,
     *  AD" (Mandy 2026-08-19, from her own working-class catalogue). `dna` is
     *  captured but deliberately never printed: no SV or WUSV catalogue
     *  prints it. */
    workingTitle: string | null;
    bh: boolean;
    ad: boolean;
    wb: boolean;
    otherQualifications: string | null;
  } | null;
  colour: string | null | undefined;
  sire: string | null | undefined;
  dam: string | null | undefined;
  breeder: string | null | undefined;
  /** Breeder town + postcode for the SV catalogue line "Breeder Name,
   *  Town, Postcode" (Amanda 2026-05-23). Sourced from dogs.breederCity /
   *  dogs.breederPostcode where populated. */
  breederCity?: string | null;
  breederPostcode?: string | null;
  /** Titles earned by the dog — printed on the SV catalogue line 2
   *  alongside hips/elbows. Comma-separated abbreviations. */
  titles?: string[];
  owners: { title: string | null; name: string; address: string | null; userId: string | null }[];
  exhibitorId: string | undefined;
  // handler comes from an optional related row — the name field there is
  // nullable, so the full join can yield null as well as undefined.
  handler: string | null | undefined;
  exhibitor: string | null | undefined;
  jhHandlerName: string | null | undefined;
  classes: {
    name: string | undefined;
    sex: string | null | undefined;
    classNumber: number | null | undefined;
    classLabel?: string;
    sortOrder: number | undefined;
    showClassId?: string | undefined;
    /** SV/WUSV coat variant — 'stock' or 'long_stock'. Null for non-SV
     *  classes. Drives the "Short Coat" / "Long Coat" class header
     *  label on the SV catalogue (Amanda 2026-05-23; wording updated
     *  2026-08-11). */
    svCoatType?: 'stock' | 'long_stock' | null;
    /** `classDefinition.type` ('special' | 'junior_handler' | …) — carried
     *  through so section bucketing (`sectionClasses`, lib/class-labels.ts)
     *  can use the real predicates instead of matching a regex against the
     *  display name. */
    classDefinitionType?: string | null;
  }[];
  status: string;
  entryType: string;
  /** Not-For-Competition entry — exhibited but not competing for placings.
   *  NFC entries carry no classes, so they fall out of the by-class grouping
   *  entirely; the catalogue lists them in their own "Not For Competition"
   *  section instead (Mandy 2026-06-17). */
  isNfc?: boolean;
  /** RKC F(1).11.b.(6)/(8) — when true, owner name and address are withheld from the catalogue */
  withholdFromPublication?: boolean;
}

export interface ShowSponsorInfo {
  name: string;
  tier: string;
  logoUrl: string | null;
  website: string | null;
  customTitle: string | null;
  /** The sponsor's logo prepared for the PDF (withPreparedSponsorLogos:
   *  SSRF-guarded fetch, cropped to its visible content, checked to embed),
   *  for every tier. null when there's no logo or it couldn't be prepared —
   *  renderers show the name alone. Read it through `sponsorLogoSrc`. */
  logoBuffer?: Buffer | null;
}

/** A show class for rendering empty classes in the catalogue */
export interface ShowClassInfo {
  className: string;
  classNumber: number | null;
  classLabel?: string;
  sortOrder: number;
  sex: string | null;
  /** SV/WUSV coat variant — 'stock' or 'long_stock'. Drives the
   *  "Short Coat" / "Long Coat" label on the SV catalogue's
   *  per-class header (Amanda 2026-05-23; wording updated 2026-08-11).
   *  Null for non-SV classes. */
  svCoatType?: 'stock' | 'long_stock' | null;
  /** `classDefinition.type` ('special' | 'junior_handler' | …) — carried
   *  through so section bucketing (`sectionClasses`, lib/class-labels.ts)
   *  can use the real predicates instead of matching a regex against the
   *  display name. */
  classDefinitionType?: string | null;
  /** The next three are filled in for a show of more than one breed, where the
   *  classes arrive in the show's own order. Read them through catalogueBlocks
   *  (./catalogue-blocks.ts). `block` is showClassBlocks' (lib/class-order.ts),
   *  `judge` is judgeForClass's (lib/judging/class-judge.ts). */
  showClassId?: string;
  block?: Pick<ClassBlock, 'key' | 'kind' | 'groupName' | 'breedName'> & {
    /** The breed has Challenge Certificates at this show. */
    cc?: true;
  };
  judge?: string | null;
}

/** Class-level sponsorship/trophy data used by the trophies page and inline class display */
export interface ClassSponsorshipInfo {
  className: string;
  classNumber: number | null;
  classLabel?: string;
  trophyName: string | null;
  trophyDonor: string | null;
  sponsorName: string | null;
  sponsorAffix: string | null;
  prizeDescription: string | null;
  /** Optional landscape banner (e.g. HUNDARK festive strip) rendered
   *  above the class header in the catalogue. Shared per (show, sponsor)
   *  pair so the same banner appears on every class that sponsor backs
   *  in the show (Amanda 2026-05-23). */
  bannerImageUrl?: string | null;
}

/** One Kennel Group as the catalogue prints it. */
export interface CatalogueKennelGroup {
  coat: 'long_stock' | 'stock';
  /** Printed on its own - never who booked it (Mandy, 22 Dec 2026). */
  kennelName: string;
  /** Each dog with its catalogue number when it is matched to an entry
   *  (resolveGroupDogs); null prints the name only. */
  dogs: Array<{ name: string; catalogueNumber: string | null }>;
}

/** A Progeny Group the secretary confirmed (show_progeny_groups), with the
 *  offspring whose owners ticked the box, worked out from the entries when
 *  the snapshot is built (progenyGroupsForCatalogue, lib/progeny-groups.ts). */
export interface CatalogueProgenyGroup {
  role: 'sire' | 'dam';
  parentName: string;
  dogs: Array<{ name: string; catalogueNumber: string | null }>;
}

export interface CatalogueShowInfo {
  name: string;
  showType: string | undefined;
  /** RKC or WUSV/SV — when 'wusv' the catalogue renders the
   *  Sieger-Editorial cover (3-logo masthead + tonal wash + club crest)
   *  and switches the per-entry layout to include the SV health line
   *  (Amanda 2026-05-23). */
  showRuleset?: 'rkc' | 'wusv' | null;
  date: string;
  endDate?: string;
  venue: string | undefined;
  venueAddress: string | undefined;
  /** what3words for the venue, printed under the address when present —
   *  currently only supplied via generateCataloguePdf's venueOverride
   *  (Mandy 2026-08-17: wanted on the cover for the Monteith Park move,
   *  a venue exhibitors don't know). No DB column yet. */
  venueWhat3words?: string;
  organisation: string | undefined;
  /** Pre-baked tonal-wash background buffers for the SV cover + inside
   *  pages, tinted with the club's brand colours. Same pattern as the
   *  schedule's SvShowSchedule.washes prop. */
  svWashes?: { cover: Buffer; inside: Buffer };
  kcLicenceNo: string | null | undefined;
  startTime?: string | null;
  logoUrl?: string;
  secretaryName?: string;
  secretaryEmail?: string;
  secretaryPhone?: string;
  secretaryAddress?: string;
  onCallVet?: string;
  showOpenTime?: string | null;
  totalClasses?: number;
  wetWeatherAccommodation?: boolean;
  judgedOnGroupSystem?: boolean;
  judgesByBreedName?: Record<string, string>;
  /** Sex-annotated judge labels: ["Dogs — Mr A Winfrow", "Bitches — Ms A Swift"] */
  judgeDisplayList?: string[];
  /** The judges in running order (breed → Special Awards → Junior Handling),
   *  one per person: `name` keys judgeBios/judgePhotos, `displayName` prints
   *  (lib/schedule-judges.ts judgeListForCatalogue). */
  judgeList?: Array<{ name: string; displayName: string; roles: string[] }>;
  /** Judge name -> bio text */
  judgeBios?: Record<string, string>;
  /** Breed name -> ring number */
  judgeRingNumbers?: Record<string, string>;
  classDefinitions?: { name: string; description: string | null }[];
  showScope?: string;
  /** Class sponsorship data for trophies page + inline display */
  classSponsorships?: ClassSponsorshipInfo[];
  /** Custom statements for cover page (e.g. "OUTSIDE ATTRACTION - KC RULE F(1) 16h") */
  customStatements?: string[];
  /** Show-level sponsors for the cover/front matter */
  showSponsors?: ShowSponsorInfo[];
  /** Plain donors — name + optional kennel affix, no amount — thanked in the
   *  catalogue under "With thanks for their kind donations" (Mandy 2026-06-17). */
  donations?: { name: string; affix?: string | null }[];
  /** Kennel Groups booked at a regional show (British Sieger, Dec 2026) -
   *  paid bookings only, from listBookedGroupsForShow. ABSENT (not empty)
   *  when there are none, so a show without groups keeps its snapshot hash. */
  kennelGroups?: CatalogueKennelGroup[];
  /** Confirmed Progeny Groups (regional shows). Absent when there are none. */
  progenyGroups?: CatalogueProgenyGroup[];
  /** All show classes (for rendering empty classes) */
  allShowClasses?: ShowClassInfo[];
  /** Secretary's welcome note to exhibitors — shown in catalogue front matter */
  welcomeNote?: string;
  /** Judge name -> photo URL */
  judgePhotos?: Record<string, string>;
  /** Skip the separate trophies page (when sponsorships are shown inline) */
  skipTrophiesPage?: boolean;
  /** Whether the show has outside attraction (KC Reg F(1) 16H) — shown prominently on cover */
  outsideAttraction?: boolean;
  /** Show manager name */
  showManager?: string;
  /** First aider name(s). One on a single-breed show, possibly 2+ on a
   *  multi-breed show. RKC compliance per Amanda 2026-05-14. */
  firstAiders?: string[];
  /** Docking statement per F(1).7.c(2) — varies by country and public admission */
  dockingStatement?: string;

  // ── The fields below come from the schedule settings form and were
  //    historically not being passed through to the catalogue render
  //    pipeline. Wired in as part of backlog #85 (settings audit).

  /** Show committee officers — name + position (President, Treasurer, etc.) */
  officers?: { name: string; position: string }[];
  /** Show guarantors — name + optional address */
  guarantors?: { name: string; address?: string }[];
  /**
   * Award sponsorships for "Best" awards (BIS, BoB, Best Dog, Best Bitch, etc.).
   * Used by the BEST AWARDS section (backlog #94).
   */
  awardSponsors?: {
    award: string;
    sponsorName: string;
    sponsorAffix?: string;
    trophyName?: string;
  }[];
  /** Custom names for the show's "best" awards (e.g. include a club-specific top award) */
  bestAwards?: string[];
  /** Free-text description of the awards/trophies given out at the show */
  awardsDescription?: string;
  /** Free-text additional notes shown alongside the show details */
  additionalNotes?: string;
  /** Free-text list of upcoming shows by the same society — promotes future events */
  futureShowDates?: string;
  /** Free-text catering notes (e.g. "catering van on site") */
  catering?: string;
  /** Latest arrival time for exhibitors — important practical info */
  latestArrivalTime?: string;
  /** Whether the show accepts NFC (Not For Competition) entries */
  acceptsNfc?: boolean;
  /** Free-text prize money information */
  prizeMoney?: string;
  /** ISO country code for the show — affects compliance text and is shown in cover meta */
  country?: 'england' | 'wales' | 'scotland' | 'northern_ireland';
  /** Whether the show is open to the public (vs. exhibitors only) */
  publicAdmission?: boolean;
  /** Full-page A5 adverts to slot into the catalogue at the chosen positions.
   *  Secretaries upload these via /secretary/shows/[id]/adverts. The server
   *  passes only catalogue-bound adverts here — both `'catalogue'` and
   *  `'both'` document values match. */
  adverts?: Array<{
    id: string;
    advertiserName: string;
    position: 'inside_front' | 'inside_back' | 'last_page';
    /** For landscape adverts this is a rotated portrait-shaped data URI (built
     *  by prepareAdvertsForRender) so it fills a portrait A5 page; portrait
     *  adverts keep their original URL. */
    imageUrl: string | null;
    sortOrder: number;
  }>;
}
