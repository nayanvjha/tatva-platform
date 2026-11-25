import { notFound, permanentRedirect } from 'next/navigation';
import { siteFeatures } from '@/lib/site-features';
import { designPath, readItem } from '@/lib/web-collections';

export const dynamic = 'force-dynamic';

/** `/designs/{id}` without its slug 301s to the full address. */
export default async function DesignIdOnly({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id) || !(await siteFeatures()).collections) notFound();
  const res = await readItem(id);
  if (res.kind !== 'ok') notFound();
  permanentRedirect(designPath(id, res.data.item.slug));
}
