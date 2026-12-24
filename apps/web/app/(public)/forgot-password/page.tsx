import type { Metadata } from 'next';
import { AuthPage } from '@/features/auth/auth-page';
import { ForgotPassword } from '@/features/auth/forgot-password';
import { StartAgainWhenLeft } from '@/features/auth/start-again';

export const metadata: Metadata = { title: 'Choose a new password' };

export default function ForgotPasswordPage() {
  return (
    <AuthPage
      className="lg:mt-27.5"
      panel="yellow"
      headline="Your seat is still yours."
      seats={[
        { initials: 'NT', tone: 'pink' },
        { initials: 'AE', tone: 'green' },
        { initials: 'SR', tone: 'blue' },
      ]}
    >
      <StartAgainWhenLeft>
        <ForgotPassword />
      </StartAgainWhenLeft>
    </AuthPage>
  );
}
