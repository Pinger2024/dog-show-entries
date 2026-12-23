import { NextRequest, NextResponse } from 'next/server';
import { publicOrgColumns } from '@/server/trpc/public-org-columns';
import { eq, and, asc } from 'drizzle-orm';
import { db } from '@/server/db';
import {
  judgeAssignments,
  shows,
  showClasses,
  entryClasses,
  results,
  entries,
  achievements,
  breeds,
} from '@/server/db/schema';
import { isMultiBreedShow } from '@/lib/class-order';
import { awardHeading } from '@/lib/award-plan';
import { getPlacementLabel, awardLabel, comparePlacing, classOutcomeLabel } from '@/lib/placements';
import { computeSvClassRatings } from '@/lib/sv-grading';
import { buildClassLabelMap, svCoatDisplayName, svDisplayAge } from '@/lib/class-labels';
import { resend, FROM, emailHeader } from '@/server/services/email';
import { BRAND } from '@/lib/brand';
import { adminNotifyEmail } from '@/lib/email-addresses';
import { replyToPerson } from '@/lib/email-reply-to';
import { classBreedHeading } from '@/lib/show-class-breed';
import { isLiveEntry } from '@/lib/entry-counts';
import { html, rawHtml, type SafeHtml } from '@/lib/html-escape';
import { judgeForClass } from '@/lib/judging/class-judge';
import { isBreedRow, isRefereeRow } from '@/lib/judging/kinds';
import { buildJudgeBreedAndClassification, showBreedNamesForJudging } from '@/lib/judge-breed-classification';
import { idFromLink } from '@/lib/slugify';

// Everything on these pages is built with `html` (src/lib/html-escape.ts),
// which escapes every interpolated value — dog names, show/club/judge names
// and the judge's own note are all user-typed.
function renderPage(title: string, body: SafeHtml): string {
  return html`
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title} — Remi</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      background-color: ${BRAND.paper};
      font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      color: ${BRAND.ink};
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .container { max-width: 680px; width: 100%; }
    .card {
      background: #ffffff;
      border: 1px solid ${BRAND.line};
      border-radius: 14px;
      overflow: hidden;
      box-shadow: 0 1px 3px rgba(0,0,0,0.1);
    }
    .banner {
      background: ${BRAND.green};
      padding: 24px;
      text-align: center;
      color: ${BRAND.cream};
    }
    .banner h2 { font-size: 22px; font-weight: 700; }
    .banner .sub { color: rgba(243, 236, 220, 0.78); font-size: 14px; margin-top: 8px; }
    .body { padding: 24px; }
    .body p { font-size: 15px; line-height: 1.6; color: ${BRAND.ink}; margin-bottom: 16px; }
    .detail-table { width: 100%; border-collapse: collapse; margin: 16px 0; }
    .detail-table td { padding: 8px 12px; border-bottom: 1px solid ${BRAND.line}; font-size: 14px; }
    .detail-table .label { font-weight: 600; color: ${BRAND.ink}; width: 100px; }
    .breed-section { margin: 24px 0; padding: 16px; background: ${BRAND.paper}; border-radius: 13px; border: 1px solid ${BRAND.line}; }
    .breed-section h3 { font-size: 16px; font-weight: 700; color: ${BRAND.ink}; margin-bottom: 12px; }
    .class-table { width: 100%; border-collapse: collapse; margin: 8px 0; }
    .class-table th { padding: 6px 10px; text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: ${BRAND.ink2}; border-bottom: 2px solid ${BRAND.line}; }
    .class-table td { padding: 6px 10px; border-bottom: 1px solid ${BRAND.line}; font-size: 13px; }
    .class-header { font-weight: 700; color: ${BRAND.ink}; padding: 10px 10px 4px; font-size: 14px; }
    .placement-badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 12px; font-weight: 600; }
    .p1 { background: #e3f5ea; color: #1f6b43; }
    .p2 { background: ${BRAND.paper}; color: ${BRAND.ink2}; }
    .p3 { background: #f2e6d3; color: #8a5a2b; }
    .buttons { text-align: center; margin: 28px 0; }
    .btn {
      display: inline-block;
      padding: 14px 32px;
      border-radius: 13px;
      font-size: 16px;
      font-weight: 700;
      text-decoration: none;
      border: none;
      cursor: pointer;
      transition: opacity 0.2s;
    }
    .btn:hover { opacity: 0.9; }
    .btn-primary { background: ${BRAND.green}; color: ${BRAND.cream}; }
    .btn-outline { background: transparent; border: 1px solid ${BRAND.line}; color: ${BRAND.ink2}; margin-left: 12px; }
    .success-icon { font-size: 48px; margin-bottom: 12px; }
    .footer { text-align: center; padding: 24px; font-size: 12px; color: ${BRAND.ink2}; }
    form { display: inline; }
    textarea { width: 100%; padding: 10px; border: 1px solid ${BRAND.line}; border-radius: 13px; font-size: 14px; font-family: inherit; resize: vertical; margin-bottom: 16px; }
    .award-badge { display: inline-block; padding: 2px 8px; background: #e3f5ea; color: #1f6b43; border-radius: 4px; font-size: 11px; font-weight: 700; margin: 2px; }
  </style>
</head>
<body>
  <div class="container">
    ${rawHtml(emailHeader())}
    <div class="card">
      ${body}
    </div>
    <div class="footer">
      <p>Powered by <strong>Remi</strong> — Dog Show Entry Management</p>
    </div>
  </div>
</body>
</html>`.toString();
}


export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const token = idFromLink((await params).token);

  // Look up assignment by approval token
  const assignment = await db.query.judgeAssignments.findFirst({
    where: eq(judgeAssignments.approvalToken, token),
    with: {
      judge: true,
      show: { with: { venue: true, organisation: { columns: publicOrgColumns }, breed: true } },
    },
  });

  if (!assignment) {
    return new NextResponse(
      renderPage('Not Found', html`
        <div class="banner"><h2>Link Not Found</h2></div>
        <div class="body">
          <p>This approval link is not valid. It may have already been used or superseded by a newer request.</p>
          <p>If you believe this is an error, please contact the show secretary.</p>
        </div>
      `),
      { status: 404, headers: { 'Content-Type': 'text/html' } }
    );
  }

  // Already actioned (approved or declined/queried)
  if (assignment.approvalStatus && assignment.approvalStatus !== 'pending') {
    const isApproved = assignment.approvalStatus === 'approved';
    return new NextResponse(
      renderPage(isApproved ? 'Already Approved' : 'Query Submitted', html`
        <div class="banner">
          <div class="success-icon">${isApproved ? html`&#10003;` : html`&#9888;`}</div>
          <h2>${isApproved ? 'Results Already Approved' : 'Query Already Submitted'}</h2>
        </div>
        <div class="body">
          <p>${isApproved
            ? html`You have already approved the results for <strong>${assignment.show.name}</strong>.`
            : html`A query has been submitted for the results of <strong>${assignment.show.name}</strong>. The secretary will review and contact you if needed.`
          }</p>
          <p style="color: ${BRAND.ink2}; font-size: 14px;">You can safely close this page.</p>
        </div>
      `),
      { headers: { 'Content-Type': 'text/html' } }
    );
  }

  const show = assignment.show;
  const judge = assignment.judge;
  const orgName = show.organisation?.name ?? 'the Show Society';

  const showDate = new Date(show.startDate).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const venue = show.venue
    ? `${show.venue.name}${show.venue.postcode ? `, ${show.venue.postcode}` : ''}`
    : 'Venue TBC';

  // Get ALL assignment rows for this judge/show (same token), and every row
  // on the show — a class belongs to whoever the one matcher says judges it.
  const [allAssignments, showAssignments, showClassRows] = await Promise.all([
    db.query.judgeAssignments.findMany({
      where: and(
        eq(judgeAssignments.showId, show.id),
        eq(judgeAssignments.judgeId, judge.id),
        eq(judgeAssignments.approvalToken, token)
      ),
      with: { breed: true },
    }),
    db.query.judgeAssignments.findMany({
      where: eq(judgeAssignments.showId, show.id),
      with: { judge: { columns: { id: true, name: true } } },
    }),
    db.query.showClasses.findMany({
      where: eq(showClasses.showId, show.id),
      with: {
        classDefinition: true,
        breed: true,
        entryClasses: {
          with: {
            entry: {
              columns: { id: true, catalogueNumber: true, status: true, deletedAt: true, dogId: true },
              with: {
                dog: { columns: { id: true, registeredName: true } },
              },
            },
            result: true,
          },
        },
      },
      orderBy: [asc(showClasses.sortOrder)],
    }),
  ]);

  // The classes this judge approves: the ones judgeForClass gives to them
  // under a role this link covers (src/lib/judging/class-judge.ts) — never
  // "every class that carries the breed their row names". On a single-breed
  // show most classes carry no breed, and Winter Spectacular's Junior
  // Handling judge's row names the breed: by breed, the breed judge saw the
  // Junior Handling class and the Junior Handling judge saw the Veteran.
  const tokenKinds = new Set(allAssignments.map((a) => a.kind));
  const whoJudges = judgeForClass(show, showAssignments);
  const filteredClasses = showClassRows.filter((sc) => {
    const ref = whoJudges(sc);
    return ref !== null && ref.id === judge.id && tokenKinds.has(ref.kind as typeof allAssignments[number]['kind']);
  });

  // What they judged, in the offer's words: the breed(s) for a breed judge
  // (a single-breed show's rows name none — it is the show's breed), else
  // "Junior Handling" / "Special Award Classes".
  const judging = buildJudgeBreedAndClassification(allAssignments, showBreedNamesForJudging({
    breed: show.breed,
    showClasses: showClassRows,
  }), { name: show.name, showClasses: showClassRows });
  const judgesTheBreed = allAssignments.some((a) => isBreedRow(a) || isRefereeRow(a));
  const breedsText = judgesTheBreed ? judging.breedLine : judging.classificationLine;

  // Get achievements for the judge's breeds. Best of Breed, the CCs and the
  // other top awards are the breed judges' — a Junior Handling or Special
  // Awards judge's page carries none.
  const showAchievements = judgesTheBreed
    ? await db.query.achievements.findMany({
        where: eq(achievements.showId, show.id),
        with: { dog: { columns: { id: true, registeredName: true } } },
      })
    : [];

  // Canonical per-class label ("11a"/"11b" on wusv, plain number on RKC) —
  // same helper the schedule/catalogue/judges-book/prize-cards use, so the
  // judge's approval page agrees with every other render surface instead of
  // showing the raw class_number (a wusv show runs each age×sex twice, once
  // per coat, so the raw numbers alone are indistinguishable — Mandy, NE
  // Regional 5 Sept 2026).
  const classLabelMap = buildClassLabelMap(filteredClasses, show.showRuleset);
  // A regional's results read as SV ratings (V1, SG2, Disqualified) — the
  // judge must approve what the public will see (Mandy, 16 Nov 2026).
  const isWusv = show.showRuleset === 'wusv';

  // Build breed-grouped results HTML
  const breedGroupMap = new Map<string, {
    breedName: string;
    classesHtml: SafeHtml[];
    entryCount: number;
    achievementsHtml: SafeHtml[];
  }>();

  for (const sc of filteredClasses) {
    const breedName = classBreedHeading(show, sc);
    if (!breedGroupMap.has(breedName)) {
      breedGroupMap.set(breedName, { breedName, classesHtml: [], entryCount: 0, achievementsHtml: [] });
    }

    const confirmed = sc.entryClasses.filter(
      (ec) => isLiveEntry(ec.entry)
    );
    // Per-class attendance (Mandy 2026-08-12) — this class's own flag.
    const dogsForward = confirmed.filter((ec) => !ec.absent).length;

    // The same results the public results page shows for this class
    // (steward.getLiveResults: a live entry, present in this class), in its
    // order — so an absent dog's stale placing can neither appear here nor
    // shift a regional's within-grade numbers away from the public page's.
    const shown = sc.entryClasses
      .filter((ec) => ec.result && isLiveEntry(ec.entry) && !ec.absent)
      .sort((a, b) => comparePlacing(a.result!.placement, b.result!.placement));
    const svRatings = isWusv
      ? computeSvClassRatings(
          shown.map((ec) => ({ entryClassId: ec.id, svGrade: ec.result!.svGrade, placement: ec.result!.placement })),
        )
      : null;

    const resultRows = shown
      .map((ec) => {
        const r = ec.result!;
        // Regionals: the SV rating from the one owner. RKC: the placing.
        // Neither → Withheld / Unplaced in plain words (classOutcomeLabel).
        const rating = svRatings ? svRatings.get(ec.id) : r.placement ? getPlacementLabel(r.placement) : undefined;
        const pLabel =
          rating ||
          (r.placementStatus === 'withheld'
            ? classOutcomeLabel('withheld', null)
            : r.placementStatus === 'unplaced'
              ? classOutcomeLabel('unplaced', null)
              : '—');
        const pClass = r.placement === 1 ? 'p1' : r.placement === 2 ? 'p2' : r.placement === 3 ? 'p3' : '';
        return html`<tr>
          <td>${ec.entry.catalogueNumber ?? '—'}</td>
          <td>${ec.entry.dog?.registeredName ?? 'Unknown'}</td>
          <td><span class="placement-badge ${pClass}">${pLabel}</span></td>
          <td>${r.specialAward ?? ''}</td>
        </tr>`;
      });

    const sexLabel = sc.sex === 'dog' ? ' Dog' : sc.sex === 'bitch' ? ' Bitch' : '';
    // Label first: a Junior Handling class has class_number = NULL but a
    // canonical label ('JHA'/'JHB'), and a number-only guard dropped it.
    const classLabel = classLabelMap.get(sc.id) ?? (sc.classNumber != null ? String(sc.classNumber) : '');
    const classNum = classLabel ? `#${classLabel} ` : '';
    const coat = svCoatDisplayName(sc.svCoatType);
    const coatLabel = coat ? ` — ${coat}` : '';

    breedGroupMap.get(breedName)!.classesHtml.push(html`
      <div class="class-header">${classNum}${svDisplayAge(sc.classDefinition.name)}${sexLabel}${coatLabel} <span style="color: ${BRAND.ink2}; font-weight: normal; font-size: 12px;">(${dogsForward} presented / ${confirmed.length} entered)</span></div>
      ${resultRows.length > 0
        ? html`<table class="class-table"><thead><tr><th>Cat #</th><th>Dog</th><th>${isWusv ? 'Grade' : 'Place'}</th><th>Award</th></tr></thead><tbody>${resultRows}</tbody></table>`
        : html`<p style="padding: 4px 10px; font-size: 13px; color: ${BRAND.ink2};">No results recorded</p>`}
    `);

    breedGroupMap.get(breedName)!.entryCount += confirmed.length;
  }

  // Build dogId → breedName map for O(1) achievement lookups
  const dogBreedMap = new Map<string, string>();
  for (const sc of filteredClasses) {
    for (const ec of sc.entryClasses) {
      if (ec.entry.dogId) dogBreedMap.set(ec.entry.dogId, classBreedHeading(show, sc));
    }
  }

  // Add breed-level achievements
  for (const a of showAchievements) {
    const breedName = dogBreedMap.get(a.dogId);
    if (!breedName) continue;
    // The groups and Best in Show are other judges' awards.
    if (isMultiBreedShow(show) && awardHeading(a).kind !== 'breed') continue;
    const group = breedGroupMap.get(breedName);
    if (group) {
      const label = awardLabel(a);
      group.achievementsHtml.push(
        html`<span class="award-badge">${label}: ${a.dog?.registeredName ?? 'Unknown'}</span>`
      );
    }
  }

  const breedSections = Array.from(breedGroupMap.values())
    .sort((a, b) => a.breedName.localeCompare(b.breedName))
    .map((group) => html`
      <div class="breed-section">
        <h3>${group.breedName} <span style="font-weight: normal; font-size: 13px; color: ${BRAND.ink2};">(${group.entryCount} entries)</span></h3>
        ${group.achievementsHtml.length > 0 ? html`<div style="margin-bottom: 12px;">${group.achievementsHtml}</div>` : ''}
        ${group.classesHtml}
      </div>
    `);

  const action = request.nextUrl.searchParams.get('action');

  // Query page
  if (action === 'query') {
    return new NextResponse(
      renderPage('Query Results', html`
        <div class="banner">
          <h2>Raise a Query</h2>
          <div class="sub">${show.name}</div>
        </div>
        <div class="body">
          <p>If you have concerns about the recorded results, please describe them below. The show secretary will be notified.</p>
          <form method="POST" action="/api/results-approval/${token}">
            <input type="hidden" name="action" value="query">
            <textarea name="note" rows="4" placeholder="Describe the issue..." required></textarea>
            <div class="buttons">
              <button type="submit" class="btn btn-outline" style="border-color: #dc2626; color: #dc2626;">Submit Query</button>
              <a href="/api/results-approval/${token}" class="btn btn-outline">Go Back</a>
            </div>
          </form>
        </div>
      `),
      { headers: { 'Content-Type': 'text/html' } }
    );
  }

  // Default: approval page with results
  return new NextResponse(
    renderPage('Results Approval', html`
      <div class="banner">
        <h2>Results Approval</h2>
        <div class="sub">from ${orgName}</div>
      </div>
      <div class="body">
        <p>Dear ${judge.name},</p>
        <p>Please review the results recorded for your judging at <strong>${show.name}</strong> and confirm they are correct.</p>

        <table class="detail-table">
          <tr><td class="label">Show</td><td>${show.name}</td></tr>
          <tr><td class="label">Date</td><td>${showDate}</td></tr>
          <tr><td class="label">Venue</td><td>${venue}</td></tr>
          <tr><td class="label">Breeds</td><td>${breedsText}</td></tr>
        </table>

        ${breedSections}

        <form method="POST" action="/api/results-approval/${token}">
          <input type="hidden" name="action" value="approve">
          <p style="font-size: 14px; color: ${BRAND.ink2};">Optional note (e.g., minor corrections):</p>
          <textarea name="note" rows="3" placeholder="Any comments (optional)"></textarea>
          <div class="buttons">
            <button type="submit" class="btn btn-primary">I Approve These Results</button>
            <a href="/api/results-approval/${token}?action=query" class="btn btn-outline">I Have a Query</a>
          </div>
        </form>
      </div>
    `),
    { headers: { 'Content-Type': 'text/html' } }
  );
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const token = idFromLink((await params).token);
  const formData = await request.formData();
  const action = formData.get('action') as string;
  const note = (formData.get('note') as string)?.trim() || null;

  const assignment = await db.query.judgeAssignments.findFirst({
    where: eq(judgeAssignments.approvalToken, token),
    with: {
      judge: true,
      show: { with: { organisation: { columns: publicOrgColumns } } },
    },
  });

  if (!assignment) {
    return new NextResponse(
      renderPage('Not Found', html`
        <div class="banner"><h2>Link Not Found</h2></div>
        <div class="body"><p>This approval link is not valid.</p></div>
      `),
      { status: 404, headers: { 'Content-Type': 'text/html' } }
    );
  }

  if (assignment.approvalStatus && assignment.approvalStatus !== 'pending') {
    const statusMessage = assignment.approvalStatus === 'approved'
      ? 'You have already approved these results.'
      : 'A query has been submitted for these results. Please wait for the secretary to resend the approval request.';
    return new NextResponse(
      renderPage(assignment.approvalStatus === 'approved' ? 'Already Approved' : 'Query Submitted', html`
        <div class="banner">
          <div class="success-icon">${assignment.approvalStatus === 'approved' ? html`&#10003;` : html`&#9888;`}</div>
          <h2>${assignment.approvalStatus === 'approved' ? 'Already Approved' : 'Query Already Submitted'}</h2>
        </div>
        <div class="body"><p>${statusMessage}</p></div>
      `),
      { headers: { 'Content-Type': 'text/html' } }
    );
  }

  const show = assignment.show;
  const judge = assignment.judge;
  const orgName = show.organisation?.name ?? 'the Show Society';

  if (action === 'approve') {
    // Update all assignment rows for this judge/show/token
    await db
      .update(judgeAssignments)
      .set({
        approvalStatus: 'approved',
        approvedAt: new Date(),
        approvalNote: note,
      })
      .where(
        and(
          eq(judgeAssignments.showId, show.id),
          eq(judgeAssignments.judgeId, judge.id),
          eq(judgeAssignments.approvalToken, token)
        )
      );

    // Notify secretary
    try {
      const emailFrom = FROM;
      const adminEmail = adminNotifyEmail();
      const secretaryEmail = show.secretaryEmail;
      const toAddresses = [adminEmail, ...(secretaryEmail && secretaryEmail !== adminEmail ? [secretaryEmail] : [])];

      await resend.emails.send({
        from: emailFrom,
        to: toAddresses,
        replyTo: replyToPerson(judge.contactEmail),
        subject: `Results Approved — ${judge.name} for ${show.name}`,
        html: html`
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">
    ${rawHtml(emailHeader())}
    <div style="background: #fff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="background: ${BRAND.deep}; padding: 24px; text-align: center;">
        <div style="font-size: 32px; margin-bottom: 8px;">&#10003;</div>
        <h2 style="margin: 0; color: ${BRAND.cream}; font-size: 22px;">Results Approved</h2>
      </div>
      <div style="padding: 24px;">
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">
          <strong>${judge.name}</strong> has approved the results for <strong>${show.name}</strong>.
        </p>
        ${note ? html`<p style="font-size: 14px; color: ${BRAND.ink2}; padding: 12px; background: ${BRAND.paper}; border-radius: 8px;"><strong>Note from judge:</strong> ${note}</p>` : ''}
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">
          When all judges have approved, you can publish the results to make them visible to exhibitors and the public.
        </p>
        <div style="text-align: center; margin: 24px 0;">
          <a href="${process.env.NEXTAUTH_URL ?? 'https://remishowmanager.co.uk'}/secretary/shows/${show.slug ?? show.id}/results"
             style="display: inline-block; background: ${BRAND.green}; color: ${BRAND.cream}; padding: 12px 24px; border-radius: 13px; font-size: 15px; font-weight: 700; text-decoration: none;">
            View Results in Remi
          </a>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`.toString(),
      });
    } catch (error) {
      console.error('[email] Failed to notify secretary of results approval:', error);
    }

    return new NextResponse(
      renderPage('Approved', html`
        <div class="banner">
          <div class="success-icon">&#10003;</div>
          <h2>Thank You</h2>
        </div>
        <div class="body">
          <p>Thank you for approving the results for <strong>${show.name}</strong>.</p>
          <p>${orgName} has been notified and will publish the results shortly.</p>
          ${note ? html`<p style="font-size: 14px; padding: 12px; background: ${BRAND.paper}; border-radius: 8px; color: ${BRAND.ink2};"><strong>Your note:</strong> ${note}</p>` : ''}
          <p style="color: ${BRAND.ink2}; font-size: 14px;">You can safely close this page.</p>
        </div>
      `),
      { headers: { 'Content-Type': 'text/html' } }
    );
  }

  if (action === 'query') {
    if (!note) {
      return new NextResponse(
        renderPage('Query Required', html`
          <div class="banner"><h2>Please Describe the Issue</h2></div>
          <div class="body">
            <p>Please go back and describe your query before submitting.</p>
            <div class="buttons">
              <a href="/api/results-approval/${token}?action=query" class="btn btn-primary">Go Back</a>
            </div>
          </div>
        `),
        { headers: { 'Content-Type': 'text/html' } }
      );
    }

    // Store query on assignment rows
    await db
      .update(judgeAssignments)
      .set({
        approvalStatus: 'declined',
        approvalNote: note,
      })
      .where(
        and(
          eq(judgeAssignments.showId, show.id),
          eq(judgeAssignments.judgeId, judge.id),
          eq(judgeAssignments.approvalToken, token)
        )
      );

    // Notify secretary
    try {
      const emailFrom = FROM;
      const adminEmail = adminNotifyEmail();
      const secretaryEmail = show.secretaryEmail;
      const toAddresses = [adminEmail, ...(secretaryEmail && secretaryEmail !== adminEmail ? [secretaryEmail] : [])];

      await resend.emails.send({
        from: emailFrom,
        to: toAddresses,
        replyTo: replyToPerson(judge.contactEmail),
        subject: `Results Query — ${judge.name} for ${show.name}`,
        html: html`
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">
    ${rawHtml(emailHeader())}
    <div style="background: #fff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="background: #dc2626; padding: 24px; text-align: center;">
        <h2 style="margin: 0; color: ${BRAND.cream}; font-size: 22px;">Results Query from Judge</h2>
      </div>
      <div style="padding: 24px;">
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">
          <strong>${judge.name}</strong> has raised a query about the results for <strong>${show.name}</strong>.
        </p>
        <p style="font-size: 14px; color: ${BRAND.ink2}; padding: 12px; background: #fef2f2; border-radius: 8px; border-left: 3px solid #dc2626;">
          <strong>Query:</strong> ${note}
        </p>
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">
          Please review the results and make any corrections, then resend the approval request.
        </p>
        <div style="text-align: center; margin: 24px 0;">
          <a href="${process.env.NEXTAUTH_URL ?? 'https://remishowmanager.co.uk'}/secretary/shows/${show.slug ?? show.id}/results"
             style="display: inline-block; background: ${BRAND.green}; color: ${BRAND.cream}; padding: 12px 24px; border-radius: 13px; font-size: 15px; font-weight: 700; text-decoration: none;">
            Review Results in Remi
          </a>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`.toString(),
      });
    } catch (error) {
      console.error('[email] Failed to notify secretary of judge query:', error);
    }

    return new NextResponse(
      renderPage('Query Submitted', html`
        <div class="banner"><h2>Query Submitted</h2></div>
        <div class="body">
          <p>Your query has been sent to the show secretary for <strong>${show.name}</strong>.</p>
          <p style="font-size: 14px; padding: 12px; background: ${BRAND.paper}; border-radius: 8px; color: ${BRAND.ink2};"><strong>Your query:</strong> ${note}</p>
          <p>They will review the results and contact you if needed. Once any corrections have been made, you'll receive a new approval request.</p>
          <p style="color: ${BRAND.ink2}; font-size: 14px;">You can safely close this page.</p>
        </div>
      `),
      { headers: { 'Content-Type': 'text/html' } }
    );
  }

  return new NextResponse(
    renderPage('Invalid Action', html`
      <div class="banner"><h2>Invalid Action</h2></div>
      <div class="body"><p>The action you requested is not valid.</p></div>
    `),
    { status: 400, headers: { 'Content-Type': 'text/html' } }
  );
}
