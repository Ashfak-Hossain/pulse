import { cn } from '@pulse/ui/cn';
import { Cng, type Rider } from '@pulse/ui/cng';
import { Logo } from '@pulse/ui/logo';
import type { ReactNode } from 'react';
import { SkipIfSignedIn } from './skip-if-signed-in';

const PANELS = {
  yellow: 'bg-live text-live-foreground',
  green: 'bg-[#075c39] text-white',
} as const;

type AuthPageProps = {
  children: ReactNode;
  panel: keyof typeof PANELS;
  headline: string;
  seats: readonly [Rider | null, Rider | null, Rider | null];
  /** For the box around the form. */
  className?: string;
};

/** A form on the left and, on a wide screen, the CNG on the right. */
export function AuthPage({ children, panel, headline, seats, className }: AuthPageProps) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[17fr_19fr]">
      <SkipIfSignedIn />
      <main className="px-5 py-8 sm:px-18 sm:py-12">
        <Logo className="flex h-8 text-[1.8rem]/none" />
        <div className={cn('mt-14 max-w-105', className)}>{children}</div>
      </main>
      {/* scheme-light: the panel is the same in both themes, so the CNG keeps its dark wheels */}
      <aside className={cn('relative hidden overflow-hidden scheme-light lg:block', PANELS[panel])}>
        <p className="mx-14 mt-13 max-w-140 text-[2.75rem]/12 font-bold tracking-[-0.8px]">
          {headline}
        </p>
        <Cng
          className="absolute top-53 left-1/5 w-[82%]"
          onGreen={panel === 'green'}
          seats={seats}
        />
      </aside>
    </div>
  );
}
