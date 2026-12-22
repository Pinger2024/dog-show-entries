import { z } from 'zod';
import { eq, desc, and, sql } from 'drizzle-orm';
import { Resend } from 'resend';
import { TRPCError } from '@trpc/server';
import { createTRPCRouter } from '../init';
import { protectedProcedure, adminProcedure } from '../procedures';
import {
  secretaryApplications,
  secretaryApplicationStatusEnum,
  clubTypeEnum,
  invitations,
  organisations,
  users,
} from '@/server/db/schema';
import { generateToken, getBaseUrl, assignRole } from '@/server/lib/utils';
import { BRAND } from '@/lib/brand';
import { replyToPerson, REPLY_TO_REMI } from '@/lib/email-reply-to';

const resend = process.env.RESEND_API_KEY
  ? new Resend(process.env.RESEND_API_KEY)
  : null;

const CLUB_TYPE_LABELS: Record<string, string> = {
  single_breed: 'Single Breed',
  multi_breed: 'Multi Breed',
};

export const secretaryApplicationsRouter = createTRPCRouter({
  submit: protectedProcedure
    .input(
      z.object({
        organisationName: z.string().min(1, 'Organisation name is required'),
        clubType: z.enum(clubTypeEnum.enumValues),
        showRuleset: z.enum(['rkc', 'wusv']).default('rkc'),
        breedOrGroup: z.string().optional(),
        breedId: z.string().uuid().optional(),
        kcRegNumber: z.string().optional(),
        contactEmail: z.string().email(),
        contactPhone: z.string().optional(),
        website: z.string().optional(),
        details: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Only exhibitors can register as secretaries
      if (ctx.session.user.role !== 'exhibitor') {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'You already have secretary or admin access',
        });
      }

      // Guard against duplicate submissions
      const existing = await ctx.db.query.secretaryApplications.findFirst({
        where: and(
          eq(secretaryApplications.userId, ctx.session.user.id),
          eq(secretaryApplications.status, 'approved'),
        ),
      });
      if (existing) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'You have already registered a club',
        });
      }

      // Create the organisation immediately
      const [org] = await ctx.db
        .insert(organisations)
        .values({
          name: input.organisationName,
          type: input.clubType,
          showRuleset: input.showRuleset,
          breedId: input.clubType === 'single_breed' ? input.breedId ?? null : null,
          kcRegNumber: input.kcRegNumber ?? null,
          contactEmail: input.contactEmail,
          contactPhone: input.contactPhone ?? null,
          website: input.website ?? null,
        })
        .returning();

      // Record the application as auto-approved + upgrade user + create membership
      const [[application]] = await Promise.all([
        ctx.db
          .insert(secretaryApplications)
          .values({
            userId: ctx.session.user.id,
            organisationName: input.organisationName,
            clubType: input.clubType,
            breedOrGroup: input.breedOrGroup ?? null,
            kcRegNumber: input.kcRegNumber ?? null,
            contactEmail: input.contactEmail,
            contactPhone: input.contactPhone ?? null,
            website: input.website ?? null,
            details: input.details ?? null,
            status: 'approved',
            reviewedAt: new Date(),
          })
          .returning(),
        assignRole(ctx.db, ctx.session.user.id, 'secretary', org!.id),
      ]);

      // Notify all admins about the new secretary (fire-and-forget)
      if (resend) {
        ctx.db
          .select({ email: users.email })
          .from(users)
          .where(eq(users.role, 'admin'))
          .then((admins) => {
            const adminEmails = admins
              .map((a) => a.email)
              .filter((e): e is string => !!e);
            if (adminEmails.length === 0) return;

            return resend.emails.send({
              from: 'Remi <noreply@remishowmanager.co.uk>',
              to: adminEmails,
              replyTo: replyToPerson(ctx.session.user.email),
              subject: `New Secretary Registered: ${input.organisationName}`,
              html: `
                <div style="font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 560px; margin: 0 auto; background-color: ${BRAND.paper}; padding: 28px 24px; color: ${BRAND.ink}; border: 1px solid ${BRAND.line}; border-radius: 14px;">
                  <h1 style="margin: 0 0 16px; font-size: 22px; font-weight: 800; letter-spacing: -0.015em; color: ${BRAND.green};">Remi<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${BRAND.fresh};margin-left:3px;"></span></h1>
                  <p>A new secretary has registered on Remi.</p>
                  <div style="padding: 16px; background: ${BRAND.paper}; border-radius: 8px; border-left: 3px solid ${BRAND.green}; margin: 16px 0;">
                    <p style="margin: 0 0 8px;"><strong>Secretary:</strong> ${ctx.session.user.name ?? 'Unknown'} (${ctx.session.user.email})</p>
                    <p style="margin: 0 0 8px;"><strong>Organisation:</strong> ${input.organisationName}</p>
                    <p style="margin: 0 0 8px;"><strong>Club Type:</strong> ${CLUB_TYPE_LABELS[input.clubType] ?? input.clubType}</p>
                    ${input.breedOrGroup ? `<p style="margin: 0 0 8px;"><strong>Breed/Group:</strong> ${input.breedOrGroup}</p>` : ''}
                    ${input.details ? `<p style="margin: 0;"><strong>Details:</strong> ${input.details}</p>` : ''}
                  </div>
                  <p style="color: ${BRAND.ink2}; font-size: 14px;">Their account has been automatically set up — no action required.</p>
                </div>
              `,
            }).then((r) => {
              if (r.error) console.error('[secretary-applications] admin notification rejected by Resend:', r.error);
            }).catch((err) => {
              console.error('[secretary-applications] failed to send admin notification:', err);
            });
          })
          .catch((err) => {
            console.error('[secretary-applications] failed to query admins for notification:', err);
          });
      }

      return application!;
    }),

  myApplication: protectedProcedure.query(async ({ ctx }) => {
    const application =
      await ctx.db.query.secretaryApplications.findFirst({
        where: eq(secretaryApplications.userId, ctx.session.user.id),
        with: {
          invitation: {
            columns: { token: true, status: true },
          },
        },
        orderBy: desc(secretaryApplications.createdAt),
      });

    return application ?? null;
  }),

  list: adminProcedure.query(async ({ ctx }) => {
    const [applications, countRows] = await Promise.all([
      ctx.db.query.secretaryApplications.findMany({
        with: {
          user: {
            columns: { name: true, email: true, image: true },
          },
          reviewedBy: {
            columns: { name: true },
          },
        },
        orderBy: desc(secretaryApplications.createdAt),
      }),
      ctx.db
        .select({
          status: secretaryApplications.status,
          count: sql<number>`count(*)::int`,
        })
        .from(secretaryApplications)
        .groupBy(secretaryApplications.status),
    ]);

    const counts = {
      pending: 0,
      approved: 0,
      rejected: 0,
    };
    for (const row of countRows) {
      counts[row.status] = row.count;
    }

    return { applications, counts };
  }),

  review: adminProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        action: z.enum(['approve', 'reject']),
        notes: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const application =
        await ctx.db.query.secretaryApplications.findFirst({
          where: and(
            eq(secretaryApplications.id, input.id),
            eq(secretaryApplications.status, 'pending')
          ),
          with: {
            user: {
              columns: { id: true, name: true, email: true },
            },
          },
        });

      if (!application) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Application not found or already reviewed',
        });
      }

      const reviewFields = {
        reviewedById: ctx.session.user.id,
        reviewNotes: input.notes ?? null,
        reviewedAt: new Date(),
      };

      if (input.action === 'approve') {
        // Create the organisation from application data
        const [org] = await ctx.db
          .insert(organisations)
          .values({
            name: application.organisationName,
            type: application.clubType,
            kcRegNumber: application.kcRegNumber ?? null,
            contactEmail: application.contactEmail,
            contactPhone: application.contactPhone ?? null,
            website: application.website ?? null,
          })
          .returning();

        // Create an invitation for the applicant (use account email, not contact email)
        const token = generateToken();
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 30);

        const [invitation] = await ctx.db
          .insert(invitations)
          .values({
            email: application.user.email!,
            role: 'secretary',
            organisationId: org!.id,
            token,
            status: 'pending',
            invitedById: ctx.session.user.id,
            message: `Your application for ${application.organisationName} has been approved!`,
            expiresAt,
          })
          .returning();

        // Update application with atomic status guard
        const [updated] = await ctx.db
          .update(secretaryApplications)
          .set({
            status: 'approved',
            invitationId: invitation!.id,
            ...reviewFields,
          })
          .where(
            and(
              eq(secretaryApplications.id, input.id),
              eq(secretaryApplications.status, 'pending')
            )
          )
          .returning();

        if (!updated) {
          throw new TRPCError({
            code: 'CONFLICT',
            message: 'Application was already reviewed',
          });
        }

        // Send approval email — it carries the activation link, so the
        // admin must know if it can't be delivered.
        if (resend) {
          const acceptUrl = `${getBaseUrl()}/invite/${token}`;

          const approvalResult = await resend.emails.send({
            from: 'Remi <noreply@remishowmanager.co.uk>',
            to: [application.contactEmail],
            replyTo: REPLY_TO_REMI,
            subject: `Your Remi Secretary Application Has Been Approved!`,
            html: `
              <div style="font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 560px; margin: 0 auto; background-color: ${BRAND.paper}; padding: 28px 24px; color: ${BRAND.ink}; border: 1px solid ${BRAND.line}; border-radius: 14px;">
                <h1 style="margin: 0 0 16px; font-size: 22px; font-weight: 800; letter-spacing: -0.015em; color: ${BRAND.green};">Remi<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${BRAND.fresh};margin-left:3px;"></span></h1>
                <p>Hi ${application.user.name?.split(' ')[0] ?? 'there'},</p>
                <p>Great news! Your application to become a show secretary for <strong>${application.organisationName}</strong> has been approved.</p>
                ${input.notes ? `<p style="padding: 12px 16px; background: ${BRAND.paper}; border-radius: 8px; border-left: 3px solid ${BRAND.green};"><em>"${input.notes}"</em></p>` : ''}
                <p>Click the button below to activate your secretary account. You'll then be able to create and manage shows on Remi.</p>
                <p style="margin: 24px 0;">
                  <a href="${acceptUrl}" style="display: inline-block; background: ${BRAND.green}; color: ${BRAND.cream}; padding: 12px 24px; border-radius: 13px; text-decoration: none; font-weight: 700;">
                    Activate Secretary Access
                  </a>
                </p>
                <p style="color: ${BRAND.ink2}; font-size: 14px;">
                  This link expires in 30 days. If you have any questions, just reply to this email.
                </p>
              </div>
            `,
          }).catch((err: unknown) => ({
            data: null,
            error: { message: err instanceof Error ? err.message : String(err) },
          }));
          if (approvalResult.error) {
            console.error('[secretary-applications] approval email failed:', approvalResult.error);
            throw new TRPCError({
              code: 'INTERNAL_SERVER_ERROR',
              message: `The application was approved, but the email with their activation link could not be delivered (${approvalResult.error.message ?? 'provider error'}). Check the address and approve again, or send the link manually.`,
            });
          }
        }

        return { success: true, action: 'approved' as const };
      } else {
        // Reject with atomic status guard
        const [updated] = await ctx.db
          .update(secretaryApplications)
          .set({
            status: 'rejected',
            ...reviewFields,
          })
          .where(
            and(
              eq(secretaryApplications.id, input.id),
              eq(secretaryApplications.status, 'pending')
            )
          )
          .returning();

        if (!updated) {
          throw new TRPCError({
            code: 'CONFLICT',
            message: 'Application was already reviewed',
          });
        }

        // Send rejection email
        if (resend) {
          const rejectionResult = await resend.emails.send({
            from: 'Remi <noreply@remishowmanager.co.uk>',
            to: [application.contactEmail],
            replyTo: REPLY_TO_REMI,
            subject: `Update on Your Remi Secretary Application`,
            html: `
              <div style="font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 560px; margin: 0 auto; background-color: ${BRAND.paper}; padding: 28px 24px; color: ${BRAND.ink}; border: 1px solid ${BRAND.line}; border-radius: 14px;">
                <h1 style="margin: 0 0 16px; font-size: 22px; font-weight: 800; letter-spacing: -0.015em; color: ${BRAND.green};">Remi<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${BRAND.fresh};margin-left:3px;"></span></h1>
                <p>Hi ${application.user.name?.split(' ')[0] ?? 'there'},</p>
                <p>Thank you for your interest in running shows on Remi. After reviewing your application for <strong>${application.organisationName}</strong>, we're unable to approve it at this time.</p>
                ${input.notes ? `<p style="padding: 12px 16px; background: ${BRAND.paper}; border-radius: 8px; border-left: 3px solid ${BRAND.green};"><em>"${input.notes}"</em></p>` : ''}
                <p>This doesn't have to be the end of the road — we'd love to help you get set up. If you have additional information to share or would like to discuss your application, simply reply to this email.</p>
                <p>You're also welcome to submit a new application at any time.</p>
                <p style="margin-top: 24px; color: ${BRAND.ink2}; font-size: 14px;">
                  Best wishes,<br />The Remi Team
                </p>
              </div>
            `,
          }).catch((err: unknown) => ({
            data: null,
            error: { message: err instanceof Error ? err.message : String(err) },
          }));
          if (rejectionResult.error) {
            console.error('[secretary-applications] rejection email failed:', rejectionResult.error);
            throw new TRPCError({
              code: 'INTERNAL_SERVER_ERROR',
              message: `The application was rejected, but the notification email could not be delivered (${rejectionResult.error.message ?? 'provider error'}). The applicant has NOT been told — contact them directly.`,
            });
          }
        }

        return { success: true, action: 'rejected' as const };
      }
    }),
});
