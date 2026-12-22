import { Fragment } from 'react';
import { Document, Page, View, Text, StyleSheet } from '@react-pdf/renderer';
import { styles } from './catalogue-styles';
import {
  CoverPage,
  ShowInformationPage,
  JudgesListPage,
  ClassDefinitionsPage,
  TrophiesPage,
  ExhibitorIndexPage,
  createBreedIndexRenderer,
  isMultiBreedChampionship,
  GroupsPages,
} from './catalogue-front-matter';
import { formatDobKC, formatPedigreeKC, formatOwnerKC, uppercaseName } from './catalogue-utils';
import type { CatalogueEntry, CatalogueShowInfo } from './catalogue-types';
import { catalogueBackMatter } from '@/lib/catalogue-back-matter';
import { isMultiBreedShow } from '@/lib/class-order';
import { BlockHeading } from './catalogue-block-pages';
import { blockRuns, catalogueBlocks, splitBlock, startsBand, type CatalogueBlock } from './catalogue-blocks';
import { comparePlacing } from '@/lib/placements';
import { inAwardGroup, placeFollowingAwards } from '@/lib/top-awards';

// The marked catalogue is a secretary-only submission to the RKC, not a public
// publication. RKC F(1).11.b.(6) withhold-from-publication rules apply to
// *published* catalogues (standard/alphabetical) — the RKC still needs the
// full owner details on the marked copy, so `formatOwnerKC` is called without
// a `withholdFromPublication` flag here by design.

// ── Marked catalogue result data ─────────────────────────────

export interface MarkedResult {
  /** Catalogue number of the entry */
  catalogueNumber: string;
  /** Show class ID */
  showClassId: string;
  /** Placement: 1=1st, 2=2nd, 3=3rd, 4=Reserve, 5=VHC. System caps at 5
   *  since no UK single-breed show in our research cards past VHC. */
  placement: number | null;
  /**
   * Non-numeric placement status — mutually exclusive with `placement`.
   * 'withheld' = judge withheld the placement; 'unplaced' = explicitly
   * judged but not in the prizes. RKC sees this on the marked copy as
   * a "W" or "Unp" annotation next to the entry instead of a number.
   */
  placementStatus: 'withheld' | 'unplaced' | null;
  /** Special award text (e.g. "Best of Breed") */
  specialAward: string | null;
}

export interface MarkedAchievement {
  type: string;
  dogName: string;
  breedName: string | null;
}

export interface MarkedCatalogueProps {
  show: CatalogueShowInfo;
  entries: CatalogueEntry[];
  /** Results keyed by `${catalogueNumber}-${showClassId}` */
  results: Map<string, MarkedResult>;
  /** Per-class attendance (Mandy 2026-08-12): entries keyed the same way as
   *  `results` — `${catalogueNumber}-${showClassId}` — for that one class,
   *  so a dog absent from her breed class but placed in a Special Award
   *  shows ABS only under the breed class. */
  absentees: Set<string>;
  /** `${catalogueNumber}-${showClassId}` → display label of the class the dog
   *  was transferred to (she was catalogued here but judged there). */
  transfers?: Map<string, string>;
  /** Show-level and breed-level achievements */
  achievements: MarkedAchievement[];
}

// ── Placement label helpers ──────────────────────────────────

const PLACEMENT_LABELS: Record<number, string> = {
  1: '1st',
  2: '2nd',
  3: '3rd',
  4: 'Res',
  5: 'VHC',
};

function getPlacementLabel(placement: number): string {
  return PLACEMENT_LABELS[placement] ?? `${placement}th`;
}

/**
 * Render a result's placement marker for the marked catalogue. Prefers
 * the numeric placement when set; falls back to the non-numeric status
 * (Withheld / Unplaced) when only that's set; returns null when there's
 * nothing to render.
 */
function getResultMarker(result: MarkedResult | undefined): string | null {
  if (!result) return null;
  if (result.placement) return getPlacementLabel(result.placement);
  if (result.placementStatus === 'withheld') return 'W';
  if (result.placementStatus === 'unplaced') return 'Unp';
  return null;
}

/**
 * The ordered placings for one class, ready for the per-class PLACINGS block
 * (Mandy 2026-07-05). Numeric placings (1st–VHC) come first in order, then any
 * Withheld / Unplaced markers. Each carries its catalogue number and whether
 * it's 1st (rendered in red).
 */
function classPlacings(
  bucket: ClassBucket,
  results: Map<string, MarkedResult>,
): { marker: string; catNo: string; isFirst: boolean }[] {
  const rows: { placement: number | null; marker: string; catNo: string; isFirst: boolean }[] = [];
  const seen = new Set<string>();
  for (const entry of bucket.entries) {
    const catNo = entry.catalogueNumber ?? '';
    if (!catNo || !bucket.showClassId) continue;
    const key = `${catNo}-${bucket.showClassId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const result = results.get(key);
    const marker = getResultMarker(result);
    if (!marker) continue;
    rows.push({
      placement: result?.placement ?? null,
      marker,
      catNo,
      isFirst: result?.placement === 1,
    });
  }
  rows.sort((a, b) => comparePlacing(a.placement, b.placement));
  return rows.map(({ marker, catNo, isFirst }) => ({ marker, catNo, isFirst }));
}

// ── Marked-specific styles ───────────────────────────────────

const markedStyles = StyleSheet.create({
  placementBadge: {
    fontSize: 7,
    fontWeight: 'bold',
    color: '#b91c1c',
    marginLeft: 4,
  },
  absentBadge: {
    fontSize: 7,
    fontWeight: 'bold',
    fontStyle: 'italic',
    color: '#6b7280',
    marginLeft: 4,
  },
  // "Transferred to <class>" — dog catalogued here, judged elsewhere.
  // Same voice as the Abs. badge; italic grey so it reads as an
  // annotation, not a placing.
  transferBadge: {
    fontSize: 7,
    fontWeight: 'bold',
    fontStyle: 'italic',
    color: '#6b7280',
    marginLeft: 4,
  },
  // Principal Winners (anything "best", "challenge certificate", or
  // "reserve") render in red on the RKC submission catalogue per
  // Amanda's spec 2026-05-14. Red matches the placement number colour
  // used elsewhere on this catalogue so the eye can scan winners fast.
  specialAwardBadge: {
    fontFamily: 'Inter',
    fontSize: 6.5,
    fontWeight: 'bold',
    color: '#b91c1c',
    paddingLeft: 22,
    marginBottom: 0.5,
  },
  achievementsSectionTitle: {
    fontFamily: 'Inter',
    fontSize: 11,
    fontWeight: 'bold',
    textTransform: 'uppercase',
    textAlign: 'center',
    letterSpacing: 0.8,
    marginBottom: 12,
    borderBottomWidth: 1.5,
    borderBottomColor: '#000',
    paddingBottom: 4,
  },
  achievementRow: {
    flexDirection: 'row',
    paddingVertical: 2,
    borderBottomWidth: 0.5,
    borderBottomColor: '#ddd',
  },
  achievementType: {
    fontFamily: 'Inter',
    fontSize: 7.5,
    fontWeight: 'bold',
    width: '40%',
    // Award name in red — Amanda's spec 2026-05-14 (Principal Winners).
    color: '#b91c1c',
  },
  achievementDog: {
    fontFamily: 'Inter',
    fontSize: 7.5,
    fontWeight: 'bold',
    width: '35%',
    color: '#b91c1c',
  },
  achievementBreed: {
    fontFamily: 'Inter',
    fontSize: 7.5,
    color: '#b91c1c',
    width: '25%',
  },
  watermark: {
    fontFamily: 'Inter',
    fontSize: 8,
    fontWeight: 'bold',
    color: '#b91c1c',
    textAlign: 'center',
    marginBottom: 4,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  // "ABS" printed under the catalogue number in bold black for absentees
  // (Mandy 2026-07-05 — replaces the old inline grey "Abs." after the name).
  absentByNumber: {
    fontFamily: 'Inter',
    fontSize: 6.5,
    fontWeight: 'bold',
    color: '#000',
    marginTop: 0.5,
  },
  // Per-class placings summary block (Mandy 2026-07-05 approved mockup):
  // a green "PLACINGS" header over a bordered row of "1st 6  2nd 8 …",
  // catalogue numbers pulled from the recorded results. 1st place in red.
  placingsBlock: {
    marginTop: 3,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: '#166534',
    borderRadius: 4,
  },
  placingsHeader: {
    backgroundColor: '#166534',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
  },
  placingsHeaderText: {
    fontFamily: 'Inter',
    fontSize: 6.5,
    fontWeight: 'bold',
    color: '#fff',
    letterSpacing: 0.8,
  },
  placingsBody: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  placing: {
    fontFamily: 'Inter',
    fontSize: 8,
    fontWeight: 'bold',
    color: '#000',
    marginRight: 14,
  },
  placingFirst: {
    fontFamily: 'Inter',
    fontSize: 8,
    fontWeight: 'bold',
    color: '#b91c1c',
    marginRight: 14,
  },
});

// ── Achievement type labels ──────────────────────────────────

const ACHIEVEMENT_LABELS: Record<string, string> = {
  best_in_show: 'Best in Show',
  reserve_best_in_show: 'Reserve Best in Show',
  best_puppy_in_show: 'Best Puppy in Show',
  best_long_coat_in_show: 'Best Long Coat in Show',
  best_of_breed: 'Best of Breed',
  best_opposite_sex: 'Best Opposite Sex',
  best_puppy_in_breed: 'Best Puppy in Breed',
  best_veteran_in_breed: 'Best Veteran in Breed',
  // The Best Dog / Best Bitch awards ARE stored as best_dog / best_bitch /
  // reserve_best_dog / reserve_best_bitch (see lib/top-awards.ts) — the map
  // previously only had the dog_cc / bitch_cc variants, so these fell through
  // and printed the raw enum key on the RKC copy (Mandy 2026-07-05).
  best_dog: 'Best Dog',
  best_bitch: 'Best Bitch',
  reserve_best_dog: 'Reserve Best Dog',
  reserve_best_bitch: 'Reserve Best Bitch',
  best_veteran_in_show: 'Best Veteran in Show',
  reserve_best_veteran_in_show: 'Reserve Best Veteran in Show',
  best_veteran_in_group: 'Best Veteran in Group',
  dog_cc: 'Dog CC',
  reserve_dog_cc: 'Reserve Dog CC',
  bitch_cc: 'Bitch CC',
  reserve_bitch_cc: 'Reserve Bitch CC',
  best_puppy_dog: 'Best Puppy Dog',
  best_puppy_bitch: 'Best Puppy Bitch',
  best_long_coat_dog: 'Best Long Coat Dog',
  best_long_coat_bitch: 'Best Long Coat Bitch',
  cc: 'CC',
  reserve_cc: 'Reserve CC',
};

/**
 * The label for an award on the marked catalogue. At CHAMPIONSHIP shows the
 * Best Dog / Best Bitch (and their reserves) ARE the Challenge Certificate and
 * Reserve CC winners, so the RKC copy names them as such (Mandy 2026-07-05).
 * Non-championship shows keep the plain "Best Dog" / "Best Bitch" wording.
 */
/**
 * Canonical order for the Awards Summary page, per Mandy (2026-07-06): the
 * show-level awards read Best in Show → Best Puppy in Show → Best Long Coat in
 * Show; the breed/sex awards read Dog CC → Dog Reserve CC → Best Puppy Dog →
 * Bitch CC → Bitch Reserve CC → Best Puppy Bitch → Best Veteran in Show (last).
 * Lower number = higher up. Unknown types fall to the end.
 * Best Opposite Sex is awarded after Best in Show, so it comes straight after
 * Best in Show / Reserve Best in Show (Mandy, 2 Dec 2026).
 */
export const AWARD_ORDER: Record<string, number> = {
  best_in_show: 1,
  reserve_best_in_show: 2,
  best_opposite_sex: 3,
  best_puppy_in_show: 4,
  best_long_coat_in_show: 5,
  best_dog: 10,
  reserve_best_dog: 11,
  best_puppy_dog: 12,
  best_bitch: 13,
  reserve_best_bitch: 14,
  best_puppy_bitch: 15,
  best_veteran_in_breed: 16,
  reserve_best_veteran_in_breed: 17,
  best_veteran_in_show: 20,
  reserve_best_veteran_in_show: 21,
};

/**
 * The Awards Summary's two blocks — "Show Awards" and "Breed Awards" — each in
 * AWARD_ORDER. Best Opposite Sex goes in whichever block its top award is in,
 * straight after it: after Best in Show / Reserve Best in Show, or after Best
 * of Breed where that is the top award (Mandy, 2 Dec 2026).
 */
export function splitAwardsSummary<T extends { type: string }>(
  achievements: T[],
): { showAwards: T[]; breedAwards: T[] } {
  const showLevelTypes = new Set([
    'best_in_show', 'reserve_best_in_show', 'best_puppy_in_show', 'best_long_coat_in_show',
  ]);
  const recordedTypes = new Set(achievements.map((a) => a.type));
  const isShowLevel = (t: string) => inAwardGroup(t, showLevelTypes, recordedTypes);
  const awardRank = (t: string) => AWARD_ORDER[t] ?? 999;
  const byRank = (a: T, b: T) => awardRank(a.type) - awardRank(b.type);
  return {
    showAwards: placeFollowingAwards(achievements.filter((a) => isShowLevel(a.type)).sort(byRank), (a) => a.type),
    breedAwards: placeFollowingAwards(achievements.filter((a) => !isShowLevel(a.type)).sort(byRank), (a) => a.type),
  };
}

function achievementLabel(type: string, isChampionship: boolean): string {
  if (isChampionship) {
    switch (type) {
      case 'best_dog':
        return 'Dog Challenge Certificate';
      case 'best_bitch':
        return 'Bitch Challenge Certificate';
      case 'reserve_best_dog':
        return 'Dog Reserve Challenge Certificate';
      case 'reserve_best_bitch':
        return 'Bitch Reserve Challenge Certificate';
    }
  }
  return ACHIEVEMENT_LABELS[type] ?? type;
}

// ── RKC layout grouping (same as catalogue-standard) ─────────

interface ClassBucket {
  className: string;
  classNumber: number | null | undefined;
  classLabel: string;
  sortOrder: number | undefined;
  sex: string | null | undefined;
  showClassId: string | undefined;
  entries: CatalogueEntry[];
}

interface BreedBucket {
  sexes: Record<string, ClassBucket[]>;
}

interface GroupBucket {
  sortOrder: number;
  breeds: Map<string, BreedBucket>;
}

/** "Special Award Class - Post Graduate" → "Post Graduate" — the transfer
 *  marker reads better without the family prefix ("Transferred to Post
 *  Graduate", Mandy's wording 2026-08-12). */
export function transferDisplayLabel(className: string): string {
  return className.replace(/^Special Award Class\s*-\s*/i, '').trim() || className;
}

export function groupEntriesKC(entries: CatalogueEntry[]) {
  const groups = new Map<string, GroupBucket>();

  for (const entry of entries) {
    // Junior Handling entries carry no dog, so group/breed are null — they
    // used to fall into "Unclassified / Unknown Breed" on the RKC marked
    // catalogue (Mandy 2026-08-12, South Western). Group them under their
    // own name; the page render skips the breed line when it would just
    // repeat the group band.
    const isJH = entry.entryType === 'junior_handler';
    const group = isJH ? 'Junior Handling' : (entry.group ?? 'Unclassified');
    const breed = isJH ? 'Junior Handling' : (entry.breed ?? 'Unknown Breed');

    if (!groups.has(group)) {
      groups.set(group, { sortOrder: entry.groupSortOrder ?? 999, breeds: new Map() });
    }
    const breedMap = groups.get(group)!.breeds;
    if (!breedMap.has(breed)) {
      breedMap.set(breed, { sexes: {} });
    }
    const breedBucket = breedMap.get(breed)!;

    // Use CLASS sex (not dog's sex) for grouping so sex-neutral classes
    // (e.g. Junior Handling) get their own section between Dogs and Bitches.
    for (const cls of entry.classes) {
      const className = cls.name ?? 'Unknown Class';
      const label = cls.classLabel ?? (cls.classNumber != null ? String(cls.classNumber) : '');
      const classKey = `${label}-${className}`;
      const classSex = cls.sex === 'dog' ? 'dog' : cls.sex === 'bitch' ? 'bitch' : 'unknown';

      breedBucket.sexes[classSex] ??= [];
      let classBucket = breedBucket.sexes[classSex].find(
        (cb) => `${cb.classLabel}-${cb.className}` === classKey
      );
      if (!classBucket) {
        classBucket = {
          className,
          classNumber: cls.classNumber,
          classLabel: label,
          sortOrder: cls.sortOrder,
          sex: cls.sex,
          showClassId: (cls as { showClassId?: string }).showClassId,
          entries: [],
        };
        breedBucket.sexes[classSex].push(classBucket);
      }
      classBucket.entries.push(entry);
    }
  }

  for (const [, groupBucket] of groups) {
    for (const [, breedBucket] of groupBucket.breeds) {
      for (const sex of Object.keys(breedBucket.sexes)) {
        breedBucket.sexes[sex].sort((a, b) => {
          if (a.classNumber != null && b.classNumber != null) return a.classNumber - b.classNumber;
          if (a.classNumber != null) return -1;
          if (b.classNumber != null) return 1;
          if (a.classLabel && b.classLabel) return a.classLabel.localeCompare(b.classLabel);
          return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
        });
      }
    }
  }

  return groups;
}

function sortByCatNo(entries: CatalogueEntry[]) {
  return [...entries].sort((a, b) =>
    (a.catalogueNumber ?? '').localeCompare(b.catalogueNumber ?? '', undefined, { numeric: true })
  );
}

/**
 * All of a breed's class buckets, flattened and ordered exactly the way the
 * printed catalogue numbers them: numbered classes first by classNumber (so a
 * sex-neutral Veteran = class 1 leads), then unnumbered classes (Junior
 * Handling etc.) by label/sortOrder. Mirrors catalogue-by-class so the marked
 * catalogue reads in the same order rather than bucketing sex-neutral classes
 * into a block after the dogs (Mandy 2026-07-06).
 */
export function orderedClasses(breedBucket: BreedBucket): ClassBucket[] {
  const all: ClassBucket[] = [];
  for (const sex of Object.keys(breedBucket.sexes)) {
    all.push(...breedBucket.sexes[sex]);
  }
  return all.sort((a, b) => {
    if (a.classNumber != null && b.classNumber != null) return a.classNumber - b.classNumber;
    if (a.classNumber != null) return -1;
    if (b.classNumber != null) return 1;
    if (a.classLabel && b.classLabel) return a.classLabel.localeCompare(b.classLabel);
    return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
  });
}

/** Normalise a class bucket's raw sex to the render key. */
function normSex(sex: string | null | undefined): 'dog' | 'bitch' | 'unknown' {
  return sex === 'dog' ? 'dog' : sex === 'bitch' ? 'bitch' : 'unknown';
}

function classHeadingLabel(bucket: ClassBucket, sex: string) {
  const parts: string[] = [];
  if (bucket.classLabel) {
    parts.push(`Class ${bucket.classLabel}.`);
  }
  parts.push(bucket.className);
  if (sex === 'dog') parts.push('Dog');
  else if (sex === 'bitch') parts.push('Bitch');
  const count = bucket.entries.length;
  parts.push(`(${count} ${count === 1 ? 'entry' : 'entries'})`);
  return parts.join(' ');
}

// ── Marked Catalogue Component ───────────────────────────────

export function CatalogueMarked({ show, entries, results, absentees, achievements, transfers }: MarkedCatalogueProps) {
  const grouped = groupEntriesKC(entries);
  const sortedGroups = [...grouped.entries()].sort(([, a], [, b]) => a.sortOrder - b.sortOrder);

  // Split large breeds by sex to avoid @react-pdf/renderer coordinate overflow
  // bug (single <Page wrap> with many nodes crashes pdfkit with values like
  // -9.979e+21). Single-breed shows with 100+ entries all on one page would crash.
  const PAGE_ENTRY_THRESHOLD = 40;
  const breedPages: {
    groupName: string;
    breedName: string;
    judge: string | undefined;
    classes: ClassBucket[];
    block?: CatalogueBlock;
  }[] = [];
  const allBreed = isMultiBreedShow(show);

  const blocks = allBreed ? catalogueBlocks(show, entries).flatMap((b) => splitBlock(b, 'classes', PAGE_ENTRY_THRESHOLD)) : [];
  for (const block of blocks) {
    const classes = block.classes
      .filter((c) => c.entries.length > 0)
      .map((c) => ({ className: c.name, classNumber: undefined, classLabel: c.label, sortOrder: undefined, sex: c.sex, showClassId: c.showClassId, entries: c.entries }));
    if (classes.length) breedPages.push({ groupName: block.band, breedName: block.breedName ?? block.band, judge: undefined, classes, block });
  }

  for (const [groupName, { breeds }] of allBreed ? [] : sortedGroups) {
    for (const [breedName, breedBucket] of [...breeds.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const judge = show.judgesByBreedName?.[breedName];
      // Classes in catalogue order (Veteran = 1 first, JH last), NOT bucketed by
      // sex — so a sex-neutral class keeps its numbered position (Mandy 2026-07-06).
      const ordered = orderedClasses(breedBucket).filter((cb) => cb.entries.length > 0);
      if (!ordered.length) continue;
      const totalEntries = ordered.reduce((sum, cb) => sum + cb.entries.length, 0);

      if (totalEntries > PAGE_ENTRY_THRESHOLD) {
        // Split into pages of <= threshold entries (whole classes) to dodge the
        // @react-pdf coordinate-overflow crash on very long single pages, while
        // keeping the classes in catalogue order across pages.
        let chunk: ClassBucket[] = [];
        let chunkCount = 0;
        for (const cb of ordered) {
          if (chunk.length && chunkCount + cb.entries.length > PAGE_ENTRY_THRESHOLD) {
            breedPages.push({ groupName, breedName, judge, classes: chunk });
            chunk = [];
            chunkCount = 0;
          }
          chunk.push(cb);
          chunkCount += cb.entries.length;
        }
        if (chunk.length) breedPages.push({ groupName, breedName, judge, classes: chunk });
      } else {
        breedPages.push({ groupName, breedName, judge, classes: ordered });
      }
    }
  }

  // One breed to a page at a breed club's show; an all-breed show's run on.
  const pages = allBreed
    ? blockRuns(breedPages.map((p) => ({ ...p, band: p.groupName })), (p) => p.classes.reduce((n, c) => n + c.entries.length, 1), PAGE_ENTRY_THRESHOLD)
    : breedPages.map((p) => [p]);

  // Pre-compute first-appearance tracking
  const firstSeenClass = new Map<string, string>();
  const firstAppearanceBucket = new Map<string, ClassBucket>();
  for (const { classes } of breedPages) {
    for (const bucket of classes) {
      bucket.entries = sortByCatNo(bucket.entries);
      for (const entry of bucket.entries) {
        const catNo = entry.catalogueNumber;
        if (!catNo) continue;
        if (!firstSeenClass.has(catNo)) {
          firstSeenClass.set(catNo, bucket.classLabel ? `class ${bucket.classLabel}` : bucket.className);
          firstAppearanceBucket.set(catNo, bucket);
        }
      }
    }
  }

  const { showAwards, breedAwards } = splitAwardsSummary(achievements);

  // RKC F(1).11.b(6) exhibitor index policy — see catalogue-standard.tsx.
  // Whether an exhibitor index prints AT ALL (either shape) is owned by
  // catalogueBackMatter() — Mandy, 22 Sept 2026: regionals get no exhibitor
  // index. WUSV regionals are showType 'championship' but single-breed, so
  // `isChampionship && !isMultiBreedChamp` used to be true for them too —
  // that was the live bug: a regional's marked catalogue printed the
  // exhibitor index unconditionally.
  const backMatter = catalogueBackMatter(show, 'marked');
  const isChampionship = show.showType === 'championship';
  const isMultiBreedChamp = isMultiBreedChampionship(show);
  const renderBreedIndex = createBreedIndexRenderer(
    show,
    entries,
    isMultiBreedChamp && backMatter.exhibitorIndex,
  );

  return (
    <Document>
      {/* Cover page with MARKED CATALOGUE subtitle */}
      <CoverPage show={{ ...show, name: `${show.name}\nMARKED CATALOGUE` }} />
      <ShowInformationPage show={show} />
      <JudgesListPage show={show} />
      <ClassDefinitionsPage show={show} />
      {!show.skipTrophiesPage && (
        <TrophiesPage show={show} sponsorships={show.classSponsorships ?? []} />
      )}

      {/* Achievements summary page */}
      {achievements.length > 0 && (
        <Page size="A5" style={styles.frontMatterPage} wrap>
          <Text style={markedStyles.achievementsSectionTitle} minPresenceAhead={60}>Awards Summary</Text>

          {showAwards.length > 0 && (
            <View>
              <Text style={{ ...styles.breedHeading, marginTop: 4 }} minPresenceAhead={60}>Show Awards</Text>
              {showAwards.map((a, i) => (
                <View key={i} style={markedStyles.achievementRow} wrap={false}>
                  <Text style={markedStyles.achievementType}>
                    {achievementLabel(a.type, isChampionship)}
                  </Text>
                  <Text style={markedStyles.achievementDog}>{a.dogName}</Text>
                  <Text style={markedStyles.achievementBreed}>{a.breedName ?? ''}</Text>
                </View>
              ))}
            </View>
          )}

          {breedAwards.length > 0 && (
            <View>
              <Text style={{ ...styles.breedHeading, marginTop: 8 }} minPresenceAhead={60}>Breed Awards</Text>
              {breedAwards.map((a, i) => (
                <View key={i} style={markedStyles.achievementRow} wrap={false}>
                  <Text style={markedStyles.achievementType}>
                    {achievementLabel(a.type, isChampionship)}
                  </Text>
                  <Text style={markedStyles.achievementDog}>{a.dogName}</Text>
                  <Text style={markedStyles.achievementBreed}>{a.breedName ?? ''}</Text>
                </View>
              ))}
            </View>
          )}

          <Text
            style={styles.footer}
            render={({ pageNumber, totalPages }) =>
              `Page ${pageNumber} of ${totalPages}  ·  Marked Catalogue  ·  Generated by Remi`
            }
            fixed
          />
        </Page>
      )}

      {/* The breeds, with result annotations */}
      {pages.map((sections, runIdx) => (
        <Page key={`run-${runIdx}`} size="A5" style={styles.page} wrap>
          <Text style={markedStyles.watermark}>MARKED CATALOGUE</Text>
      {sections.map(({ groupName, breedName, judge, classes, block }, pageIdx) => {
        // "Dogs"/"Bitches" headings print on the first class of each sex run; a
        // sex-neutral class (Veteran, JH) prints none. Reset per page.
        let prevSex: 'dog' | 'bitch' | 'unknown' | null = null;
        const index = renderBreedIndex(breedName);
        const heading = block && <BlockHeading block={block} withBand={startsBand(sections.map((p) => ({ band: p.groupName })), pageIdx)} />;
        return (
        <Fragment key={`${groupName}-${breedName}-${pageIdx}`}>
          {!block && <Text style={styles.groupHeading}>{groupName}</Text>}
          {index && <View wrap={false} minPresenceAhead={60}>{heading}</View>}
          {index}
          {!block && breedName !== groupName && (
            <Text style={styles.breedHeading}>{breedName}</Text>
          )}
          {judge && (
            <Text style={styles.judgeLabel}>Judge: {judge}</Text>
          )}

          {classes.map((bucket, classIdx) => {
                  const sex = normSex(bucket.sex);
                  const showSexHeading =
                    (sex === 'dog' || sex === 'bitch') && sex !== prevSex;
                  prevSex = sex;
                  // Small classes stay atomic — never orphan the heading.
                  const keepTogether = bucket.entries.length <= 8;
                  const placings = classPlacings(bucket, results);
                  return (
                  <View key={`${bucket.classLabel}-${bucket.className}`} wrap={!keepTogether}>
                    {/* In here with its first class, so it can't be left at a page foot. */}
                    {classIdx === 0 && !index && heading}
                    {showSexHeading && (
                      <Text style={styles.sexHeading} minPresenceAhead={130}>
                        {sex === 'dog' ? 'Dogs' : 'Bitches'}
                      </Text>
                    )}
                    {/* 120pt look-ahead: a marked entry row (with badges/
                        placings) can exceed the old 60pt, which stranded the
                        Open Bitch heading at a page foot (Mandy 2026-08-12). */}
                    <Text style={styles.classHeadingInBreed} minPresenceAhead={120}>
                      {classHeadingLabel(bucket, sex)}
                    </Text>

                    {bucket.entries.map((entry, entryIdx) => {
                      const catNo = entry.catalogueNumber ?? '';
                      const isFirstAppearance = !catNo || firstAppearanceBucket.get(catNo) === bucket;
                      const isAbsent =
                        catNo && bucket.showClassId ? absentees.has(`${catNo}-${bucket.showClassId}`) : false;
                      const transferredTo =
                        catNo && bucket.showClassId ? transfers?.get(`${catNo}-${bucket.showClassId}`) : undefined;
                      const isJH = entry.entryType === 'junior_handler';
                      const displayName = isJH
                        ? (entry.handler ?? entry.exhibitor ?? 'Unnamed Handler')
                        : (entry.dogName ?? 'Unnamed');
                      const rowKey = `${bucket.classLabel || bucket.className}-${catNo || 'nocat'}-${entryIdx}`;

                      // Look up result for this entry in this class
                      const resultKey = catNo && bucket.showClassId
                        ? `${catNo}-${bucket.showClassId}`
                        : null;
                      const result = resultKey ? results.get(resultKey) : undefined;

                      if (!isFirstAppearance) {
                        const firstClass = firstSeenClass.get(catNo) ?? '';
                        return (
                          <View
                            key={rowKey}
                            style={{ ...styles.entryRowWrap, paddingLeft: 6 }}
                            wrap={false}
                          >
                            <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                              <View style={{ width: 22 }}>
                                <Text style={styles.catalogueNumber}>
                                  {catNo || '\u2014'}
                                </Text>
                                {isAbsent && (
                                  <Text style={markedStyles.absentByNumber}>ABS</Text>
                                )}
                              </View>
                              <Text style={styles.dogName}>
                                {displayName}
                              </Text>
                              <Text style={styles.seeClassRef}>
                                {'  '}[see {firstClass}]
                              </Text>
                            </View>
                          </View>
                        );
                      }

                      // Full entry with result annotation
                      if (isJH) {
                        // Junior Handling: handler-centric display
                        return (
                          <View
                            key={rowKey}
                            style={styles.entryRowWrap}
                            wrap={false}
                          >
                            <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
                              <Text style={styles.catalogueNumber}>
                                {catNo || '\u2014'}
                              </Text>
                              <Text style={styles.dogName}>
                                {displayName}
                              </Text>
                              {isAbsent && (
                                <Text style={markedStyles.absentBadge}> Abs.</Text>
                              )}
                              {transferredTo && (
                                <Text style={markedStyles.transferBadge}> Transferred to {transferredTo}</Text>
                              )}
                              {getResultMarker(result) && (
                                <Text style={markedStyles.placementBadge}>
                                  {' '}{getResultMarker(result)}
                                </Text>
                              )}
                            </View>
                            {entry.dogName && (
                              <Text style={styles.entryDetail}>
                                <Text style={styles.entryDetailLabel}>Dog: </Text>
                                {entry.dogName}
                              </Text>
                            )}
                            {entry.owners.length > 0 && (
                              <Text style={styles.entryDetail}>
                                <Text style={styles.entryDetailLabel}>
                                  Owner{entry.owners.length > 1 ? 's' : ''}:{' '}
                                </Text>
                                {formatOwnerKC(entry.owners)}
                              </Text>
                            )}
                            {result?.specialAward && (
                              <Text style={markedStyles.specialAwardBadge}>
                                {result.specialAward}
                              </Text>
                            )}
                          </View>
                        );
                      }

                      const pedigree = formatPedigreeKC(entry.sire, entry.dam);
                      return (
                        <View
                          key={rowKey}
                          style={styles.entryRowWrap}
                          wrap={false}
                        >
                          <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                            <View style={{ width: 22 }}>
                              <Text style={styles.catalogueNumber}>
                                {catNo || '\u2014'}
                              </Text>
                              {isAbsent && (
                                <Text style={markedStyles.absentByNumber}>ABS</Text>
                              )}
                            </View>
                            <Text style={styles.dogName}>
                              {displayName}
                            </Text>
                            {transferredTo && (
                              <Text style={markedStyles.transferBadge}> Transferred to {transferredTo}</Text>
                            )}
                          </View>

                          <Text style={styles.entryDetail}>
                            {[
                              entry.kcRegNumber,
                              entry.dateOfBirth ? `D.O.B: ${formatDobKC(entry.dateOfBirth)}` : null,
                              entry.colour,
                              entry.sex === 'dog' ? 'Dog' : entry.sex === 'bitch' ? 'Bitch' : null,
                            ].filter(Boolean).join('  \u2014  ')}
                          </Text>

                          {pedigree && (
                            <Text style={styles.entryDetail}>
                              {pedigree}
                            </Text>
                          )}

                          {entry.breeder && (
                            <Text style={styles.entryDetail}>
                              <Text style={styles.entryDetailLabel}>Breeder: </Text>
                              {entry.breeder}
                            </Text>
                          )}

                          {entry.owners.length > 0 && (
                            <Text style={styles.entryDetail}>
                              <Text style={styles.entryDetailLabel}>
                                Owner{entry.owners.length > 1 ? 's' : ''}:{' '}
                              </Text>
                              {formatOwnerKC(entry.owners)}
                            </Text>
                          )}

                          {entry.handler && entry.handler !== entry.exhibitor && (
                            <Text style={styles.entryDetail}>
                              <Text style={styles.entryDetailLabel}>Handler: </Text>
                              {entry.handler}
                            </Text>
                          )}

                          {/* Special award annotation */}
                          {result?.specialAward && (
                            <Text style={markedStyles.specialAwardBadge}>
                              {result.specialAward}
                            </Text>
                          )}
                        </View>
                      );
                    })}
                    {placings.length > 0 && (
                      <View style={markedStyles.placingsBlock} wrap={false}>
                        <View style={markedStyles.placingsHeader}>
                          <Text style={markedStyles.placingsHeaderText}>PLACINGS</Text>
                        </View>
                        <View style={markedStyles.placingsBody}>
                          {placings.map((p, i) => (
                            <Text
                              key={i}
                              style={p.isFirst ? markedStyles.placingFirst : markedStyles.placing}
                            >
                              {p.marker} {p.catNo}
                            </Text>
                          ))}
                        </View>
                      </View>
                    )}
                  </View>
                  );
                })}
        </Fragment>
        );
      })}
          <Text
            style={styles.footer}
            render={({ pageNumber, totalPages }) =>
              `Page ${pageNumber} of ${totalPages}  ·  Marked Catalogue  ·  Generated by Remi`
            }
            fixed
          />
        </Page>
      ))}

      {/* Kennel and Progeny Groups, in the same place as the printed catalogue
          (Mandy, 22 Dec 2026). Prints nothing when the show has none. */}
      <GroupsPages show={show} />

      {/* Back matter: exhibitor index — moved to the end per backlog #93.
          Single-page version is for single-breed championship shows. The
          per-breed version (used by multi-breed championships) stays
          inline at the start of each breed section above. */}
      {isChampionship && !isMultiBreedChamp && backMatter.exhibitorIndex && (
        <ExhibitorIndexPage show={show} entries={entries} />
      )}
    </Document>
  );
}
