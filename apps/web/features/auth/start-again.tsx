'use client';

import { Fragment, useEffect, useState, type ReactNode } from 'react';

/**
 * Next keeps a page we left, hidden, with everything typed in it. This empties it instead: nobody
 * finds a password there on a shared computer, and coming back never shows an old error or step.
 */
export function StartAgainWhenLeft({ children }: { children: ReactNode }) {
  const [visit, setVisit] = useState(0);
  // The cleanup also runs when the page is hidden. A new key makes the children new
  useEffect(() => () => setVisit((count) => count + 1), []);
  return <Fragment key={visit}>{children}</Fragment>;
}
