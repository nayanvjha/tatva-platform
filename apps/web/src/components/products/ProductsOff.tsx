import Link from 'next/link';
import { NotAvailable } from '@/components/states/NotAvailable';
import { NOT_AVAILABLE_COPY } from '@/lib/web-features';

/** Spec 7.6: the product pages while the catalogue is off (no feature names that are not public). */
export function ProductsOff() {
  return (
    <NotAvailable
      title={NOT_AVAILABLE_COPY.title}
      code={NOT_AVAILABLE_COPY.code}
      action={<Link href="/">{NOT_AVAILABLE_COPY.action}</Link>}
    >
      {NOT_AVAILABLE_COPY.body}
    </NotAvailable>
  );
}
