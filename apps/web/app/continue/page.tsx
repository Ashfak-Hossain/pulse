import { Logo } from '@pulse/ui/logo';
import type { Metadata } from 'next';
import { RenewSignIn } from '@/features/auth/renew-sign-in';

export const metadata: Metadata = { title: 'One moment' };

export default function ContinuePage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 px-5 text-center">
      <h1>
        <Logo />
      </h1>
      <RenewSignIn />
    </main>
  );
}
