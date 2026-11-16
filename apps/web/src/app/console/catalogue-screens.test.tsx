import type { CatalogueImportResult } from '@tatva/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/studio/catalogue/import',
  useSearchParams: () => new URLSearchParams(),
}));

const { ImportErrors, ImportForm } = await import('./(app)/studio/catalogue/import/ImportForm');
const { importGate, priceLine, IMPORT_COPY, productProvenance, cellText } =
  await import('@/lib/catalogue-model');
const { navFor } = await import('@/components/admin/nav');

const sha = 'a'.repeat(64);
const check = (over: Partial<CatalogueImportResult> = {}) => ({
  dry_run: true,
  errors: [] as CatalogueImportResult['errors'],
  content_sha256: sha,
  kind: 'products' as const,
  ...over,
});

describe('catalogue import screen (DS-032 task 14)', () => {
  it('Import stays off until a clean check of the same content', () => {
    expect(importGate(null, sha, 'products')).toEqual({
      ready: false,
      why: IMPORT_COPY.checkFirst,
    });
    expect(
      importGate(
        check({ errors: [{ row: 2, column: 'x', code: 'TYPE', message: 'm', value: '' }] }),
        sha,
        'products',
      ).ready,
    ).toBe(false);
    expect(importGate(check(), 'b'.repeat(64), 'products')).toEqual({
      ready: false,
      why: IMPORT_COPY.changed,
    });
    expect(importGate(check(), sha, 'prices').ready).toBe(false);
    expect(importGate(check({ dry_run: false }), sha, 'products').ready).toBe(false);
    expect(importGate(check(), sha, 'products')).toEqual({ ready: true, why: null });
  });

  it('renders the form with Import disabled and the reason beside it', () => {
    const html = renderToStaticMarkup(<ImportForm canAct />);
    expect(html).toContain('Check the file');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>.*?Import<\/button>/s);
    expect(html).toContain('Add a reason first');
    expect(html).toContain('maker_slug,maker_name,product_slug');
  });

  it('Support reads but does not import', () => {
    expect(renderToStaticMarkup(<ImportForm canAct={false} />)).toContain(
      'Operations and Super admins import',
    );
  });

  it('lists each problem row with row, column, a trimmed value and a plain message', () => {
    const long = 'x'.repeat(80);
    const html = renderToStaticMarkup(
      <ImportErrors
        errors={[
          {
            row: 3,
            column: 'size_evidence_ref',
            code: 'SIZE_EVIDENCE_MISSING',
            message: 'Needs evidence.',
            value: '',
          },
          {
            row: 4,
            column: 'width_mm',
            code: 'RANGE',
            message: 'Too small.',
            value: long.slice(0, 60),
          },
        ]}
      />,
    );
    expect(html).toContain('Rows with problems');
    expect(html).toContain('<td>3</td><td>size_evidence_ref</td>');
    expect(html).toContain('Too small.');
    expect(cellText(long)).toHaveLength(60);
  });

  it('words a price with date, source, city and type, never as a quote; sizes name their source', () => {
    expect(
      priceLine({
        observed_on: '2026-11-03',
        source: 'Example Store',
        city: 'bengaluru',
        price_type: 'mrp',
      }),
    ).toBe('Price seen 3 Nov 2026, Example Store, Bengaluru (MRP). Not a quote.');
    expect(productProvenance({ variants: [{ size_provenance: 'demo_template' }] } as never)).toBe(
      'Demo size, edit to match your product',
    );
    expect(
      productProvenance({ variants: [{ size_provenance: 'manufacturer_confirmed' }] } as never),
    ).toBe("Maker's size");
  });

  it('the console nav has Catalogue for Operations and Support', () => {
    for (const role of ['ops', 'support'] as const)
      expect(navFor(role).flatMap((g) => g.items.map((i) => i.href))).toContain(
        '/studio/catalogue',
      );
  });
});
