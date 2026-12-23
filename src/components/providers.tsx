'use client';

import { SessionProvider } from 'next-auth/react';
import { TRPCProvider } from '@/lib/trpc/provider';
import { PhoneGuard } from '@/components/steward/phone-guard';

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <TRPCProvider>
        <PhoneGuard />
        {children}
      </TRPCProvider>
    </SessionProvider>
  );
}
