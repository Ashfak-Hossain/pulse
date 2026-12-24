'use client';

import { useEffect } from 'react';
import { refreshSession } from '@/lib/api';
import { loadPage } from '@/lib/load-page';
import { nextPath } from '@/lib/next-path';

/**
 * Leaves sign-in or register when the 30-day sign-in still works. proxy.ts already did so for a live
 * one, but only the browser can renew. Shows nothing.
 */
export function SkipIfSignedIn() {
  useEffect(() => {
    refreshSession()
      .then((signedIn) => {
        if (signedIn) loadPage(nextPath(window.location.search));
      })
      // The API cannot say, so the form stays
      .catch(() => undefined);
  }, []);
  return null;
}
