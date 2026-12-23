import { Button } from '@pulse/ui/button';
import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-5 text-center">
      <h1 className="text-2xl">This page does not exist</h1>
      <p className="text-muted-foreground">The link may be old, or the page is not built yet.</p>
      <Button asChild>
        <Link href="/home">Go to home</Link>
      </Button>
    </main>
  );
}
