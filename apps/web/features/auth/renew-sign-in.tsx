'use client';

import { Button } from '@pulse/ui/button';
import { useMutation } from '@tanstack/react-query';
import { useEffect } from 'react';
import { refreshSession } from '@/lib/api';
import { errorMessage } from '@/lib/error-message';
import { loadPage } from '@/lib/load-page';
import { nextPath, signInPath } from '@/lib/next-path';

/** Renews the sign-in, then returns to the page in `?next=`. */
export function RenewSignIn() {
  const { mutate, error } = useMutation({
    mutationFn: refreshSession,
    onSuccess: (signedIn) => {
      const next = nextPath(window.location.search);
      loadPage(signedIn ? next : signInPath(next));
    },
  });
  useEffect(() => mutate(), [mutate]);

  if (!error) return <p role="status">One moment…</p>;
  // Not signed out, only unreachable: sending them to sign in would not help
  return (
    <div className="flex flex-col items-center gap-4">
      <p role="alert">{errorMessage(error)}</p>
      <Button variant="secondary" onClick={() => mutate()}>
        Try again
      </Button>
    </div>
  );
}
