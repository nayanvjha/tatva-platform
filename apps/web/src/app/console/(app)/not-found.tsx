import { PageState } from '@/components/admin/PageState';

/** Not available (admin shell 38.2): the shell stays; "This page isn't available." */
export default function ConsoleNotFound() {
  return (
    <PageState
      eyebrow="Not available"
      title="This page isn't available."
      action={{ href: '/', label: 'Back to Today' }}
      code="NOT_FOUND"
    >
      It may have been removed, or the link may be wrong.
    </PageState>
  );
}
