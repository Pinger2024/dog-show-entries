import { auth } from '@/lib/auth';
import { NextResponse } from 'next/server';

const publicRoutes = ['/', '/login', '/register', '/forgot-password', '/reset-password'];
// `/critiques` (judge review page) and `/api/critique-upload` (its upload
// route) are token-gated, not session-gated — the judge never logs in. See
// research/DESIGN-judge-critique-upload-2026-07-31.md. `/api/results-approval`
// is the same: the judge's emailed link carries the token, and most judges
// have no Remi account (bug hunt 2026-09-22 — they were bounced to /login).
// middleware-public-paths.test.ts fails if any `[token]` API route is missing.
// `/api/shows` covers the public show feed (/api/shows, read by outside
// sites) and the .ics download linked from every public show page
// (/api/shows/<id>/calendar) — `/shows` below does NOT cover them, and both
// were redirecting anonymous visitors to /login. Anything added under
// /api/shows/ is therefore public by default: an authenticated show API
// belongs elsewhere.
const publicPrefixes = ['/shows', '/results', '/dog', '/api/auth', '/api/trpc', '/api/upload', '/api/webhooks', '/api/catalogue', '/api/schedule', '/api/shows', '/api/judge-contract', '/api/critique-upload', '/api/results-approval', '/api/share-events', '/api/shares', '/api/cron', '/api/health', '/api/client-error', '/about', '/help', '/privacy', '/terms', '/invite', '/critiques', '/pricing', '/promo', '/features', '/for-secretaries', '/reviews'];

// Routes that match a public prefix but require authentication.
// /shows/[id]/enter is deliberately NOT here: someone who is signed out can
// buy extras (catalogue, parking...) with just a name and email; the wizard
// itself sends them to sign in for a dog entry (extras without a dog, slice 2).
const authRequiredPatterns = [
  /^\/shows\/[^/]+\/entries\/[^/]+\/edit(\/|$)/,
];

export function pathRequiresSignIn(pathname: string) {
  return authRequiredPatterns.some((p) => p.test(pathname));
}

export function isPublicRoute(pathname: string) {
  if (publicRoutes.includes(pathname)) return true;
  return publicPrefixes.some((prefix) => pathname.startsWith(prefix));
}

const authRoutes = ['/login', '/register', '/forgot-password', '/reset-password'];

export default auth((req) => {
  const { pathname } = req.nextUrl;
  const isAuthenticated = !!req.auth;

  // Redirect authenticated users away from auth pages
  if (isAuthenticated && authRoutes.includes(pathname)) {
    return NextResponse.redirect(new URL('/dashboard', req.url));
  }

  // Check routes that require auth even if they match a public prefix
  if (!isAuthenticated && pathRequiresSignIn(pathname)) {
    const loginUrl = new URL('/login', req.url);
    loginUrl.searchParams.set('callbackUrl', pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Allow public routes
  if (isPublicRoute(pathname)) {
    return NextResponse.next();
  }

  // Protect everything else
  if (!isAuthenticated) {
    const loginUrl = new URL('/login', req.url);
    loginUrl.searchParams.set('callbackUrl', pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
});

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|manifest.json|serwist|icons|apple-touch-icon|sitemap.xml|robots.txt|\\.well-known).*)'],
};
