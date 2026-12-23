import { Cng } from '@pulse/ui/cng';
import { Logo } from '@pulse/ui/logo';
import type { Metadata } from 'next';
import { SignIn } from '@/features/auth/sign-in';

export const metadata: Metadata = { title: 'Sign in' };

export default function SignInPage() {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[17fr_19fr]">
      <main className="px-5 py-8 sm:px-18 sm:py-12">
        <Logo className="flex h-8 text-[1.8rem]/none" />
        <div className="mt-14 max-w-105 lg:mt-37.5">
          <SignIn />
        </div>
      </main>
      {/* Yellow in both themes, so the drawing on it keeps its daylight colours too */}
      <aside className="relative hidden overflow-hidden bg-live text-live-foreground scheme-light lg:block">
        <p className="mx-14 mt-13 max-w-140 text-[2.75rem]/12 font-bold tracking-[-0.8px]">
          Your 8:30 class has other people on your road.
        </p>
        <Cng
          className="absolute top-53 left-1/5 w-[82%]"
          seats={[
            { initials: 'NT', tone: 'pink' },
            { initials: 'AE', tone: 'green' },
            { initials: 'SR', tone: 'blue' },
          ]}
        />
      </aside>
    </div>
  );
}
