import type { AuthenticatorStatus } from '@pulse/contracts';
import type { Metadata } from 'next';
import { Authenticator } from '@/features/authenticator/authenticator';
import { getMe, serverApi } from '@/lib/server-api';

export const metadata: Metadata = { title: 'Authenticator app' };

export default async function AuthenticatorPage() {
  const [me, status] = await Promise.all([
    getMe(),
    serverApi<AuthenticatorStatus>('/auth/authenticator'),
  ]);
  return (
    <main className="px-5 pt-5 pb-8 lg:px-12 lg:py-10">
      <div className="max-w-115">
        <Authenticator email={me.email} status={status} />
      </div>
    </main>
  );
}
