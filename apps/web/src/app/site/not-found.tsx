import Link from 'next/link';
import { NotAvailable } from '@/components/states/NotAvailable';

export default function SiteNotFound() {
  return (
    <NotAvailable
      title="This page is not available"
      code="NOT_FOUND"
      action={<Link href="/">Go to Tatva</Link>}
    >
      The link may be old, or the page may have been removed or no longer be public.
    </NotAvailable>
  );
}
