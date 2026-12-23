import type { Metadata } from 'next';
import { Register } from '@/features/auth/register';

export const metadata: Metadata = { title: 'Create your account' };

export default function RegisterPage() {
  return <Register />;
}
