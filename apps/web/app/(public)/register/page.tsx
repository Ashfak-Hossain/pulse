import type { Metadata } from 'next';
import { Register } from '@/features/auth/register';
import { SkipIfSignedIn } from '@/features/auth/skip-if-signed-in';
import { StartAgainWhenLeft } from '@/features/auth/start-again';

export const metadata: Metadata = { title: 'Create your account' };

export default function RegisterPage() {
  return (
    <>
      <SkipIfSignedIn />
      <StartAgainWhenLeft>
        <Register />
      </StartAgainWhenLeft>
    </>
  );
}
