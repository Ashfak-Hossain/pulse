import { apiErrorSchema } from '@pulse/contracts';
import { loadPage } from './load-page';
import { signInPath } from './next-path';

/** A request the API refused, or that never reached it (status 0). */
export class ApiRequestError extends Error {
  override readonly name = 'ApiRequestError';

  constructor(
    readonly status: number,
    message: string,
    /** How long to wait, on a 429. */
    readonly retryAfterSec?: number,
    /** Our own name for the error, e.g. ACCOUNT_EXISTS, when a screen handles it on its own. */
    readonly code?: string,
  ) {
    super(message);
  }
}

/**
 * Calls our API from the browser. An expired sign-in is renewed on the way; one that is over leads
 * to the sign-in page. The type of the answer is trusted, not parsed: the contracts refuse unknown
 * fields, so parsing would break open tabs the day the API adds one.
 */
export async function api<Answer>(
  method: string,
  path: string,
  body?: unknown,
  init?: RequestInit,
): Promise<Answer> {
  let response = await send(method, path, body, init);
  if (response.status === 401 && (await refreshSession())) {
    response = await send(method, path, body, init);
  }
  if (response.status === 401) {
    loadPage(signInPath(window.location.pathname + window.location.search));
  }

  if (!response.ok) throw await refusal(response);
  // 204 has no body to read
  return (response.status === 204 ? undefined : await response.json()) as Answer;
}

let refreshing: Promise<boolean> | undefined;

/**
 * Swaps the 30-day cookie for new ones. False means the sign-in is over; it throws when the API
 * cannot say. Each refresh token works once, and using it again ends the session, so everyone who
 * asks while one is running gets that same answer.
 */
export function refreshSession(): Promise<boolean> {
  refreshing ??= inTurn(async () => {
    // keepalive: finished even if the page closes, or the browser would be left with a used token
    const response = await send('POST', '/auth/refresh', undefined, { keepalive: true });
    if (response.status === 401) return false;
    if (!response.ok) throw await refusal(response);
    return true;
  }).finally(() => {
    refreshing = undefined;
  });
  return refreshing;
}

// Other tabs share our cookies: the next one waits, then sends the new token, not the used one.
// Browsers only offer locks on https and localhost
function inTurn(refresh: () => Promise<boolean>): Promise<boolean> {
  if (!('locks' in navigator)) return refresh();
  return navigator.locks.request('pulse-refresh', refresh);
}

async function send(
  method: string,
  path: string,
  body?: unknown,
  init?: RequestInit,
): Promise<Response> {
  try {
    return await fetch(`/api${path}`, {
      // Other tabs may be waiting for this one to finish
      signal: AbortSignal.timeout(30_000),
      ...init,
      method,
      ...(body !== undefined && {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  } catch {
    throw new ApiRequestError(0, 'The API could not be reached');
  }
}

async function refusal(response: Response): Promise<ApiRequestError> {
  // A proxy in front of a stopped API answers with plain text, not our JSON
  const body = apiErrorSchema.safeParse(await response.json().catch(() => undefined));
  const retryAfterSec = Number(response.headers.get('retry-after'));
  return new ApiRequestError(
    response.status,
    body.success ? body.data.message : response.statusText,
    retryAfterSec > 0 ? retryAfterSec : undefined,
    body.data?.code,
  );
}
