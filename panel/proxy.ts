import { NextRequest, NextResponse } from 'next/server';
import { verifyToken } from '@/lib/auth';

const PUBLIC = ['/login', '/api/auth/login', '/api/shopify/callback'];

/* Routes that authenticate themselves (not via the session cookie) and must
   therefore be exempt from the cookie redirect, or the session check turns
   them into a 307 → /login that returns HTML:
   - /api/niche-scraper/cron/*  → protected by CRON_SECRET (Vercel Cron + the
     internal "Run now" bridge send Authorization: Bearer <CRON_SECRET>). If
     redirected, the "Run now" fetch parses login HTML as JSON and throws
     "Unexpected end of JSON input".
   - /api/store-builder/templates/<id>/download → public by design so Shopify's
     servers can fetch the theme ZIP during import. */
function isSelfAuthedRoute(pathname: string): boolean {
  if (pathname.startsWith('/api/niche-scraper/cron/')) return true;
  if (pathname.startsWith('/api/store-builder/templates/') && pathname.endsWith('/download')) return true;
  return false;
}

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some(p => pathname.startsWith(p))) return NextResponse.next();
  if (isSelfAuthedRoute(pathname)) return NextResponse.next();

  const token = req.cookies.get('auth_token')?.value;
  if (!token || !verifyToken(token)) {
    return NextResponse.redirect(new URL('/login', req.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|sellora-.*\\.png).*)'],
};
