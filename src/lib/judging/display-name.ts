/**
 * How a judge is named on every printed document and page: "Name (Affix)",
 * then " (subject to RKC approval)" while that is pending. ONE owner — the
 * catalogue once printed bare names while the schedule printed affixes
 * (Mandy, 3 Nov 2026: Sami Baggstrom's "Sensen Mann" missing), and the print
 * pipeline's schedule dropped the affix altogether.
 *
 * Guarded by src/__tests__/guards/judge-naming-one-owner.test.ts.
 * Pure: no db imports.
 */
export function judgeDisplayName(judge: {
  name: string;
  affix?: string | null;
  subjectToRkcApproval?: boolean | null;
}): string {
  const base = judge.affix ? `${judge.name} (${judge.affix})` : judge.name;
  return `${base}${judge.subjectToRkcApproval === true ? ' (subject to RKC approval)' : ''}`;
}
