import { requireAnyRole } from '@/lib/auth-utils';
import { StewardShell } from '@/components/layout/steward-shell';
import { StewardOutboxProvider } from '@/components/steward/steward-outbox';
import { StewardWorker } from '@/components/pwa/steward-worker';

export default async function StewardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireAnyRole(['steward', 'secretary', 'admin']);

  return (
    <StewardOutboxProvider userId={user.id}>
      <StewardWorker />
      <StewardShell user={user}>{children}</StewardShell>
    </StewardOutboxProvider>
  );
}
