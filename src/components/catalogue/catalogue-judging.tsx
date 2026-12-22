import { Document, Page, View, Text, StyleSheet, Image } from '@react-pdf/renderer';
import './catalogue-styles'; // side-effect: registers Inter + LibreBaskerville fonts
import type { CatalogueEntry, CatalogueShowInfo } from './catalogue-types';
import {
  uppercaseName,
  groupByClass as groupByClassShared,
  sortEntries,
  displayEntryName,
} from './catalogue-utils';
import type { ClassGroup } from './catalogue-utils';
import { sectionClasses, classNameAbbreviation, sexLetter, type ClassSectionKey } from '@/lib/class-labels';
import { isMultiBreedShow } from '@/lib/class-order';
import { BlockClassPages } from './catalogue-block-pages';

interface Props {
  show: CatalogueShowInfo;
  entries: CatalogueEntry[];
}

// Ultra-dense "Stewards' Catalogue" format optimised for print cost:
// - Tight margins, small fonts, two-column entry layout
// - Class header strip (green, minimal), write-in placement slots
// - Minimal front matter (one cover page with show + judges + class legend)
// - Classes grouped by sex (Dogs → Bitches → Junior Handling)

const C = {
  primary: '#0d5c3d',
  textDark: '#1a1a1a',
  textMedium: '#4a4a4a',
  textLight: '#6b6b6b',
  ruleLight: '#d4d4d8',
  textOnPrimary: '#ffffff',
  background: '#fafaf9',
};

const s = StyleSheet.create({
  page: {
    padding: '18 16 22 16',
    fontFamily: 'Inter',
    fontSize: 7,
    color: C.textDark,
  },
  coverPage: {
    padding: '24 20 24 20',
    fontFamily: 'Inter',
    fontSize: 9,
    color: C.textDark,
  },
  // Cover block
  coverLogo: {
    maxWidth: 84,
    maxHeight: 48,
    objectFit: 'contain',
    alignSelf: 'center',
    marginBottom: 6,
  },
  coverOrg: {
    fontFamily: 'Inter',
    fontSize: 8,
    textTransform: 'uppercase',
    letterSpacing: 1,
    textAlign: 'center',
    color: C.textMedium,
    marginBottom: 2,
  },
  coverTitle: {
    fontFamily: 'LibreBaskerville',
    fontSize: 16,
    fontWeight: 'bold',
    textAlign: 'center',
    color: C.primary,
    marginBottom: 2,
  },
  coverSubtitle: {
    fontFamily: 'Inter',
    fontSize: 8,
    textAlign: 'center',
    color: C.textMedium,
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  coverDetails: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 10,
  },
  coverDetail: {
    fontFamily: 'Inter',
    fontSize: 8,
    color: C.textDark,
  },
  sectionTitle: {
    fontFamily: 'Inter',
    fontSize: 8,
    fontWeight: 'bold',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    color: C.primary,
    borderBottomWidth: 0.75,
    borderBottomColor: C.primary,
    paddingBottom: 1.5,
    marginBottom: 4,
    marginTop: 8,
  },
  // Cover judge rows
  judgeRow: {
    fontFamily: 'Inter',
    fontSize: 8,
    color: C.textDark,
    marginBottom: 1.5,
  },
  // Class legend — two real columns read top-to-bottom (column-major), so the
  // numbers run 1,2,3… down the left then continue down the right rather than
  // odds-left / evens-right (Mandy 2026-06-19: "all over the place").
  legendRow: {
    flexDirection: 'row',
  },
  legendCol: {
    width: '50%',
    flexDirection: 'column',
    paddingRight: 4,
  },
  legendItem: {
    fontFamily: 'Inter',
    fontSize: 7,
    color: C.textDark,
    marginBottom: 1,
  },
  // Sex band — full-width divider before each sex section
  sexBand: {
    backgroundColor: C.primary,
    color: C.textOnPrimary,
    fontFamily: 'LibreBaskerville',
    fontSize: 10,
    fontWeight: 'bold',
    textAlign: 'center',
    textTransform: 'uppercase',
    letterSpacing: 2,
    paddingVertical: 2.5,
    marginTop: 6,
    marginBottom: 4,
  },
  // Judge line under a section band (Special Awards / Junior Handling) —
  // mirrors catalogue-ringside.tsx's sexBandJudge, scaled to this format's
  // denser type.
  sexBandJudge: {
    fontFamily: 'Inter',
    fontSize: 7,
    fontStyle: 'italic',
    color: C.textMedium,
    textAlign: 'center',
    marginTop: -2,
    marginBottom: 5,
  },
  // Class header row — thin primary strip with class name + entry count
  classHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: C.primary,
    paddingVertical: 2,
    paddingHorizontal: 5,
    marginTop: 4,
  },
  classHeaderText: {
    fontFamily: 'Inter',
    fontSize: 8,
    fontWeight: 'bold',
    color: C.textOnPrimary,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  classHeaderCount: {
    fontFamily: 'Inter',
    fontSize: 7,
    fontStyle: 'italic',
    color: C.textOnPrimary,
  },
  // Two-column entry grid
  entriesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingTop: 1.5,
    paddingBottom: 1.5,
    paddingHorizontal: 4,
  },
  entryCell: {
    width: '50%',
    flexDirection: 'row',
    alignItems: 'baseline',
    paddingRight: 6,
    paddingVertical: 0.5,
  },
  entryNumber: {
    fontFamily: 'Inter',
    fontSize: 7,
    fontWeight: 'bold',
    color: C.primary,
    width: 14,
  },
  entryName: {
    fontFamily: 'Inter',
    fontSize: 7,
    color: C.textDark,
    flex: 1,
  },
  entryAbsent: {
    textDecoration: 'line-through',
    color: C.textLight,
  },
  // Placement write-in slots — generous height so stewards have real room to
  // write the placing in the ring (Mandy 2026-06-17: the old lines were too
  // cramped). Taller write line + more padding above/below the row.
  placementRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    paddingTop: 5,
    paddingBottom: 8,
    borderBottomWidth: 0.5,
    borderBottomColor: C.ruleLight,
  },
  placementSlot: {
    flexDirection: 'row',
    alignItems: 'baseline',
    flex: 1,
    marginRight: 4,
  },
  placementLabel: {
    fontFamily: 'Inter',
    fontSize: 7,
    fontWeight: 'bold',
    color: C.textMedium,
    marginRight: 3,
  },
  placementLine: {
    flex: 1,
    borderBottomWidth: 0.5,
    borderBottomColor: C.textDark,
    height: 20,
  },
  emptyClass: {
    fontFamily: 'Inter',
    fontSize: 7,
    fontStyle: 'italic',
    color: C.textLight,
    textAlign: 'center',
    paddingVertical: 2,
  },
  footer: {
    position: 'absolute',
    bottom: 8,
    left: 16,
    right: 16,
    textAlign: 'center',
    fontFamily: 'Inter',
    fontSize: 6,
    color: C.textLight,
    borderTopWidth: 0.5,
    borderTopColor: C.ruleLight,
    paddingTop: 3,
  },
  // ── Challenge Register (final page) — bigger type throughout than the
  // dense body page above: this is filled in by hand at ringside, not read.
  // Render-review revision, Mandy 2026-08-31: 1st AND 2nd place boxes (no
  // class name — the abbreviation is enough once you know the format), two
  // columns (Dogs | Bitches) side by side when it all fits one page.
  registerTitle: {
    fontFamily: 'LibreBaskerville',
    fontSize: 15,
    fontWeight: 'bold',
    color: C.primary,
    marginBottom: 3,
  },
  registerInstruction: {
    fontFamily: 'Inter',
    fontSize: 8,
    color: C.textMedium,
    marginBottom: 8,
  },
  // Dogs | Bitches side by side — only used by the fits-one-page layout.
  registerColumns: {
    flexDirection: 'row',
    gap: 12,
  },
  // flex:1 so a single-sex show's lone column still fills the page width
  // rather than sitting narrow on one side.
  registerColumn: {
    flex: 1,
  },
  // "1st" / "2nd" captions, right-aligned so they sit directly above their
  // write-in box column — printed once per section rather than repeated on
  // every row. gap matches registerBoxRow's so the two line up exactly.
  registerCaptionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 4,
    marginTop: 2,
  },
  registerCaption: {
    fontFamily: 'Inter',
    fontSize: 6.5,
    fontStyle: 'italic',
    color: C.textLight,
    width: 56,
    textAlign: 'center',
  },
  registerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 3,
    borderBottomWidth: 0.5,
    borderBottomColor: C.ruleLight,
  },
  registerRowLeft: {
    flexDirection: 'row',
    alignItems: 'baseline',
    flex: 1,
    paddingRight: 8,
  },
  registerRowNumber: {
    fontFamily: 'Inter',
    fontSize: 7,
    color: C.textLight,
    width: 16,
  },
  // flex:1 — no class name alongside any more, so the abbreviation takes
  // whatever room the row has left (narrower in the two-column layout,
  // wide open in the single-column fallback).
  registerRowAbbrev: {
    fontFamily: 'Inter',
    fontSize: 10,
    fontWeight: 'bold',
    color: C.primary,
    flex: 1,
  },
  registerBoxRow: {
    flexDirection: 'row',
    gap: 4,
  },
  // Write-in boxes — 1st AND 2nd place, side by side (Mandy, render review
  // 2026-08-31: the single 1st-only box was the earlier cut). Sized to fit
  // two per row even in the two-column layout's narrower half-page column.
  registerBox: {
    width: 56,
    height: 26,
    borderWidth: 1,
    borderColor: C.primary,
    borderRadius: 2,
  },
});

type Section = {
  key: ClassSectionKey;
  label: string;
  classes: ClassGroup[];
  /** Named judge for competitions that have their own, apart from the breed
   *  judge (Special Awards Classes, Junior Handling) — attached by the
   *  caller (needs `show.judgeDisplayList`, which this pure function
   *  doesn't take). */
  judge?: string | null;
};

const SECTION_LABELS: Record<ClassSectionKey, string> = {
  mixed: 'Mixed Classes',
  dog: 'Dogs',
  bitch: 'Bitches',
  special: 'Special Awards Classes',
  jh: 'Junior Handling',
};

/** Adapts a `ClassGroup` to the minimal shape `sectionClasses` needs. */
const classGroupToClassLike = (g: ClassGroup) => ({
  sex: g.sex,
  classDefinition: { type: g.classDefinitionType, name: g.className },
});

/**
 * Split a show's classes into the steward book's sections, in the running
 * order `sectionClasses` owns: Mixed Classes (Veteran etc. — dogs and
 * bitches together, judged first), Dogs, Bitches, Special Awards Classes,
 * Junior Handling. Mandy, North Eastern 2026: the mixed Veteran (class 1)
 * used to print LAST, under "Other Classes", after every bitch class.
 *
 * Classes with NO entries are kept. Mandy 2026-07-27: "steward book, can we
 * include classes with no entries ie baby puppy". A steward works down the
 * schedule calling classes in order, so one that silently vanishes because
 * nobody entered it makes them lose their place and wonder whether it was
 * missed. Printed as "0 entries" it plainly says: scheduled, no takers.
 *
 * `groupByClass` already injects unentered classes from show.allShowClasses;
 * this function used to filter them straight back out, which is why the
 * steward book disagreed with the by-class catalogue, which has always
 * printed them.
 *
 * Special Award Classes (sex=null, name "Special Award Class - …") used to
 * fall through the else branch below into the Dogs bucket — no section
 * heading, no judge line, silently mixed in after Veteran Dog. Mandy,
 * South Western 2026-07-28: "the stewards book should also mirror the
 * catalogue order" — the Standard Catalogue (catalogue-ringside.tsx) has
 * always given Special Awards its own section between Bitch and Junior
 * Handling; the steward book just never grew the matching bucket.
 *
 * The bucketing itself is now the shared `sectionClasses` (lib/
 * class-labels.ts), which runs the real `isSpecialAwardClass`/
 * `isJuniorHandler` predicates against `ClassGroup.classDefinitionType` —
 * not a `/special award/i` name regex — so this can no longer drift from
 * the Standard Catalogue, which buckets through the same helper.
 *
 * Exported for testing — the rendering around it is a PDF tree, but which
 * classes reach which section, and the section order, is plain logic and
 * should be asserted as such.
 */
export function buildJudgingSections(allClasses: ClassGroup[]): Section[] {
  return sectionClasses(allClasses, classGroupToClassLike).map((section) => ({
    key: section.key,
    label: SECTION_LABELS[section.key],
    classes: section.classes,
  }));
}

export interface ChallengeRegisterRow {
  classNumber: number | null;
  classLabel: string | null;
  abbreviation: string;
  className: string;
}

export interface ChallengeRegisterSection {
  key: 'dog' | 'bitch';
  label: string;
  rows: ChallengeRegisterRow[];
}

/**
 * Build the Challenge Register — the steward book's final page. After all
 * classes of one sex are judged, the unbeaten winners line up IN CLASS
 * ORDER for the challenge (Best Dog, then Best Bitch); the steward needs
 * that order on paper with a box to write in each winner's catalogue
 * number as the class is judged.
 *
 * Reuses `buildJudgingSections`. Mixed classes (Veteran etc. — dogs and
 * bitches together) LEAD BOTH lists: the best veteran dog can challenge for
 * Best Dog and the best veteran bitch for Best Bitch, so each list needs its
 * own line for them, first, as they are judged first (Mandy, 30 Sept 2026:
 * "yes veteran should be on there"). Special Award Classes and Junior
 * Handling don't compete in the breed challenge, and `sectionClasses` has
 * already bucketed them out (never re-derive with a name regex or sex
 * null-ness, see the trap documented on `sectionClasses` itself). Classes
 * with zero entries are kept — the steward simply leaves the box blank —
 * same reasoning as the body page (`buildJudgingSections`'s own doc
 * comment). A sex with neither its own classes nor a mixed class is omitted,
 * so a dogs-only show prints only "Dogs".
 *
 * Exported for testing — pure data, no PDF tree involved.
 */
export function buildChallengeRegister(allClasses: ClassGroup[]): ChallengeRegisterSection[] {
  const sections = buildJudgingSections(allClasses);
  const classesOf = (key: ClassSectionKey) => sections.find((s) => s.key === key)?.classes ?? [];
  const mixed = classesOf('mixed');
  return (['dog', 'bitch'] as const)
    .map((sex) => ({ sex, classes: [...mixed, ...classesOf(sex)] }))
    .filter(({ classes }) => classes.length > 0)
    .map(({ sex, classes }) => ({
      key: sex,
      label: SECTION_LABELS[sex],
      rows: classes.map((c) => ({
        classNumber: c.classNumber ?? null,
        classLabel: c.classLabel ?? null,
        abbreviation: classNameAbbreviation(c.className, sex),
        className: c.className,
      })),
    }));
}

/** Row-count budget for the two-column (Dogs | Bitches side by side)
 *  Challenge Register layout — 13 rows at the ~32pt row rhythm, plus the
 *  band/caption/title/instruction overhead, comfortably clears one A5 page
 *  column. A show with a longer section (13+ classes of one sex) falls back
 *  to the sequential one-sheet-per-sex layout instead of cramming a
 *  half-width column. */
const REGISTER_TWO_COLUMN_ROW_LIMIT = 13;

/**
 * Decide whether the Challenge Register fits the two-column Dogs | Bitches
 * layout on a single A5 page, or needs the sequential (one sheet per sex)
 * fallback. Pure — exported for testing, no PDF tree involved.
 */
export function fitsOneRegisterPage(register: ChallengeRegisterSection[]): boolean {
  return register.every((section) => section.rows.length <= REGISTER_TWO_COLUMN_ROW_LIMIT);
}

/**
 * One "class → 1st + 2nd" write-in line — shared by both Challenge Register
 * layouts (two-column and the sequential fallback) so they can't drift on
 * row shape. wrap={false}: a write-in box must never be sliced across a
 * page boundary — an unfittable row moves whole to the next page instead.
 */
function RegisterRow({ row }: { row: ChallengeRegisterRow }) {
  return (
    <View style={s.registerRow} wrap={false}>
      <View style={s.registerRowLeft}>
        <Text style={s.registerRowNumber}>
          {row.classLabel ?? (row.classNumber != null ? String(row.classNumber) : '')}
        </Text>
        <Text style={s.registerRowAbbrev}>{row.abbreviation}</Text>
      </View>
      <View style={s.registerBoxRow}>
        <View style={s.registerBox} />
        <View style={s.registerBox} />
      </View>
    </View>
  );
}

/**
 * "1st" / "2nd" captions, right-aligned to sit directly above their
 * write-in box column — printed once per section rather than repeated on
 * every row. Shared by both Challenge Register layouts.
 */
function RegisterCaptions() {
  return (
    <View style={s.registerCaptionRow}>
      <Text style={s.registerCaption}>1st</Text>
      <Text style={s.registerCaption}>2nd</Text>
    </View>
  );
}

export function CatalogueJudging({ show, entries }: Props) {
  const allClasses = groupByClassShared(entries, show);
  const isChampionship = show.showType === 'championship';

  // Special Awards Classes and Junior Handling each have their own judge,
  // apart from the breed judge — sourced from the "role — name" display
  // list, same parse as catalogue-ringside.tsx's judgeForRole so the two
  // catalogues can't drift on who's named.
  const LABEL_SEP = ' — ';
  const judgeForRole = (test: RegExp): string | null => {
    for (const label of show.judgeDisplayList ?? []) {
      const i = label.indexOf(LABEL_SEP);
      if (i < 0) continue;
      if (test.test(label.slice(0, i))) return label.slice(i + LABEL_SEP.length);
    }
    return null;
  };
  // Under their breeds at an all-breed show, each breed with its own Best of
  // Breed to write in, so there is no one challenge for the show.
  const allBreed = isMultiBreedShow(show);
  const activeSections = (allBreed ? [] : buildJudgingSections(allClasses)).map((section) => ({
    ...section,
    judge:
      section.key === 'special'
        ? judgeForRole(/special award/i)
        : section.key === 'jh'
          ? judgeForRole(/junior handl/i)
          : undefined,
  }));

  const challengeRegister = allBreed ? [] : buildChallengeRegister(allClasses);

  // Build judge list for cover
  const judgeList: { name: string; label: string }[] = [];
  const judgesByName = new Map<string, Set<string>>();
  for (const [breed, judgeName] of Object.entries(show.judgesByBreedName ?? {})) {
    if (!judgesByName.has(judgeName)) judgesByName.set(judgeName, new Set());
    judgesByName.get(judgeName)!.add(breed);
  }
  for (const [name, breeds] of judgesByName.entries()) {
    judgeList.push({
      name,
      label: breeds.size > 0 ? Array.from(breeds).sort().join(', ') : 'Classes',
    });
  }

  // Class legend for cover — compact list of all classes
  const legend = (allBreed ? [] : allClasses).map((c) => ({
    label: c.classLabel ?? (c.classNumber != null ? String(c.classNumber) : ''),
    name: c.className,
    sex: c.sex,
  }));

  const footerText =
    `${show.name}  ·  Stewards' Catalogue  ·  ${show.date}`;
  const footerRender = ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
    `${footerText}  ·  Page ${pageNumber} of ${totalPages}`;

  return (
    <Document title={`Stewards' Catalogue — ${show.name}`} author="Remi Show Manager">
      {/* ── COVER PAGE ──
          NOTE: leave wrap at default (true). wrap={false} on a
          <Page> with short content shrinks the page to fit, which
          Mixam rejects as a size mismatch. */}
      <Page size="A5" style={s.coverPage}>
        {show.logoUrl && <Image src={show.logoUrl} style={s.coverLogo} />}
        {show.organisation && <Text style={s.coverOrg}>{show.organisation}</Text>}
        <Text style={s.coverTitle}>{show.name}</Text>
        <Text style={s.coverSubtitle}>Stewards' Catalogue</Text>
        <View style={s.coverDetails}>
          <Text style={s.coverDetail}>{show.date}</Text>
          {show.venue && <Text style={s.coverDetail}>·  {show.venue}</Text>}
          {show.kcLicenceNo && <Text style={s.coverDetail}>·  Licence {show.kcLicenceNo}</Text>}
        </View>

        {/* Judges */}
        {judgeList.length > 0 && (
          <View>
            <Text style={s.sectionTitle}>Judges</Text>
            {judgeList.map((j, i) => (
              <Text key={i} style={s.judgeRow}>
                {j.name}  —  {j.label}
              </Text>
            ))}
          </View>
        )}

        {/* Class Legend — column-major two columns (down the left, then down
            the right) so the class numbers read in order. */}
        {legend.length > 0 && (() => {
          const mid = Math.ceil(legend.length / 2);
          const columns = [legend.slice(0, mid), legend.slice(mid)];
          return (
            <View>
              <Text style={s.sectionTitle}>Classes</Text>
              <View style={s.legendRow}>
                {columns.map((col, ci) => (
                  <View key={ci} style={s.legendCol}>
                    {col.map((c, i) => (
                      <Text key={i} style={s.legendItem}>
                        {c.label ? `${c.label}. ` : ''}
                        {c.name}
                        {sexLetter(c.sex) ? ` (${sexLetter(c.sex)})` : ''}
                      </Text>
                    ))}
                  </View>
                ))}
              </View>
            </View>
          );
        })()}

        <Text
          style={s.footer}
          render={footerRender}
          fixed
        />
      </Page>

      {/* ── CONTENT — single <Page wrap> for the whole body so sections
          flow naturally into each other and fill every page. Classes are
          wrap={false} so headers stay atomic with their entries. For very
          large shows this could hit react-pdf's overflow bug, but the
          judging catalogue is dense enough that even 200+ entries fit
          comfortably within safe node counts. ── */}
      {allBreed && (
        <BlockClassPages show={show} entries={entries} pageStyle={s.page} footerStyle={s.footer} footerRender={footerRender} />
      )}
      {!allBreed && <Page size="A5" style={s.page} wrap>
        {activeSections.map((section, sectionIdx) => (
          // Junior Handling starts on a fresh page so its band isn't stranded
          // at the foot of the last Bitches page (Mandy/Michael 2026-06-19).
          // Guard on sectionIdx so a JH-only show doesn't open with a blank page.
          <View
            key={`section-${section.key}`}
            break={section.key === 'jh' && sectionIdx > 0}
          >
            {/* The band + judge line render INSIDE the first class's
                non-wrapping unit below, so the section heading can never be
                stranded alone at a page foot with its first class overleaf —
                Mandy 2026-08-19, Scotland stewards' catalogue p4: "SPECIAL
                AWARDS CLASSES / Judge: …" sat orphaned at the bottom because
                its 80pt look-ahead fit the band but not the wrap={false}
                class block that followed. Anchoring beats tuning the
                look-ahead: no first-class size can strand it. (A section
                with no classes can't come from buildJudgingSections — empty
                buckets are dropped — but the fallback keeps the band
                renderable if that ever changes.) */}
            {section.classes.length === 0 && (
              <>
                <Text style={s.sexBand}>{section.label}</Text>
                {section.judge && (
                  <Text style={s.sexBandJudge}>Judge: {section.judge}</Text>
                )}
              </>
            )}

            {section.classes.map((classGroup, classIdx) => {
              const sorted = sortEntries(classGroup.entries);
              const sectionLead = classIdx === 0 && (
                <>
                  <Text style={s.sexBand}>{section.label}</Text>
                  {section.judge && (
                    <Text style={s.sexBandJudge}>Judge: {section.judge}</Text>
                  )}
                </>
              );
              return (
                <View
                  key={`cls-${section.key}-${classGroup.classLabel || classGroup.className}-${classIdx}`}
                  wrap={false}
                >
                {sectionLead}
                <View style={s.classHeader}>
                  <Text style={s.classHeaderText}>
                    {classGroup.classLabel ? `${classGroup.classLabel}. ` : ''}
                    {classGroup.className}
                    {classGroup.sex ? ` ${classGroup.sex === 'dog' ? '(Dogs)' : '(Bitches)'}` : ''}
                  </Text>
                  <Text style={s.classHeaderCount}>
                    {sorted.length} {sorted.length === 1 ? 'entry' : 'entries'}
                  </Text>
                </View>

                <View style={s.entriesGrid}>
                  {sorted.map((entry, entryIdx) => (
                    <View
                      key={`${classGroup.classLabel || classGroup.className}-${entry.catalogueNumber ?? 'nocat'}-${entryIdx}`}
                      style={s.entryCell}
                    >
                      <Text style={s.entryNumber}>
                        {entry.catalogueNumber ?? '—'}
                      </Text>
                      <Text style={s.entryName}>
                        {displayEntryName(entry)}
                      </Text>
                    </View>
                  ))}
                </View>

                <View style={s.placementRow}>
                  <View style={s.placementSlot}>
                    <Text style={s.placementLabel}>1st</Text>
                    <View style={s.placementLine} />
                  </View>
                  <View style={s.placementSlot}>
                    <Text style={s.placementLabel}>2nd</Text>
                    <View style={s.placementLine} />
                  </View>
                  <View style={s.placementSlot}>
                    <Text style={s.placementLabel}>3rd</Text>
                    <View style={s.placementLine} />
                  </View>
                  <View style={s.placementSlot}>
                    <Text style={s.placementLabel}>Res</Text>
                    <View style={s.placementLine} />
                  </View>
                  {isChampionship && (
                    <View style={s.placementSlot}>
                      <Text style={s.placementLabel}>VHC</Text>
                      <View style={s.placementLine} />
                    </View>
                  )}
                </View>
              </View>
              );
            })}
          </View>
        ))}

        <Text
          style={s.footer}
          render={footerRender}
          fixed
        />
      </Page>}

      {/* ── CHALLENGE REGISTER — final page, only when there's a dog or
          bitch section to print (a JH/SAC-only "show" can't happen in
          practice, but this keeps the page from ever rendering blank).
          Two layouts share the same title/instruction/footer and the same
          RegisterRow/RegisterCaptions row shape, and only differ in how the
          Dogs/Bitches sections are arranged: side-by-side columns when it
          all fits one page (fitsOneRegisterPage), else the sequential
          one-sheet-per-sex fallback for a show with a long section.
          NOTE: leave wrap at default (true) — see the cover-page comment
          above; Mixam rejects a shrunk-to-fit page. ── */}
      {challengeRegister.length > 0 && (
        <Page size="A5" style={s.page} wrap>
          <Text style={s.registerTitle}>Challenge Register</Text>
          <Text style={s.registerInstruction}>
            Write in the 1st and 2nd place catalogue numbers as each class is judged.
            For the challenge, line the winners up in reverse class order &mdash; the
            winner of the last class stands at the front.
          </Text>

          {fitsOneRegisterPage(challengeRegister) ? (
            <View style={s.registerColumns}>
              {challengeRegister.map((section) => (
                <View key={`register-col-${section.key}`} style={s.registerColumn}>
                  <Text style={s.sexBand}>{section.label}</Text>
                  <RegisterCaptions />
                  {section.rows.map((row, rowIdx) => (
                    <RegisterRow
                      key={`register-row-${section.key}-${row.classLabel ?? row.classNumber ?? rowIdx}`}
                      row={row}
                    />
                  ))}
                </View>
              ))}
            </View>
          ) : (
            challengeRegister.map((section, sectionIdx) => (
              // Each section after the first starts on a fresh page
              // (`break`): one sheet per challenge, so the steward never
              // flips mid line-up. minPresenceAhead still anchors the band +
              // captions to the first row for the case where a section's own
              // rows have to flow onto a further page.
              <View
                key={`register-${section.key}`}
                minPresenceAhead={80}
                break={sectionIdx > 0}
              >
                <Text style={s.sexBand}>{section.label}</Text>
                <RegisterCaptions />
                {section.rows.map((row, rowIdx) => (
                  <RegisterRow
                    key={`register-row-${section.key}-${row.classLabel ?? row.classNumber ?? rowIdx}`}
                    row={row}
                  />
                ))}
              </View>
            ))
          )}

          <Text
            style={s.footer}
            render={footerRender}
            fixed
          />
        </Page>
      )}
    </Document>
  );
}
