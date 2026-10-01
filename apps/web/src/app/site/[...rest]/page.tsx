import { notFound } from 'next/navigation';

/**
 * Any public path without a page answers 404 inside the public shell. Verified profile pages
 * (/professionals/[slug], P8) will be matched before this catch-all.
 */
export default function SiteCatchAll(): never {
  notFound();
}
