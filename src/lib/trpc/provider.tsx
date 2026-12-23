'use client';

import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { httpBatchLink, httpLink, splitLink } from '@trpc/client';
import superjson from 'superjson';
import { SAVED_BY_HEADER } from '@/lib/steward-page-stores';
import { trpc } from './client';

function getBaseUrl() {
  if (typeof window !== 'undefined') return '';
  if (process.env.RENDER_EXTERNAL_URL) return process.env.RENDER_EXTERNAL_URL;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return `http://localhost:${process.env.PORT ?? 3000}`;
}

const url = `${getBaseUrl()}/api/trpc`;
const source = { 'x-trpc-source': 'react' };

export function TRPCProvider({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30 * 1000,
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  const [trpcClient] = useState(() =>
    trpc.createClient({
      links: [
        splitLink({
          // Saves kept on a steward's phone say whose they are (lib/steward-outbox.ts).
          // Never batched: two stewards' saves in one request would share a name.
          condition: (op) => typeof op.context[SAVED_BY_HEADER] === 'string',
          true: httpLink({
            url,
            transformer: superjson,
            headers: ({ op }) => ({ ...source, [SAVED_BY_HEADER]: String(op.context[SAVED_BY_HEADER]) }),
          }),
          false: httpBatchLink({ url, transformer: superjson, headers: () => source }),
        }),
      ],
    })
  );

  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </trpc.Provider>
  );
}
