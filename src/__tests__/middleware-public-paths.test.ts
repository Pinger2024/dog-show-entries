import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { config, isPublicRoute, pathRequiresSignIn } from '@/middleware';

/**
 * Regression guard: paths that must reach Next.js untouched by the auth middleware.
 *
 * History:
 * - 2026-04-25 — `.well-known` was being redirected to /login, breaking Apple Pay
 *   domain verification.
 * - 2026-04-27 — `sitemap.xml` and `robots.txt` were being redirected to /login,
 *   leaving Search Console with 1 sitemap error and Googlebot unable to read
 *   robots.txt at all.
 *
 * The matcher uses a negative lookahead — paths matching the lookahead are
 * EXCLUDED from middleware. This test asserts each must-exclude path is in fact
 * excluded by compiling the matcher regex and running it.
 */
describe('middleware matcher excludes SEO/well-known/static paths', () => {
  const matcher = Array.isArray(config.matcher) ? config.matcher[0] : config.matcher;

  // Convert Next.js path-to-regexp syntax into a real RegExp. The matcher uses
  // the form `/((?!a|b|c).*)` which is already valid JS regex.
  const re = new RegExp(`^${matcher}$`);

  // Paths that MUST bypass the middleware (return false from the matcher).
  const mustBypass = [
    '/sitemap.xml',
    '/robots.txt',
    '/.well-known/apple-developer-merchantid-domain-association',
    '/.well-known/security.txt',
    '/favicon.ico',
    '/manifest.json',
    '/_next/static/chunks/main.js',
    '/_next/image',
    '/icons/icon-192.png',
    '/apple-touch-icon.png',
  ];

  // Paths that MUST go through the middleware (so auth redirects keep working).
  const mustMatch = [
    '/',
    '/dashboard',
    '/secretary/shows',
    '/api/trpc/test',
    '/shows/abc-123',
    '/login',
  ];

  for (const p of mustBypass) {
    it(`excludes ${p}`, () => {
      expect(re.test(p)).toBe(false);
    });
  }

  for (const p of mustMatch) {
    it(`runs middleware on ${p}`, () => {
      expect(re.test(p)).toBe(true);
    });
  }
});

/**
 * Judge critique upload (2026-07-31): the judge never logs in — the review
 * page and its upload route are authenticated purely by the magic-link
 * token, so they must be public prefixes, not just excluded from the
 * matcher above. Regression guard for the "results-approval route missing
 * from the allowlist" bug this feature was told not to repeat.
 */
describe('a crash report', () => {
  it('is taken from someone who is not signed in', () => {
    // It went to the sign-in page, so no public visitor's crash was ever heard
    // of (found by sending one to the live site, 22 Dec 2026).
    expect(isPublicRoute('/api/client-error')).toBe(true);
  });
});

describe('isPublicRoute allows the token-gated critique pages', () => {
  const mustBePublic = [
    '/critiques/11111111-1111-1111-1111-111111111111',
    '/api/critique-upload/11111111-1111-1111-1111-111111111111',
  ];

  for (const p of mustBePublic) {
    it(`treats ${p} as public (no login redirect)`, () => {
      expect(isPublicRoute(p)).toBe(true);
    });
  }

  it('still protects the secretary critiques page', () => {
    expect(isPublicRoute('/secretary/shows/abc-123/critiques')).toBe(false);
  });
});

/**
 * /api/health (2026-08-26): an unauthenticated liveness/readiness probe for
 * the render-job acceptance rehearsal (curl it every second while a worker
 * renders, to prove the web process stays up). Caught live during that
 * rehearsal — without this, the middleware redirected it to /login (a 307,
 * not the 200 the probe needs), which would have made every health check
 * during the rehearsal look like a false failure.
 */
describe('isPublicRoute allows the unauthenticated health probe', () => {
  it('treats /api/health as public (no login redirect)', () => {
    expect(isPublicRoute('/api/health')).toBe(true);
  });
});

/**
 * /api/shows (2026-11-01): the fourth time this list has bitten. `/shows` is a
 * public prefix, but `/api/shows` does not start with it, so BOTH routes under
 * it were redirected to /login for anyone not signed in:
 *
 *  - `/api/shows/<id>/calendar`, the "Add to calendar" .ics download linked
 *    from every public show page. Live bug, found by curling it rather than by
 *    any test: the route itself has always been written as public (it refuses
 *    draft and cancelled shows and uses `publicOrgColumns`), but no anonymous
 *    visitor ever reached it.
 *  - `/api/shows`, the public show feed the GSD Breed Council's static site
 *    reads. An unauthenticated consumer getting a 307 to /login is the whole
 *    feature failing.
 *
 * Route tests call the handler directly, so they cannot see this. Only the
 * allowlist can.
 */
describe('isPublicRoute allows the public show API', () => {
  it('treats the public show feed as public', () => {
    expect(isPublicRoute('/api/shows')).toBe(true);
  });

  it('treats the .ics calendar download as public', () => {
    expect(isPublicRoute('/api/shows/winter-spectacular-2026-2026/calendar')).toBe(true);
  });

  it('still protects the secretary show pages', () => {
    expect(isPublicRoute('/secretary/shows/abc-123')).toBe(false);
  });
});

/**
 * /reviews (2026-09-15): the footer has linked to /reviews since the page was
 * added, but it was never in the public allowlist — every logged-out visitor
 * who clicked "Reviews" was sent to /login, so the testimonials were only ever
 * seen by people who had already signed up. The footer is shown to everyone,
 * so every page it links to must be public. Reads the footer source so a new
 * footer link can't repeat this.
 */
describe('isPublicRoute allows every page the footer links to', () => {
  const footer = readFileSync(
    join(process.cwd(), 'src/components/layout/footer.tsx'),
    'utf8',
  );
  const links = [...footer.matchAll(/href="(\/[^"]*)"/g)].map((m) => m[1]);

  it('finds the footer links', () => {
    expect(links).toContain('/reviews');
  });

  for (const p of links) {
    it(`treats footer link ${p} as public (no login redirect)`, () => {
      expect(isPublicRoute(p)).toBe(true);
    });
  }
});

/**
 * Bug hunt 2026-09-22: the judge's results-approval link
 * (/api/results-approval/<token>) was never on the public list, so a judge who
 * isn't logged in to Remi — most judges — was bounced to the login page and
 * could never approve. Guard: EVERY token-gated API route (a `[token]` segment)
 * must be public; the token is its only credential.
 */
describe('every token-gated API route is public', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { readdirSync, statSync } = require('fs') as typeof import('fs');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { join, relative, sep } = require('path') as typeof import('path');
  const API = join(__dirname, '..', 'app', 'api');
  function walk(dir: string): string[] {
    let out: string[] = [];
    for (const e of readdirSync(dir)) {
      const full = join(dir, e);
      if (statSync(full).isDirectory()) out = out.concat(walk(full));
      else if (e === 'route.ts') out.push(full);
    }
    return out;
  }
  const tokenRoutes = walk(API)
    .map((f) => '/api/' + relative(API, f).split(sep).slice(0, -1).join('/'))
    .filter((p) => p.includes('[token]'));

  it('finds the token-gated routes (guard against a broken walk)', () => {
    expect(tokenRoutes.length).toBeGreaterThanOrEqual(3);
  });

  for (const route of tokenRoutes) {
    const concrete = route.replace('[token]', '11111111-1111-1111-1111-111111111111');
    it(`treats ${concrete} as public (no login redirect)`, () => {
      expect(isPublicRoute(concrete)).toBe(true);
    });
  }
});

describe('entry wizard is reachable signed out; entry edit is not', () => {
  it('lets a signed-out visitor reach /shows/[id]/enter', () => {
    expect(isPublicRoute('/shows/abc-123/enter')).toBe(true);
    expect(pathRequiresSignIn('/shows/abc-123/enter')).toBe(false);
  });
  it('still requires sign-in to edit an entry', () => {
    expect(pathRequiresSignIn('/shows/abc-123/entries/e1/edit')).toBe(true);
  });
});
