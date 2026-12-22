import { asc, eq, inArray, and } from 'drizzle-orm';
import type { Database } from '@/server/db';
import { classDefinitions } from '@/server/db/schema';
import { SV_CLASS_AUTO_CREATE_COMBOS } from '@/lib/class-labels';

/**
 * ONE owner for the class rows of a regional (WUSV/SV) show.
 *
 * Two paths create them: the new-show wizard (`shows.create`) and the show's
 * "SV Classes" page (`secretary.setupWusvClasses`). They used to each build the
 * rows by hand, and only the page added Junior Handling. So a new regional show
 * had no Junior Handling at all, and the National Longcoat secretary made her
 * own "Junior Handling" classes, which Remi does not recognise as Junior
 * Handling (Mandy 8562-8581, 14-15 Dec 2026).
 *
 * Rows come out in canonical order: each age's four (sex × coat) classes
 * ({@link SV_CLASS_AUTO_CREATE_COMBOS}), then Junior Handling 6-11, then 12-16.
 */

/** The standard Junior Handling class definitions a regional show uses. */
export const WUSV_JUNIOR_HANDLING_DEF_NAMES = {
  jh6_11: 'Junior Handler (6-11)',
  jh12_16: 'Junior Handler (12-16)',
} as const;

export interface WusvClassDefs {
  /** The `sv_age` class definitions, in age order. */
  ageDefs: Array<{ id: string }>;
  jh6_11: { id: string } | undefined;
  jh12_16: { id: string } | undefined;
}

export interface WusvClassRow {
  showId: string;
  classDefinitionId: string;
  sex: 'dog' | 'bitch' | null;
  svCoatType: 'stock' | 'long_stock' | null;
  entryFee: number;
  sortOrder: number;
  classNumber: number;
}

type DbLike = Pick<Database, 'query'>;

/** Load the regional class definitions; `ageDefIds` limits the ages (all when omitted). */
export async function loadWusvClassDefs(db: DbLike, ageDefIds?: string[]): Promise<WusvClassDefs> {
  const [ageDefs, jhDefs] = await Promise.all([
    ageDefIds && ageDefIds.length === 0
      ? Promise.resolve([])
      : db.query.classDefinitions.findMany({
          where: ageDefIds
            ? and(eq(classDefinitions.type, 'sv_age'), inArray(classDefinitions.id, ageDefIds))
            : eq(classDefinitions.type, 'sv_age'),
          orderBy: [asc(classDefinitions.sortOrder)],
          columns: { id: true },
        }),
    db.query.classDefinitions.findMany({
      where: eq(classDefinitions.type, 'junior_handler'),
      columns: { id: true, name: true },
    }),
  ]);
  return {
    ageDefs,
    jh6_11: jhDefs.find((d) => d.name === WUSV_JUNIOR_HANDLING_DEF_NAMES.jh6_11),
    jh12_16: jhDefs.find((d) => d.name === WUSV_JUNIOR_HANDLING_DEF_NAMES.jh12_16),
  };
}

export function buildWusvClassRows(opts: {
  showId: string;
  defs: WusvClassDefs;
  /** Fee for every age class, in pence. */
  entryFee: number;
  /** Fee stored on the Junior Handling rows, in pence: the show's own Junior Handling fee (null = free). */
  juniorHandlerFee: number | null | undefined;
  includeJh6_11: boolean;
  includeJh12_16: boolean;
  /** Classes the show keeps that are not rebuilt here: rows go after them. */
  keptClassCount?: number;
  /** Highest class number among the kept classes. */
  keptMaxClassNumber?: number;
}): WusvClassRow[] {
  const { showId, defs } = opts;
  const sortStart = opts.keptClassCount ?? 0;
  const numberStart = opts.keptMaxClassNumber ?? 0;
  const rows: WusvClassRow[] = [];
  const push = (row: Omit<WusvClassRow, 'showId' | 'sortOrder' | 'classNumber'>) => {
    rows.push({ showId, ...row, sortOrder: sortStart + rows.length, classNumber: numberStart + rows.length + 1 });
  };

  for (const def of defs.ageDefs) {
    for (const { sex, coat } of SV_CLASS_AUTO_CREATE_COMBOS) {
      push({ classDefinitionId: def.id, sex, svCoatType: coat, entryFee: opts.entryFee });
    }
  }

  const jhFee = opts.juniorHandlerFee ?? 0;
  for (const [wanted, def, name] of [
    [opts.includeJh6_11, defs.jh6_11, WUSV_JUNIOR_HANDLING_DEF_NAMES.jh6_11],
    [opts.includeJh12_16, defs.jh12_16, WUSV_JUNIOR_HANDLING_DEF_NAMES.jh12_16],
  ] as const) {
    if (!wanted) continue;
    if (!def) throw new Error(`${name} class definition not found`);
    // Junior Handling: one class for all handlers, no sex, no coat.
    push({ classDefinitionId: def.id, sex: null, svCoatType: null, entryFee: jhFee });
  }

  return rows;
}
