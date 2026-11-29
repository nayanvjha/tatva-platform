import Link from 'next/link';
import {
  CATALOGUE_BRANDS_PATH,
  CATALOGUE_FINISHES_PATH,
  CATALOGUE_IMPORT_PATH,
  CATALOGUE_IMPORTS_PATH,
  CATALOGUE_PATH,
  CATALOGUE_REVIEW_PATH,
  CATALOGUE_RIGHTS_PATH,
  CATALOGUE_SOURCES_PATH,
  SUPPLIERS_PATH,
} from '@/lib/catalogue-model';
import { DESIGN_ASSETS_PATH } from '@/lib/design-assets-model';

const LINKS: readonly [string, string][] = [
  [CATALOGUE_PATH, 'All products'],
  [CATALOGUE_REVIEW_PATH, 'Review queue'],
  [SUPPLIERS_PATH, 'Suppliers'],
  [CATALOGUE_SOURCES_PATH, 'Sources and permissions'],
  [CATALOGUE_RIGHTS_PATH, 'Rights and end dates'],
  [CATALOGUE_BRANDS_PATH, 'Brands'],
  [CATALOGUE_IMPORTS_PATH, 'Supplier imports'],
  [CATALOGUE_IMPORT_PATH, 'Import a file'],
  [CATALOGUE_FINISHES_PATH, 'Finishes'],
  [DESIGN_ASSETS_PATH, 'Design assets'],
];

/** The catalogue's sections (EC-004), as a line of links under each page title. */
export function CatalogueLinks({ here }: { here: string }) {
  return (
    <>
      {LINKS.filter(([href]) => href !== here).map(([href, label], i) => (
        <span key={href}>
          {i > 0 ? ' · ' : null}
          <Link href={href}>{label}</Link>
        </span>
      ))}
    </>
  );
}
