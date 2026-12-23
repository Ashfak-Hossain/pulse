'use client';

import { useEffect } from 'react';
import { onPersonChanged } from '@/lib/other-tabs';

/** Reloads the page when someone signs in or out in another tab. Shows nothing. */
export function FollowOtherTabs() {
  useEffect(() => onPersonChanged(() => window.location.reload()), []);
  return null;
}
