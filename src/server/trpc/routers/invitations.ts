import { z } from 'zod';
import { eq, desc, and } from 'drizzle-orm';
import { Resend } from 'resend';
import { TRPCError } from '@trpc/server';
import { createTRPCRouter } from '../init';
import {
  publicProcedure,
  protectedProcedure,
  secretaryProcedure,
} from '../procedures';
import { invitations, users, organisations, memberships } from '@/server/db/schema';
import { generateToken, getBaseUrl, assignRole } from '@/server/lib/utils';
import { verifyOrgAccess } from '@/server/trpc/verify-org-access';
import { findPersonByEmail, normaliseEmail } from '@/server/services/people';
import { BRAND } from '@/lib/brand';
import { replyToPerson } from '@/lib/email-reply-to';

const resend = process.env.RESEND_API_KEY
  ? new Resend(process.env.RESEND_API_KEY)
  : null;

export const invitationsRouter = createTRPCRouter({
  send: secretaryProcedure
    .input(
      z.object({
        email: z.string().email(),
        role: z.enum(['secretary', 'steward', 'judge']),
        organisationId: z.string().uuid().optional(),
        message: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // SECURITY: org-scoped invites must target an organisation the caller
      // belongs to. `send` is role-gated only, so without this a secretary of
      // one club could pass another club's organisationId and have assignRole()
      // forge an active membership for themselves there — exposing that club's
      // entries, exhibitor PII and payout bank details. Admins manage every org.
      if (input.organisationId && ctx.session.user.role !== 'admin') {
        await verifyOrgAccess(ctx.db, ctx.session.user.id, input.organisationId, { callerIsAdmin: ctx.callerIsAdmin });
      }

      const token = generateToken();
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 14);
      const roleName =
        input.role.charAt(0).toUpperCase() + input.role.slice(1);

      // Check if a user with this email already exists
      const existingUser = await findPersonByEmail(ctx.db, input.email);

      if (existingUser) {
        // User exists — assign role directly, no acceptance needed
        const [[invitation]] = await Promise.all([
          ctx.db
            .insert(invitations)
            .values({
              email: input.email,
              role: input.role,
              organisationId: input.organisationId ?? null,
              token,
              status: 'accepted',
              invitedById: ctx.session.user.id,
              acceptedById: existingUser.id,
              acceptedAt: new Date(),
              message: input.message ?? null,
              expiresAt,
            })
            .returning(),
          assignRole(
            ctx.db,
            existingUser.id,
            input.role,
            input.organisationId ?? null,
          ),
        ]);

        // Send notification email (no action required from them)
        if (resend) {
          const dashboardUrl = `${getBaseUrl()}/dashboard`;

          const upgradeResult = await resend.emails.send({
            from: 'Remi <noreply@remishowmanager.co.uk>',
            to: [input.email],
            replyTo: replyToPerson(ctx.session.user.email),
            subject: `You've been made a ${roleName} on Remi`,
            html: `
              <div style="font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 560px; margin: 0 auto; background-color: ${BRAND.paper}; padding: 28px 24px; color: ${BRAND.ink}; border: 1px solid ${BRAND.line}; border-radius: 14px;">
                <h1 style="margin: 0 0 16px; font-size: 22px; font-weight: 800; letter-spacing: -0.015em; color: ${BRAND.green};">Remi<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${BRAND.fresh};margin-left:3px;"></span></h1>
                <p>Hi${existingUser.name ? ` ${existingUser.name}` : ''},</p>
                <p><strong>${ctx.session.user.name}</strong> has upgraded your Remi account to <strong>${roleName}</strong>.</p>
                ${input.message ? `<p style="padding: 12px 16px; background: ${BRAND.paper}; border-radius: 8px; border-left: 3px solid ${BRAND.green};"><em>"${input.message}"</em></p>` : ''}
                <p>You now have access to secretary features including show management, entry management, and catalogue generation. Your new role will be active the next time you sign in.</p>
                <p style="margin: 24px 0;">
                  <a href="${dashboardUrl}" style="display: inline-block; background: ${BRAND.green}; color: ${BRAND.cream}; padding: 12px 24px; border-radius: 13px; text-decoration: none; font-weight: 700;">
                    Go to Dashboard
                  </a>
                </p>
                <p style="color: ${BRAND.ink2}; font-size: 14px;">
                  If you have any questions, just reply to this email.
                </p>
              </div>
            `,
          });
          if (upgradeResult.error) {
            console.error('[invitations] Resend rejected role-upgrade email:', upgradeResult.error);
            throw new TRPCError({
              code: 'INTERNAL_SERVER_ERROR',
              message: `The role was upgraded, but the notification email could not be delivered (${upgradeResult.error.message ?? 'provider error'}). Check the address and let them know directly.`,
            });
          }
        }

        return invitation!;
      }

      // User doesn't exist — send sign-up notification with accept link
      const [invitation] = await ctx.db
        .insert(invitations)
        .values({
          email: input.email,
          role: input.role,
          organisationId: input.organisationId ?? null,
          token,
          status: 'pending',
          invitedById: ctx.session.user.id,
          message: input.message ?? null,
          expiresAt,
        })
        .returning();

      if (resend) {
        const acceptUrl = `${getBaseUrl()}/invite/${token}`;

        const inviteResult = await resend.emails.send({
          from: 'Remi <noreply@remishowmanager.co.uk>',
          to: [input.email],
          replyTo: replyToPerson(ctx.session.user.email),
          subject: `You've been added as a ${roleName} on Remi`,
          html: `
            <div style="font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 560px; margin: 0 auto; background-color: ${BRAND.paper}; padding: 28px 24px; color: ${BRAND.ink}; border: 1px solid ${BRAND.line}; border-radius: 14px;">
              <h1 style="margin: 0 0 16px; font-size: 22px; font-weight: 800; letter-spacing: -0.015em; color: ${BRAND.green};">Remi<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${BRAND.fresh};margin-left:3px;"></span></h1>
              <p>Hi,</p>
              <p><strong>${ctx.session.user.name}</strong> has added you as a <strong>${roleName}</strong> on Remi.</p>
              ${input.message ? `<p style="padding: 12px 16px; background: ${BRAND.paper}; border-radius: 8px; border-left: 3px solid ${BRAND.green};"><em>"${input.message}"</em></p>` : ''}
              <p>Remi is a dog show entry management platform used by exhibitors and show committees across the UK. Sign up to get started.</p>
              <p style="margin: 24px 0;">
                <a href="${acceptUrl}" style="display: inline-block; background: ${BRAND.green}; color: ${BRAND.cream}; padding: 12px 24px; border-radius: 13px; text-decoration: none; font-weight: 700;">
                  Get Started
                </a>
              </p>
              <p style="color: ${BRAND.ink2}; font-size: 14px;">
                This link expires in 14 days. If you didn't expect this email, you can safely ignore it.
              </p>
            </div>
          `,
        });
        if (inviteResult.error) {
          console.error('[invitations] Resend rejected invite email:', inviteResult.error);
          throw new TRPCError({
            code: 'INTERNAL_SERVER_ERROR',
            message: `The invitation was created, but the email could not be delivered (${inviteResult.error.message ?? 'provider error'}). Check the address and resend it.`,
          });
        }
      }

      return invitation!;
    }),

  getByToken: publicProcedure
    .input(z.object({ token: z.string() }))
    .query(async ({ ctx, input }) => {
      const invitation = await ctx.db.query.invitations.findFirst({
        where: eq(invitations.token, input.token),
        with: {
          invitedBy: {
            columns: { name: true },
          },
          organisation: {
            columns: { name: true },
          },
        },
      });

      if (!invitation) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Invitation not found',
        });
      }

      const isExpired =
        invitation.status === 'expired' ||
        (invitation.status === 'pending' &&
          new Date() > invitation.expiresAt);

      return {
        id: invitation.id,
        email: invitation.email,
        role: invitation.role,
        status: isExpired ? ('expired' as const) : invitation.status,
        message: invitation.message,
        inviterName: invitation.invitedBy?.name ?? 'Unknown',
        organisationName: invitation.organisation?.name ?? null,
        expiresAt: invitation.expiresAt,
        acceptedAt: invitation.acceptedAt,
      };
    }),

  accept: protectedProcedure
    .input(z.object({ token: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const invitation = await ctx.db.query.invitations.findFirst({
        where: and(
          eq(invitations.token, input.token),
          eq(invitations.status, 'pending')
        ),
      });

      if (!invitation) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Invitation not found or already used',
        });
      }

      if (new Date() > invitation.expiresAt) {
        await ctx.db
          .update(invitations)
          .set({ status: 'expired' })
          .where(eq(invitations.id, invitation.id));

        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'This invitation has expired',
        });
      }

      // Verify the logged-in user's email matches the invitation
      if (normaliseEmail(invitation.email) !== normaliseEmail(ctx.session.user.email ?? '')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'This invitation was sent to a different email address',
        });
      }

      await Promise.all([
        assignRole(
          ctx.db,
          ctx.session.user.id,
          invitation.role,
          invitation.organisationId,
        ),
        ctx.db
          .update(invitations)
          .set({
            status: 'accepted',
            acceptedById: ctx.session.user.id,
            acceptedAt: new Date(),
          })
          .where(eq(invitations.id, invitation.id)),
      ]);

      return { role: invitation.role };
    }),

  list: secretaryProcedure.query(async ({ ctx }) => {
    const isAdmin = ctx.session.user.role === 'admin';

    const results = await ctx.db.query.invitations.findMany({
      where: isAdmin
        ? undefined
        : eq(invitations.invitedById, ctx.session.user.id),
      with: {
        invitedBy: { columns: { name: true } },
        acceptedBy: { columns: { name: true, email: true } },
        organisation: { columns: { name: true } },
      },
      orderBy: desc(invitations.createdAt),
    });

    return results;
  }),

  revoke: secretaryProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const isAdmin = ctx.session.user.role === 'admin';

      const invitation = await ctx.db.query.invitations.findFirst({
        where: eq(invitations.id, input.id),
      });

      if (!invitation) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Invitation not found',
        });
      }

      if (!isAdmin && invitation.invitedById !== ctx.session.user.id) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You can only revoke your own invitations',
        });
      }

      if (invitation.status !== 'pending') {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Only pending invitations can be revoked',
        });
      }

      await ctx.db
        .update(invitations)
        .set({ status: 'revoked' })
        .where(eq(invitations.id, input.id));

      return { success: true };
    }),
});
