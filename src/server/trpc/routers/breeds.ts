import { createTRPCRouter } from '../init';
import { publicProcedure } from '../procedures';
import { breedGroups, breeds } from '@/server/db/schema';
import { asc } from 'drizzle-orm';

export const breedsRouter = createTRPCRouter({
  list: publicProcedure.query(async ({ ctx }) => {
    return ctx.db.query.breeds.findMany({
      with: {
        group: true,
      },
      orderBy: (breeds, { asc }) => [asc(breeds.name)],
    });
  }),

  /** The RKC breed groups in RKC order (breed_groups.sortOrder) — what the
   *  class order owner (lib/class-order.ts) needs on a screen to place a
   *  group's own variety classes. */
  groups: publicProcedure.query(async ({ ctx }) => {
    return ctx.db.query.breedGroups.findMany({
      columns: { id: true, name: true, sortOrder: true },
      orderBy: [asc(breedGroups.sortOrder)],
    });
  }),
});
