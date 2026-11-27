/**
 * Build the two-line "Breed: ... / Classification: ..." labels for a judge.
 *
 * Amanda's 2026-05-15 spec: split the legacy combined "Breeds" line into
 *   - Breed:         the actual dog breed(s) on the show
 *   - Classification: what they're judging (breed classes by sex, Special
 *                     Awards Classes, Junior Handling)
 *
 * Used by:
 *   - secretary.ts judge offer email (the original consumer)
 *   - judge-contract-pdf.ts (the signed contract PDF must match the email)
 *   - judge-section.tsx UI card (assignments card + offer preview) —
 *     deriveJudgeLabels() there calls THIS function per judge; it used to
 *     rebuild the grouping/labelling inline (one-owner fix 2026-09-18).
 *
 * This module is pure (no db/node imports) so it is safe to import from a
 * client component as well as from server routers/services.
 */
import {
  KIND_META,
  isJudgeAssignmentKind,
  isJuniorHandlingRow,
  isPanelRow,
  isSpecialAwardsClassesRow,
  type JudgeAssignmentKind,
} from './judging/kinds';

export interface JudgeAssignmentForClassification {
  breed?: { name: string } | null;
  sex: string | null;
  /** What the row is (src/lib/judging/kinds.ts) — the classification line is
   *  driven by it, never by the row's shape. */
  kind: JudgeAssignmentKind;
}

export interface JudgeBreedAndClassification {
  breedLine: string;
  classificationLine: string;
  /** Same content as classificationLine, unjoined — for callers (e.g. the
   *  judge-section.tsx assignments card) that lay classifications out as
   *  separate items instead of a single " / "-joined string. */
  classifications: string[];
  /** The breeds this appointment names, in order — empty when it names none
   *  (breedLine then falls back to the show's breeds or name). The judge-offer
   *  terms take their breed wording from here (src/lib/judge-offer-terms.ts). */
  breedNames: string[];
}

/** The show's breeds, as the breed line needs them: a single-breed show's
 *  breed, else the distinct breeds on its classes. Used by the offer send
 *  paths (src/server/services/judge-offer-email.ts) and the secretary's
 *  judges card + offer preview (judge-section.tsx), which used to mirror it. */
export function showBreedNamesForJudging(show: {
  breed?: { name: string } | null;
  showClasses?: { breed?: { name: string } | null }[] | null;
}): string[] {
  if (show.breed?.name) return [show.breed.name];
  return [...new Set((show.showClasses ?? []).filter((sc) => sc.breed).map((sc) => sc.breed!.name))];
}

export function buildJudgeBreedAndClassification(
  assignments: JudgeAssignmentForClassification[],
  showBreedNames: string[],
  showName?: string,
): JudgeBreedAndClassification {
  const fallbackBreed = showBreedNames.length > 0
    ? showBreedNames.join(', ')
    : (showName ?? 'All breeds');

  const breeds = new Set<string>();
  const classifications = new Set<string>();
  const breedSexes = new Map<string, Set<'dog' | 'bitch' | 'both'>>();
  let hasJh = false;
  let hasSac = false;

  // Single-breed shows (especially SV regional) store breed-class judge
  // assignments with breed_id = NULL because the breed is implicit on the
  // shows row. Use the show's primary breed as a fallback so a row with
  // `breed=null, sex='dog'` still renders as "{Breed} Dogs classes" rather
  // than being dropped silently (Amanda 2026-05-22).
  const singleBreedFallback = showBreedNames.length === 1 ? showBreedNames[0]! : null;

  const panelLines: string[] = [];
  for (const a of assignments) {
    if (isSpecialAwardsClassesRow(a)) {
      hasSac = true;
      for (const b of showBreedNames) breeds.add(b);
      continue;
    }
    if (isJuniorHandlingRow(a)) {
      hasJh = true;
      continue;
    }
    if (isPanelRow(a)) {
      // Group / BIS panel roles: named by their kind (slice 2 adds the group).
      if (isJudgeAssignmentKind(a.kind)) panelLines.push(KIND_META[a.kind].label);
      continue;
    }
    // A breed judge. On a single-breed show the row may name no breed: it is
    // the show's breed (both sexes when it names no sex either).
    const effectiveBreed = a.breed?.name ?? singleBreedFallback;
    if (effectiveBreed) {
      breeds.add(effectiveBreed);
      const set = breedSexes.get(effectiveBreed) ?? new Set();
      set.add(a.sex === 'dog' ? 'dog' : a.sex === 'bitch' ? 'bitch' : 'both');
      breedSexes.set(effectiveBreed, set);
    }
  }

  for (const breed of breeds) {
    const sexes = breedSexes.get(breed);
    if (sexes) {
      const hasDog = sexes.has('dog');
      const hasBitch = sexes.has('bitch');
      const hasBoth = sexes.has('both');
      const sexLabel = hasBoth || (hasDog && hasBitch)
        ? 'Dogs & Bitches'
        : hasDog ? 'Dogs' : hasBitch ? 'Bitches' : '';
      classifications.add(sexLabel ? `${breed} ${sexLabel} classes` : `${breed} classes`);
    }
  }
  if (hasSac) {
    const showBreed = showBreedNames[0];
    classifications.add(showBreed ? `${showBreed} Special Award Classes` : 'Special Award Classes');
  }
  if (hasJh) {
    classifications.add('Junior Handling');
  }
  for (const line of panelLines) classifications.add(line);

  const classificationList = [...classifications];
  return {
    breedLine: breeds.size > 0 ? [...breeds].join(', ') : fallbackBreed,
    classificationLine: classificationList.length > 0 ? classificationList.join(' / ') : 'TBC',
    classifications: classificationList,
    breedNames: [...breeds],
  };
}
