import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE_NAME, SESSION_COOKIE_NAME_INSECURE } from '@inventaire/shared';
import { contentSecurityPolicy } from './lib/csp';

const LOGIN_PATH = '/connexion';

/**
 * Every page: a fresh CSP nonce (Next.js reads it from the request header and puts it on its own
 * scripts), and visitors without a session cookie are sent to the login page. The API remains the
 * real gatekeeper.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const signedIn =
    request.cookies.has(SESSION_COOKIE_NAME) || request.cookies.has(SESSION_COOKIE_NAME_INSECURE);
  if (!signedIn && pathname !== LOGIN_PATH) {
    const url = request.nextUrl.clone();
    url.pathname = LOGIN_PATH;
    url.search = '';
    return NextResponse.redirect(url);
  }

  const nonce = btoa(crypto.randomUUID());
  const csp = contentSecurityPolicy(nonce, process.env.NODE_ENV === 'development');
  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  // Pages only: not the API, Next.js static files, nor the public files of the PWA.
  matcher: [
    {
      source:
        '/((?!api|_next/static|_next/image|icons|splash|zxing|manifest.webmanifest|robots.txt|sw.js|swe-worker|favicon.ico).*)',
      missing: [{ type: 'header', key: 'next-router-prefetch' }],
    },
  ],
};
