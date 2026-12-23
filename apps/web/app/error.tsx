'use client';

import { Button } from '@pulse/ui/button';

export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-5 text-center">
      <h1 className="text-2xl">We could not load this page</h1>
      <p className="text-muted-foreground">
        Something went wrong on our side. Try again in a moment.
      </p>
      <Button onClick={retry}>Try again</Button>
    </main>
  );
}
