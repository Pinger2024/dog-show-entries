import { APP_URL } from '@/lib/app-url';
import { BRAND } from '@/lib/brand';
import { formatCloseTimeUK, formatLondonDate } from '@/lib/date-utils';
import { adminNotifyEmail } from '@/lib/email-addresses';
import { REPLY_TO_REMI } from '@/lib/email-reply-to';
import { faultKey, faultWords, isFault, type Fault } from '@/lib/faults';
import { escapeHtml } from '@/lib/html-escape';

/**
 * Tells Remi's admin by email when something breaks, so nobody has to report it
 * (22 Dec 2026). Every place a fault surfaces calls this: broken pages
 * (/api/client-error), server errors (instrumentation.ts), failed calls
 * (/api/trpc), declined cards (the Stripe webhook) and documents that could not
 * be made (the render worker).
 *
 * Once a day for the same fault, and ten emails an hour at most. Both are kept
 * in memory and not in the database, because the database may be what broke; a
 * restart can only repeat an email. Never throws.
 */
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const MOST_AN_HOUR = 10;

/** On globalThis because Next.js loads this module once for pages and again for routes. */
const shared = globalThis as { remiFaultsTold?: Map<string, { at: number; since: number }> };
const told = (shared.remiFaultsTold ??= new Map());

export const forgetFaults = () => told.clear();

export async function reportFault(fault: Fault): Promise<void> {
  try {
    // Render sets this. The demo and a developer's own copy write to nobody.
    if (process.env.RENDER !== 'true' || !isFault(fault.detail)) return;

    const key = faultKey(fault);
    const now = Date.now();
    const before = told.get(key);
    if (before && now - before.at < DAY) {
      before.since += 1;
      return;
    }
    const lately = [...told.values()].filter((t) => now - t.at < HOUR).length;
    if (lately >= MOST_AN_HOUR) return;
    told.set(key, { at: now, since: 0 });
    for (const [k, t] of told) if (now - t.at > 2 * DAY) told.delete(k);

    await send(fault, new Date(now), before?.since ?? 0, lately + 1 === MOST_AN_HOUR);
  } catch (err) {
    console.error('[fault-alert] could not tell anyone:', err);
  }
}

async function send(fault: Fault, at: Date, sinceLast: number, lastThisHour: boolean) {
  const { resend, FROM, emailHeader, emailFooter } = await import('./email');
  const { subject, happened } = faultWords(fault);
  // A server error and a document don't say whose they were.
  const who = fault.who ?? (fault.kind === 'page' || fault.kind === 'save' || fault.kind === 'load' ? "Someone who wasn't signed in" : null);
  const rows = [
    ...(who ? [['Who', who]] : []),
    ['Where', fault.where.startsWith('/') ? APP_URL + fault.where : fault.where],
    ['When', `${formatLondonDate(at)}, ${formatCloseTimeUK(at)}`],
    ['The message', fault.detail],
    ...(sinceLast > 0 ? [['Since the last email', `It happened ${sinceLast} more time${sinceLast === 1 ? '' : 's'}`]] : []),
  ] as [string, string][];
  const result = await resend.emails.send({
    from: FROM,
    to: [adminNotifyEmail()],
    replyTo: REPLY_TO_REMI,
    subject: fault.who ? `${subject}: ${fault.who.replace(/ \(.*\)$/, '')}` : subject,
    html: `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin: 0; padding: 0; background-color: ${BRAND.paper}; font-family: 'Hanken Grotesk', -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 24px 16px;">
    ${emailHeader()}
    <div style="background: #ffffff; border: 1px solid ${BRAND.line}; border-radius: 14px; padding: 24px; color: ${BRAND.ink}; font-size: 15px; line-height: 1.6;">
      <h2 style="margin: 0 0 12px; font-size: 20px;">${escapeHtml(subject)}</h2>
      <p style="margin: 0 0 16px;">${escapeHtml(happened)}</p>
      <table style="width: 100%; border-collapse: collapse;">
        ${rows.map(([label, value]) => `<tr><td style="padding: 8px 12px 8px 0; border-top: 1px solid ${BRAND.line}; font-weight: 600; vertical-align: top; width: 110px;">${label}</td><td style="padding: 8px 0; border-top: 1px solid ${BRAND.line}; word-break: break-word;">${escapeHtml(value)}</td></tr>`).join('')}
      </table>
      <p style="margin: 16px 0 0; font-size: 13px; color: ${BRAND.ink2};">
        ${lastThisHour ? 'Remi has now sent ten of these in an hour and will stop until the next hour. More may be going wrong.' : 'Remi writes once a day at most about the same fault.'}
      </p>
    </div>
    ${emailFooter()}
  </div>
</body>
</html>`,
  });
  if (result.error) console.error('[fault-alert] Resend refused it:', result.error);
}

/** "Jane Smith (jane@example.com)", for a signed-in person. */
export const faultPerson = (user: { name?: string | null; email?: string | null } | null | undefined): string | null =>
  user?.email ? (user.name ? `${user.name} (${user.email})` : user.email) : null;
