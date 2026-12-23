'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

export function Providers({ children }: { children: ReactNode }) {
  // Made per browser tab, not at module level: there the server would share it between users
  const [queryClient] = useState(
    () =>
      new QueryClient({
        // By default a change made offline waits silently until the network is back
        defaultOptions: { mutations: { networkMode: 'always' } },
      }),
  );
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
