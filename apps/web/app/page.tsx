import { Button } from '@pulse/ui/button';
import { Cng, type Rider } from '@pulse/ui/cng';
import { Logo } from '@pulse/ui/logo';
import Link from 'next/link';
import { Suspense } from 'react';
import { CampusList } from '@/features/campus/campus-list';

const NT: Rider = { initials: 'NT', tone: 'pink' };
const AE: Rider = { initials: 'AE', tone: 'green' };
const SR: Rider = { initials: 'SR', tone: 'blue' };

const STEPS = [
  {
    time: '7:52',
    title: 'Ask for a ride',
    text: 'Pick a gate and say when. It takes a few seconds.',
    seats: [null, AE, null],
  },
  {
    time: '7:53',
    title: 'Your crew forms',
    text: 'Pulse groups riders on your road every 30 seconds.',
    seats: [NT, AE, null],
  },
  {
    time: '8:10',
    title: 'Leave together',
    text: 'Meet at one stop and share the fare.',
    seats: [NT, AE, SR],
  },
] as const;

export default function LandingPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="bg-live text-live-foreground">
        <div className="mx-auto flex max-w-360 items-center justify-between px-5 py-5 lg:px-20">
          <Logo className="text-[1.8rem]/none" />
          <nav aria-label="Account" className="flex items-center gap-3">
            {/* /home: whoever is signed in goes straight in, and proxy.ts sends the rest to sign in.
                Not prefetched, as most visitors would only fetch that redirect */}
            <Button
              asChild
              variant="ghost"
              size="inline"
              className="text-live-foreground outline-live-foreground hover:text-live-foreground"
            >
              <Link href="/home" prefetch={false}>
                Sign in
              </Link>
            </Button>
            {/* On a phone the same button is just below */}
            <Button asChild variant="dark" className="hidden sm:inline-flex">
              <Link href="/register">Create an account</Link>
            </Button>
          </nav>
        </div>
      </header>
      <main className="flex-1">
        {/* scheme-light: yellow in dark mode too, so the CNG keeps its dark wheels */}
        <div className="bg-live text-live-foreground scheme-light">
          <div className="mx-auto max-w-360 px-5 pt-6 pb-14 lg:px-20 lg:pt-9 lg:pb-19">
            <div className="flex flex-col gap-6 lg:flex-row lg:justify-between">
              <h1 className="max-w-215 text-[2.75rem]/12 font-extrabold tracking-[-1px] text-balance lg:text-wrap lg:text-[4.5rem]/18.5 lg:tracking-[-2px]">
                Three seats, one road, the same 8:30 class
              </h1>
              <div className="lg:mt-1.5 lg:w-95 lg:shrink-0">
                <p className="text-lg/7 lg:text-xl/7.5 lg:font-normal">
                  Pulse finds students near you who are heading to campus at the same time, and puts
                  you in one CNG.
                </p>
                <Button asChild variant="dark" className="mt-5 w-full sm:w-55">
                  <Link href="/register">Create an account</Link>
                </Button>
              </div>
            </div>
            <ol className="mt-14 grid gap-12 md:grid-cols-3 md:gap-10 lg:mt-21">
              {STEPS.map((step) => (
                <li key={step.time} className="flex flex-col items-center text-center">
                  <Cng seats={step.seats} className="w-44 lg:w-59" />
                  <p className="mt-4.5 text-2xl">{step.time}</p>
                  <h2 className="mt-0.5 text-xl">{step.title}</h2>
                  <p className="mt-0.5 max-w-72.5">{step.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>

        <section
          aria-labelledby="campuses"
          className="mx-auto grid w-full max-w-360 gap-x-20 gap-y-6 px-5 py-12 lg:grid-cols-[25rem_1fr] lg:px-20 lg:pt-15 lg:pb-26.5"
        >
          <div>
            <h2 id="campuses" className="text-2xl">
              Where Pulse runs
            </h2>
            <p className="mt-2 text-muted-foreground">
              Sign in with the email your university gave you. Only people from your campus can ride
              with you.
            </p>
          </div>
          <Suspense fallback={<p className="text-muted-foreground lg:pt-2.5">Loading campuses…</p>}>
            <CampusList />
          </Suspense>
        </section>
      </main>

      <footer className="bg-[#0e2a22] text-white">
        <div className="mx-auto flex max-w-360 items-center justify-between gap-4 px-5 py-7 lg:px-20">
          <Logo className="text-[1.32rem]/none" />
          <p className="text-sm text-[#c3d4cb]">A student project at AIUB</p>
        </div>
      </footer>
    </div>
  );
}
