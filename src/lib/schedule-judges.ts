import type { ScheduleJudge } from '@/components/schedule/shared/types';

/**
 * The schedule/catalogue judge list is built by the roster owner,
 * `judgesForShow` + `toScheduleJudges` (src/lib/judging/roster.ts), which
 * replaced aggregateJudgeAssignments + buildScheduleJudges here (judge-
 * assignment redesign, slice 2, 27 Nov 2026). What stays here reads the BUILT
 * list: the catalogue's per-person list and the SV cover's breed judge.
 * Naming is judgeDisplayName (src/lib/judging/display-name.ts), re-exported.
 */
export { judgeDisplayName } from '@/lib/judging/display-name';

/**
 * The judges as one list per person, in the order toScheduleJudges gives
 * (breed → Special Awards → Junior Handling): the bare `name` keys bios and
 * photos, `displayName` is what prints (affix, "subject to RKC approval"),
 * `roles` are every role they hold ("Dogs & Bitches", "Junior Handling").
 * Renderers read this rather than splitting display labels — a label's name
 * part carries the affix, so it never matched the bio's key.
 */
export function judgeListForCatalogue(
  judges: readonly ScheduleJudge[],
): Array<{ name: string; displayName: string; roles: string[] }> {
  const byName = new Map<string, { name: string; displayName: string; roles: string[] }>();
  for (const j of judges) {
    const label = j.displayLabel ?? j.name;
    const displayName = j.role && label.startsWith(`${j.role} — `) ? label.slice(j.role.length + 3) : label;
    const entry = byName.get(j.name) ?? { name: j.name, displayName, roles: [] };
    if (j.role && !entry.roles.includes(j.role)) entry.roles.push(j.role);
    byName.set(j.name, entry);
  }
  return [...byName.values()];
}

const JH_ROLE_PREFIX = 'Junior Handling — ';
const SAC_ROLE_PREFIX = 'Special Awards Classes — ';
const BREED_ROLE_PREFIXES = ['Dogs & Bitches — ', 'Dogs — ', 'Bitches — '];

/**
 * Pick the breed judge(s) to print on the SV/WUSV catalogue cover from the
 * already-built `judgeDisplayList` labels (see toScheduleJudges, src/lib/judging/roster.ts).
 * The cover used to print `coverJudges[0]` — whichever judge's assignment
 * row was inserted first — which surfaced the Junior Handling judge when
 * their row happened to come first (Mandy 2026-09-04, Midlands Region GSD
 * Group). This selects explicitly by role instead:
 *
 * - No breed judge found → `['Judge TBC']`.
 * - Exactly one → the judge's NAME only (role prefix stripped, any
 *   "(subject to RKC approval)" suffix kept).
 * - More than one → one label per line, keeping the role prefix so the
 *   reader can tell Dogs from Bitches.
 *
 * Pure and label-based (not shape-based) so it never needs a new field on
 * the catalogue snapshot — the snapshot hash is the identity of a stored
 * catalogue and a shape change would force already-printed catalogues to
 * re-render.
 */
export function pickSvCoverJudges(labels: readonly string[]): string[] {
  const breedLabels = labels.filter(
    (label) => !label.startsWith(JH_ROLE_PREFIX) && !label.startsWith(SAC_ROLE_PREFIX),
  );
  if (breedLabels.length === 0) return ['Judge TBC'];
  if (breedLabels.length === 1) {
    const label = breedLabels[0];
    const prefix = BREED_ROLE_PREFIXES.find((p) => label.startsWith(p));
    return [prefix ? label.slice(prefix.length) : label];
  }
  return breedLabels;
}
