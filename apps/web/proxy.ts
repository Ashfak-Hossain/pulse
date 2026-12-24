import { NextResponse, type NextRequest } from 'next/server';
import { API_URL } from './lib/api-url';
import { nextPath } from './lib/next-path';

// Every other page needs a sign-in, so a new one is guarded before anyone thinks of it
const PUBLIC_PAGES = new Set(['/', '/sign-in', '/register', '/forgot-password', '/continue']);

// Pointless for someone who is signed in. Not /forgot-password: it is also how to change a password
const SIGN_IN_PAGES = new Set(['/sign-in', '/register']);

/**
 * Sends people without a live sign-in to /continue, which renews it or asks them to sign in. This
 * only picks the page to show. Whether the cookie is any good is for the API to say.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  if (SIGN_IN_PAGES.has(pathname) && (await isSignedIn(request))) {
    return NextResponse.redirect(new URL(nextPath(search), request.url));
  }
  if (PUBLIC_PAGES.has(pathname) || request.cookies.has('pulse_at')) return NextResponse.next();

  const url = new URL('/continue', request.url);
  url.searchParams.set('next', pathname + search);
  return NextResponse.redirect(url);
}

// Asks the API: a cookie alone may belong to an ended session, and then /home and /sign-in would
// send each other the visitor forever
async function isSignedIn(request: NextRequest): Promise<boolean> {
  const token = request.cookies.get('pulse_at')?.value;
  if (!token) return false;
  try {
    const response = await fetch(`${API_URL}/me`, {
      headers: { cookie: `pulse_at=${encodeURIComponent(token)}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(3_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export const config = {
  // Not the API, not Next's own files, and not files such as /icon.svg
  matcher: '/((?!api/|_next/|.*\\.).*)',
};
