import { NextRequest, NextResponse } from 'next/server';
import { escapeHtml } from '@/lib/html-escape';
import { Webhook } from 'svix';
import { Resend } from 'resend';
import { db } from '@/server/db';
import { feedback } from '@/server/db/schema';
import { INBOUND_EMAIL_DOMAIN } from '@/lib/email-addresses';
import { replyToPerson } from '@/lib/email-reply-to';

const resend = new Resend(process.env.RESEND_API_KEY);

interface ResendEmailReceivedPayload {
  type: 'email.received';
  data: {
    email_id: string;
    from: string;
    to: string[];
    cc?: string[];
    subject: string;
    text: string;
    html: string;
    created_at: string;
  };
}

// The Resend account is shared with other projects (e.g. Lettiva) — its
// email.received webhook fires for every recipient on the account, not just
// ours. Only ingest mail actually addressed to our inbound domain.
function extractEmail(address: string): string {
  const match = address.match(/<(.+)>/);
  return (match ? match[1] : address).trim().toLowerCase();
}

const isOurs = (address: string): boolean =>
  extractEmail(address).endsWith(`@${INBOUND_EMAIL_DOMAIN.toLowerCase()}`);

export async function POST(request: NextRequest) {
  const body = await request.text();

  const svixId = request.headers.get('svix-id');
  const svixTimestamp = request.headers.get('svix-timestamp');
  const svixSignature = request.headers.get('svix-signature');

  if (!svixId || !svixTimestamp || !svixSignature) {
    return NextResponse.json(
      { error: 'Missing svix headers' },
      { status: 400 }
    );
  }

  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) {
    console.error('[resend-webhook] RESEND_WEBHOOK_SECRET not configured');
    return NextResponse.json(
      { error: 'Webhook secret not configured' },
      { status: 500 }
    );
  }

  let payload: ResendEmailReceivedPayload;

  try {
    const wh = new Webhook(secret);
    payload = wh.verify(body, {
      'svix-id': svixId,
      'svix-timestamp': svixTimestamp,
      'svix-signature': svixSignature,
    }) as ResendEmailReceivedPayload;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[resend-webhook] Verification failed:', message);
    return NextResponse.json(
      { error: `Webhook verification failed: ${message}` },
      { status: 400 }
    );
  }

  if (payload.type !== 'email.received') {
    return NextResponse.json({ received: true });
  }

  const data = payload.data;

  const recipients = [...(data.to ?? []), ...(data.cc ?? [])];
  if (!recipients.some(isOurs)) {
    console.log(
      `[resend-webhook] Ignored — recipient not ours (to: ${(data.to ?? []).join(', ')}${data.cc ? `, cc: ${data.cc.join(', ')}` : ''})`
    );
    return NextResponse.json({ ignored: true, reason: 'recipient not ours' });
  }

  // A reply to a club's email goes to the club, with this copy to us
  // (src/lib/email-reply-to.ts). Say so, or we answer a question the club
  // is already answering.
  const alsoSentTo = [...new Set(recipients.filter((r) => !isOurs(r)).map(extractEmail))];
  const copyNote = alsoSentTo.length > 0 ? `Also sent to ${alsoSentTo.join(', ')}.` : null;

  // Parse sender — could be "Name <email>" or just "email"
  const fromMatch = data.from.match(/^(.+?)\s*<(.+)>$/);
  const fromName = fromMatch ? fromMatch[1].trim() : null;
  const fromEmail = fromMatch ? fromMatch[2] : data.from;

  // Strip "Re: " / "Fwd: " prefixes to find original subject
  const inReplyToSubject = data.subject
    ? data.subject.replace(/^(?:Re|Fwd|Fw):\s*/i, '')
    : null;

  // Fetch full email content via Resend SDK (webhook payload doesn't include body)
  let textBody: string | null = null;
  let htmlBody: string | null = null;
  try {
    const { data: emailContent } = await resend.emails.receiving.get(data.email_id);
    if (emailContent) {
      textBody = emailContent.text || null;
      htmlBody = emailContent.html || null;
    }
  } catch (err) {
    console.warn('[resend-webhook] Email content fetch failed:', err);
  }

  try {
    const inserted = await db
      .insert(feedback)
      .values({
        resendEmailId: data.email_id,
        fromEmail,
        fromName,
        subject: data.subject || null,
        textBody,
        htmlBody,
        inReplyToSubject,
        notes: copyNote,
      })
      .onConflictDoNothing({ target: feedback.resendEmailId })
      .returning({ id: feedback.id });

    // Empty when a duplicate delivery hit the unique resendEmailId. The DB
    // write is idempotent, so the notification must be too — otherwise a
    // Svix redelivery sends a second 'new feedback' email for one message.
    const isNewFeedback = inserted.length > 0;

    console.log(
      `[resend-webhook] Feedback ${isNewFeedback ? 'stored' : 'already stored (duplicate delivery)'} from ${fromEmail}: "${data.subject}"`
    );

    // Notify Michael about new feedback — only on a genuinely new row.
    const notifyEmail = process.env.FEEDBACK_NOTIFY_EMAIL;
    // …and not when Michael is the one who wrote it.
    if (isNewFeedback && notifyEmail && extractEmail(fromEmail) !== notifyEmail.toLowerCase()) {
      // Escape HTML to prevent XSS via malicious email sender names/subjects
      const displaySender = fromName ? `${escapeHtml(fromName)} &lt;${escapeHtml(fromEmail)}&gt;` : escapeHtml(fromEmail);
      const preview = textBody ? escapeHtml(textBody.slice(0, 500)) : '(No text body)';
      resend.emails
        .send({
          from: process.env.EMAIL_FROM ?? 'Remi <noreply@remishowmanager.co.uk>',
          to: notifyEmail,
          replyTo: replyToPerson(fromEmail),
          subject: `New feedback from ${fromName ?? fromEmail}`,
          html: `<p><strong>From:</strong> ${displaySender}</p>
<p><strong>Subject:</strong> ${escapeHtml(data.subject || '(No subject)')}</p>
${copyNote ? `<p><strong>${escapeHtml(copyNote)}</strong> This is our copy.</p>\n` : ''}<hr>
<p>${preview}</p>
<hr>
<p><a href="https://remishowmanager.co.uk/feedback">View in Remi</a></p>`,
        })
        .catch((err) =>
          console.error('[resend-webhook] Notification email failed:', err)
        );
    }
  } catch (err) {
    console.error('[resend-webhook] Failed to insert feedback:', err);
    return NextResponse.json(
      { error: 'Failed to store feedback' },
      { status: 500 }
    );
  }

  return NextResponse.json({ received: true });
}
