import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { faultPage } from '@/lib/faults';
import { faultPerson, reportFault } from '@/server/services/fault-alerts';
import { SlidingWindowLimiter, clientIpFrom } from '@/server/services/rate-limit';

/** Anyone can post here, signed in or not, so one address can only have so
 *  many passed on. The rest are still in the log. */
const perAddress = new SlidingWindowLimiter(3, 60 * 60_000);

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');

/** Every error boundary posts here: into the server log, and to Remi's admin. */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const boundary = text(body.boundary, 80) || 'unknown';
    const message = text(body.message, 500) || 'no message';
    const url = text(body.url, 500);
    const digest = text(body.digest, 80);
    console.error(
      `[client-error] ${boundary}: ${message}`,
      body.stack ? `\n${text(body.stack, 2000)}` : '',
      url ? `| url: ${url}` : '',
      digest ? `| digest: ${digest}` : '',
    );
    // A digest means the fault was on the server, which has already told
    // (instrumentation.ts), with the real message.
    const address = clientIpFrom(request.headers) ?? 'unknown';
    if (boundary.endsWith('error.tsx') && !digest && perAddress.allows(address)) {
      perAddress.record(address);
      const session = await auth().catch(() => null);
      await reportFault({ kind: 'page', detail: message, where: faultPage(url), who: faultPerson(session?.user) });
    }
  } catch {
    // Don't crash on malformed reports
  }
  return NextResponse.json({ ok: true });
}
