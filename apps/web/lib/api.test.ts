import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { errorMessage } from './error-message';
import { loadPage } from './load-page';

vi.mock('./load-page', () => ({ loadPage: vi.fn() }));

type Answer = { status: number; body?: unknown; headers?: Record<string, string> };

/**
 * Stands in for `fetch`. Each path answers its list in order, then keeps repeating the last one.
 * Returns the calls made, as `POST /api/…` and the parsed body.
 */
function fakeApi(answers: Record<string, [Answer, ...Answer[]]>) {
  const calls: { request: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', (path: string, init: RequestInit = {}) => {
    const request = `${init.method ?? 'GET'} ${path}`;
    const queue = answers[request];
    if (!queue) return Promise.reject(new Error(`No answer set for ${request}`));

    calls.push({ request, body: JSON.parse((init.body as string | undefined) ?? 'null') });
    const { status, body, headers } = queue.length > 1 ? (queue.shift() as Answer) : queue[0];
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return Promise.resolve(new Response(status === 204 ? null : text, { status, headers }));
  });
  return calls;
}

const failure = (path: string) => api('POST', path).catch((error: unknown) => error);

describe('api', () => {
  it('sends JSON and returns the answer', async () => {
    const calls = fakeApi({ 'POST /api/things': [{ status: 200, body: { id: 1 } }] });
    await expect(api('POST', '/things', { name: 'a' })).resolves.toEqual({ id: 1 });
    expect(calls).toEqual([{ request: 'POST /api/things', body: { name: 'a' } }]);
  });

  it('returns nothing for a 204', async () => {
    fakeApi({ 'POST /api/things': [{ status: 204 }] });
    await expect(api('POST', '/things')).resolves.toBeUndefined();
  });

  it('turns a 429 into how long to wait', async () => {
    const body = { statusCode: 429, error: 'Too Many Requests', message: 'Too many requests' };
    fakeApi({ 'POST /api/things': [{ status: 429, body, headers: { 'retry-after': '1501' } }] });
    const error = await failure('/things');
    expect(error).toMatchObject({ status: 429, message: 'Too many requests', retryAfterSec: 1501 });
    expect(errorMessage(error)).toBe('Too many tries. Try again in 26 minutes.');
  });

  it('passes on our own name for an error', async () => {
    const body = { statusCode: 409, error: 'Conflict', message: 'Taken', code: 'ACCOUNT_EXISTS' };
    fakeApi({ 'POST /api/things': [{ status: 409, body }] });
    expect(await failure('/things')).toMatchObject({ status: 409, code: 'ACCOUNT_EXISTS' });
  });

  it('survives an answer that is not ours, such as a proxy page', async () => {
    fakeApi({ 'POST /api/things': [{ status: 500, body: 'Internal Server Error' }] });
    const error = await failure('/things');
    expect(error).toMatchObject({ status: 500 });
    expect(errorMessage(error)).toBe('Something went wrong on our side. Try again in a moment.');
  });

  it('says so when there is no connection', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    expect(errorMessage(await failure('/things'))).toMatch(/^No connection/);
  });
});

describe('api, when the 15-minute cookie has expired', () => {
  const ME = 'GET /api/me';
  const REFRESH = 'POST /api/auth/refresh';
  const expired = { status: 401, body: {} };
  const me = { status: 200, body: { id: 1 } };

  beforeEach(() => {
    vi.mocked(loadPage).mockClear();
    window.history.replaceState(null, '', '/trips?when=past');
  });

  it('renews the sign-in and repeats the request, unseen', async () => {
    const calls = fakeApi({ [ME]: [expired, me], [REFRESH]: [{ status: 204 }] });
    await expect(api('GET', '/me')).resolves.toEqual({ id: 1 });
    expect(calls.map(({ request }) => request)).toEqual([ME, REFRESH, ME]);
    expect(loadPage).not.toHaveBeenCalled();
  });

  // A refresh token used twice ends the whole session
  it('renews once for requests that fail together', async () => {
    const calls = fakeApi({
      [ME]: [expired, expired, expired, expired, expired, me],
      [REFRESH]: [{ status: 204 }],
    });
    await Promise.all(Array.from({ length: 5 }, () => api('GET', '/me')));
    expect(calls.filter(({ request }) => request === REFRESH)).toHaveLength(1);
  });

  it('renews again the next time it is needed', async () => {
    const calls = fakeApi({ [ME]: [expired, me, expired, me], [REFRESH]: [{ status: 204 }] });
    await api('GET', '/me');
    await api('GET', '/me');
    expect(calls.filter(({ request }) => request === REFRESH)).toHaveLength(2);
  });

  it('asks to sign in when the session is over, and remembers the page', async () => {
    fakeApi({ [ME]: [expired], [REFRESH]: [expired] });
    await expect(api('GET', '/me')).rejects.toMatchObject({ status: 401 });
    expect(loadPage).toHaveBeenCalledExactlyOnceWith('/sign-in?next=%2Ftrips%3Fwhen%3Dpast');
  });

  it('does not sign anyone out because the API is down', async () => {
    fakeApi({ [ME]: [expired], [REFRESH]: [{ status: 503, body: 'down' }] });
    await expect(api('GET', '/me')).rejects.toMatchObject({ status: 503 });
    expect(loadPage).not.toHaveBeenCalled();
  });
});
