import { publicOrgColumns } from '@/server/trpc/public-org-columns';
import { Resend } from 'resend';
import { escapeHtml } from '@/lib/html-escape';
import { db } from '@/server/db';
import { and, eq, inArray } from 'drizzle-orm';
import { orders, entries, memberships, users, printOrders, showClasses, sundryItems } from '@/server/db/schema';
import { formatOrderRef, PRINT_PAYMENT_METHODS } from '@/lib/print-products';
import { seeOrderInEmailCopy } from '@/lib/sign-in';
import { announcesOnlineCatalogue, catalogueNoteFor, includesParkingPass, type SundryKind } from '@/lib/sundry-kind';
import { generateParkingPassPdf } from '@/server/services/parking-pass-pdf';
import { isExtrasOnlyOrder } from '@/lib/extras-only-order';
import { amountChargedPence, orderAmountChargedPence } from '@/lib/fee-calc';
import { LATE_ENTRY_CHARGE_LABEL } from '@/lib/fee-wording';
import { manualPaymentPhrase, type ManualPaymentMethod } from '@/lib/manual-payment-method';
import { buildClassLabelMap } from '@/lib/class-labels';
import { BRAND } from '@/lib/brand';
import { adminNotifyEmail } from '@/lib/email-addresses';
import { clubAddress, replyToClub, replyToPerson, REPLY_TO_REMI, type ReplyShow } from '@/lib/email-reply-to';
import { APP_URL } from '@/lib/app-url';
import { groupBookingTitle, type GroupBookingRecord } from '@/lib/group-bookings';
import { listGroupBookingsForOrder } from '@/server/services/group-bookings';

export const resend = new Resend(process.env.RESEND_API_KEY);

export const FROM =
  process.env.EMAIL_FROM ?? 'Remi <noreply@remishowmanager.co.uk>';

// One owner, lib/app-url.ts. Imported (not bare re-exported) because this
// module builds links with APP_URL itself, and re-exported so the many call
// sites that read it from here stay as they are.
export { APP_URL };

function formatFee(pence: number) {
  return `£${(pence / 100).toFixed(2)}`;
}

export function btn(href: string, label: string, bg: string = BRAND.green) {
  return `<a href="${href}" style="display: inline-block; padding: 12px 28px; background: ${bg}; color: ${BRAND.cream}; text-decoration: none; border-radius: 13px; font-size: 14px; font-weight: 700;">${label}</a>`;
}

/**
 * Shared "Remi" wordmark header — the centered h1 + green dot, used at the
 * top of every transactional email. `size` is the h1 font-size in px (all
 * call sites use 26 except the compact "New Entry Received" secretary
 * notification, which now shares the standard 24px-0 wrapper padding —
 * previously 16px-0 — in exchange for de-duplicating this block).
 */
export function emailHeader(size = 26) {
  return `<div style="text-align: center; padding: 24px 0;">
      <h1 style="margin: 0; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: ${size}px; font-weight: 800; color: ${BRAND.green}; letter-spacing: -0.015em;">Remi<span style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${BRAND.fresh};margin-left:3px;"></span></h1>
    </div>`;
}

/**
 * Shared "Sent by Remi[ on behalf of X]." footer line. Normalizes the
 * handful of near-identical footer variants this replaces (a couple omitted
 * the trailing period or the "on behalf of" clause) onto one shape — pass
 * the org name to include it, or omit for the plain "Sent by Remi." form.
 */
export function emailFooter(orgName?: string | null) {
  return `<p style="text-align: center; margin-top: 16px; font-size: 12px; color: ${BRAND.ink2};">
      Sent by <a href="${APP_URL}" style="color: ${BRAND.green}; text-decoration: none; font-weight: 600;">Remi</a>${orgName ? ` on behalf of ${orgName}` : ''}.
    </p>`;
}

function formatLongDate(date: string | Date): string {
  return new Date(date).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

function formatDeliveryAddress(order: {
  deliveryAddress1: string | null;
  deliveryAddress2?: string | null;
  deliveryTown: string | null;
  deliveryPostcode: string | null;
}): string {
  return [order.deliveryAddress1, order.deliveryAddress2, order.deliveryTown, order.deliveryPostcode]
    .filter(Boolean)
    .join(', ');
}

/**
 * Who recorded the payment. The exhibitor, at online checkout (card, or a £0
 * order); or the secretary, adding a postal / cash / bank-transfer entry by
 * hand (Mandy, 15 Oct 2026).
 */
export type OrderPaidSource =
  | { recordedBy: 'exhibitor' }
  | { recordedBy: 'secretary'; paymentMethod: ManualPaymentMethod };

/**
 * One extra on an email: its name on the left, its price on the right. ONE
 * renderer for every email that lists extras. A table, never flex: some mail
 * apps drop flex, and the line then reads "Kennel Group£10.00" (Mandy, 22 Dec
 * 2026).
 */
function extraPriceRow(
  item: { name: string; quantity: number; unitPrice: number },
  size: 'normal' | 'large' = 'normal',
): string {
  const cell = size === 'large' ? 'padding: 6px 0; font-size: 15px;' : 'padding: 4px 0; font-size: 14px;';
  return `
        <table role="presentation" style="width: 100%; border-collapse: collapse;">
          <tr>
            <td style="${cell} color: ${BRAND.ink}; text-align: left; vertical-align: top;">${escapeHtml(item.name)}${item.quantity > 1 ? ` x${item.quantity}` : ''}</td>
            <td style="${cell} padding-left: 12px; font-weight: 600; text-align: right; vertical-align: top; white-space: nowrap;">${formatFee(item.unitPrice * item.quantity)}</td>
          </tr>
        </table>`;
}

/**
 * The details of each Kennel Group under its line on a receipt -
 * ONE renderer for every email that lists extras. Names are typed by the
 * exhibitor, so always escaped.
 */
type EmailGroup = Pick<GroupBookingRecord, 'coat' | 'kennelName' | 'dogs'>;
function groupDetailsHtml(groups: readonly EmailGroup[] | null | undefined): string {
  if (!groups || groups.length === 0) return '';
  return groups
    .map(
      (g) => `
        <div style="padding: 0 0 6px 12px; font-size: 13px; line-height: 1.4; color: ${BRAND.ink2};">
          <span style="color: ${BRAND.ink}; font-weight: 600;">${escapeHtml(groupBookingTitle(g))}</span>${
            g.dogs.length > 0 ? `<br>${g.dogs.map((d) => escapeHtml(d.name)).join(', ')}` : ''
          }
        </div>`,
    )
    .join('');
}

/**
 * An order has just been paid — by card (the Stripe webhook), for a £0 order
 * by checkout itself, or by hand by the secretary. The ONE place that decides
 * who is told: the exhibitor gets their receipt, and the show secretary gets a
 * notice unless she recorded it herself. Live bugs to 15 Oct 2026: only the
 * webhook sent these, so a free order (mostly junior handlers) and every entry
 * a secretary added were never confirmed to anyone. Never rejects — a failed
 * email must not fail the payment, the checkout or the secretary's save.
 * Guarded by src/__tests__/guards/money-emails-catalogue-one-owner.test.ts.
 */
export async function sendOrderPaidEmails(
  orderId: string,
  source: OrderPaidSource = { recordedBy: 'exhibitor' },
): Promise<void> {
  const sends = [
    sendEntryConfirmationEmail(orderId, source).catch((err) =>
      console.error(`[email] Receipt failed for order ${orderId}:`, err)
    ),
  ];
  if (source.recordedBy === 'exhibitor') {
    sends.push(
      sendSecretaryNotificationEmail(orderId).catch((err) =>
        console.error(`[email] Secretary notification failed for order ${orderId}:`, err)
      ),
    );
  }
  await Promise.all(sends);
}

/**
 * Send a confirmation email after a successful payment.
 * Fetches full order data including show, entries, dogs, and classes.
 */
export async function sendEntryConfirmationEmail(
  orderId: string,
  source: OrderPaidSource = { recordedBy: 'exhibitor' },
) {
  const order = await db.query.orders.findFirst({
    where: eq(orders.id, orderId),
    with: {
      exhibitor: true,
      show: {
        with: {
          organisation: true,
          venue: true,
        },
      },
      entries: {
        with: {
          dog: {
            with: {
              breed: true,
            },
          },
          entryClasses: {
            with: {
              showClass: {
                with: {
                  classDefinition: true,
                },
              },
            },
          },
          juniorHandlerDetails: true,
        },
      },
      orderSundryItems: {
        with: { sundryItem: true, groupBookings: true },
      },
    },
  });

  if (!order || !order.exhibitor?.email) {
    console.error(`[email] Cannot send confirmation: order ${orderId} not found or no email`);
    return;
  }

  const show = order.show;
  const exhibitor = order.exhibitor;
  const entryRows = order.entries ?? [];

  // An order with no dog or junior handler is extras only (Mandy, 15 Oct
  // 2026) — its own receipt, not "Entry Confirmed" over an empty table.
  if (isExtrasOnlyOrder({
    liveEntryCount: entryRows.filter((e) => e.deletedAt === null).length,
    sundryLineCount: order.orderSundryItems.length,
  })) {
    return sendExtrasOnlyReceiptEmail({ ...order, exhibitor }, source);
  }

  // Pre-compute class labels so JH classes render as JHA/JHB rather than
  // a blank numeric prefix (RKC licences don't count JH in the numbered
  // sequence, so classNumber is null — the label map lives outside the
  // per-row data).
  const allShowClasses = await db.query.showClasses.findMany({
    where: eq(showClasses.showId, show.id),
    with: { classDefinition: true },
  });
  const classLabelMap = buildClassLabelMap(allShowClasses, show.showRuleset);

  // Build entries summary
  const entrySections = entryRows.map((entry) => {
    const isJH = entry.entryType === 'junior_handler';
    const name = isJH
      ? `Junior Handler: ${entry.juniorHandlerDetails?.handlerName ?? 'Unknown'}`
      : entry.dog?.registeredName ?? 'Unknown Dog';
    const breed = entry.dog?.breed?.name ?? '';

    const classLines = (entry.entryClasses ?? [])
      .map((ec) => {
        const cd = ec.showClass?.classDefinition;
        const sex = ec.showClass?.sex;
        const label = ec.showClass?.id ? classLabelMap.get(ec.showClass.id) : undefined;
        const className = cd?.name ?? 'Class';
        const sexLabel = sex === 'dog' ? ' Dog' : sex === 'bitch' ? ' Bitch' : '';
        const prefix = label ? `${label}. ` : '';
        return `<div style="padding: 2px 0; color: ${BRAND.ink};">${prefix}${className}${sexLabel} — ${formatFee(ec.fee)}</div>`;
      })
      .join('');

    return `
        <tr>
          <td style="padding: 16px; border-bottom: 1px solid ${BRAND.line};">
            <strong style="color: ${BRAND.ink};">${name}</strong>
            ${breed ? `<br><span style="color: ${BRAND.ink2}; font-size: 14px;">${breed}</span>` : ''}
            ${entry.isNfc ? `<br><span style="color: ${BRAND.ink2}; font-size: 12px; font-weight: 600;">NOT FOR COMPETITION</span>` : ''}
            <div style="margin-top: 8px; font-size: 14px;">
              ${classLines}
            </div>
          </td>
          <td style="padding: 16px; border-bottom: 1px solid ${BRAND.line}; text-align: right; font-weight: 600; vertical-align: top;">
            ${formatFee(entry.totalFee)}
          </td>
        </tr>`;
  });

  const showDate = show.startDate
    ? new Date(show.startDate).toLocaleDateString('en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : 'TBC';

  const venue = show.venue
    ? `${show.venue.name}${show.venue.postcode ? `, ${show.venue.postcode}` : ''}`
    : 'Venue TBC';

  const orderRef = order.id.slice(0, 8).toUpperCase();
  // "Total Paid" is what the card was charged — the club's total plus the
  // booking fee (lib/fee-calc.ts). It used to print the club's total alone,
  // so every receipt was short by the fee (live bug to 15 Oct 2026).
  const paidPence = orderAmountChargedPence(order);

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">

    <!-- Header -->
    ${emailHeader()}

    <!-- Main card -->
    <div style="background: #ffffff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">

      <!-- Green banner -->
      <div style="background: ${BRAND.deep}; padding: 24px 24px 20px; text-align: center;">
        <div style="display: inline-block; width: 40px; height: 40px; line-height: 40px; border-radius: 50%; background: rgba(243,236,220,0.2); font-size: 20px; color: ${BRAND.cream}; margin-bottom: 8px;">&#10003;</div>
        <h2 style="margin: 0; color: ${BRAND.cream}; font-size: 22px; font-weight: 700;">Entry Confirmed</h2>
        <p style="margin: 8px 0 0; color: rgba(243, 236, 220, 0.78); font-size: 14px;">
          Order ${orderRef} &middot; ${formatFee(paidPence)}
        </p>
        ${source.recordedBy === 'secretary' ? `<p style="margin: 6px 0 0; color: ${BRAND.cream}; font-size: 14px;">Entered for you by the show secretary</p>` : ''}
      </div>

      <!-- Show details -->
      <div style="padding: 20px 24px; border-bottom: 1px solid ${BRAND.line};">
        <h3 style="margin: 0 0 4px; font-size: 18px; color: ${BRAND.ink};">${show.name}</h3>
        <p style="margin: 0; font-size: 14px; color: ${BRAND.ink2};">
          ${showDate}<br>
          ${venue}
        </p>
        ${show.organisation?.name ? `<p style="margin: 4px 0 0; font-size: 13px; color: ${BRAND.ink2};">${show.organisation.name}</p>` : ''}
      </div>

      <!-- Entries -->
      <table style="width: 100%; border-collapse: collapse;">
        <thead>
          <tr>
            <th style="padding: 12px 24px; text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: ${BRAND.ink2}; border-bottom: 1px solid ${BRAND.line};">Entry</th>
            <th style="padding: 12px 24px; text-align: right; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: ${BRAND.ink2}; border-bottom: 1px solid ${BRAND.line};">Fee</th>
          </tr>
        </thead>
        <tbody>
          ${entrySections.join('')}
        </tbody>
      </table>

      ${(order.orderSundryItems ?? []).length > 0 ? `
      <!-- Sundry Items -->
      <div style="padding: 16px 24px; border-top: 1px solid ${BRAND.line};">
        <p style="margin: 0 0 8px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: ${BRAND.ink2};">Add-ons</p>
        ${(order.orderSundryItems ?? []).map((osi) => `${extraPriceRow({ name: osi.sundryItem?.name ?? 'Item', quantity: osi.quantity, unitPrice: osi.unitPrice })}${groupDetailsHtml(osi.groupBookings)}`).join('')}
      </div>` : ''}

      <!-- Total -->
      <div style="padding: 16px 24px; background: ${BRAND.paper};">
        <table style="width: 100%;">
          ${order.lateEntrySurchargeTotalPence > 0 ? `<tr>
            <td style="font-size: 14px; color: ${BRAND.ink2};">${LATE_ENTRY_CHARGE_LABEL}</td>
            <td style="text-align: right; font-size: 14px; color: ${BRAND.ink2};">${formatFee(order.lateEntrySurchargeTotalPence)}</td>
          </tr>` : ''}
          ${order.platformFeePence > 0 ? `<tr>
            <td style="font-size: 14px; color: ${BRAND.ink2};">Booking fee</td>
            <td style="text-align: right; font-size: 14px; color: ${BRAND.ink2};">${formatFee(order.platformFeePence)}</td>
          </tr>` : ''}
          <tr>
            <td style="font-weight: 700; font-size: 16px; color: ${BRAND.ink};">Total Paid</td>
            <td style="text-align: right; font-weight: 700; font-size: 16px; color: ${BRAND.green};">${formatFee(paidPence)}</td>
          </tr>
          ${source.recordedBy === 'secretary' ? `<tr>
            <td colspan="2" style="padding-top: 4px; font-size: 14px; color: ${BRAND.ink2};">${manualPaymentPhrase(source.paymentMethod)}</td>
          </tr>` : ''}
        </table>
      </div>

      <!-- CTA -->
      <div style="padding: 20px 24px; text-align: center; border-top: 1px solid ${BRAND.line};">
        ${btn(`${APP_URL}/entries`, 'View Your Entries')}
        <p style="margin: 12px 0 0; font-size: 12px; color: ${BRAND.ink2};">
          Manage your entries, change handlers, or withdraw from your dashboard.
        </p>
      </div>

      ${(order.orderSundryItems ?? []).some((osi) => osi.sundryItem?.kind && announcesOnlineCatalogue(osi.sundryItem.kind)) ? `
      <!-- Online Catalogue: only for an ONLINE purchase - a printed buyer is not told the online copy is included (Mandy, 15 Oct 2026) -->
      <div style="padding: 16px 24px; text-align: center; border-top: 1px solid ${BRAND.line}; background: #eaf7ee;">
        <p style="margin: 0 0 8px; font-size: 13px; font-weight: 600; color: ${BRAND.green};">Online Catalogue Purchased</p>
        <p style="margin: 0 0 12px; font-size: 13px; color: ${BRAND.ink2};">Your catalogue unlocks on the morning of the show — we&apos;ll email you the link first thing that day.</p>
        ${btn(`${APP_URL}/shows/${show.slug ?? show.id}/catalogue`, 'View Catalogue')}
      </div>` : ''}

      <!-- Share -->
      <div style="padding: 16px 24px; text-align: center; border-top: 1px solid ${BRAND.line}; background: #eaf7ee;">
        <p style="margin: 0 0 10px; font-size: 13px; font-weight: 600; color: ${BRAND.ink};">Tell your breed group!</p>
        <div style="display: inline-block;">
          <!--[if mso]><table><tr><td><![endif]-->
          <a href="https://wa.me/?text=${encodeURIComponent(`I've just entered ${show.name}! 🐕 ${APP_URL}/shows/${show.slug ?? show.id}`)}" target="_blank" rel="noopener noreferrer" style="display: inline-block; padding: 8px 16px; background: #25D366; color: #fff; font-size: 13px; font-weight: 600; text-decoration: none; border-radius: 6px; margin: 0 4px;">WhatsApp</a>
          <!--[if mso]></td><td><![endif]-->
          <a href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(`${APP_URL}/shows/${show.slug ?? show.id}`)}" target="_blank" rel="noopener noreferrer" style="display: inline-block; padding: 8px 16px; background: #1877F2; color: #fff; font-size: 13px; font-weight: 600; text-decoration: none; border-radius: 6px; margin: 0 4px;">Facebook</a>
          <!--[if mso]></td></tr></table><![endif]-->
        </div>
      </div>

      <!-- Exhibitor -->
      <div style="padding: 16px 24px; border-top: 1px solid ${BRAND.line}; font-size: 13px; color: ${BRAND.ink2};">
        <strong style="color: ${BRAND.ink};">Exhibitor:</strong> ${exhibitor.name ?? exhibitor.email}
        ${exhibitor.kcAccountNo ? `<br><strong style="color: ${BRAND.ink};">RKC Account:</strong> ${exhibitor.kcAccountNo}` : ''}
      </div>
    </div>

    <!-- Footer -->
    <div style="text-align: center; padding: 24px 16px; font-size: 12px; color: ${BRAND.ink2};">
      <p style="margin: 0;">
        This confirmation was sent by <a href="${APP_URL}" style="color: ${BRAND.green}; text-decoration: none; font-weight: 600;">Remi</a> on behalf of ${show.organisation?.name ?? 'the show society'}.
      </p>
      <p style="margin: 8px 0 0;">
        If you have questions about this entry, please reply to this email.
      </p>
    </div>
  </div>
</body>
</html>`;

  try {
    const result = await resend.emails.send({
      from: FROM,
      to: exhibitor.email,
      replyTo: replyToClub(show),
      subject: `Entry Confirmed — ${show.name}`,
      html,
    });

    if (result.error) {
      console.error(`[email] Resend rejected confirmation for order ${orderRef} to ${exhibitor.email}:`, result.error);
      return result;
    }
    console.log(`[email] Confirmation sent for order ${orderRef} to ${exhibitor.email}`, result);
    return result;
  } catch (error) {
    console.error(`[email] Failed to send confirmation for order ${orderRef}:`, error);
  }
}

/**
 * Send a receipt after extras (sundry items) are added to an ALREADY-PAID
 * entry (add-extras-to-entry, design doc 2026-09-21). Modelled directly on
 * `sendEntryConfirmationEmail` above (same sender, same reply address) but scoped to just the items purchased in this
 * top-up, not the whole order.
 */
export async function sendExtrasAddedEmail(
  orderId: string,
  entryId: string | undefined,
  items: { sundryItemId: string; quantity: number; unitPrice: number }[],
  /** Booking fee charged on this top-up (0 for free-only extras) — the
   *  receipt must show what the card was actually charged, fee included. */
  platformFeePence: number,
  /** The sundry lines just written - any Kennel Groups bought with
   *  them are listed under their item. */
  orderSundryItemIds: readonly string[] = [],
) {
  const order = await db.query.orders.findFirst({
    where: eq(orders.id, orderId),
    with: {
      exhibitor: true,
      show: { with: { organisation: { columns: publicOrgColumns } } },
    },
  });

  if (!order || !order.exhibitor?.email) {
    console.error(`[email] Cannot send extras receipt: order ${orderId} not found or no email`);
    return;
  }

  const sundryItemIds = items.map((i) => i.sundryItemId);
  const itemRows = sundryItemIds.length
    ? await db.query.sundryItems.findMany({ where: inArray(sundryItems.id, sundryItemIds) })
    : [];
  const nameById = new Map(itemRows.map((r) => [r.id, r.name]));
  const groups = await listGroupBookingsForOrder(db, orderId, orderSundryItemIds);

  const subtotalPence = items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
  const grossPence = amountChargedPence(subtotalPence, platformFeePence);
  const orderRef = order.id.slice(0, 8).toUpperCase();

  const itemLines = items
    .map((i) => `${extraPriceRow({ name: nameById.get(i.sundryItemId) ?? 'Extra', quantity: i.quantity, unitPrice: i.unitPrice })}${groupDetailsHtml(groups.filter((g) => g.sundryItemId === i.sundryItemId))}`)
    .join('');

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">
    ${emailHeader()}
    <div style="background: #ffffff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="background: ${BRAND.deep}; padding: 24px 24px 20px; text-align: center;">
        <div style="display: inline-block; width: 40px; height: 40px; line-height: 40px; border-radius: 50%; background: rgba(243,236,220,0.2); font-size: 20px; color: ${BRAND.cream}; margin-bottom: 8px;">&#10003;</div>
        <h2 style="margin: 0; color: ${BRAND.cream}; font-size: 22px; font-weight: 700;">Extras Added</h2>
        <p style="margin: 8px 0 0; color: rgba(243, 236, 220, 0.78); font-size: 14px;">
          Order ${orderRef} &middot; ${formatFee(grossPence)}
        </p>
      </div>
      <div style="padding: 20px 24px; border-bottom: 1px solid ${BRAND.line};">
        <h3 style="margin: 0 0 4px; font-size: 18px; color: ${BRAND.ink};">${order.show.name}</h3>
        ${order.show.organisation?.name ? `<p style="margin: 4px 0 0; font-size: 13px; color: ${BRAND.ink2};">${order.show.organisation.name}</p>` : ''}
      </div>
      <div style="padding: 16px 24px;">
        <p style="margin: 0 0 8px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: ${BRAND.ink2};">Added to your entry</p>
        ${itemLines}
      </div>
      <div style="padding: 16px 24px; background: ${BRAND.paper};">
        <table style="width: 100%;">
          ${platformFeePence > 0 ? `<tr>
            <td style="font-size: 14px; color: ${BRAND.ink2};">Booking fee</td>
            <td style="text-align: right; font-size: 14px; color: ${BRAND.ink2};">${formatFee(platformFeePence)}</td>
          </tr>` : ''}
          <tr>
            <td style="font-weight: 700; font-size: 16px; color: ${BRAND.ink};">Total Paid</td>
            <td style="text-align: right; font-weight: 700; font-size: 16px; color: ${BRAND.green};">${formatFee(grossPence)}</td>
          </tr>
        </table>
      </div>
      <div style="padding: 20px 24px; text-align: center; border-top: 1px solid ${BRAND.line};">
        ${btn(`${APP_URL}/entries${entryId ? `/${entryId}` : ''}`, 'View Your Entry')}
      </div>
    </div>
    ${emailFooter(order.show.organisation?.name)}
  </div>
</body>
</html>`;

  try {
    const result = await resend.emails.send({
      from: FROM,
      to: order.exhibitor.email,
      replyTo: replyToClub(order.show),
      subject: `Extras Added — ${order.show.name}`,
      html,
    });

    if (result.error) {
      console.error(`[email] Resend rejected extras receipt for order ${orderRef} to ${order.exhibitor.email}:`, result.error);
      return result;
    }
    console.log(`[email] Extras receipt sent for order ${orderRef} to ${order.exhibitor.email}`, result);
    return result;
  } catch (error) {
    console.error(`[email] Failed to send extras receipt for order ${orderRef}:`, error);
  }
}

/**
 * Send a notification to the show secretary when a new entry is confirmed.
 */
export async function sendSecretaryNotificationEmail(orderId: string) {
  const order = await db.query.orders.findFirst({
    where: eq(orders.id, orderId),
    with: {
      exhibitor: true,
      show: {
        with: {
          organisation: true,
        },
      },
      entries: {
        with: {
          dog: {
            with: { breed: true },
          },
          entryClasses: {
            with: {
              showClass: {
                with: { classDefinition: true },
              },
            },
          },
          juniorHandlerDetails: true,
        },
      },
      orderSundryItems: {
        with: { sundryItem: true, groupBookings: true },
      },
    },
  });

  if (!order) {
    console.error(`[email] Cannot send secretary notification: order ${orderId} not found`);
    return;
  }

  const show = order.show;
  const org = show.organisation;

  // Find secretary email: the show's named secretary first (the person actually
  // running THIS show — clubs often appoint a different secretary per show),
  // then the org contact email, then first active secretary member.
  let secretaryEmail = clubAddress(show);
  if (!secretaryEmail && org) {
    const secretaryMembership = await db.query.memberships.findFirst({
      where: and(
        eq(memberships.organisationId, org.id),
        eq(memberships.status, 'active')
      ),
      with: { user: true },
    });
    secretaryEmail = secretaryMembership?.user?.email ?? null;
  }

  if (!secretaryEmail) {
    console.error(`[email] No secretary email found for show ${show.name}`);
    return;
  }

  const exhibitor = order.exhibitor;
  const entryRows = order.entries ?? [];

  // No dog or junior handler = extras only (Mandy, 15 Oct 2026) — its own notice.
  if (isExtrasOnlyOrder({
    liveEntryCount: entryRows.filter((e) => e.deletedAt === null).length,
    sundryLineCount: order.orderSundryItems.length,
  })) {
    return sendExtrasOnlySecretaryEmail({ order, to: secretaryEmail });
  }

  const entrySummary = entryRows.map((entry) => {
    const isJH = entry.entryType === 'junior_handler';
    const name = isJH
      ? `Junior Handler: ${entry.juniorHandlerDetails?.handlerName ?? 'Unknown'}`
      : entry.dog?.registeredName ?? 'Unknown Dog';
    const breed = entry.dog?.breed?.name ?? '';
    const classes = (entry.entryClasses ?? [])
      .map((ec) => ec.showClass?.classDefinition?.name ?? 'Class')
      .join(', ');

    return `
      <tr>
        <td style="padding: 8px 16px; border-bottom: 1px solid ${BRAND.line}; font-size: 14px;">
          <strong>${name}</strong>${breed ? ` (${breed})` : ''}
          ${entry.isNfc ? ` <span style="color: ${BRAND.ink2}; font-weight: 600;">NFC</span>` : ''}
        </td>
        <td style="padding: 8px 16px; border-bottom: 1px solid ${BRAND.line}; font-size: 14px;">${classes}</td>
        <td style="padding: 8px 16px; border-bottom: 1px solid ${BRAND.line}; font-size: 14px; text-align: right;">${formatFee(entry.totalFee)}</td>
      </tr>`;
  }).join('');

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">
    ${emailHeader(24)}
    <div style="background: #fff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="background: ${BRAND.deep}; padding: 16px 24px; text-align: center;">
        <h2 style="margin: 0; color: ${BRAND.cream}; font-size: 18px; font-weight: 700;">New Entry Received</h2>
      </div>
      <div style="padding: 20px 24px;">
        <p style="margin: 0 0 4px; font-size: 16px; font-weight: 600;">${show.name}</p>
        <p style="margin: 0 0 16px; font-size: 14px; color: ${BRAND.ink2};">
          Exhibitor: <strong>${exhibitor?.name ?? exhibitor?.email ?? 'Unknown'}</strong>
          ${exhibitor?.kcAccountNo ? ` · RKC: ${exhibitor.kcAccountNo}` : ''}
        </p>
        <table style="width: 100%; border-collapse: collapse;">
          <thead>
            <tr>
              <th style="padding: 8px 16px; text-align: left; font-size: 11px; text-transform: uppercase; color: ${BRAND.ink2}; border-bottom: 2px solid ${BRAND.line};">Dog/Handler</th>
              <th style="padding: 8px 16px; text-align: left; font-size: 11px; text-transform: uppercase; color: ${BRAND.ink2}; border-bottom: 2px solid ${BRAND.line};">Classes</th>
              <th style="padding: 8px 16px; text-align: right; font-size: 11px; text-transform: uppercase; color: ${BRAND.ink2}; border-bottom: 2px solid ${BRAND.line};">Fee</th>
            </tr>
          </thead>
          <tbody>${entrySummary}</tbody>
        </table>
        ${(order.orderSundryItems ?? []).length > 0 ? `
        <div style="margin-top: 12px; padding: 8px 16px;">
          <p style="margin: 0 0 4px; font-size: 11px; text-transform: uppercase; color: ${BRAND.ink2};">Add-ons</p>
          ${(order.orderSundryItems ?? []).map((osi) =>
            `<p style="margin: 2px 0; font-size: 13px; color: ${BRAND.ink};">${escapeHtml(osi.sundryItem?.name ?? 'Item')}${osi.quantity > 1 ? ` x${osi.quantity}` : ''} — ${formatFee(osi.unitPrice * osi.quantity)}</p>${groupDetailsHtml(osi.groupBookings)}`
          ).join('')}
        </div>` : ''}
        ${order.lateEntrySurchargeTotalPence > 0 ? `
        <div style="margin-top: 12px; padding: 8px 16px;">
          <p style="margin: 2px 0; font-size: 13px; color: ${BRAND.ink};">${LATE_ENTRY_CHARGE_LABEL} (entered online after your late-entry date) — ${formatFee(order.lateEntrySurchargeTotalPence)}</p>
        </div>` : ''}
        <div style="margin-top: 16px; padding: 12px 16px; background: #eaf7ee; border-radius: 8px;">
          <p style="margin: 0; font-size: 14px; font-weight: 600;">Total: ${formatFee(order.totalAmount)}</p>
        </div>
        <div style="margin-top: 20px; text-align: center;">
          ${btn(`${APP_URL}/secretary/shows/${show.slug ?? show.id}/entries`, 'View All Entries')}
        </div>
      </div>
    </div>
    ${emailFooter(org?.name ?? 'your organisation')}
  </div>
</body>
</html>`;

  try {
    const result = await resend.emails.send({
      from: FROM,
      to: secretaryEmail,
      replyTo: replyToPerson(exhibitor?.email),
      subject: `New Entry — ${exhibitor?.name ?? 'Exhibitor'} → ${show.name}`,
      html,
    });
    if (result.error) {
      console.error(`[email] Resend rejected secretary notification to ${secretaryEmail}:`, result.error);
      return result;
    }
    console.log(`[email] Secretary notification sent to ${secretaryEmail}`, result);
    return result;
  } catch (error) {
    console.error(`[email] Failed to send secretary notification:`, error);
  }
}

// ── Extras-only orders (no dog) ──────────────────────────────────────────────
// Mandy, 15 Oct 2026: a signed-in user can buy a catalogue, parking pass or
// other extras without entering a dog, so an order can have ZERO entries. The
// two functions below are the receipt for that order — called from
// sendEntryConfirmationEmail / sendSecretaryNotificationEmail when
// isExtrasOnlyOrder says so, so there is still one place that decides who
// gets told.

type ExtrasOnlyOrder = {
  id: string;
  /** The club's money (the extras). */
  totalAmount: number;
  /** Remi's booking fee, charged on top of totalAmount. */
  platformFeePence: number;
  exhibitor: { name: string | null; email: string } | null;
  show: {
    id: string;
    slug: string | null;
    name: string;
    startDate: string | Date | null;
    secretaryEmail: string | null;
    organisation: { name: string | null; contactEmail: string | null } | null;
    venue?: { name: string; postcode: string | null } | null;
  };
  orderSundryItems: {
    quantity: number;
    unitPrice: number;
    sundryItem: { name: string; kind: SundryKind } | null;
    groupBookings?: EmailGroup[];
  }[];
};

function extrasItemLines(order: ExtrasOnlyOrder): string {
  return order.orderSundryItems
    .map(
      (osi) => `${extraPriceRow({ name: osi.sundryItem?.name ?? 'Item', quantity: osi.quantity, unitPrice: osi.unitPrice }, 'large')}${groupDetailsHtml(osi.groupBookings)}`,
    )
    .join('');
}

async function sendExtrasOnlyReceiptEmail(order: ExtrasOnlyOrder, source: OrderPaidSource) {
  const exhibitor = order.exhibitor;
  if (!exhibitor?.email) return;
  const show = order.show;
  const orderRef = order.id.slice(0, 8).toUpperCase();
  const firstName = exhibitor.name ? exhibitor.name.split(' ')[0] : null;

  const showDate = show.startDate
    ? new Date(show.startDate).toLocaleDateString('en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : 'TBC';
  const venue = show.venue
    ? `${show.venue.name}${show.venue.postcode ? `, ${show.venue.postcode}` : ''}`
    : '';

  // The same answer the confirmation screen gives (lib/sundry-kind.ts).
  // A printed catalogue is collected on the day; nothing here says the
  // online copy comes with it (Mandy, 15 Oct 2026).
  const boughtKinds = order.orderSundryItems.map((osi) => osi.sundryItem?.kind);
  const catalogueNote = catalogueNoteFor(boughtKinds);
  const hasParking = includesParkingPass(boughtKinds);

  // What the card was charged (lib/fee-calc.ts) — the confirmation screen's
  // "£X paid", never the club's share alone.
  const paidPence = orderAmountChargedPence(order);

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">
    ${emailHeader()}
    <div style="background: #ffffff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="background: ${BRAND.deep}; padding: 24px 24px 20px; text-align: center;">
        <div style="display: inline-block; width: 40px; height: 40px; line-height: 40px; border-radius: 50%; background: rgba(243,236,220,0.2); font-size: 20px; color: ${BRAND.cream}; margin-bottom: 8px;">&#10003;</div>
        <h2 style="margin: 0; color: ${BRAND.cream}; font-size: 22px; font-weight: 700;">Thank you for your order${firstName ? `, ${escapeHtml(firstName)}` : ''}</h2>
        <p style="margin: 8px 0 0; color: rgba(243, 236, 220, 0.78); font-size: 14px;">
          Order ${orderRef} &middot; ${formatFee(paidPence)}
        </p>
        ${source.recordedBy === 'secretary' ? `<p style="margin: 6px 0 0; color: ${BRAND.cream}; font-size: 14px;">Added for you by the show secretary</p>` : ''}
      </div>
      <div style="padding: 20px 24px; border-bottom: 1px solid ${BRAND.line};">
        <h3 style="margin: 0 0 4px; font-size: 18px; color: ${BRAND.ink};">${escapeHtml(show.name)}</h3>
        <p style="margin: 0; font-size: 14px; color: ${BRAND.ink2};">
          ${showDate}${venue ? `<br>${escapeHtml(venue)}` : ''}
        </p>
        ${show.organisation?.name ? `<p style="margin: 4px 0 0; font-size: 13px; color: ${BRAND.ink2};">${escapeHtml(show.organisation.name)}</p>` : ''}
      </div>
      <div style="padding: 16px 24px;">
        <p style="margin: 0 0 8px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: ${BRAND.ink2};">What you bought</p>
        ${extrasItemLines(order)}
      </div>
      <div style="padding: 16px 24px; background: ${BRAND.paper};">
        <table style="width: 100%;">
          ${order.platformFeePence > 0 ? `<tr>
            <td style="font-size: 14px; color: ${BRAND.ink2};">Booking fee</td>
            <td style="text-align: right; font-size: 14px; color: ${BRAND.ink2};">${formatFee(order.platformFeePence)}</td>
          </tr>` : ''}
          <tr>
            <td style="font-weight: 700; font-size: 16px; color: ${BRAND.ink};">Total Paid</td>
            <td style="text-align: right; font-weight: 700; font-size: 16px; color: ${BRAND.green};">${formatFee(paidPence)}</td>
          </tr>
          ${source.recordedBy === 'secretary' && paidPence > 0 ? `<tr>
            <td colspan="2" style="padding-top: 4px; font-size: 14px; color: ${BRAND.ink2};">${manualPaymentPhrase(source.paymentMethod)}</td>
          </tr>` : ''}
        </table>
      </div>
      ${catalogueNote === 'online' ? `
      <div style="padding: 16px 24px; text-align: center; border-top: 1px solid ${BRAND.line}; background: #eaf7ee;">
        <p style="margin: 0 0 8px; font-size: 13px; font-weight: 600; color: ${BRAND.green};">Online Catalogue Purchased</p>
        <p style="margin: 0; font-size: 13px; color: ${BRAND.ink2};">The online catalogue unlocks on the morning of the show &mdash; we&apos;ll email you the link first thing that day. You can also find it under My entries and orders.</p>
      </div>` : ''}
      ${catalogueNote === 'printed' ? `
      <div style="padding: 16px 24px; text-align: center; border-top: 1px solid ${BRAND.line}; background: #eaf7ee;">
        <p style="margin: 0 0 8px; font-size: 13px; font-weight: 600; color: ${BRAND.green};">Your printed catalogue</p>
        <p style="margin: 0; font-size: 13px; color: ${BRAND.ink2};">Collect your printed catalogue from the secretary&apos;s table on the day.</p>
      </div>` : ''}
      ${hasParking ? `
      <div style="padding: 16px 24px; text-align: center; border-top: 1px solid ${BRAND.line}; background: #eaf7ee;">
        <p style="margin: 0 0 8px; font-size: 13px; font-weight: 600; color: ${BRAND.green};">Your parking pass</p>
        <p style="margin: 0; font-size: 13px; color: ${BRAND.ink2};">We&apos;ll email your parking pass about a week before the show. You can also download it from My entries and orders.</p>
      </div>` : ''}
      <div style="padding: 20px 24px; text-align: center; border-top: 1px solid ${BRAND.line};">
        <p style="margin: 0 0 14px; font-size: 13px; color: ${BRAND.ink2};">${escapeHtml(seeOrderInEmailCopy(exhibitor.email))}</p>
        ${btn(`${APP_URL}/entries`, 'View my order')}
      </div>
    </div>
    <div style="text-align: center; padding: 24px 16px; font-size: 12px; color: ${BRAND.ink2};">
      <p style="margin: 0;">
        This receipt was sent by <a href="${APP_URL}" style="color: ${BRAND.green}; text-decoration: none; font-weight: 600;">Remi</a> on behalf of ${escapeHtml(show.organisation?.name ?? 'the show society')}.
      </p>
      <p style="margin: 8px 0 0;">If you have questions about this order, please reply to this email.</p>
    </div>
  </div>
</body>
</html>`;

  try {
    const result = await resend.emails.send({
      from: FROM,
      to: exhibitor.email,
      replyTo: replyToClub(show),
      subject: `Your order for ${show.name}`,
      html,
    });
    if (result.error) {
      console.error(`[email] Resend rejected extras-only receipt for order ${orderRef} to ${exhibitor.email}:`, result.error);
      return result;
    }
    console.log(`[email] Extras-only receipt sent for order ${orderRef} to ${exhibitor.email}`, result);
    return result;
  } catch (error) {
    console.error(`[email] Failed to send extras-only receipt for order ${orderRef}:`, error);
  }
}

async function sendExtrasOnlySecretaryEmail({
  order,
  to,
}: {
  order: ExtrasOnlyOrder;
  to: string;
}) {
  const show = order.show;
  const exhibitor = order.exhibitor;
  const buyer = exhibitor?.name ?? exhibitor?.email ?? 'Someone';

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">
    ${emailHeader(24)}
    <div style="background: #fff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="background: ${BRAND.deep}; padding: 16px 24px; text-align: center;">
        <h2 style="margin: 0; color: ${BRAND.cream}; font-size: 18px; font-weight: 700;">New order (extras, no dog)</h2>
      </div>
      <div style="padding: 20px 24px;">
        <p style="margin: 0 0 4px; font-size: 16px; font-weight: 600;">${escapeHtml(show.name)}</p>
        <p style="margin: 0 0 16px; font-size: 14px; color: ${BRAND.ink2};">
          Bought by: <strong>${escapeHtml(buyer)}</strong>${exhibitor?.email && exhibitor.name ? ` (${escapeHtml(exhibitor.email)})` : ''}<br>
          No dog or junior handler has been entered with this order.
        </p>
        <p style="margin: 0 0 4px; font-size: 11px; text-transform: uppercase; color: ${BRAND.ink2};">Items</p>
        ${extrasItemLines(order)}
        <div style="margin-top: 16px; padding: 12px 16px; background: #eaf7ee; border-radius: 8px;">
          <p style="margin: 0; font-size: 14px; font-weight: 600;">Total: ${formatFee(order.totalAmount)}</p>
        </div>
        <div style="margin-top: 20px; text-align: center;">
          ${btn(`${APP_URL}/secretary/shows/${show.slug ?? show.id}/financial`, 'View payments')}
        </div>
      </div>
    </div>
    ${emailFooter(show.organisation?.name ?? 'your organisation')}
  </div>
</body>
</html>`;

  try {
    const result = await resend.emails.send({
      from: FROM,
      to,
      replyTo: replyToPerson(exhibitor?.email),
      subject: `New order (extras, no dog) — ${buyer} → ${show.name}`,
      html,
    });
    if (result.error) {
      console.error(`[email] Resend rejected extras-only secretary notice to ${to}:`, result.error);
    }
    return result;
  } catch (error) {
    console.error(`[email] Failed to send extras-only secretary notice:`, error);
  }
}

/**
 * Send a confirmation email to the secretary when a print order is submitted to Tradeprint.
 */
export async function sendPrintOrderConfirmationEmail(printOrderId: string) {
  const order = await db.query.printOrders.findFirst({
    where: eq(printOrders.id, printOrderId),
    with: {
      items: true,
      orderedBy: true,
      show: { with: { organisation: true } },
    },
  });

  if (!order || !order.orderedBy?.email) {
    console.error(`[email] Cannot send print order confirmation: order ${printOrderId} not found or no email`);
    return;
  }

  const orderRef = formatOrderRef(order.id);
  const show = order.show;
  const deliveryAddr = formatDeliveryAddress(order);

  const itemRows = order.items.map((item) => `
    <tr>
      <td style="padding: 8px 16px; border-bottom: 1px solid ${BRAND.line}; font-size: 14px;">
        ${item.documentLabel}
      </td>
      <td style="padding: 8px 16px; border-bottom: 1px solid ${BRAND.line}; font-size: 14px; text-align: center;">
        ${item.quantity}
      </td>
      <td style="padding: 8px 16px; border-bottom: 1px solid ${BRAND.line}; font-size: 14px; text-align: right;">
        ${formatFee(item.lineTotal)}
      </td>
    </tr>`).join('');

  const estDelivery = order.estimatedDeliveryDate
    ? formatLongDate(order.estimatedDeliveryDate)
    : null;

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">
    ${emailHeader()}
    <div style="background: #ffffff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="background: ${BRAND.deep}; padding: 24px 24px 20px; text-align: center;">
        <div style="display: inline-block; width: 40px; height: 40px; line-height: 40px; border-radius: 50%; background: rgba(243,236,220,0.2); font-size: 20px; color: ${BRAND.cream}; margin-bottom: 8px;">&#9998;</div>
        <h2 style="margin: 0; color: ${BRAND.cream}; font-size: 22px; font-weight: 700;">Print Order Confirmed</h2>
        <p style="margin: 8px 0 0; color: rgba(243, 236, 220, 0.78); font-size: 14px;">
          Order ${orderRef} &middot; ${formatFee(order.totalAmount)}
        </p>
      </div>

      <div style="padding: 20px 24px; border-bottom: 1px solid ${BRAND.line};">
        <h3 style="margin: 0 0 4px; font-size: 18px; color: ${BRAND.ink};">${show.name}</h3>
        <p style="margin: 0; font-size: 14px; color: ${BRAND.ink2};">
          Your print order has been received. We&apos;re preparing your documents and will be in touch shortly.
        </p>
      </div>

      <table style="width: 100%; border-collapse: collapse;">
        <thead>
          <tr>
            <th style="padding: 8px 16px; text-align: left; font-size: 11px; text-transform: uppercase; color: ${BRAND.ink2}; border-bottom: 2px solid ${BRAND.line};">Item</th>
            <th style="padding: 8px 16px; text-align: center; font-size: 11px; text-transform: uppercase; color: ${BRAND.ink2}; border-bottom: 2px solid ${BRAND.line};">Qty</th>
            <th style="padding: 8px 16px; text-align: right; font-size: 11px; text-transform: uppercase; color: ${BRAND.ink2}; border-bottom: 2px solid ${BRAND.line};">Price</th>
          </tr>
        </thead>
        <tbody>${itemRows}</tbody>
      </table>

      <div style="padding: 16px 24px; background: ${BRAND.paper};">
        <table style="width: 100%;">
          <tr>
            <td style="font-weight: 700; font-size: 16px; color: ${BRAND.ink};">Total</td>
            <td style="text-align: right; font-weight: 700; font-size: 16px; color: ${BRAND.green};">${formatFee(order.totalAmount)}</td>
          </tr>
        </table>
      </div>

      <div style="padding: 16px 24px; border-top: 1px solid ${BRAND.line};">
        <p style="margin: 0 0 4px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: ${BRAND.ink2};">Delivery</p>
        <p style="margin: 0; font-size: 14px; color: ${BRAND.ink};">
          ${order.deliveryName ? `<strong>${order.deliveryName}</strong><br>` : ''}
          ${deliveryAddr}
        </p>
        ${estDelivery ? `<p style="margin: 8px 0 0; font-size: 14px; color: ${BRAND.green}; font-weight: 600;">Estimated delivery: ${estDelivery}</p>` : ''}
      </div>

      <div style="padding: 20px 24px; text-align: center; border-top: 1px solid ${BRAND.line};">
        ${btn(`${APP_URL}/secretary/shows/${show.slug ?? show.id}/print-shop/${order.id}`, 'Track Your Order')}
        <p style="margin: 12px 0 0; font-size: 12px; color: ${BRAND.ink2};">
          We'll email you again when your order is dispatched with tracking details.
        </p>
      </div>
    </div>
    ${emailFooter(show.organisation?.name ?? 'your organisation')}
  </div>
</body>
</html>`;

  try {
    const result = await resend.emails.send({
      from: FROM,
      to: order.orderedBy.email,
      replyTo: REPLY_TO_REMI,
      subject: `Print Order Confirmed — ${show.name} (${orderRef})`,
      html,
    });
    if (result.error) {
      console.error(`[email] Resend rejected print order confirmation for ${orderRef}:`, result.error);
      return result;
    }
    console.log(`[email] Print order confirmation sent for ${orderRef} to ${order.orderedBy.email}`, result);
    return result;
  } catch (error) {
    console.error(`[email] Failed to send print order confirmation for ${orderRef}:`, error);
  }
}

/**
 * Notify Michael that a print order needs manual Mixam submission.
 * Sent instead of auto-submitting when PRINT_AUTO_SUBMIT is not set.
 */
export async function sendPrintOrderAdminNotificationEmail(printOrderId: string) {
  const order = await db.query.printOrders.findFirst({
    where: eq(printOrders.id, printOrderId),
    with: {
      items: true,
      orderedBy: true,
      show: { with: { organisation: true } },
    },
  });

  if (!order) {
    console.error(`[email] Cannot send admin print notification: order ${printOrderId} not found`);
    return;
  }

  const orderRef = formatOrderRef(order.id);
  const show = order.show;
  const deliveryAddr = formatDeliveryAddress(order);
  const adminEmail = adminNotifyEmail();

  const itemRows = order.items.map((item) => `
    <tr>
      <td style="padding: 8px 16px; border-bottom: 1px solid ${BRAND.line}; font-size: 14px;">${item.documentLabel}</td>
      <td style="padding: 8px 16px; border-bottom: 1px solid ${BRAND.line}; font-size: 14px; text-align: center;">${item.quantity}</td>
      <td style="padding: 8px 16px; border-bottom: 1px solid ${BRAND.line}; font-size: 14px; text-align: right;">${formatFee(item.lineTotal)}</td>
      <td style="padding: 8px 16px; border-bottom: 1px solid ${BRAND.line}; font-size: 13px;">
        ${item.pdfPublicUrl ? `<a href="${item.pdfPublicUrl}" style="color: ${BRAND.green};">Download PDF</a>` : 'PDF pending'}
      </td>
    </tr>`).join('');

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">
    ${emailHeader()}
    <div style="background: #ffffff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="background: ${BRAND.honey}; padding: 24px 24px 20px; text-align: center;">
        <h2 style="margin: 0; color: ${BRAND.ink}; font-size: 22px; font-weight: 700;">Print Order — Action Required</h2>
        <p style="margin: 8px 0 0; color: rgba(27, 36, 29, 0.65); font-size: 14px;">
          Order ${orderRef} &middot; ${formatFee(order.totalAmount)}
        </p>
      </div>

      <div style="padding: 20px 24px; border-bottom: 1px solid ${BRAND.line};">
        <h3 style="margin: 0 0 4px; font-size: 18px; color: ${BRAND.ink};">${show.name}</h3>
        <p style="margin: 0; font-size: 14px; color: ${BRAND.ink2};">
          ${order.paymentMethod === PRINT_PAYMENT_METHODS.DEDUCTED_FROM_PAYOUT
            ? 'A print order has been paid by deduction from entry income. Please submit the PDFs below to Mixam manually.'
            : 'A print order has been paid by card. Please submit the PDFs below to Mixam manually.'}
        </p>
      </div>

      <table style="width: 100%; border-collapse: collapse;">
        <thead>
          <tr>
            <th style="padding: 8px 16px; text-align: left; font-size: 11px; text-transform: uppercase; color: ${BRAND.ink2}; border-bottom: 2px solid ${BRAND.line};">Item</th>
            <th style="padding: 8px 16px; text-align: center; font-size: 11px; text-transform: uppercase; color: ${BRAND.ink2}; border-bottom: 2px solid ${BRAND.line};">Qty</th>
            <th style="padding: 8px 16px; text-align: right; font-size: 11px; text-transform: uppercase; color: ${BRAND.ink2}; border-bottom: 2px solid ${BRAND.line};">Price</th>
            <th style="padding: 8px 16px; text-align: left; font-size: 11px; text-transform: uppercase; color: ${BRAND.ink2}; border-bottom: 2px solid ${BRAND.line};">PDF</th>
          </tr>
        </thead>
        <tbody>${itemRows}</tbody>
      </table>

      <div style="padding: 16px 24px; background: ${BRAND.paper};">
        <table style="width: 100%;">
          <tr>
            <td style="font-weight: 700; font-size: 16px; color: ${BRAND.ink};">Total paid</td>
            <td style="text-align: right; font-weight: 700; font-size: 16px; color: ${BRAND.green};">${formatFee(order.totalAmount)}</td>
          </tr>
        </table>
      </div>

      <div style="padding: 16px 24px; border-top: 1px solid ${BRAND.line};">
        <p style="margin: 0 0 4px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: ${BRAND.ink2};">Deliver to</p>
        <p style="margin: 0; font-size: 14px; color: ${BRAND.ink};">
          ${order.deliveryName ? `<strong>${order.deliveryName}</strong><br>` : ''}
          ${deliveryAddr}
          ${order.deliveryPhone ? `<br>${order.deliveryPhone}` : ''}
        </p>
      </div>

      <div style="padding: 20px 24px; text-align: center; border-top: 1px solid ${BRAND.line};">
        ${btn(`${APP_URL}/secretary/shows/${show.slug ?? show.id}/print-shop/${order.id}`, 'View Order')}
      </div>
    </div>
  </div>
</body>
</html>`;

  try {
    const result = await resend.emails.send({
      from: FROM,
      to: adminEmail,
      replyTo: REPLY_TO_REMI,
      subject: `Print Order Action Required — ${show.name} (${orderRef})${order.paymentMethod === PRINT_PAYMENT_METHODS.DEDUCTED_FROM_PAYOUT ? ' [Deducted from payout]' : ''}`,
      html,
    });
    if (result.error) {
      console.error(`[email] Resend rejected admin print notification for ${orderRef}:`, result.error);
      return result;
    }
    console.log(`[email] Admin print notification sent for ${orderRef}`, result);
    return result;
  } catch (error) {
    console.error(`[email] Failed to send admin print notification for ${orderRef}:`, error);
  }
}

/**
 * Send a dispatch notification when a print order ships, including tracking details.
 */
export async function sendPrintOrderDispatchEmail(printOrderId: string) {
  const order = await db.query.printOrders.findFirst({
    where: eq(printOrders.id, printOrderId),
    with: {
      items: true,
      orderedBy: true,
      show: { with: { organisation: true } },
    },
  });

  if (!order || !order.orderedBy?.email) {
    console.error(`[email] Cannot send dispatch notification: order ${printOrderId} not found or no email`);
    return;
  }

  const orderRef = formatOrderRef(order.id);
  const show = order.show;

  const itemList = order.items
    .map((item) => `<li style="padding: 4px 0; font-size: 14px; color: ${BRAND.ink};">${item.documentLabel} &times; ${item.quantity}</li>`)
    .join('');

  const trackingSection = order.trackingUrl
    ? `<div style="padding: 16px 24px; text-align: center;">
        ${btn(order.trackingUrl, 'Track Delivery')}
        ${order.trackingNumber ? `<p style="margin: 8px 0 0; font-size: 13px; color: ${BRAND.ink2};">Tracking: ${order.trackingNumber}</p>` : ''}
       </div>`
    : order.trackingNumber
      ? `<div style="padding: 16px 24px;">
          <p style="margin: 0; font-size: 14px; color: ${BRAND.ink};">Tracking number: <strong>${order.trackingNumber}</strong></p>
         </div>`
      : '';

  const estDelivery = order.estimatedDeliveryDate
    ? formatLongDate(order.estimatedDeliveryDate)
    : null;

  const deliveryAddr = formatDeliveryAddress(order);

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">
    ${emailHeader()}
    <div style="background: #ffffff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="background: ${BRAND.deep}; padding: 24px 24px 20px; text-align: center;">
        <div style="display: inline-block; width: 40px; height: 40px; line-height: 40px; border-radius: 50%; background: rgba(243,236,220,0.2); font-size: 20px; color: ${BRAND.cream}; margin-bottom: 8px;">&#128230;</div>
        <h2 style="margin: 0; color: ${BRAND.cream}; font-size: 22px; font-weight: 700;">Your Print Order Has Shipped!</h2>
        <p style="margin: 8px 0 0; color: rgba(243, 236, 220, 0.78); font-size: 14px;">Order ${orderRef}</p>
      </div>

      <div style="padding: 20px 24px; border-bottom: 1px solid ${BRAND.line};">
        <h3 style="margin: 0 0 4px; font-size: 18px; color: ${BRAND.ink};">${show.name}</h3>
        <p style="margin: 0; font-size: 14px; color: ${BRAND.ink2};">
          Great news — your printing is on its way!
          ${estDelivery ? ` Expected delivery: <strong>${estDelivery}</strong>.` : ''}
        </p>
      </div>

      <div style="padding: 16px 24px; border-bottom: 1px solid ${BRAND.line};">
        <p style="margin: 0 0 8px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: ${BRAND.ink2};">What's in the box</p>
        <ul style="margin: 0; padding-left: 20px;">${itemList}</ul>
      </div>

      ${trackingSection}

      <div style="padding: 16px 24px; border-bottom: 1px solid ${BRAND.line};">
        <p style="margin: 0 0 4px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: ${BRAND.ink2};">Delivering to</p>
        <p style="margin: 0; font-size: 14px; color: ${BRAND.ink};">
          ${order.deliveryName ? `<strong>${order.deliveryName}</strong><br>` : ''}
          ${deliveryAddr}
        </p>
      </div>

      <div style="padding: 20px 24px; text-align: center; border-top: 1px solid ${BRAND.line};">
        ${btn(`${APP_URL}/secretary/shows/${show.slug ?? show.id}/print-shop/${order.id}`, 'View Order Details')}
      </div>
    </div>
    ${emailFooter(show.organisation?.name ?? 'your organisation')}
  </div>
</body>
</html>`;

  try {
    const result = await resend.emails.send({
      from: FROM,
      to: order.orderedBy.email,
      replyTo: REPLY_TO_REMI,
      subject: `Your Print Order Has Shipped! — ${show.name} (${orderRef})`,
      html,
    });
    if (result.error) {
      console.error(`[email] Resend rejected dispatch notification for ${orderRef}:`, result.error);
      return result;
    }
    console.log(`[email] Dispatch notification sent for ${orderRef} to ${order.orderedBy.email}`, result);
    return result;
  } catch (error) {
    console.error(`[email] Failed to send dispatch notification for ${orderRef}:`, error);
  }
}

/**
 * Send a results approval request email to a judge.
 */
export async function sendJudgeApprovalRequestEmail(params: {
  judge: { name: string; email: string };
  show: {
    name: string;
    startDate: string;
    slug: string | null;
    id: string;
    secretaryEmail: string | null;
    organisation: { name: string; contactEmail: string | null } | null;
  };
  approvalToken: string;
  // Derived by callers via buildJudgeBreedAndClassification — the ONE
  // builder for what a judge judges. This email used to take breed ids
  // and fall back to "All breeds", which is what a Junior Handling judge
  // (breed-null assignment) got told they were judging (Mandy, North East
  // Regional, 2026-08-03).
  breedLine: string;
  classificationLine: string;
}) {
  const { judge, show, approvalToken, breedLine, classificationLine } = params;
  const orgName = show.organisation?.name ?? 'the Show Society';

  const showDate = new Date(show.startDate).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const approvalUrl = `${APP_URL}/api/results-approval/${approvalToken}`;

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">
    ${emailHeader()}
    <div style="background: #ffffff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="background: ${BRAND.deep}; padding: 24px 24px 20px; text-align: center;">
        <h2 style="margin: 0; color: ${BRAND.cream}; font-size: 22px; font-weight: 700;">Results Approval Required</h2>
        <p style="margin: 8px 0 0; color: rgba(243, 236, 220, 0.78); font-size: 14px;">from ${orgName}</p>
      </div>
      <div style="padding: 24px;">
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">Dear ${judge.name},</p>
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">
          The results from your judging at <strong>${show.name}</strong> on <strong>${showDate}</strong> have been recorded digitally and are ready for your review and approval.
        </p>
        <table style="width: 100%; border-collapse: collapse; margin: 16px 0;">
          <tr><td style="padding: 8px 12px; border-bottom: 1px solid ${BRAND.line}; font-weight: 600; color: ${BRAND.ink}; width: 100px;">Show</td><td style="padding: 8px 12px; border-bottom: 1px solid ${BRAND.line};">${show.name}</td></tr>
          <tr><td style="padding: 8px 12px; border-bottom: 1px solid ${BRAND.line}; font-weight: 600; color: ${BRAND.ink};">Date</td><td style="padding: 8px 12px; border-bottom: 1px solid ${BRAND.line};">${showDate}</td></tr>
          <tr><td style="padding: 8px 12px; border-bottom: 1px solid ${BRAND.line}; font-weight: 600; color: ${BRAND.ink};">Breed</td><td style="padding: 8px 12px; border-bottom: 1px solid ${BRAND.line};">${breedLine}</td></tr>
          <tr><td style="padding: 8px 12px; border-bottom: 1px solid ${BRAND.line}; font-weight: 600; color: ${BRAND.ink};">Classification</td><td style="padding: 8px 12px; border-bottom: 1px solid ${BRAND.line};">${classificationLine}</td></tr>
        </table>
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">
          Please click the button below to review the results and confirm they are correct.
        </p>
        <div style="text-align: center; margin: 28px 0;">
          ${btn(approvalUrl, 'Review & Approve Results')}
        </div>
        <p style="font-size: 13px; color: ${BRAND.ink2}; text-align: center;">
          No login required — simply click the button to review.
        </p>
      </div>
    </div>
    ${emailFooter(orgName)}
  </div>
</body>
</html>`;

  const result = await resend.emails.send({
    from: FROM,
    to: judge.email,
    replyTo: replyToClub(show),
    subject: `Results Approval — ${show.name}`,
    html,
  });
  if (result.error) {
    console.error(`[email] Failed to send judge approval request to ${judge.email}:`, result.error);
    throw new Error(`Failed to send approval email to ${judge.email}: ${result.error.message ?? 'unknown error'}`);
  }
  console.log(`[email] Judge approval request sent to ${judge.email}`, result);
  return result;
}

/**
 * Show-morning "your catalogue is ready" email. Fired by the cron on the
 * morning of the show, once per (order) — never resends.
 *
 * Amanda's ask (2026-05-28): exhibitors who bought the catalogue shouldn't
 * see the field of competitors before show day, but they shouldn't have to
 * remember to come back and download it either — push them a link first
 * thing in the morning.
 */
export async function sendCatalogueReadyEmail(orderId: string) {
  const order = await db.query.orders.findFirst({
    where: eq(orders.id, orderId),
    with: {
      exhibitor: { columns: { name: true, email: true } },
      show: {
        columns: { id: true, name: true, slug: true, startDate: true, secretaryEmail: true },
        with: { organisation: { columns: { contactEmail: true } } },
      },
    },
  });

  if (!order?.exhibitor.email || !order.show) return;

  const { exhibitor, show } = order;
  const showSlug = show.slug ?? show.id;
  const catalogueUrl = `${APP_URL}/shows/${showSlug}/catalogue`;
  const showDate = formatLongDate(show.startDate);

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 560px; margin: 0 auto; padding: 24px 16px;">
    ${emailHeader()}
    <div style="background: #ffffff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="padding: 28px 24px; text-align: center;">
        <p style="margin: 0 0 8px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.1em; color: ${BRAND.ink2};">${showDate}</p>
        <h2 style="margin: 0 0 12px; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-weight: 800; letter-spacing: -0.015em; font-size: 22px; color: ${BRAND.ink};">${show.name}</h2>
        <p style="margin: 0 0 20px; font-size: 15px; color: ${BRAND.ink}; line-height: 1.5;">
          Good morning${exhibitor.name ? `, ${exhibitor.name.split(' ')[0]}` : ''} — your catalogue is ready.
        </p>
        <div style="margin: 0 0 16px;">
          ${btn(catalogueUrl, 'Open Your Catalogue')}
        </div>
        <p style="margin: 0; font-size: 13px; color: ${BRAND.ink2};">
          Best of luck in the ring today!
        </p>
      </div>
    </div>
    ${emailFooter()}
  </div>
</body>
</html>`;

  const result = await resend.emails.send({
    from: FROM,
    to: exhibitor.email,
    replyTo: replyToClub(show),
    subject: `Your catalogue is ready — ${show.name}`,
    html,
  });

  if (result.error) {
    console.error(`[email] Failed catalogue-ready email to ${exhibitor.email}:`, result.error);
    throw new Error(result.error.message ?? 'send failed');
  }
  console.log(`[email] Catalogue-ready sent for order ${orderId} to ${exhibitor.email}`);
  return result;
}

/**
 * The judge's critique link email — the invite and, four weeks later if
 * nothing has come back, the one gentle reminder (Mandy, 30 Sept 2026). ONE
 * layout for both. Magic link, no login required. Plain, warm English (the
 * judge is often 60+ and not confident with computers) — the secretary page
 * also offers a Copy Link button for judges who live on WhatsApp.
 */
function critiqueLinkEmailHtml(params: {
  judgeName: string;
  showName: string;
  showDate: string;
  link: string;
  clubName?: string | null;
  reminder: boolean;
}) {
  const judgeName = escapeHtml(params.judgeName);
  const showName = escapeHtml(params.showName.replace(/\s+/g, ' '));
  const showDateText = formatLongDate(params.showDate);
  const opening = params.reminder
    ? `Just a gentle reminder about your critiques from <strong>${showName}</strong> on <strong>${showDateText}</strong>. If you've already sent them to the club another way, thank you — please ignore this email.`
    : `Thank you for judging at <strong>${showName}</strong> on <strong>${showDateText}</strong>. When you're ready, please send us your critiques using the button below.`;
  return `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">
    ${emailHeader()}
    <div style="background: #ffffff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="background: ${BRAND.deep}; padding: 24px 24px 20px; text-align: center;">
        <h2 style="margin: 0; color: ${BRAND.cream}; font-size: 22px; font-weight: 700;">Your Show Critiques</h2>
        <p style="margin: 8px 0 0; color: rgba(243, 236, 220, 0.78); font-size: 14px;">${showName}</p>
      </div>
      <div style="padding: 24px;">
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">Dear ${judgeName},</p>
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">
          ${opening}
        </p>
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">
          You can upload your Word document, or simply paste the text in — whichever is easiest.
        </p>
        <div style="text-align: center; margin: 28px 0;">
          ${btn(params.link, 'Send Your Critiques')}
        </div>
        <p style="font-size: 13px; color: ${BRAND.ink2}; text-align: center;">
          No login required — simply click the button above.
        </p>
      </div>
    </div>
    ${emailFooter(params.clubName ? escapeHtml(params.clubName) : null)}
  </div>
</body>
</html>`;
}

export async function sendCritiqueInviteEmail(params: {
  judgeName: string;
  email: string;
  showName: string;
  showDate: string;
  link: string;
  /** The host club — "Sent by Remi on behalf of …". */
  clubName?: string | null;
  /** Whose club a reply goes to. */
  show: ReplyShow;
}) {
  const { email, showName } = params;
  const result = await resend.emails.send({
    from: FROM,
    to: email,
    replyTo: replyToClub(params.show),
    subject: `Your Critiques — ${showName.replace(/\s+/g, ' ')}`,
    html: critiqueLinkEmailHtml({ ...params, reminder: false }),
  });
  if (result.error) {
    console.error(`[email] Failed to send critique invite to ${email}:`, result.error);
    throw new Error(`Failed to send critique invite to ${email}: ${result.error.message ?? 'unknown error'}`);
  }
  console.log(`[email] Critique invite sent to ${email}`, result);
  return result;
}

/** The one reminder, four weeks after the link, with the SAME link. */
export async function sendCritiqueReminderEmail(params: {
  judgeName: string;
  email: string;
  showName: string;
  showDate: string;
  link: string;
  /** The host club — "Sent by Remi on behalf of …". */
  clubName?: string | null;
  /** Whose club a reply goes to. */
  show: ReplyShow;
}) {
  const { email, showName } = params;
  const result = await resend.emails.send({
    from: FROM,
    to: email,
    replyTo: replyToClub(params.show),
    subject: `A reminder about your critiques — ${showName.replace(/\s+/g, ' ')}`,
    html: critiqueLinkEmailHtml({ ...params, reminder: true }),
  });
  if (result.error) {
    console.error(`[email] Failed to send critique reminder to ${email}:`, result.error);
    throw new Error(`Failed to send critique reminder to ${email}: ${result.error.message ?? 'unknown error'}`);
  }
  console.log(`[email] Critique reminder sent to ${email}`);
  return result;
}

/**
 * Tells the show secretary that Remi has sent the judges their critique
 * links two weeks after the show — and which judges have no email address, so
 * she can send those herself (Mandy, 30 Sept 2026). Sent once per show.
 */
export async function sendCritiqueAutoInviteNoticeEmail(params: {
  secretaryEmail: string;
  showName: string;
  showIdOrSlug: string;
  sentTo: string[];
  noEmail: string[];
}) {
  const { secretaryEmail, showIdOrSlug } = params;
  const showName = escapeHtml(params.showName.replace(/\s+/g, ' '));
  const critiquesUrl = `${APP_URL}/secretary/shows/${showIdOrSlug}/critiques`;
  const list = (names: string[]) => names.map((n) => `<strong>${escapeHtml(n)}</strong>`).join(', ');
  const sentPara = params.sentTo.length
    ? `<p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">
          It's two weeks since <strong>${showName}</strong>, so Remi has sent ${list(params.sentTo)} a link to send in their critiques. You'll get an email when they come back. If nothing has come back in four weeks, Remi will send one gentle reminder.
        </p>`
    : '';
  const noEmailPara = params.noEmail.length
    ? `<p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">
          Remi has no email address for ${list(params.noEmail)}, so nothing has gone to them. Please open the Critiques page and press Invite next to their name to send it yourself.
        </p>`
    : '';
  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">
    ${emailHeader()}
    <div style="background: #ffffff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="background: ${BRAND.green}; padding: 24px; text-align: center;">
        <h2 style="margin: 0; color: ${BRAND.cream}; font-size: 22px; font-weight: 700;">Judges' Critiques</h2>
      </div>
      <div style="padding: 24px;">
        ${sentPara}
        ${noEmailPara}
        <div style="text-align: center; margin: 24px 0;">
          ${btn(critiquesUrl, 'Open Critiques')}
        </div>
      </div>
    </div>
    ${emailFooter()}
  </div>
</body>
</html>`;

  const result = await resend.emails.send({
    from: FROM,
    to: secretaryEmail,
    replyTo: REPLY_TO_REMI,
    subject: params.noEmail.length && !params.sentTo.length
      ? `Please send the critique link — ${params.showName.replace(/\s+/g, ' ')}`
      : `Critique links sent to your judges — ${params.showName.replace(/\s+/g, ' ')}`,
    html,
  });
  if (result.error) {
    console.error(`[email] Failed to send critique auto-invite notice (${secretaryEmail}):`, result.error);
    throw new Error(result.error.message ?? 'send failed');
  }
  console.log(`[email] Critique auto-invite notice sent to ${secretaryEmail}`);
  return result;
}

/**
 * Notifies the show secretary that a judge has sent their critiques and
 * they're ready to review. Short — this is a "come and look" nudge, not a
 * summary; the review happens on the secretary critiques page.
 */
export async function sendCritiqueSubmittedEmail(params: {
  secretaryEmail: string;
  judgeName: string;
  /** Where the judge's link went: the secretary's reply goes to them. */
  judgeEmail: string | null;
  showName: string;
  showIdOrSlug: string;
}) {
  const { secretaryEmail, judgeName, showName, showIdOrSlug } = params;
  const reviewUrl = `${APP_URL}/secretary/shows/${showIdOrSlug}/critiques`;

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">
    ${emailHeader()}
    <div style="background: #ffffff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="background: ${BRAND.green}; padding: 24px; text-align: center;">
        <h2 style="margin: 0; color: ${BRAND.cream}; font-size: 22px; font-weight: 700;">Critiques Received</h2>
      </div>
      <div style="padding: 24px;">
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">
          <strong>${judgeName}</strong> has sent their critiques for <strong>${showName}</strong>.
        </p>
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">
          Please have a look, check anything flagged, and publish them to the results page when you're ready.
        </p>
        <div style="text-align: center; margin: 24px 0;">
          ${btn(reviewUrl, 'Review Critiques')}
        </div>
      </div>
    </div>
    ${emailFooter()}
  </div>
</body>
</html>`;

  const result = await resend.emails.send({
    from: FROM,
    to: secretaryEmail,
    replyTo: replyToPerson(params.judgeEmail),
    subject: `Critiques Received — ${judgeName} for ${showName}`,
    html,
  });
  if (result.error) {
    console.error(`[email] Failed to notify secretary of critique submission (${secretaryEmail}):`, result.error);
    // Best-effort by design — callers deliberately swallow this rather than
    // fail the judge's submission over a notification email.
    throw new Error(result.error.message ?? 'send failed');
  }
  console.log(`[email] Critique-submitted notification sent to ${secretaryEmail}`);
  return result;
}

/**
 * Pre-paid parking pass email. Fired by the cron a week before the show (and
 * on the next hourly tick for anyone who bought it late inside that window),
 * once per order — never resends. Mandy 2026-08-04: the pass shows name +
 * show details, no car registration capture, and must be readable printed
 * or on a phone at the gate.
 *
 * Generates the attached PDF via generateParkingPassPdf(orderId) — the SAME
 * helper the download route uses via renderToBuffer, so the emailed PDF and
 * the one an exhibitor downloads from their account can never drift apart.
 *
 * Returns `true` only when an email was genuinely sent (so the cron only
 * stamps `parkingPassEmailedAt` and counts a send on a real success) and
 * `false` when the order turns out to have no parking sundry or no
 * exhibitor email — a silent no-op, not an error.
 */
export async function sendParkingPassEmail(orderId: string): Promise<boolean> {
  const generated = await generateParkingPassPdf(orderId);
  if (!generated) return false;

  const { buffer, filename, exhibitor, showName, show } = generated;
  if (!exhibitor?.email) {
    console.error(`[email] Cannot send parking pass: order ${orderId} has no exhibitor email`);
    return false;
  }

  // Button goes to the entries PAGE, not the session-gated API route — a
  // logged-out tap on /api/parking-pass/{id} lands on raw 401 JSON, and
  // every exhibitor-facing email links pages. The pass itself is attached;
  // the entries page carries the same download button.
  const entriesUrl = `${APP_URL}/entries`;

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 560px; margin: 0 auto; padding: 24px 16px;">
    ${emailHeader()}
    <div style="background: #ffffff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="padding: 28px 24px; text-align: center;">
        <h2 style="margin: 0 0 12px; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-weight: 800; letter-spacing: -0.015em; font-size: 22px; color: ${BRAND.ink};">${showName}</h2>
        <p style="margin: 0 0 20px; font-size: 15px; color: ${BRAND.ink}; line-height: 1.5;">
          Good news${exhibitor.name ? `, ${exhibitor.name.split(' ')[0]}` : ''} — your parking pass is attached.
          Print it out or just show it on your phone at the gate.
        </p>
        <div style="margin: 0 0 16px;">
          ${btn(entriesUrl, 'View my entries and orders')}
        </div>
        <p style="margin: 0; font-size: 13px; color: ${BRAND.ink2};">
          You can download the pass again any time from My entries and orders.
        </p>
      </div>
    </div>
    ${emailFooter()}
  </div>
</body>
</html>`;

  const result = await resend.emails.send({
    from: FROM,
    to: exhibitor.email,
    replyTo: replyToClub(show),
    subject: `Your parking pass — ${showName}`,
    html,
    attachments: [{ filename, content: buffer }],
  });

  if (result.error) {
    console.error(`[email] Failed parking pass email to ${exhibitor.email}:`, result.error);
    throw new Error(result.error.message ?? 'send failed');
  }
  console.log(`[email] Parking pass sent for order ${orderId} to ${exhibitor.email}`);
  return true;
}

/**
 * Alerts both founders when a refund Remi recorded as done subsequently
 * FAILED at Stripe — the money returns to Remi's own Stripe balance while
 * our records still say 'refunded'. Maxine's £52.51, 2026-08-19 — Remi said
 * refunded for a month while the money sat in the Stripe balance and the
 * exhibitor found out from nobody. There's no dashboard surface for this
 * yet, so a direct email is the whole mitigation. Called fire-and-forget
 * from the webhook (see its own catch) — this function is never allowed to
 * throw into that call site.
 */
export async function sendRefundFailedAlertEmail(params: {
  orderId?: string | null;
  entryId?: string | null;
  amountPence: number;
  paymentIntentId: string;
}) {
  const { orderId, entryId, amountPence, paymentIntentId } = params;

  let exhibitorName = 'Unknown exhibitor';
  let showName = 'Unknown show';

  try {
    if (orderId) {
      const order = await db.query.orders.findFirst({
        where: eq(orders.id, orderId),
        with: { exhibitor: true, show: true },
      });
      if (order) {
        exhibitorName = order.exhibitor?.name ?? order.exhibitor?.email ?? exhibitorName;
        showName = order.show?.name ?? showName;
      }
    } else if (entryId) {
      const entry = await db.query.entries.findFirst({
        where: eq(entries.id, entryId),
        with: { exhibitor: true, show: true },
      });
      if (entry) {
        exhibitorName = entry.exhibitor?.name ?? entry.exhibitor?.email ?? exhibitorName;
        showName = entry.show?.name ?? showName;
      }
    }
  } catch (err) {
    console.error(`[email] Refund-failed alert: could not look up exhibitor/show for PI ${paymentIntentId}:`, err);
  }

  const amount = formatFee(amountPence);
  const subject = `⚠ Stripe refund FAILED — ${exhibitorName}, ${amount}, ${showName}`;
  const recipients = ['michael@prometheus-it.com', 'hundarkgsd@gmail.com'];

  // Exhibitor and show names are user-supplied free text going into an HTML
  // body — escape them (an exhibitor named "<img src=x onerror=…>" must
  // render as text in the founders' inboxes, not as markup). The subject
  // line is plain text and needs no escaping.
  const safeExhibitor = escapeHtml(exhibitorName);
  const safeShow = escapeHtml(showName);
  const safePaymentIntent = escapeHtml(paymentIntentId);

  const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">
    ${emailHeader()}
    <div style="background: #ffffff; border: 1px solid ${BRAND.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1);">
      <div style="background: #b3261e; padding: 24px; text-align: center;">
        <h2 style="margin: 0; color: #fff; font-size: 20px; font-weight: 700;">Stripe Refund FAILED</h2>
      </div>
      <div style="padding: 24px;">
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">
          A refund Remi recorded as <strong>done</strong> has since <strong>FAILED at Stripe</strong> —
          most likely an expired or replaced card, or a closed account.
        </p>
        <table style="width: 100%; border-collapse: collapse; margin: 16px 0;">
          <tr><td style="padding: 8px 12px; border-bottom: 1px solid ${BRAND.line}; font-weight: 600; color: ${BRAND.ink}; width: 120px;">Exhibitor</td><td style="padding: 8px 12px; border-bottom: 1px solid ${BRAND.line};">${safeExhibitor}</td></tr>
          <tr><td style="padding: 8px 12px; border-bottom: 1px solid ${BRAND.line}; font-weight: 600; color: ${BRAND.ink};">Show</td><td style="padding: 8px 12px; border-bottom: 1px solid ${BRAND.line};">${safeShow}</td></tr>
          <tr><td style="padding: 8px 12px; border-bottom: 1px solid ${BRAND.line}; font-weight: 600; color: ${BRAND.ink};">Amount</td><td style="padding: 8px 12px; border-bottom: 1px solid ${BRAND.line};">${amount}</td></tr>
          <tr><td style="padding: 8px 12px; font-weight: 600; color: ${BRAND.ink};">Payment Intent</td><td style="padding: 8px 12px; font-family: monospace; font-size: 13px;">${safePaymentIntent}</td></tr>
        </table>
        <p style="font-size: 15px; color: ${BRAND.ink}; line-height: 1.6;">
          The money has returned to Remi's Stripe balance — the exhibitor has <strong>not</strong> been paid.
          Remi has updated its own records to reflect this, but the exhibitor still needs to be repaid
          another way (bank transfer, a new refund to a different card, etc).
        </p>
      </div>
    </div>
    ${emailFooter()}
  </div>
</body>
</html>`;

  try {
    const result = await resend.emails.send({
      from: FROM,
      to: recipients,
      replyTo: REPLY_TO_REMI,
      subject,
      html,
    });
    if (result.error) {
      console.error(`[email] Resend rejected refund-failed alert for PI ${paymentIntentId}:`, result.error);
      return result;
    }
    console.log(`[email] Refund-failed alert sent for PI ${paymentIntentId}`, result);
    return result;
  } catch (error) {
    console.error(`[email] Failed to send refund-failed alert for PI ${paymentIntentId}:`, error);
  }
}
