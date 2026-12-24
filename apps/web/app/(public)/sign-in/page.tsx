import type { Metadata } from 'next';
import { AuthPage } from '@/features/auth/auth-page';
import { SignIn } from '@/features/auth/sign-in';
import { SkipIfSignedIn } from '@/features/auth/skip-if-signed-in';
import { StartAgainWhenLeft } from '@/features/auth/start-again';

export const metadata: Metadata = { title: 'Sign in' };

export default function SignInPage() {
  return (
    <AuthPage
      className="lg:mt-37.5"
      panel="yellow"
      headline="Your 8:30 class has other people on your road."
      seats={[
        { initials: 'NT', tone: 'pink' },
        { initials: 'AE', tone: 'green' },
        { initials: 'SR', tone: 'blue' },
      ]}
    >
      <SkipIfSignedIn />
      <StartAgainWhenLeft>
        <SignIn />
      </StartAgainWhenLeft>
    </AuthPage>
  );
}
