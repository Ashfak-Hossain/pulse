import type { Me } from '@pulse/contracts';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';

// The same as in next.config.ts, but read when the server starts: set it for the build too
const API_URL = process.env.API_URL ?? 'http://127.0.0.1:4000';

/**
 * Reads from our API while a page renders on the server, as the person asking for the page. It
 * cannot renew their sign-in (the 30-day cookie is never sent to pages), so a 401 goes through
 * /continue, where the browser can. That ends at the home page: code here cannot tell which page is
 * being asked for.
 */
export async function serverApi<Answer>(path: string): Promise<Answer> {
  const token = (await cookies()).get('pulse_at')?.value ?? '';
  const response = await fetch(API_URL + path, {
    headers: { cookie: `pulse_at=${encodeURIComponent(token)}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });

  if (response.status === 401) redirect('/continue');
  if (!response.ok) throw new Error(`GET ${path} answered ${response.status}`);
  return (await response.json()) as Answer;
}

/** Who is signed in. Cached for one request, so a layout and its page ask the API once. */
export const getMe = cache(() => serverApi<Me>('/me'));
