/**
 * SV / WUSV Regional Show schedule renderer — "Sieger Editorial" port.
 *
 * Seven-page A5 schedule for WUSV-ruleset shows (GSDL-BRG and equivalent).
 * Ported from the design brief at `sv-schedule/HANDOFF.md`:
 *
 *   1. Cover            — host club, date, venue, breed judge, secretary
 *   2. At a glance      — fees · key dates · secretary · vet · awards · pull-quote
 *   3. On the day       — times · who's who · getting there · catering · prize
 *                         money · future shows · notes (Mandy, 6 Oct 2026)
 *   4. Classification   — numbered 1–12 (breed) + 13/14 (JH), Bitch-before-Dog
 *   5. Eligibility      — definition table + health threshold panel + notes
 *   6. Grading          — SV grading scale (over-12 + under-12)
 *   7. Regulations      — 16-point WUSV/BRG rules summary, two columns
 *
 * Adverts (inside-front / inside-back / last-page) slot in via the existing
 * `AdvertPage` helper, same as the RKC renderer.
 */
import {
  Document,
  Page,
  Text,
  View,
} from '@react-pdf/renderer';
import {
  TonalWash,
  MastheadBand,
  ClubCrestSlot,
  type SvWashBuffers,
} from '@/components/sv-pdf/cover-atoms';
import type {
  ScheduleShowInfo,
  ScheduleClass,
  ScheduleJudge,
  ScheduleSponsor,
  ScheduleAdvert,
} from './shared/types';
import { groupSvClasses, type SvNumberedClass } from './shared/sv-classification';
import { buildRegionalFeeDisplay, buildRegionalSpecialClassFees } from '@/lib/regional-fee-calc';
import type { RegionalFeeConfig } from '@/server/db/schema/shows';
import { ss, SV, SV_FONTS } from './shared/sv-styles';
import { Numero } from './shared/numero';
import { AdvertPage, selectAdverts } from './shared/advert-page';
import {
  SV_CLASS_DEFINITIONS,
  SV_AGE_LABELS,
} from '@/lib/sv-class-definitions';
import {
  SV_GRADING_OVER_TWELVE,
  SV_GRADING_UNDER_TWELVE,
  type SvGrade,
} from '@/lib/sv-grading';
import { SV_RULES } from '@/lib/sv-rules';
import { formatLondonLongDate, formatLondonAbbrevDate } from '@/lib/date-utils';
import { what3wordsAddress } from '@/lib/what3words';
import { isCatalogueKind } from '@/lib/sundry-kind';
import { regionalAwardsText } from '@/lib/regional-awards';
import { judgeDisplayName } from '@/lib/judging/display-name';

// ── Formatting helpers ─────────────────────────────────────────────────────
//
// Always Europe/London, never the process's own timezone or a raw
// UTC-substring slice. Drizzle hands us Date objects for some date columns
// and ISO strings for others (depends on the column type + driver) — both
// are instants, and formatLondonDate() renders an instant's Europe/London
// calendar date regardless of the server's own timezone. This used to slice
// the first 10 characters off an ISO string (the UTC date), which is wrong
// for entriesOpenDate/entryCloseDate/postalCloseDate: those store a UK
// wall-clock instant (e.g. 2026-04-26T23:00:00Z = 27 April 00:00 BST), so
// the UTC-date substring was a day behind the real UK date (Michael
// 2026-09-03).

function fmtDate(input: string | Date | null | undefined): string {
  if (!input) return '';
  return formatLondonLongDate(input);
}

/** Shorter form for the right-column "Key dates" list — "Sun 31 May 2026". The
 *  full long-form fmtDate runs into the label when stacked at 50% page width
 *  (Amanda 2026-05-22). */
function fmtDateShort(input: string | Date | null | undefined): string {
  if (!input) return '';
  return formatLondonAbbrevDate(input);
}

function fmtMoney(pence: number | null | undefined): string {
  if (pence == null) return '—';
  return '£' + (pence / 100).toFixed(pence % 100 === 0 ? 0 : 2);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

// Pull a single breed judge for the cover. WUSV regionals have one breed
// judge (Classes 1–12); we prefer the judge with the broadest sex coverage,
// falling back to the first non-JH judge.
function pickBreedJudge(judges: readonly ScheduleJudge[]): ScheduleJudge | null {
  if (judges.length === 0) return null;
  const nonJh = judges.filter((j) => j.role !== 'Junior Handling');
  return nonJh[0] ?? judges[0] ?? null;
}

// ── Atoms ──────────────────────────────────────────────────────────────────
// TonalWash / MastheadBand / ClubCrestSlot are shared between the schedule
// and the catalogue — extracted to `src/components/sv-pdf/cover-atoms.tsx`.

/** Editorial pages in the regional schedule (adverts are extra, unnumbered). */
const SV_EDITORIAL_PAGES = 7;

function Folio({ num, total = SV_EDITORIAL_PAGES, label }: { num: number; total?: number; label: string }) {
  return (
    <View style={ss.folio} fixed>
      <Text style={ss.eyebrow}>{label}</Text>
      <Text style={[ss.eyebrow, { color: SV.ink3 }]}>
        {pad2(num)}  /  {pad2(total)}
      </Text>
    </View>
  );
}

function SectionTitle({ title, dense }: { title: string; dense?: boolean }) {
  return (
    // minPresenceAhead: never strand a section heading at the foot of a
    // page — if less than a row's worth of space follows, the title moves
    // with its content.
    <View
      style={[ss.sectionHeader, dense ? { marginBottom: 3 } : {}]}
      minPresenceAhead={28}
    >
      <Text style={[ss.sectionHeaderText, dense ? { fontSize: 12 } : {}]}>{title}</Text>
      <View style={ss.sectionHeaderRule} />
    </View>
  );
}

function FeeRow({
  label,
  value,
  dense,
}: {
  label: string;
  value: string;
  /** Compact-density render — tighter row pitch when the at-a-glance page
   *  would otherwise overflow (see SvOverview's density prop). */
  dense?: boolean;
}) {
  return (
    <View style={[ss.feeRow, dense ? { paddingVertical: 1.2 } : {}]}>
      <Text style={ss.feeRowLabel}>{label}</Text>
      <Text style={ss.feeRowValue}>{value}</Text>
    </View>
  );
}

/** Regional (SV/WUSV) entry fees on the schedule's Fees box. The BRG model is a
 *  flat per-dog rate with a "3 or more dogs" package price, shown for EACH fee
 *  level — Non-member plus every membership the club offers (Mandy 2026-07-08:
 *  the old 1st/2nd/3rd positional scale was only a Google-Forms workaround).
 *  Each level resolves to the exact tiers the checkout charges, so the printed
 *  schedule and the till always agree. Plus the first-time-exhibitor line. */
function RegionalFeeRows({ config, dense }: { config: RegionalFeeConfig; dense?: boolean }) {
  const money = (p: number) => (p === 0 ? 'Free' : fmtMoney(p));

  // Level resolution lives in `buildRegionalFeeDisplay`, shared with the
  // public show page so the two fee panels can't drift apart.
  const { levels, capped } = buildRegionalFeeDisplay(config);
  const multi = levels.length > 1;

  return (
    <>
      <Text
        style={{
          fontFamily: SV_FONTS.serif,
          fontSize: 6.5,
          color: SV.ink3,
          fontStyle: 'italic',
          textAlign: 'right',
          marginBottom: 1,
        }}
      >
        {capped ? 'Per dog / 3 or more dogs' : 'Per dog'}
      </Text>
      {levels.map((lvl, i) => {
        const value = capped
          ? `${money(lvl.perDogPence)} / ${money(lvl.threePlusPence)}`
          : money(lvl.perDogPence);
        return <FeeRow key={i} label={multi ? lvl.label : 'Entry fee'} value={value} dense={dense} />;
      })}
      {config.firstTimeEnabled ? (
        <FeeRow
          label="First-time exhibitor"
          value={(config.firstTimeFeePence ?? 0) === 0 ? 'First dog free' : `${fmtMoney(config.firstTimeFeePence ?? 0)} first dog`}
          dense={dense}
        />
      ) : null}
    </>
  );
}

function Topper({ num, subject }: { num: number; subject: string }) {
  return (
    <>
      <View style={ss.topper}>
        <Text style={ss.eyebrow}><Numero /> {pad2(num)}</Text>
        <Text style={ss.eyebrow}>{subject}</Text>
      </View>
      <View style={[ss.ruleThin, { marginTop: 4 }]} />
    </>
  );
}

// ── PAGE 1 — COVER ─────────────────────────────────────────────────────────

function SvCover({
  show,
  judges,
  rkcClassCount,
  washes,
}: {
  show: ScheduleShowInfo;
  judges: readonly ScheduleJudge[];
  /** Count of actual classes running — long coat + short coat each count
   *  separately per RKC convention. e.g. a 12-age × 2-coat SV regional
   *  shows "24-Class" rather than the 12 numbered groupings. JH is
   *  listed separately and isn't included in this total. */
  rkcClassCount: number;
  washes?: SvWashBuffers;
}) {
  const judge = pickBreedJudge(judges);
  const judgeAffix = judge?.affix ? ` (${judge.affix})` : '';
  // Affiliation line — Amanda (2026-05-21) confirmed every BRG club uses its
  // own name (Midland Regional GSD Group, Scottish Progressive, National
  // Long Coat etc.) all under the GSDL-British Regional Group banner.
  const affiliation = 'Under the banner of GSDL — British Regional Group';
  const clubLogo = show.organisation?.logoUrl ?? null;

  return (
    <Page size="A5" style={[ss.page, { padding: 0 }]}>
      <TonalWash variant="cover" buffer={washes?.cover} />
      <MastheadBand />

      {/* Editorial cover content below the masthead. The masthead is 52mm
          tall; we anchor everything that follows from y=55mm so there's
          a 3mm breathing gap below the hairline. */}
      <View
        style={{
          position: 'absolute',
          top: '55mm',
          left: '14mm',
          right: '14mm',
          bottom: '10mm',
        }}
      >
        {/* Tiny meta — show name + licence */}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <Text style={[ss.eyebrow, { maxWidth: '60%' }]}>
            {show.name}
          </Text>
          {show.kcLicenceNo ? (
            <Text style={[ss.eyebrow, { color: SV.ink3 }]}>
              <Numero /> {show.kcLicenceNo}
            </Text>
          ) : null}
        </View>

        {/* Hero lockup — "A {n}-Class / Regional / Schedule" on the left,
            club crest on the right. */}
        <View
          style={{
            marginTop: '8mm',
            flexDirection: 'row',
            alignItems: 'flex-start',
          }}
        >
          <View style={{ flex: 1, paddingRight: '10mm' }}>
            <Text style={[ss.displayIt, { fontSize: 13, color: SV.ink3, marginBottom: 2 }]}>
              A {rkcClassCount}-Class
            </Text>
            <Text style={[ss.display, { fontSize: 48, lineHeight: 0.92, letterSpacing: -0.5 }]}>
              Regional
            </Text>
            <Text style={[ss.displayIt, { fontSize: 28, lineHeight: 1, color: SV.accent, marginTop: 2 }]}>
              Schedule
            </Text>
          </View>
          <ClubCrestSlot logoUrl={clubLogo} />
        </View>

        <View style={[ss.rule, { marginTop: '10mm' }]} />

        {/* 2×2 info grid — Host Club / Date / Venue / Breed Judge */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: '5mm' }}>
          {/* Host Club */}
          <View style={{ width: '50%', paddingRight: 8, marginBottom: '5mm' }}>
            <Text style={[ss.eyebrow, { marginBottom: 3 }]}>Host Club</Text>
            <Text style={[ss.display, { fontSize: 13, lineHeight: 1.15 }]}>
              {show.organisation?.name ?? ''}
            </Text>
            <Text style={[ss.bodySmall, { marginTop: 2 }]}>{affiliation}</Text>
          </View>
          {/* Date */}
          <View style={{ width: '50%', paddingLeft: 8, marginBottom: '5mm' }}>
            <Text style={[ss.eyebrow, { marginBottom: 3 }]}>Date</Text>
            <Text style={[ss.display, { fontSize: 13, lineHeight: 1.15 }]}>
              {fmtDate(show.date)}
            </Text>
            <Text style={[ss.bodySmall, { marginTop: 2 }]}>
              {show.showOpenTime ? `Grounds open ${show.showOpenTime}` : ''}
              {show.showOpenTime && show.startTime ? ' · ' : ''}
              {show.startTime ? `Judging from ${show.startTime}` : ''}
            </Text>
          </View>
          {/* Venue */}
          <View style={{ width: '50%', paddingRight: 8 }}>
            <Text style={[ss.eyebrow, { marginBottom: 3 }]}>Venue</Text>
            <Text style={[ss.display, { fontSize: 13, lineHeight: 1.15 }]}>
              {show.venue?.name ?? ''}
            </Text>
            <Text style={[ss.bodySmall, { marginTop: 2 }]}>
              {[show.venue?.address, show.venue?.postcode].filter(Boolean).join(' · ')}
            </Text>
            {/* Mandy, 6 Oct 2026: the regional schedule never printed the
                what3words the secretary typed in (lib/what3words.ts). */}
            {what3wordsAddress(show.scheduleData?.what3words) ? (
              <Text style={[ss.bodySmall, { marginTop: 1 }]}>
                what3words {what3wordsAddress(show.scheduleData?.what3words)}
              </Text>
            ) : null}
          </View>
          {/* Breed Judge */}
          <View style={{ width: '50%', paddingLeft: 8 }}>
            <Text style={[ss.eyebrow, { marginBottom: 3 }]}>Breed Judge</Text>
            <Text style={[ss.display, { fontSize: 13, lineHeight: 1.15 }]}>
              {judge ? judge.name : 'Judge TBC'}
            </Text>
            {judgeAffix ? (
              <Text style={[ss.bodySmall, { marginTop: 2 }]}>{judgeAffix.trim().replace(/^\(|\)$/g, '')}</Text>
            ) : null}
          </View>
        </View>

        {/* Spacer pushes the bottom strip to the foot */}
        <View style={{ flex: 1 }} />

        {/* Bottom strip — Entries close · Event Secretary */}
        <View style={ss.rule} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginTop: '4mm' }}>
          <View style={{ maxWidth: '50%' }}>
            <Text style={[ss.eyebrow, { marginBottom: 3 }]}>Entries close</Text>
            <Text style={[ss.display, { fontSize: 13 }]}>{fmtDate(show.entryCloseDate)}</Text>
          </View>
          <View style={{ alignItems: 'flex-end', maxWidth: '50%' }}>
            <Text style={[ss.eyebrow, { marginBottom: 3 }]}>Event Secretary</Text>
            <Text style={[ss.display, { fontSize: 13, lineHeight: 1.15 }]}>
              {show.secretaryName ?? '—'}
            </Text>
            <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 7, color: SV.ink3, marginTop: 2 }}>
              {[show.secretaryEmail, show.secretaryPhone].filter(Boolean).join(' · ')}
            </Text>
          </View>
        </View>
      </View>

      {/* Folio is intentionally hidden on the cover (Amanda's design
          template 2026-05-23) so the masthead + hero read as a single
          visual stack. */}
    </Page>
  );
}

// ── PAGE 2 — AT A GLANCE ───────────────────────────────────────────────────

/** Flat-priced special classes (e.g. North East's £10 Baby Puppy — Mandy
 *  2026-07-10): one fee row per distinct class name, shown under the per-dog
 *  fee levels. Uses the same detection as checkout so the schedule can't
 *  promise a price the till doesn't charge. */
function SpecialClassFeeRows({
  config,
  classes,
  dense,
}: {
  config: RegionalFeeConfig;
  classes: ScheduleClass[];
  dense?: boolean;
}) {
  return (
    <>
      {buildRegionalSpecialClassFees(classes, config.tiers).map((r) => (
        <FeeRow
          key={`${r.label}-${r.fee}`}
          label={`${r.label} · per dog`}
          value={r.fee === 0 ? 'Free' : fmtMoney(r.fee)}
          dense={dense}
        />
      ))}
    </>
  );
}

function SvOverview({
  show,
  classes,
  washes,
  density = 'normal',
}: {
  show: ScheduleShowInfo;
  classes: ScheduleClass[];
  washes?: SvWashBuffers;
  /** 'compact' tightens the data-elastic sections (fee rows, awards,
   *  gaps) so an unusually rich show still fits this page on one A5 sheet.
   *  Selected automatically by `renderScheduleWithFit` when a normal-density
   *  render paginates past the designed page count. */
  density?: 'normal' | 'compact';
}) {
  const memberTier = show.discountGroups?.[0] ?? null;
  const firstAider = show.scheduleData?.firstAiders?.[0] ?? null;
  const dense = density === 'compact';
  // Vertical rhythm knobs — the only dimensions compact mode shrinks.
  const sectionGap = dense ? 4 : 7;
  const leftGap = dense ? 2 : 4;

  // Sundry items the secretary has configured (sponsorship slots, advert
  // space, donations etc.) — surface on the schedule so the prospectus
  // reflects everything that's on offer. Amanda 2026-05-22.
  //
  // Items already represented in the hardcoded fee rows are filtered out
  // so they don't show twice (catalogue prints as a fee row above).
  const sundryExtras = (show.sundryItems ?? []).filter((s) => !isCatalogueKind(s.kind));
  // Catalogue prices come from sundry items whose kind is a catalogue
  // (Printed / Online). Render them as fee rows from the real configured prices rather
  // than a hardcoded placeholder, so e.g. the Online Catalogue price actually
  // shows on the schedule (Mandy 2026-06-18).
  const catalogueItems = (show.sundryItems ?? []).filter((s) => isCatalogueKind(s.kind));

  return (
    <Page size="A5" style={ss.page}>
      <TonalWash buffer={washes?.inside} />
      <Topper num={2} subject={show.name} />

      <View style={{ marginTop: dense ? 5 : 8 }}>
        <Text style={[ss.displayIt, { fontSize: 10, color: SV.ink3 }]}>At a glance —</Text>
        <Text style={[ss.display, { fontSize: dense ? 19 : 22, lineHeight: 1, marginTop: 2 }]}>the essentials.</Text>
      </View>

      {/* Two-column body */}
      <View style={{ flexDirection: 'row', marginTop: dense ? 5 : 8 }}>
        {/* LEFT */}
        <View style={{ width: '50%', paddingRight: 10 }}>
          <SectionTitle dense={dense} title="Fees" />
          {show.regionalFeeConfig ? (
            <>
              <RegionalFeeRows config={show.regionalFeeConfig} dense={dense} />
              <SpecialClassFeeRows config={show.regionalFeeConfig} classes={classes} dense={dense} />
            </>
          ) : (
            <>
              <FeeRow label="Per dog · per class" value={fmtMoney(show.firstEntryFee)} dense={dense} />
              {memberTier ? (
                <FeeRow
                  label={memberTier.label}
                  value={fmtMoney(memberTier.firstEntryFeePence)}
                  dense={dense}
                />
              ) : null}
              {show.multiDogPackagePence != null ? (
                <FeeRow
                  label={`${show.multiDogThreshold ?? 3}+ dogs · multi-dog`}
                  value={fmtMoney(show.multiDogPackagePence)}
                  dense={dense}
                />
              ) : null}
              {memberTier?.multiDogPackagePence != null ? (
                <FeeRow
                  label="Members · multi-dog"
                  value={fmtMoney(memberTier.multiDogPackagePence)}
                  dense={dense}
                />
              ) : null}
            </>
          )}
          <FeeRow
            label="Junior Handling"
            value={!show.juniorHandlerFee ? 'Free' : fmtMoney(show.juniorHandlerFee)}
            dense={dense}
          />
          {/* Catalogue prices — pulled from the catalogue sundry items
              (Printed / Online) so the real configured prices show. */}
          {catalogueItems.map((s) => (
            <FeeRow key={s.name} label={s.name} value={fmtMoney(s.priceInPence)} dense={dense} />
          ))}
          {/* Multi-dog ownership note — only show when there's no sundry
              block competing for vertical space (Amanda 2026-05-22). */}
          {sundryExtras.length === 0 ? (
            <Text style={{ fontFamily: SV_FONTS.serif, fontSize: 7.5, color: SV.ink3, marginTop: 5, fontStyle: 'italic' }}>
              Multi-dog: exhibits must share at least 50% common ownership.
            </Text>
          ) : null}

          <View style={{ height: leftGap }} />
          <SectionTitle dense={dense} title="Awards" />
          {/* Amanda 2026-05-22: drop per-class derivation. Two big awards
              groups split by sex, with plain-English eligibility lines. */}
          {[
            { name: 'Most Promising Young Bitch', desc: 'From winners up to Junior class' },
            { name: 'Most Promising Young Dog',   desc: 'From winners up to Junior class' },
            { name: 'Best Bitch',                 desc: 'From Yearling to Working class winners' },
            { name: 'Best Dog',                   desc: 'From Yearling to Working class winners' },
          ].map((a, i, arr) => (
            <View
              key={a.name}
              wrap={false}
              style={{
                paddingVertical: dense ? 1.2 : 2.5,
                borderBottomWidth: i < arr.length - 1 ? 0.5 : 0,
                borderBottomColor: SV.rule,
              }}
            >
              <Text style={{ fontFamily: SV_FONTS.sans, fontSize: dense ? 8 : 8.5, color: SV.ink, fontWeight: 'bold' }}>
                {a.name}
              </Text>
              <Text style={{ fontFamily: SV_FONTS.sans, fontSize: dense ? 6.5 : 7, color: SV.ink3, marginTop: 0.5 }}>
                {a.desc}
              </Text>
            </View>
          ))}
          <Text style={{ fontFamily: SV_FONTS.serif, fontSize: dense ? 7 : 7.5, color: SV.ink3, marginTop: dense ? 2 : 4, fontStyle: 'italic' }}>
            {regionalAwardsText(show.scheduleData?.awardsDescription)}
          </Text>
        </View>

        {/* RIGHT */}
        <View style={{ width: '50%', paddingLeft: 10 }}>
          <SectionTitle dense={dense} title="Key dates" />
          {/* Short date format here so long weekday + month names don't
              overrun the label column (Amanda 2026-05-22). */}
          <FeeRow label="Entries open" value={fmtDateShort(show.entriesOpenDate)} dense={dense} />
          {show.acceptsPostalEntries && show.postalCloseDate ? (
            <FeeRow label="Postal close" value={fmtDateShort(show.postalCloseDate)} dense={dense} />
          ) : null}
          <FeeRow label="Entries close" value={fmtDateShort(show.entryCloseDate)} dense={dense} />
          <FeeRow label="Show day" value={fmtDateShort(show.date)} dense={dense} />

          <View style={{ height: sectionGap }} />
          <SectionTitle dense={dense} title="Event Secretary" />
          <View>
            <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 9, fontWeight: 'bold', color: SV.ink }}>
              {show.secretaryName ?? '—'}
            </Text>
            {show.secretaryAddress ? (
              <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 8.5, color: SV.ink3, marginTop: 2, lineHeight: 1.35 }}>
                {show.secretaryAddress}
              </Text>
            ) : null}
            {show.secretaryEmail ? (
              <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 7.5, color: SV.ink2, marginTop: 3 }}>
                {show.secretaryEmail}
              </Text>
            ) : null}
            {show.secretaryPhone ? (
              <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 7.5, color: SV.ink2 }}>
                {show.secretaryPhone}
              </Text>
            ) : null}
          </View>

          {show.onCallVet ? (
            <>
              <View style={{ height: sectionGap }} />
              <SectionTitle dense={dense} title="On-call vet" />
              <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 8, color: SV.ink2, lineHeight: 1.4 }}>
                {show.onCallVet}
              </Text>
            </>
          ) : null}

          {firstAider ? (
            <>
              <View style={{ height: sectionGap }} />
              <SectionTitle dense={dense} title="First Aider" />
              <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 8.5, color: SV.ink2 }}>
                {firstAider}
              </Text>
            </>
          ) : null}

          <View style={{ height: sectionGap }} />
          <SectionTitle dense={dense} title="Payment" />
          {/* Amanda 2026-05-22: only surface the postal/bank-transfer line
              when the show actually accepts postal entries — otherwise just
              say online via Remi. */}
          <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 8, color: SV.ink2, lineHeight: 1.45 }}>
            {show.acceptsPostalEntries
              ? 'Paid by Remi at entry. Bank transfer accepted for postal entries — surname as reference. No entries by phone, text or social media.'
              : 'Online payment only via Remi at entry. No entries by phone, text, post or social media.'}
          </Text>

          {/* Sponsorship sits in the RIGHT column: the left (fees) column
              grows with the show's fee config — a regional with several
              memberships + Baby Puppy + catalogue rows overflowed A5 and
              orphaned the prizes text onto its own near-blank page (Mandy
              2026-07-11, North East). The short sundry list balances the
              columns far better than the tall Awards block does. */}
          {sundryExtras.length > 0 ? (
            <>
              <View style={{ height: sectionGap }} />
              <SectionTitle dense={dense} title="Sponsorship & adverts" />
              {sundryExtras.map((s) => (
                <FeeRow key={s.name} label={s.name} value={fmtMoney(s.priceInPence)} dense={dense} />
              ))}
            </>
          ) : null}
        </View>
      </View>

      {/* Pull quote — hidden when sundry items are present so the page
          fits in one A5 (Amanda 2026-05-22). The quote is decorative;
          the sponsorship/adverts info is more useful when present. */}
      {sundryExtras.length === 0 ? (
        <View style={{ marginTop: 8 }}>
          <View style={ss.ruleThin} />
          <Text style={[ss.pullQuote, { fontSize: 10, marginTop: 5, lineHeight: 1.25 }]}>
            &ldquo;Verbal critiques will be given after the judging of each class — both coat types presented at the same stand, then separately in final movement.&rdquo;
          </Text>
        </View>
      ) : null}

      <Folio num={2} label="At a glance" />
    </Page>
  );
}

// ── PAGE 3 — ON THE DAY ────────────────────────────────────────────────────

/** A secretary's free text, tidied for print: tabs (pasted bullet lists) become
 *  spaces, and blank text counts as nothing. */
function printable(text: string | null | undefined): string | null {
  const t = (text ?? '').replace(/\t/g, ' ').replace(/[ \u00a0]+\n/g, '\n').trim();
  return t || null;
}

/** A role and the person in it — the role above, the name below, so a long name
 *  (or a name with a phone number, as secretaries often type) wraps instead of
 *  running into the role. */
function PersonRow({ role, name, dense }: { role: string; name: string; dense?: boolean }) {
  return (
    <View
      style={{
        paddingVertical: dense ? 1.5 : 2.5,
        borderBottomWidth: 0.5,
        borderBottomColor: SV.rule,
      }}
    >
      <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 7.5, color: SV.ink3 }}>{role}</Text>
      <Text style={[ss.feeRowValue, { marginTop: 1 }]}>{name}</Text>
    </View>
  );
}

/**
 * Everything else the secretary fills in on the schedule form for a regional
 * show: the times, the Event Manager and officers, how to get there (what3words
 * and directions), catering, prize money, future show dates and any notes or
 * extra statements. The six-page design printed none of it (Mandy, 6 Oct 2026,
 * setting up the BRG Winter Spectacular: "what3words isn't showing up on the
 * schedule … the secretary has added catering info too").
 */
function SvOnTheDayPage({
  show,
  washes,
  density = 'normal',
}: {
  show: ScheduleShowInfo;
  washes?: SvWashBuffers;
  density?: 'normal' | 'compact';
}) {
  const sd = show.scheduleData;
  const dense = density === 'compact';
  const sectionGap = dense ? 5 : 9;
  const body = {
    fontFamily: SV_FONTS.sans,
    fontSize: dense ? 7.5 : 8,
    color: SV.ink2,
    lineHeight: dense ? 1.3 : 1.4,
  } as const;
  const strong = { fontFamily: SV_FONTS.sans, fontSize: dense ? 8.5 : 9, fontWeight: 'bold', color: SV.ink } as const;

  const latestArrival = printable(sd?.latestArrivalTime);
  const manager = printable(sd?.showManager);
  const reserveManager = printable(sd?.reserveShowManager);
  const officers = (sd?.officers ?? []).filter((o) => o.name?.trim());
  const w3w = what3wordsAddress(sd?.what3words);
  const directions = printable(sd?.directions);
  const catering = printable(sd?.catering);
  const prizeMoney = printable(sd?.prizeMoney);
  const futureShows = printable(sd?.futureShowDates);
  const notes = printable(sd?.additionalNotes);
  const statements = (sd?.customStatements ?? []).map((st) => printable(st)).filter((st): st is string => !!st);
  const venueLine = [show.venue?.address, show.venue?.postcode].filter(Boolean).join(' · ');

  return (
    <Page size="A5" style={ss.page}>
      <TonalWash buffer={washes?.inside} />
      <Topper num={3} subject={show.name} />

      <View style={{ marginTop: dense ? 5 : 8 }}>
        <Text style={[ss.displayIt, { fontSize: 10, color: SV.ink3 }]}>On the day —</Text>
        <Text style={[ss.display, { fontSize: dense ? 19 : 22, lineHeight: 1, marginTop: 2 }]}>the practical bits.</Text>
      </View>

      <View style={{ flexDirection: 'row', marginTop: dense ? 5 : 8 }}>
        {/* LEFT — times, who's who, prize money, future shows */}
        <View style={{ width: '50%', paddingRight: 10 }}>
          <SectionTitle dense={dense} title="Times" />
          {show.showOpenTime ? <FeeRow label="Grounds open" value={show.showOpenTime} dense={dense} /> : null}
          {latestArrival ? <FeeRow label="Latest arrival" value={latestArrival} dense={dense} /> : null}
          {show.startTime ? <FeeRow label="Judging from" value={show.startTime} dense={dense} /> : null}

          {manager || reserveManager || officers.length > 0 ? (
            <>
              <View style={{ height: sectionGap }} />
              <SectionTitle dense={dense} title="Who's who" />
              {manager ? <PersonRow role="Event Manager" name={manager} dense={dense} /> : null}
              {reserveManager ? <PersonRow role="Reserve Event Manager" name={reserveManager} dense={dense} /> : null}
              {officers.map((o) => (
                <PersonRow key={`${o.position}-${o.name}`} role={o.position?.trim() || 'Officer'} name={o.name.trim()} dense={dense} />
              ))}
            </>
          ) : null}

          {prizeMoney ? (
            <>
              <View style={{ height: sectionGap }} />
              <SectionTitle dense={dense} title="Prize money" />
              <Text style={body}>{prizeMoney}</Text>
            </>
          ) : null}

          {futureShows ? (
            <>
              <View style={{ height: sectionGap }} />
              <SectionTitle dense={dense} title="Future shows" />
              <Text style={body}>{futureShows}</Text>
            </>
          ) : null}
        </View>

        {/* RIGHT — getting there, catering */}
        <View style={{ width: '50%', paddingLeft: 10 }}>
          <SectionTitle dense={dense} title="Getting there" />
          <Text style={strong}>{show.venue?.name ?? ''}</Text>
          {venueLine ? <Text style={[body, { marginTop: 1 }]}>{venueLine}</Text> : null}
          {w3w ? <Text style={[strong, { marginTop: 3 }]}>what3words {w3w}</Text> : null}
          {directions ? <Text style={[body, { marginTop: 4 }]}>{directions}</Text> : null}

          {catering ? (
            <>
              <View style={{ height: sectionGap }} />
              <SectionTitle dense={dense} title="Catering" />
              <Text style={body}>{catering}</Text>
            </>
          ) : null}
        </View>
      </View>

      {notes || statements.length > 0 ? (
        <View style={{ marginTop: sectionGap }}>
          <SectionTitle dense={dense} title="Notes" />
          {notes ? <Text style={body}>{notes}</Text> : null}
          {statements.map((st, i) => (
            <Text key={i} style={[body, { marginTop: notes || i > 0 ? 3 : 0 }]}>
              {st}
            </Text>
          ))}
        </View>
      ) : null}

      <Folio num={3} label="On the day" />
    </Page>
  );
}

// ── PAGE 4 — BREED CLASSIFICATION ──────────────────────────────────────────

function ClassNumberCircle({ n, accent }: { n: number; accent?: boolean }) {
  return (
    <View
      style={{
        width: 22,
        height: 22,
        borderRadius: 11,
        backgroundColor: accent ? SV.accent : SV.ink,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ fontFamily: SV_FONTS.serif, fontSize: 11, color: SV.paper, lineHeight: 1 }}>{n}</Text>
    </View>
  );
}

function SvClassificationPage({
  breedClasses,
  juniorHandling,
  juniorHandlingJudge,
  washes,
}: {
  breedClasses: SvNumberedClass[];
  juniorHandling: Array<{ number: number; label: string }>;
  juniorHandlingJudge: string | null;
  washes?: SvWashBuffers;
}) {
  // Pair breed classes [Bitch, Dog] by age — grouping is already in canonical
  // order (Baby Puppy → Working, bitch first).
  const pairs: SvNumberedClass[][] = [];
  for (let i = 0; i < breedClasses.length; i += 2) {
    pairs.push(breedClasses.slice(i, i + 2));
  }

  // Most Promising Young Dog/Bitch is judged from the young-class winners
  // (Minor Puppy → Junior — NOT Baby Puppy); Regional Sieger/Siegerin from
  // YEARLING, Adult and Working. Derive the class-number ranges from the
  // actual numbering so the footer note can't drift when Baby Puppy is
  // present/absent or the card changes (Amanda 2026-05-28).
  //
  // Yearling was missing until 2026-08-23, so this footer printed "Cl. 11 – 14"
  // while the Awards box on the SAME page said "From Yearling to Working class
  // winners" — one rule stated twice, disagreeing, in one document. Mandy spotted
  // the footer. Keep the two in step: the Awards descriptions above are the
  // wording, this is the numbering, and they must always describe the same set.
  const rangeFor = (names: string[]): string | null => {
    const nums = breedClasses
      .filter((c) => names.includes(c.name))
      .map((c) => c.number);
    if (nums.length === 0) return null;
    const lo = Math.min(...nums);
    const hi = Math.max(...nums);
    return lo === hi ? `Cl. ${lo}` : `Cl. ${lo} – ${hi}`;
  };
  const youngRange = rangeFor(['Minor Puppy', 'Puppy', 'Junior']);
  const siegerRange = rangeFor(['Yearling', 'Adult', 'Working']);

  return (
    <Page size="A5" style={ss.page}>
      <TonalWash buffer={washes?.inside} />
      <Topper num={4} subject={`Classes 1 – ${breedClasses.length + juniorHandling.length}`} />

      <View style={{ marginTop: 10 }}>
        <Text style={[ss.displayIt, { fontSize: 10, color: SV.ink3 }]}>Breed —</Text>
        <Text style={[ss.display, { fontSize: 22, lineHeight: 1, marginTop: 2 }]}>Classification</Text>
        <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 8, color: SV.ink3, marginTop: 3, maxWidth: '85%' }}>
          Both coat types in each class will be presented for their individual stand at the same time, then separately in final movement judging.
        </Text>
      </View>

      <View style={{ marginTop: 8 }}>
        {pairs.map((pair, idx) => {
          const head = pair[0];
          if (!head) return null;
          const ageLabel = SV_AGE_LABELS[head.name];
          return (
            <View
              key={idx}
              style={{
                flexDirection: 'row',
                paddingVertical: 3,
                borderTopWidth: idx === 0 ? 1 : 0.5,
                borderTopColor: idx === 0 ? SV.ink : SV.rule,
              }}
            >
              {/* Age column */}
              <View style={{ width: '28%', paddingRight: 6 }}>
                <Text style={[ss.display, { fontSize: 13, lineHeight: 1.1 }]}>{head.name}</Text>
                {ageLabel?.german ? (
                  <Text style={[ss.displayIt, { fontSize: 8.5, color: SV.accent, marginTop: 1 }]}>
                    {ageLabel.german}
                  </Text>
                ) : null}
                {ageLabel?.ageRange ? (
                  <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 7, color: SV.ink3, marginTop: 1 }}>
                    {ageLabel.ageRange}
                  </Text>
                ) : null}
              </View>
              {/* Two sex columns */}
              {[0, 1].map((slot) => {
                const c = pair[slot];
                return (
                  <View key={slot} style={{ width: '36%', flexDirection: 'row', gap: 6, paddingRight: 4 }}>
                    {c ? (
                      <>
                        <ClassNumberCircle n={c.number} />
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 9, color: SV.ink, fontWeight: 'bold' }}>
                            {c.sex === 'bitch' ? 'Bitch' : 'Dog'}
                          </Text>
                          <View style={{ flexDirection: 'row', gap: 6, marginTop: 2 }}>
                            <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 7, color: SV.ink3 }}>
                              <Text style={{ color: SV.accent, fontWeight: 'bold' }}>a</Text> Long Coat
                            </Text>
                            <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 7, color: SV.ink3 }}>
                              <Text style={{ color: SV.accent, fontWeight: 'bold' }}>b</Text> Short Coat
                            </Text>
                          </View>
                        </View>
                      </>
                    ) : null}
                  </View>
                );
              })}
            </View>
          );
        })}

        {/* Junior Handling band */}
        {juniorHandling.length > 0 ? (
          <View
            style={{
              marginTop: 4,
              padding: 6,
              backgroundColor: SV.accentSoft,
            }}
          >
            <Text style={[ss.eyebrow, { color: SV.accent, marginBottom: 3 }]}>
              Junior Handling · Judged during lunch
              {juniorHandlingJudge ? ` · ${juniorHandlingJudge}` : ''}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {juniorHandling.map((jh, i) => (
                <View key={i} style={{ width: '50%', flexDirection: 'row', gap: 6, alignItems: 'center', paddingVertical: 2 }}>
                  <View
                    style={{
                      width: 18,
                      height: 18,
                      backgroundColor: SV.accent,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Text style={{ fontFamily: SV_FONTS.serif, fontSize: 10, color: '#fff', lineHeight: 1 }}>
                      {jh.number}
                    </Text>
                  </View>
                  <View>
                    <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 8.5, color: SV.ink, fontWeight: 'bold' }}>
                      {jh.label}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          </View>
        ) : null}
      </View>

      {/* Footer note */}
      <View style={{ marginTop: 5 }}>
        <View style={ss.ruleThin} />
        <Text style={[ss.displayIt, { fontSize: 9, color: SV.ink2, marginTop: 3 }]}>
          {youngRange
            ? `Most Promising Young Dog / Bitch judged from winners of ${youngRange}. `
            : ''}
          {siegerRange
            ? `Regional Sieger & Siegerin from winners of ${siegerRange}.`
            : ''}
        </Text>
      </View>

      <Folio num={4} label="Breed classification" />
    </Page>
  );
}

// ── PAGE 5 — DEFINITIONS & ELIGIBILITY ─────────────────────────────────────

function SvEligibilityPage({ washes }: { washes?: SvWashBuffers }) {
  return (
    <Page size="A5" style={ss.page}>
      <TonalWash buffer={washes?.inside} />
      <Topper num={5} subject="Class definitions & eligibility" />

      <View style={{ marginTop: 14 }}>
        <Text style={[ss.displayIt, { fontSize: 10, color: SV.ink3 }]}>Who can enter —</Text>
        <Text style={[ss.display, { fontSize: 24, lineHeight: 1, marginTop: 2 }]}>eligibility, age, health.</Text>
      </View>

      <View style={{ marginTop: 14 }}>
        {SV_CLASS_DEFINITIONS.map((r, i) => (
          <View
            key={i}
            style={{
              flexDirection: 'row',
              paddingVertical: 5,
              borderTopWidth: 0.5,
              borderTopColor: SV.rule,
              opacity: r.excluded ? 0.45 : 1,
            }}
          >
            <View style={{ width: '28%', paddingRight: 6 }}>
              <Text style={[ss.display, { fontSize: 11, lineHeight: 1.15 }]}>{r.code}</Text>
              {r.excluded ? (
                <Text style={[ss.eyebrow, { color: SV.accent, marginTop: 1 }]}>Not numbered</Text>
              ) : null}
            </View>
            <View style={{ width: '22%', paddingRight: 6 }}>
              <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 8, color: SV.ink2 }}>{r.age}</Text>
            </View>
            <View style={{ width: '50%' }}>
              <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 8.5, color: SV.ink2, lineHeight: 1.4 }}>
                {r.reqs}
              </Text>
            </View>
          </View>
        ))}
        <View style={{ borderTopWidth: 0.5, borderTopColor: SV.rule }} />
      </View>

      {/* Health threshold panel — dark inverse block */}
      <View style={[ss.panelInk, { marginTop: 14 }]}>
        <Text style={ss.panelInkEyebrow}>Health threshold for entry</Text>
        <Text style={ss.panelInkBody}>
          Hip scores: <Text style={{ fontWeight: 'bold' }}>BVA/ANKC ≤ 20</Text> with no more than 12 on either side, or SV &lsquo;a&rsquo;-stamp.
          Elbow scores: <Text style={{ fontWeight: 'bold' }}>BVA/ANKC 0 or 1</Text>, or SV &lsquo;a&rsquo;-stamp. Exhibits outside this range are not eligible to compete.
          DNA recording is mandatory from Yearling upwards — <Text style={{ fontFamily: SV_FONTS.serif, fontStyle: 'italic' }}>parentage proven</Text> is recommended.
        </Text>
      </View>

      {/* Two-column footer — Long Coat / Age */}
      <View style={{ marginTop: 14, flexDirection: 'row' }}>
        <View style={{ width: '50%', paddingRight: 8 }}>
          <Text style={[ss.display, { fontSize: 11, marginBottom: 3 }]}>Long Coat class</Text>
          <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 8, color: SV.ink2, lineHeight: 1.45 }}>
            Open to dogs whose long coat shows a present <Text style={{ fontFamily: SV_FONTS.serif, fontStyle: 'italic' }}>undercoat</Text>.
            All age, health, and Koerung requirements above apply equally.
          </Text>
        </View>
        <View style={{ width: '50%', paddingLeft: 8 }}>
          <Text style={[ss.display, { fontSize: 11, marginBottom: 3 }]}>Age — how it&apos;s calculated</Text>
          <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 8, color: SV.ink2, lineHeight: 1.45 }}>
            The first day of the show is the reference. A dog reaching the upper limit of its class on show day moves to the next class.
          </Text>
        </View>
      </View>

      <Folio num={5} label="Definitions" />
    </Page>
  );
}

// ── PAGE 6 — GRADING ───────────────────────────────────────────────────────

function GradingCol({ title, rows, accentFirst }: { title: string; rows: SvGrade[]; accentFirst?: boolean }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={[ss.eyebrow, { marginBottom: 5 }]}>{title}</Text>
      {rows.map((g, i) => (
        <View
          key={i}
          style={{
            flexDirection: 'row',
            paddingVertical: 2.5,
            borderTopWidth: 0.5,
            borderTopColor: SV.rule,
          }}
        >
          <View style={{ width: 28 }}>
            <Text
              style={[
                ss.display,
                { fontSize: 16, lineHeight: 1, color: accentFirst && i === 0 ? SV.accent : SV.ink },
              ]}
            >
              {g.code}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 8, fontWeight: 'bold', color: SV.ink }}>
              {g.english}
            </Text>
            <Text style={[ss.displayIt, { fontSize: 7.5, color: SV.ink3 }]}>{g.german}</Text>
            {g.note ? (
              <Text style={{ fontFamily: SV_FONTS.serif, fontSize: 6.5, color: SV.ink3, marginTop: 1, fontStyle: 'italic' }}>
                {g.note}
              </Text>
            ) : null}
          </View>
        </View>
      ))}
    </View>
  );
}

function SvGradingPage({ washes }: { washes?: SvWashBuffers }) {
  return (
    <Page size="A5" style={ss.page}>
      <TonalWash buffer={washes?.inside} />
      <Topper num={6} subject="SV grading system" />

      <View style={{ marginTop: 10 }}>
        <Text style={[ss.displayIt, { fontSize: 10, color: SV.ink3 }]}>Every dog graded —</Text>
        <Text style={[ss.display, { fontSize: 24, lineHeight: 1 }]}>the SV system.</Text>
        <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 8.5, color: SV.ink2, lineHeight: 1.45, marginTop: 5, maxWidth: '92%' }}>
          At an SV regional, each exhibit is awarded a grade against the breed standard alongside its
          placement. Grades earned here are recognised by the SV and WUSV worldwide and count towards
          SV Ausland. <Text style={{ color: SV.accent }}>A grade of G or above from an SV judge fulfils the show-grade requirement of the Koerung (breed survey).</Text>
        </Text>
      </View>

      <View style={{ flexDirection: 'row', gap: 12, marginTop: 10 }}>
        <GradingCol title="Over 12 months" rows={SV_GRADING_OVER_TWELVE} accentFirst />
        <GradingCol title="Under 12 months" rows={SV_GRADING_UNDER_TWELVE} />
      </View>

      <View style={[ss.panelInk, { marginTop: 10, paddingVertical: 8 }]}>
        <Text style={ss.panelInkEyebrow}>Regional titles awarded</Text>
        <Text style={[ss.displayIt, { fontSize: 12, color: SV.paperOnInk, lineHeight: 1.3 }]}>
          Winners of their respective classes may use the titles{' '}
          <Text style={{ fontFamily: SV_FONTS.serif, fontStyle: 'normal', color: SV.accentSoft }}>Regional Sieger</Text>
          {' & '}
          <Text style={{ fontFamily: SV_FONTS.serif, fontStyle: 'normal', color: SV.accentSoft }}>Regional Siegerin</Text>.
        </Text>
      </View>

      <Folio num={6} label="Grading" />
    </Page>
  );
}

// ── PAGE 7 — REGULATIONS ───────────────────────────────────────────────────

function SvRulesPage({ washes }: { washes?: SvWashBuffers }) {
  // Split rules into two columns by halving — React-PDF doesn't support CSS
  // multi-column flow, so we lay out two flex columns and split the list.
  const mid = Math.ceil(SV_RULES.length / 2);
  const left = SV_RULES.slice(0, mid);
  const right = SV_RULES.slice(mid);

  const ruleRow = (text: string, n: number) => (
    <View key={n} style={{ flexDirection: 'row', gap: 4, marginBottom: 6 }}>
      <Text style={[ss.displayIt, { fontSize: 11, color: SV.accent, width: 16, lineHeight: 1 }]}>
        {pad2(n)}
      </Text>
      <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 8, color: SV.ink2, lineHeight: 1.45, flex: 1 }}>
        {text}
      </Text>
    </View>
  );

  return (
    <Page size="A5" style={ss.page}>
      <TonalWash buffer={washes?.inside} />
      <Topper num={7} subject="Summary of WUSV / BRG rules" />

      <View style={{ marginTop: 14 }}>
        <Text style={[ss.displayIt, { fontSize: 10, color: SV.ink3 }]}>Event regulations —</Text>
        <Text style={[ss.display, { fontSize: 26, lineHeight: 1 }]}>the small print.</Text>
        <Text style={{ fontFamily: SV_FONTS.sans, fontSize: 8, color: SV.ink3, lineHeight: 1.45, marginTop: 4, maxWidth: '92%' }}>
          A summary of the GSDL-BRG regulations governing this regional event, based on the rules of the
          Verein für Deutsche Schäferhunde.
        </Text>
      </View>

      <View style={{ flexDirection: 'row', gap: 12, marginTop: 12 }}>
        <View style={{ flex: 1 }}>{left.map((r, i) => ruleRow(r, i + 1))}</View>
        <View style={{ flex: 1 }}>{right.map((r, i) => ruleRow(r, mid + i + 1))}</View>
      </View>

      <Folio num={7} label="Regulations" />
    </Page>
  );
}

// ── Top-level document ─────────────────────────────────────────────────────

/** Designed page count for the SV schedule: seven editorial pages plus one
 *  page per full-page advert. `renderScheduleWithFit` re-renders at compact
 *  density when a normal render paginates past this (i.e. a data-elastic
 *  section outgrew its page). */
export function svSchedulePageCount(adverts: readonly ScheduleAdvert[] = []): number {
  return (
    SV_EDITORIAL_PAGES +
    selectAdverts(adverts, 'schedule', 'inside_front').length +
    selectAdverts(adverts, 'schedule', 'inside_back').length +
    selectAdverts(adverts, 'schedule', 'last_page').length
  );
}

export function SvShowSchedule({
  show,
  classes,
  judges,
  adverts = [],
  washes,
  density,
}: {
  show: ScheduleShowInfo;
  classes: ScheduleClass[];
  judges: ScheduleJudge[];
  sponsors?: ScheduleSponsor[];
  adverts?: ScheduleAdvert[];
  panelJudges?: unknown;
  /** Pre-baked tonal-wash backgrounds, tinted with the club's brand
   *  colours (Michael 2026-05-23). Generated server-side via
   *  `src/server/services/sv-tonal-wash.ts` so the React render stays
   *  synchronous. When omitted, every page falls back to the default
   *  Sieger dusty pink/blue PNGs in `public/sv-schedule/`. */
  washes?: SvWashBuffers;
  /** 'compact' tightens the at-a-glance page's data-elastic sections; set
   *  by `renderScheduleWithFit` when normal density overflows. */
  density?: 'normal' | 'compact';
}) {
  const groups = groupSvClasses(classes);
  // Total numbered classes (breed + JH) — used by the page 3 header.
  const totalClasses = groups.totalCount;
  // RKC convention: each coat counts as its own class. A 12-age × 2-coat
  // SV regional therefore renders as "24-Class" on the cover, not 12 or
  // 14 (Amanda 2026-05-22).
  const rkcClassCount = groups.breedClasses.reduce(
    (n, c) => n + c.coatRows.length,
    0,
  );
  // Awards copy is static (Amanda 2026-05-22) — see SvOverview.

  // Junior Handling judge label, if one is assigned — named by the one
  // owner (judgeDisplayName), as every printed document names a judge.
  const jhJudge = judges.find((j) => j.role === 'Junior Handling') ?? null;
  const jhJudgeLabel = jhJudge ? judgeDisplayName({ name: jhJudge.name, affix: jhJudge.affix }) : null;

  return (
    <Document title={`Schedule — ${show.name}`} author="Remi Show Manager">
      <SvCover show={show} judges={judges} rkcClassCount={rkcClassCount} washes={washes} />

      {selectAdverts(adverts, 'schedule', 'inside_front').map((ad) => (
        <AdvertPage key={`ad-if-${ad.id}`} advert={ad} />
      ))}

      <SvOverview show={show} classes={classes} washes={washes} density={density} />
      <SvOnTheDayPage show={show} washes={washes} density={density} />
      <SvClassificationPage
        breedClasses={groups.breedClasses}
        juniorHandling={groups.juniorHandling}
        juniorHandlingJudge={jhJudgeLabel}
        washes={washes}
      />
      <SvEligibilityPage washes={washes} />
      <SvGradingPage washes={washes} />
      <SvRulesPage washes={washes} />

      {selectAdverts(adverts, 'schedule', 'inside_back').map((ad) => (
        <AdvertPage key={`ad-ib-${ad.id}`} advert={ad} />
      ))}
      {selectAdverts(adverts, 'schedule', 'last_page').map((ad) => (
        <AdvertPage key={`ad-lp-${ad.id}`} advert={ad} />
      ))}
    </Document>
  );
}
