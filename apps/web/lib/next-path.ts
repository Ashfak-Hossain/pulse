const HOME = '/home';
// Never requested: only there so the URL parser has a site to resolve a path against
const HERE = 'http://here.invalid';

/**
 * The page in `?next=`, or the home page. Only a path inside this app counts: otherwise a link to
 * our real sign-in page could end on a copy of it.
 */
export function nextPath(search: string): string {
  const next = new URLSearchParams(search).get('next');
  if (!next?.startsWith('/')) return HOME;

  try {
    // Parsed the way a browser does it: //evil.test and /\evil.test are other sites
    const url = new URL(next, HERE);
    const path = url.pathname + url.search + url.hash;
    // /.//evil.test stays here, but shortens to a path that would leave
    return url.origin === HERE && !path.startsWith('//') ? path : HOME;
  } catch {
    return HOME;
  }
}

/** The sign-in page, which returns to `path` afterwards. */
export function signInPath(path: string): string {
  return `/sign-in?${new URLSearchParams({ next: path }).toString()}`;
}
