import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/auth-utils';
import { demoFeatureOn } from '@/lib/demo-features';
import { ClubDetail } from './club-detail';

export default async function ProspectClubPage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole('admin');
  if (!demoFeatureOn('clubsToContact')) notFound();
  const { id } = await params;
  return <ClubDetail id={id} />;
}
