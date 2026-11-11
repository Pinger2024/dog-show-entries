import { requireRole } from '@/lib/auth-utils';
import { ClubDetail } from './club-detail';

export default async function ProspectClubPage({ params }: { params: Promise<{ id: string }> }) {
  await requireRole('admin');
  const { id } = await params;
  return <ClubDetail id={id} />;
}
