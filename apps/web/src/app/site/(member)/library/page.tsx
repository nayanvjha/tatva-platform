import { EmptyState } from '@tatva/ui-web/states/EmptyState';
import type { Metadata } from 'next';
import { SpineLibrary } from '@/components/member/SpineLibrary';
import { filtersFrom } from '@/lib/project-spine';
import { siteFeatures } from '@/lib/site-features';

export const metadata: Metadata = { title: { absolute: 'Library | Tatva' } };

/**
 * G-03: the library was empty until project assets existed. G-10: with `features.project_spine` on,
 * every asset across the member's projects (`GET /me/library`), filtered by kind, source and
 * "Made with Tatva AI"; the filters come from the address.
 */
export default async function MemberLibrary({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if ((await siteFeatures()).projectSpine) {
    const raw = await searchParams;
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(raw)) if (typeof v === 'string') q.set(k, v);
    return <SpineLibrary initial={filtersFrom(q)} />;
  }
  return (
    <EmptyState icon="library" title="Your library is empty" headingLevel={1}>
      Pictures, plans and files from your projects will collect here.
    </EmptyState>
  );
}
