import { TRPCError } from '@trpc/server';
import { resolvePdfAccessForSession } from '@/lib/pdf-utils';
import { catalogueShowDayGate } from './catalogue-jobs';

/**
 * May this person have a show's catalogue, on paper or on the screen? The club
 * and Remi's admins, whenever they like; an exhibitor who paid for a printed
 * or an online one (lib/sundry-kind.ts), from the morning of the show. ONE
 * check for every tRPC way in. The plain download route asks the same two
 * questions of the cookie session (app/api/catalogue).
 */
export async function requireCatalogueAccess(
  caller: { session: { user: { id: string } }; callerIsAdmin: boolean },
  show: { id: string; organisationId: string; startDate: string },
  format: string,
): Promise<{ asClub: boolean }> {
  const access = await resolvePdfAccessForSession(caller.session.user.id, caller.callerIsAdmin, show.organisationId, {
    showId: show.id,
    format,
  });
  // Released to exhibitors on the morning of the show (Amanda 2026-05-28).
  const gate = catalogueShowDayGate(access.isExhibitorAccess, show);
  if (gate.blocked) throw new TRPCError({ code: 'FORBIDDEN', message: gate.message });
  return { asClub: !access.isExhibitorAccess };
}
