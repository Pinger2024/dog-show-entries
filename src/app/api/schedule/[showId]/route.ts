import { NextRequest, NextResponse } from 'next/server';
import { withPreparedSponsorLogos } from '@/lib/safe-image-fetch';
import { publicOrgColumns } from '@/server/trpc/public-org-columns';
import { db } from '@/server/db';
import { breedGroupRank } from '@/lib/class-order';
import { loadBreedGroupOrder } from '@/server/services/class-order';
import { eq, asc } from 'drizzle-orm';
import * as schema from '@/server/db/schema';
import { renderScheduleWithFit } from '@/server/services/schedule-render';
import { pickScheduleComponent, designedSchedulePageCount } from '@/components/schedule';
import type {
  ScheduleShowInfo,
  ScheduleClass,
  ScheduleJudge,
  ScheduleSponsor,
  SchedulePanelJudge,
} from '@/components/schedule';
import type { ScheduleAdvert } from '@/components/schedule/shared/types';
import React from 'react';
import { sanitizeFilename } from '@/lib/slugify';
import { authenticatePdfRequest, makePdfResponse } from '@/lib/pdf-utils';
import { buildClassLabelMap } from '@/lib/class-labels';
import { stripUnembeddedBase14Fonts } from '@/lib/pdf-pad';
import { isPanelRow, isSpecialAwardsClassesRow } from '@/lib/judging/kinds';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ showId: string }> }
) {
  const { showId } = await params;

  if (!db) {
    return NextResponse.json({ error: 'Database not available' }, { status: 500 });
  }

  const show = await db.query.shows.findFirst({
    where: eq(schema.shows.id, showId),
    with: { organisation: { columns: publicOrgColumns }, venue: true, breed: true },
  });

  if (!show) {
    return NextResponse.json({ error: 'Show not found' }, { status: 404 });
  }

  // Draft shows require org membership (with admin bypass); published shows are public
  if (show.status === 'draft') {
    const authResult = await authenticatePdfRequest(show.organisationId, { showId });
    if (authResult instanceof NextResponse) return authResult;
  }

  // Fetch show classes, judge assignments, sponsors, discount groups,
  // and catalogue adverts concurrently
  const [showClasses, judgeAssignments, showSponsorData, discountGroups, advertRows, sundryItemRows, showBreedRows, groupOrder] = await Promise.all([
    db.query.showClasses.findMany({
      where: eq(schema.showClasses.showId, showId),
      with: {
        classDefinition: true,
        breed: { with: { group: true } },
      },
      orderBy: [asc(schema.showClasses.sortOrder), asc(schema.showClasses.classNumber)],
    }),
    db.query.judgeAssignments.findMany({
      where: eq(schema.judgeAssignments.showId, showId),
      with: { judge: true, breed: true, breedGroup: true, judgeRole: true },
    }),
    db.query.showSponsors.findMany({
      where: eq(schema.showSponsors.showId, showId),
      with: {
        sponsor: true,
        classSponsorships: {
          with: { showClass: { with: { classDefinition: true } } },
        },
      },
      orderBy: [asc(schema.showSponsors.displayOrder)],
    }),
    db.query.showDiscountGroups.findMany({
      where: eq(schema.showDiscountGroups.showId, showId),
      orderBy: [asc(schema.showDiscountGroups.displayOrder)],
    }),
    db.query.catalogueAdverts.findMany({
      where: eq(schema.catalogueAdverts.showId, showId),
      orderBy: [asc(schema.catalogueAdverts.sortOrder)],
    }),
    db.query.sundryItems.findMany({
      where: eq(schema.sundryItems.showId, showId),
      orderBy: [asc(schema.sundryItems.sortOrder)],
    }),
    db.query.showBreeds.findMany({
      where: eq(schema.showBreeds.showId, showId),
      columns: { breedId: true, ccOffered: true },
    }),
    loadBreedGroupOrder(db),
  ]);

  const adverts: ScheduleAdvert[] = advertRows.map((ad) => ({
    id: ad.id,
    advertiserName: ad.advertiserName,
    document: ad.document,
    position: ad.position,
    imageUrl: ad.imageUrl,
    sortOrder: ad.sortOrder,
  }));

  // Build classes data — classLabel is what the PDF actually renders
  // (non-JH classes show their classNumber, JH classes show JHA/JHB…).
  const classLabelMap = buildClassLabelMap(showClasses, show.showRuleset);
  const ccOfferedByBreed = new Map(showBreedRows.map((row) => [row.breedId, row.ccOffered]));
  const classes: ScheduleClass[] = showClasses.map((sc) => ({
    classNumber: sc.classNumber,
    classLabel: classLabelMap.get(sc.id) ?? '',
    className: sc.classDefinition?.name ?? 'Unknown Class',
    classDescription: sc.classDefinition?.description ?? null,
    sex: sc.sex,
    breedName: sc.breed?.name ?? null,
    classType: sc.classDefinition?.type ?? null,
    svCoatType: (sc as { svCoatType?: 'stock' | 'long_stock' | null }).svCoatType ?? null,
    breedGroupName: sc.breed?.group?.name ?? sc.classGroup ?? null,
    // RKC group order from breed_groups (lib/class-order.ts), never typed out.
    breedGroupSortOrder: sc.breed?.group?.sortOrder ?? breedGroupRank(sc.classGroup, groupOrder),
    classGroup: sc.classGroup,
    entryFee: sc.entryFee ?? null,
    ccOffered: sc.breedId ? ccOfferedByBreed.get(sc.breedId) === true : false,
  }));

  // Build judges data (deduplicated by judge id). For each judge we track
  // their breeds, affix, and which sexes they're assigned to.
  //
  // Role detection for single-breed shows (where breedId is usually null on
  // the assignment): JH classes are the only classes with sex=null in the
  // schedule, so a judge assignment with sex=null in a show that has JH
  // classes is implicitly the JH judge. A judge with sex='dog' and/or 'bitch'
  // judges breed classes.
  const hasJuniorHandlerClasses = showClasses.some(
    (sc) => sc.classDefinition?.type === 'junior_handler',
  );
  // For multi-breed shows, build the set of breed names that only appear in
  // JH classes vs breed classes — used when a judge is assigned to a specific
  // breed rather than by sex.
  const juniorBreedSet = new Set<string>();
  const breedBreedSet = new Set<string>();
  for (const sc of showClasses) {
    const breedName = sc.breed?.name;
    if (!breedName) continue;
    if (sc.classDefinition?.type === 'junior_handler') {
      juniorBreedSet.add(breedName);
    } else {
      breedBreedSet.add(breedName);
    }
  }

  type JudgeAggregate = {
    name: string;
    affix: string | null;
    breeds: Set<string>;
    sexes: Set<string>; // 'dog' | 'bitch'
    hasNullSexAssignment: boolean; // any assignment with sex=null
  };
  const judgeMap = new Map<string, JudgeAggregate & { subjectToRkcApproval: boolean }>();
  // Separate bucket for the lunchtime Special Awards Classes judge — gets
  // its own row on the schedule labelled "special awards classes" instead
  // of the breed name. Amanda's spec 2026-05-14.
  const specialAwardsJudges: Array<{ name: string; affix: string | null; subjectToRkcApproval: boolean }> = [];
  for (const ja of judgeAssignments) {
    if (!ja.judge?.id || !ja.judge?.name) continue;
    const subjectToRkcApproval = (ja as { subjectToRkcApproval?: boolean }).subjectToRkcApproval === true;
    if (isSpecialAwardsClassesRow(ja)) {
      specialAwardsJudges.push({
        name: ja.judge.name,
        affix: ja.judge.kennelClubAffix ?? null,
        subjectToRkcApproval,
      });
      continue;
    }
    // Multi-breed group/show-level assignments (Group Judge, BIS, etc.) are
    // surfaced via panelJudges below — skip them here so they don't pollute
    // the per-breed roll-up that drives the cover page judge list.
    if (isPanelRow(ja)) continue;
    const key = ja.judge.id;
    if (!judgeMap.has(key)) {
      judgeMap.set(key, {
        name: ja.judge.name,
        affix: ja.judge.kennelClubAffix ?? null,
        breeds: new Set(),
        sexes: new Set(),
        hasNullSexAssignment: false,
        subjectToRkcApproval,
      });
    }
    const agg = judgeMap.get(key)!;
    if (ja.breed?.name) agg.breeds.add(ja.breed.name);
    if (ja.sex) {
      agg.sexes.add(ja.sex);
    } else {
      agg.hasNullSexAssignment = true;
    }
    // Any single assignment carrying the flag promotes the whole judge.
    if (subjectToRkcApproval) agg.subjectToRkcApproval = true;
  }

  // Multi-breed panel judges (group-level + show-level). Single-breed shows
  // never populate this — judge_roles is a multi-breed-only taxonomy.
  const panelJudges: SchedulePanelJudge[] = judgeAssignments
    .filter((ja) => isPanelRow(ja) && ja.judge?.name && ja.judgeRole)
    .map((ja) => {
      const subjectToRkcApproval = (ja as { subjectToRkcApproval?: boolean }).subjectToRkcApproval === true;
      const baseName = ja.judge!.kennelClubAffix
        ? `${ja.judge!.name} (${ja.judge!.kennelClubAffix})`
        : ja.judge!.name;
      const namePart = `${baseName}${subjectToRkcApproval ? ' (subject to RKC approval)' : ''}`;
      return {
        displayLabel: namePart,
        roleName: ja.judgeRole!.name,
        roleShortLabel: ja.judgeRole!.shortLabel ?? null,
        roleSortOrder: ja.judgeRole!.sortOrder,
        isGroupLevel: ja.judgeRole!.isGroupLevel,
        groupName: ja.breedGroup?.name ?? null,
        groupSortOrder: ja.breedGroup?.sortOrder ?? null,
      };
    });

  // Build each judge's row, resolving the JH-vs-breed role up front so we
  // can use it as a sort key below.
  const judgeRows = Array.from(judgeMap.values()).map((agg) => {
    const breedArr = Array.from(agg.breeds).sort();
    const onlyJhBreeds =
      breedArr.length > 0 && breedArr.every((b) => juniorBreedSet.has(b) && !breedBreedSet.has(b));
    const nullSexInJhShow =
      hasJuniorHandlerClasses && agg.hasNullSexAssignment && agg.sexes.size === 0;
    const isJuniorOnly = onlyJhBreeds || nullSexInJhShow;

    let role: string;
    if (isJuniorOnly) {
      role = 'Junior Handling';
    } else if (agg.sexes.has('dog') && agg.sexes.has('bitch')) {
      role = 'Dogs & Bitches';
    } else if (agg.sexes.has('dog')) {
      role = 'Dogs';
    } else if (agg.sexes.has('bitch')) {
      role = 'Bitches';
    } else if (breedArr.length > 0) {
      role = breedArr.join(', ');
    } else {
      role = show.showScope === 'single_breed' ? 'Breed Classes' : 'All Breeds';
    }

    const baseNamePart = agg.affix ? `${agg.name} (${agg.affix})` : agg.name;
    const namePart = `${baseNamePart}${agg.subjectToRkcApproval ? ' (subject to RKC approval)' : ''}`;
    const displayLabel = `${namePart} — ${role}`;
    return {
      name: agg.name,
      affix: agg.affix,
      breeds: breedArr,
      sex: (agg.sexes.size === 1 ? Array.from(agg.sexes)[0] : null) as string | null,
      role,
      displayLabel,
      isJuniorOnly,
    };
  });

  // Breed judges first, JH judges after — RKC convention puts the main
  // judging assignment ahead of the Junior Handling role on the schedule.
  // Alphabetical within each tier for stable ordering.
  const judges: ScheduleJudge[] = judgeRows
    .sort((a, b) => {
      if (a.isJuniorOnly !== b.isJuniorOnly) return a.isJuniorOnly ? 1 : -1;
      return a.name.localeCompare(b.name);
    })
    // Strip the helper field — not part of the ScheduleJudge contract.
    .map(({ isJuniorOnly: _isJuniorOnly, ...rest }) => rest);

  // Append Special Awards Classes judges with their own role label.
  for (const sac of specialAwardsJudges) {
    const baseNamePart = sac.affix ? `${sac.name} (${sac.affix})` : sac.name;
    const namePart = `${baseNamePart}${sac.subjectToRkcApproval ? ' (subject to RKC approval)' : ''}`;
    judges.push({
      name: sac.name,
      affix: sac.affix,
      breeds: [],
      sex: null,
      role: 'Special Awards Classes',
      displayLabel: `Special Awards Classes — ${namePart}`,
    });
  }

  // Build sponsors data (defensive: skip sponsors with missing sponsor record)
  const sponsors: ScheduleSponsor[] = await withPreparedSponsorLogos(showSponsorData
    .filter((ss) => ss.sponsor != null)
    .map((ss) => ({
      name: ss.sponsor.name,
      tier: ss.tier,
      customTitle: ss.customTitle,
      logoUrl: ss.sponsor.logoUrl,
      website: ss.sponsor.website,
      specialPrizes: ss.specialPrizes,
      classSponsorships: (ss.classSponsorships ?? []).map((cs) => ({
        className: cs.showClass?.classDefinition?.name ?? 'Unknown Class',
        trophyName: cs.trophyName,
        trophyDonor: cs.trophyDonor,
        prizeDescription: cs.prizeDescription,
      })),
    })));

  const showInfo: ScheduleShowInfo = {
    id: show.id,
    slug: show.slug,
    name: show.name,
    showType: show.showType,
    showScope: show.showScope,
    date: show.startDate,
    endDate: show.endDate,
    startTime: show.startTime ?? null,
    entriesOpenDate: show.entriesOpenDate?.toISOString() ?? null,
    entryCloseDate: show.entryCloseDate?.toISOString() ?? null,
    postalCloseDate: show.postalCloseDate?.toISOString() ?? null,
    kcLicenceNo: show.kcLicenceNo ?? null,
    secretaryEmail: show.secretaryEmail ?? null,
    secretaryName: show.secretaryName ?? null,
    secretaryAddress: show.secretaryAddress ?? null,
    secretaryPhone: show.secretaryPhone ?? null,
    showOpenTime: show.showOpenTime ?? null,
    onCallVet: show.onCallVet ?? null,
    description: show.description ?? null,
    firstEntryFee: show.firstEntryFee ?? null,
    firstEntryFeeCc: show.firstEntryFeeCc ?? null,
    firstEntryFeeVariety: show.firstEntryFeeVariety ?? null,
    subsequentEntryFee: show.subsequentEntryFee ?? null,
    nfcEntryFee: show.nfcEntryFee ?? null,
    juniorHandlerFee: show.juniorHandlerFee ?? null,
    multiDogThreshold: show.multiDogThreshold ?? null,
    multiDogPackagePence: show.multiDogPackagePence ?? null,
    lateEntrySurchargePence: show.lateEntrySurchargePence ?? null,
    lateEntrySurchargeFrom: show.lateEntrySurchargeFrom?.toISOString() ?? null,
    regionalFeeConfig: show.regionalFeeConfig ?? null,
    discountGroups: discountGroups.map((g) => ({
      label: g.label,
      firstEntryFeePence: g.firstEntryFeePence,
      firstEntryFeeCcPence: g.firstEntryFeeCcPence ?? null,
      firstEntryFeeVarietyPence: g.firstEntryFeeVarietyPence ?? null,
      multiDogPackagePence: g.multiDogPackagePence,
    })),
    acceptsPostalEntries: show.acceptsPostalEntries ?? false,
    sundryItems: sundryItemRows
      .filter((s) => s.enabled)
      .map((s) => ({
        name: s.name,
        kind: s.kind,
        description: s.description,
        priceInPence: s.priceInPence,
      })),
    showRuleset: (show as { showRuleset?: 'rkc' | 'wusv' }).showRuleset,
    breedName: (show as { breed?: { name?: string | null } }).breed?.name ?? null,
    scheduleData: show.scheduleData ?? null,
    organisation: show.organisation
      ? {
          name: show.organisation.name,
          contactEmail: show.organisation.contactEmail ?? null,
          contactPhone: show.organisation.contactPhone ?? null,
          website: show.organisation.website ?? null,
          logoUrl: show.organisation.logoUrl ?? null,
          logoColorPrimary: (show.organisation as { logoColorPrimary?: string | null }).logoColorPrimary ?? null,
          logoColorSecondary: (show.organisation as { logoColorSecondary?: string | null }).logoColorSecondary ?? null,
          logoMonochrome: (show.organisation as { logoMonochrome?: boolean | null }).logoMonochrome ?? null,
        }
      : null,
    venue: show.venue
      ? {
          name: show.venue.name,
          address: show.venue.address ?? null,
          postcode: show.venue.postcode ?? null,
        }
      : null,
  };

  // Guard against extremely large shows that crash the PDF renderer
  if (classes.length > 2000) {
    return NextResponse.json(
      { error: 'This show has too many classes for PDF generation. Please contact support.' },
      { status: 400 }
    );
  }

  try {
    const ScheduleComponent = pickScheduleComponent(
      showInfo.showScope,
      showInfo.showRuleset ?? 'rkc',
    );

    // For SV/WUSV shows we pre-bake the tonal-wash backgrounds (one for
    // the cover, one for inside pages) from the club's brand colours so
    // the React-PDF render is fully synchronous. The wash baker is
    // memoised per (primary, secondary, variant) for the lifetime of
    // the process — repeated renders of the same show are free.
    let washes: { cover: Buffer; inside: Buffer } | undefined;
    if (showInfo.showRuleset === 'wusv') {
      const { getTonalWash } = await import('@/server/services/sv-tonal-wash');
      const primary = showInfo.organisation?.logoMonochrome
        ? null
        : showInfo.organisation?.logoColorPrimary ?? null;
      const secondary = showInfo.organisation?.logoMonochrome
        ? null
        : showInfo.organisation?.logoColorSecondary ?? null;
      const [cover, inside] = await Promise.all([
        getTonalWash(primary, secondary, 'cover'),
        getTonalWash(primary, secondary, 'inside'),
      ]);
      washes = { cover, inside };
    }

    // Fit fallback: if a fee-rich show overflows its designed page count,
    // renderScheduleWithFit re-renders at compact density rather than
    // shipping an orphaned extra page.
    const rawBuffer = await renderScheduleWithFit(
      ScheduleComponent as React.ComponentType<Record<string, unknown>>,
      {
        show: showInfo,
        classes,
        judges,
        sponsors,
        adverts,
        panelJudges,
        washes,
      },
      designedSchedulePageCount(showInfo.showRuleset ?? 'rkc', adverts),
    );
    // Strip react-pdf's unembedded base-14 phantom font refs (Helvetica etc.)
    // so the schedule passes the same print-preflight bar as the catalogue.
    const buffer = Buffer.from(await stripUnembeddedBase14Fonts(rawBuffer));
    const filename = `${sanitizeFilename(show.name)}-Schedule.pdf`;
    const isPreview = request.nextUrl.searchParams.has('preview');
    return makePdfResponse(buffer, filename, isPreview);
  } catch (err) {
    console.error('Schedule PDF generation failed:', err);
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: 'PDF generation failed. The show may have too many classes or invalid data. Please try again or contact support.', detail: message },
      { status: 500 }
    );
  }
}
