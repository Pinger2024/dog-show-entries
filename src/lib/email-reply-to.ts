import { z } from 'zod';
import { FEEDBACK_REPLY_TO } from './email-addresses';

/**
 * Who a reply to one of Remi's emails goes to. ONE owner: every email Remi
 * sends takes its reply address from here (guards/reply-to-one-owner.test.ts).
 *
 * Every reply used to come to Remi alone. A judge's question about his offer
 * ("Only long coat?????", 15 Dec 2026) sat in Remi's inbox while the club that
 * could answer it heard nothing. Now the person who can answer comes first and
 * Remi's inbox gets the copy.
 */

/** The show, as a query for an email loads it. */
export interface ReplyShow {
  secretaryEmail: string | null;
  organisation: { contactEmail: string | null } | null;
}

/** An address the email provider will take, or null. One bad reply address
 *  makes the provider refuse the WHOLE email, so a mistyped club address would
 *  stop that club's entry confirmations. */
function usable(email: string | null | undefined): string | null {
  const trimmed = email?.trim();
  return trimmed && z.email().safeParse(trimmed).success ? trimmed : null;
}

/** The club's address for a show: the show's own secretary (the person running
 *  THIS show), else the club's contact address. */
export function clubAddress(show: ReplyShow): string | null {
  return usable(show.secretaryEmail) ?? usable(show.organisation?.contactEmail);
}

/** An email sent on a club's behalf: replies go to the club, copy to Remi. */
export function replyToClub(show: ReplyShow): string[] {
  return replyToPerson(clubAddress(show));
}

/** An email ABOUT somebody (their entry, their acceptance, their question):
 *  replies go to them, copy to Remi. */
export function replyToPerson(email: string | null | undefined): string[] {
  const person = usable(email);
  return person && person.toLowerCase() !== FEEDBACK_REPLY_TO.toLowerCase()
    ? [person, FEEDBACK_REPLY_TO]
    : [FEEDBACK_REPLY_TO];
}

/** An email from Remi itself (sign-in, passwords, print orders, applications):
 *  nobody else can answer it. */
export const REPLY_TO_REMI: string[] = [FEEDBACK_REPLY_TO];
