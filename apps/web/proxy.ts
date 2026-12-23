import { NextResponse, type NextRequest } from 'next/server';

// Every other page needs a sign-in, so a new one is guarded before anyone thinks of it
const PUBLIC_PAGES = new Set(['/', '/sign-in', '/continue']);

/**
 * Sends people without a live sign-in to /continue, which renews it or asks them to sign in. This
 * only picks the page to show. Whether the cookie is any good is for the API to say.
 */
export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  if (PUBLIC_PAGES.has(pathname) || request.cookies.has('pulse_at')) return NextResponse.next();

  const url = new URL('/continue', request.url);
  url.searchParams.set('next', pathname + search);
  return NextResponse.redirect(url);
}

export const config = {
  // Not the API, not Next's own files, and not files such as /icon.svg
  matcher: '/((?!api/|_next/|.*\\.).*)',
};
