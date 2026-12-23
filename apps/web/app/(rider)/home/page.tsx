import { Button } from '@pulse/ui/button';
import { Cng } from '@pulse/ui/cng';
import { Logo } from '@pulse/ui/logo';
import { RideIcon } from '@pulse/ui/ride-icon';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Account, initials } from '@/features/frame/account';
import { getMe } from '@/lib/server-api';

export const metadata: Metadata = { title: 'Home' };

// Only the empty state for now: classes and rides come once the API can list them
export default async function HomePage() {
  const me = await getMe();
  return (
    <main className="px-5 pt-5 pb-8 lg:px-12 lg:py-10">
      <div className="mb-5 flex items-center justify-between lg:hidden">
        <Logo />
        <Account pictureOnly />
      </div>
      <h1 className="text-2xl wrap-break-word lg:text-4xl">
        {me.firstName ? `Welcome, ${me.firstName}` : 'Welcome to Pulse'}
      </h1>
      <p className="mt-1.5 text-muted-foreground lg:text-lg/6.5">{me.campus.name}</p>

      <section className="mt-7 flex flex-col items-center gap-6 rounded-2xl bg-muted p-5 sm:flex-row sm:gap-12 sm:px-12 sm:py-10">
        <Cng
          className="w-40 shrink-0 sm:w-57.5"
          seats={[null, { initials: initials(me), tone: 'green' }, null]}
        />
        <div className="max-w-115">
          <h2 className="text-2xl">No rides yet</h2>
          <p className="mt-3 text-muted-foreground lg:text-lg/6.5">
            Ask for your first ride and Pulse looks for students on your road. If nobody is close,
            you can still go alone.
          </p>
          <Button asChild className="mt-5 w-full sm:w-fit">
            <Link href="/go">
              <RideIcon />
              Find a ride now
            </Link>
          </Button>
        </div>
      </section>
    </main>
  );
}
