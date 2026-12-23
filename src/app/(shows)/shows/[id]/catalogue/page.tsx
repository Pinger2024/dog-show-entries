import { getCurrentUser } from '@/lib/auth-utils';
import { CataloguePage } from './catalogue-page';

/** Whose page it is travels in the page, so a copy kept on a phone still knows
 *  with no signal to ask. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, user] = await Promise.all([params, getCurrentUser()]);
  return <CataloguePage idOrSlug={id} userId={user?.id ?? null} />;
}
