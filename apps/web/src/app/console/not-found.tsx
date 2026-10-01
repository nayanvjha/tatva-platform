import Link from 'next/link';
import { NotAvailable } from '@/components/states/NotAvailable';

export default function ConsoleNotFound() {
  return (
    <NotAvailable
      title="This page is not available"
      code="NOT_FOUND"
      action={<Link href="/">Back to Today</Link>}
    >
      Check the address, or choose a section from the menu.
    </NotAvailable>
  );
}
