import { Logo } from '@pulse/ui/logo';
import { Suspense, type ReactNode } from 'react';
import { FollowOtherTabs } from '@/features/auth/follow-other-tabs';
import { Account } from '@/features/frame/account';
import { Loading } from '@/features/frame/loading';
import { BottomTabs, SidebarNav } from '@/features/frame/nav';
import { getMe } from '@/lib/server-api';

/**
 * The frame around every signed-in page: a sidebar, or tabs at the bottom of a phone. The Suspense
 * parts need the request, so the rest is prebuilt and shows at once.
 *
 * A new page brings its own <main> with its padding, and a loading.tsx like the one in home/: the
 * Loading here only shows on the first load, not when moving between pages.
 */
export default function RiderLayout({ children }: LayoutProps<'/'>) {
  return (
    <div className="lg:flex">
      <aside className="sticky top-0 hidden h-dvh w-58 shrink-0 flex-col overflow-y-auto bg-sidebar px-4 pt-7 pb-3 lg:flex">
        <Logo className="mb-7.5 px-3 text-sidebar-accent-foreground" />
        <Suspense>
          <SidebarNav />
        </Suspense>
        <div className="mt-auto pt-4">
          <Suspense>
            <Account />
          </Suspense>
        </div>
      </aside>
      {/* On a phone, room for the tabs that cover the bottom */}
      <div className="min-w-0 flex-1 pb-[calc(4.75rem+env(safe-area-inset-bottom))] lg:pb-0">
        <Suspense fallback={<Loading />}>
          <SignedIn>{children}</SignedIn>
        </Suspense>
      </div>
      <Suspense>
        <BottomTabs />
      </Suspense>
      <FollowOtherTabs />
    </div>
  );
}

// Asks the API before showing a page: the cookie may belong to a session ended on another device
async function SignedIn({ children }: { children: ReactNode }) {
  await getMe();
  return children;
}
