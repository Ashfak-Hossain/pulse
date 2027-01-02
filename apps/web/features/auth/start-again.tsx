'use client';

import { Fragment, useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';

type StartAgainWhenLeftProps = {
  children: ReactNode;
  /** When the page is shown again, for one whose data may have changed by then. */
  onReturn?: () => void;
};

/**
 * Next keeps a page we left, hidden, with everything typed in it. This empties it instead: nobody
 * finds a password there on a shared computer, and coming back never shows an old error or step.
 */
export function StartAgainWhenLeft({ children, onReturn }: StartAgainWhenLeftProps) {
  const [visit, setVisit] = useState(0);
  const wasLeft = useRef(false);
  const returned = useEffectEvent(() => onReturn?.());

  useEffect(() => {
    // A new key makes the children new
    const startAgain = () => setVisit((count) => count + 1);
    // Back from another site: the browser may show the page exactly as it was left
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      startAgain();
      returned();
    };
    if (wasLeft.current) returned();
    window.addEventListener('pageshow', onPageShow);
    // Also runs when Next hides the page
    return () => {
      wasLeft.current = true;
      window.removeEventListener('pageshow', onPageShow);
      startAgain();
    };
  }, []);
  return <Fragment key={visit}>{children}</Fragment>;
}
