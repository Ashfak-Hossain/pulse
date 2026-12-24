import { useEffect, useEffectEvent } from 'react';
import { createStore } from 'zustand/vanilla';

/**
 * The email last typed on sign-in, register or forgot password, so the other two start with it.
 * Only in memory. Never put a password here: that stays in its form.
 */
export const typedEmailStore = createStore(() => ({ email: '' }));

/** Hands over that email each time the page appears, not only the first time: Next keeps the page. */
export function useEmailFromOtherPages(fill: (email: string) => void): void {
  const onShow = useEffectEvent(() => {
    const { email } = typedEmailStore.getState();
    if (email) fill(email);
  });
  useEffect(() => onShow(), []);
}
