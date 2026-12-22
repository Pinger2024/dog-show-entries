/**
 * What counts as a fault worth telling Remi's admin about, and the words it is
 * told in. ONE owner. Sending is src/server/services/fault-alerts.ts.
 */
export type FaultKind = 'page' | 'server' | 'save' | 'load' | 'payment' | 'document';

export interface Fault {
  kind: FaultKind;
  /** What the code said. */
  detail: string;
  /** The page, or the part of Remi. */
  where: string;
  /** "Jane Smith (jane@example.com)", when they were signed in. */
  who?: string | null;
  /** What makes it the same fault as one already told about. Left out, it is
   *  the kind, the place and the message, whichever show or dog it was. */
  key?: string;
}

const NOT_FAULTS = [
  // An open page from before a release. It reloads itself.
  /ChunkLoadError|Loading chunk|dynamically imported module|Importing a module script failed/i,
  /Failed to find Server Action/i,
  // Their own connection dropped, or they left the page.
  /Failed to fetch|^Load failed|NetworkError|network connection was lost|ResponseAborted|^aborted$|ECONNRESET/i,
  // How Next.js itself says "go to another page", "no such page" and "not a fixed page".
  /NEXT_REDIRECT|NEXT_NOT_FOUND|NEXT_HTTP_ERROR|DYNAMIC_SERVER_USAGE|Dynamic server usage|BAILOUT_TO_CLIENT/,
];

export const isFault = (detail: string): boolean => !NOT_FAULTS.some((pattern) => pattern.test(detail));

/** The message of an error, without the row a failed database call carries. */
export function faultDetail(error: unknown): string {
  if (!(error instanceof Error)) return String(error).slice(0, 500);
  const cause = error.cause instanceof Error ? error.cause.message : null;
  const message = error.message.startsWith('Failed query') ? (cause ?? 'A database call failed') : error.message;
  const digest = (error as { digest?: unknown }).digest;
  const name = error.name === 'Error' ? '' : `${error.name}: `;
  return `${typeof digest === 'string' && /^[A-Z]/.test(digest) ? `${digest} ` : ''}${name}${message}`.slice(0, 500);
}

/** A page's address without its query, which can hold a sign-in or cron key. */
export const faultPage = (url: string): string => url.split(/[?#]/)[0]!.slice(0, 300);

export function faultKey({ kind, where, detail, key }: Fault): string {
  const general = (text: string) => text.replace(/[0-9a-f-]{20,}/gi, '*').replace(/\d+/g, '*').slice(0, 160);
  return key ?? `${kind}|${general(where)}|${general(detail)}`;
}

export function faultWords({ kind, where }: Pick<Fault, 'kind' | 'where'>): { subject: string; happened: string } {
  if (kind === 'server' && where.includes('/api/webhooks/stripe')) {
    return {
      subject: "Remi couldn't record a payment",
      happened: "Stripe told Remi about a payment and Remi couldn't record it. Stripe will try again by itself. If the order still isn't marked paid in an hour, it needs looking at.",
    };
  }
  if (kind === 'server' && where.includes('/api/cron')) {
    return {
      subject: "Remi's hourly job stopped",
      happened: 'The hourly job closes entries, moves shows on and sends the morning emails. This run stopped part way. It runs again on the hour.',
    };
  }
  const words: Record<FaultKind, { subject: string; happened: string }> = {
    page: { subject: 'A Remi page broke', happened: 'Someone opened a page and saw "Something went wrong" instead.' },
    server: { subject: 'A Remi page broke', happened: 'A page or download failed.' },
    save: { subject: "Something didn't save in Remi", happened: "Someone tried to do something and Remi couldn't. They were told it wasn't saved." },
    load: { subject: "Something didn't load in Remi", happened: 'Part of a page failed to load for someone.' },
    payment: { subject: "A card payment didn't go through", happened: 'Their bank turned the card down. They have seen the message and can try again, so this may already be sorted.' },
    document: { subject: "Remi couldn't make a document", happened: 'Remi tried more than once and gave up. Whoever is waiting for it will see that it failed.' },
  };
  return words[kind];
}
