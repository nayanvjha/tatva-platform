import { EmptyState } from '@tatva/ui-web/states/EmptyState';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: { absolute: 'Library | Tatva' } };

/** G-03: the library is empty until project assets exist (G-10). */
export default function MemberLibrary() {
  return (
    <EmptyState icon="library" title="Your library is empty" headingLevel={1}>
      Pictures, plans and files from your projects will collect here.
    </EmptyState>
  );
}
