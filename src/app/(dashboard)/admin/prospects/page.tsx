import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/auth-utils';
import { demoFeatureOn } from '@/lib/demo-features';
import { ProspectsList } from './prospects-list';

export const metadata = { title: 'Clubs to contact' };

export default async function ProspectsPage() {
  await requireRole('admin');
  if (!demoFeatureOn('clubsToContact')) notFound();
  return (
    <Suspense fallback={null}>
      <ProspectsList />
    </Suspense>
  );
}
