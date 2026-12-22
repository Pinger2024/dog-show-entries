import { Suspense } from 'react';
import { requireRole } from '@/lib/auth-utils';
import { ProspectsList } from './prospects-list';

export const metadata = { title: 'Clubs to contact' };

export default async function ProspectsPage() {
  await requireRole('admin');
  return (
    <Suspense fallback={null}>
      <ProspectsList />
    </Suspense>
  );
}
