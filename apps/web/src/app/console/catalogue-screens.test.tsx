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
const { approveBlock, permittedUses } = await import('@/lib/catalogue-model');
const { bodyOf, CatalogueWrite } = await import('./(app)/studio/catalogue/CatalogueWrite');
const { DataStateLabel } = await import('@/components/ui/DataStateLabel');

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

describe('EC-004 catalogue review screens', () => {
  it('names why a product cannot be approved yet, in plain words', () => {
    const base = { review_state: 'in_review', status: 'active', maker_slug: 'acme' } as const;
    expect(approveBlock({ ...base, source: null })).toBe(
      'Choose where this product comes from first.',
    );
    expect(
      approveBlock({
        ...base,
        source: { id: 'x', name: 'Sheet', kind: 'supplier_sheet', permission_on_file: false },
      }),
    ).toContain('no written permission on file');
    expect(
      approveBlock({
        ...base,
        source: { id: 'x', name: 'Sheet', kind: 'supplier_sheet', permission_on_file: true },
      }),
    ).toBeNull();
    expect(approveBlock({ ...base, maker_slug: 'tatva-demo', source: null })).toBe(
      'Demo templates are fixed.',
    );
  });

  it('says what a written permission allows', () => {
    const none = {
      allow_display: false,
      allow_download: false,
      allow_transform: false,
      allow_commercial: false,
      allow_ai_training: false,
    };
    expect(permittedUses(none)).toBe('Nothing allowed');
    expect(permittedUses({ ...none, allow_display: true, allow_commercial: true })).toBe(
      'Show, use commercially',
    );
  });

  it('shows each data state as an icon and a word', () => {
    for (const [state, word] of [
      ['verified', 'Verified'],
      ['indicative', 'Indicative'],
      ['unverified', 'Unverified'],
      ['unavailable', 'Unavailable'],
      ['discontinued', 'Discontinued'],
    ] as const) {
      const html = renderToStaticMarkup(<DataStateLabel state={state} />);
      expect(html).toContain(word);
      expect(html).toContain('<svg');
    }
  });

  it('builds the request body from the form, nesting one size for a new product', () => {
    expect(
      bodyOf(
        [
          { name: 'name', label: 'Name', kind: 'text' },
          { name: 'note', label: 'Note', kind: 'text', nullable: true },
          { name: 'styles', label: 'Styles', kind: 'list' },
          { name: 'allow_display', label: 'Show', kind: 'checkbox' },
          { name: 'width_mm', label: 'Width', kind: 'number' },
          { name: 'code', label: 'Code', kind: 'text' },
        ],
        {
          name: ' Bed ',
          note: '',
          styles: 'japandi, minimal',
          allow_display: true,
          width_mm: '1600',
          code: 'q',
        },
        { expected_version: 2 },
        'product',
      ),
    ).toEqual({
      expected_version: 2,
      name: 'Bed',
      note: null,
      styles: ['japandi', 'minimal'],
      allow_display: true,
      variants: [{ width_mm: 1600, code: 'q' }],
    });
  });

  it('a write button renders for Operations and nothing for Support', () => {
    const props = {
      label: 'Approve',
      title: 'Approve',
      body: 'b',
      method: 'POST' as const,
      path: '/x',
      response: 'productDetail' as const,
    };
    expect(renderToStaticMarkup(<CatalogueWrite {...props} />)).toContain('Approve');
    expect(renderToStaticMarkup(<CatalogueWrite {...props} canAct={false} />)).toBe('');
  });

  it('the console nav has Suppliers under Ecosystem', () => {
    expect(navFor('ops').flatMap((g) => g.items.map((i) => i.href))).toContain('/suppliers');
  });
});

const { IngestForm, fileBase64 } = await import('./(app)/studio/catalogue/imports/IngestForm');
const { ingestRefusal } = await import('./(app)/studio/catalogue/CatalogueWrite');
const { ingestCounts, ingestErrorCsv, INGEST_TEMPLATE_CSV, PROVENANCE_LABEL } =
  await import('@/lib/catalogue-model');

describe('catalogue imports (EC-005, EC-A-04)', () => {
  const sources = [
    { id: 's1', name: 'TEST sheet', permission_on_file: true, fetch_base_url: null },
    { id: 's2', name: 'TEST no letter', permission_on_file: false, fetch_base_url: null },
  ];

  it('renders the start form with the source choice, the template and the reason gate', () => {
    const html = renderToStaticMarkup(<IngestForm canAct sources={sources} />);
    expect(html).toContain('Choose a source');
    expect(html).toContain('TEST no letter (no written permission on file)');
    expect(html).toContain('Download the sheet template');
    expect(html).toContain('Nothing is copied from a website');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Start the check<\/button>/);
    expect(html).toContain('Choose a source first');
  });

  it('says "not set up yet" when no source has a permission, and support only reads', () => {
    expect(renderToStaticMarkup(<IngestForm canAct sources={[sources[1]!]} />)).toContain(
      'Not set up yet: no source has a written permission on file',
    );
    expect(renderToStaticMarkup(<IngestForm canAct={false} sources={sources} />)).toContain(
      'Operations and Super admins start imports',
    );
  });

  it('words every refusal of D-EC-05 plainly', () => {
    expect(ingestRefusal('no_permission')).toContain('no written permission in force');
    expect(ingestRefusal('no_fetch_use')).toContain('does not allow');
    expect(ingestRefusal('outside_fetch_address')).toContain('not under');
    expect(ingestRefusal('something')).toBe('This import is not allowed for this source.');
  });

  it('counts rows in words and writes a spreadsheet-safe error report', () => {
    expect(
      ingestCounts({
        rows_total: 4,
        rows_ok: 1,
        rows_warned: 1,
        rows_failed: 1,
        rows_duplicate: 1,
      }),
    ).toBe('4 rows: 1 OK, 1 with notes, 1 not imported, 1 already in the catalogue');
    expect(
      ingestCounts({
        rows_total: 0,
        rows_ok: 0,
        rows_warned: 0,
        rows_failed: 0,
        rows_duplicate: 0,
      }),
    ).toBe('No rows read yet');
    const csv = ingestErrorCsv([
      {
        row: 3,
        outcome: 'error',
        messages: [
          { field: 'brand', code: 'FORMULA', severity: 'error', message: '=HYPERLINK("x")' },
        ],
      },
    ]);
    expect(csv.split('\n')[1]).toBe('"3","error","brand","error","FORMULA","\'=HYPERLINK(""x"")"');
    expect(INGEST_TEMPLATE_CSV.startsWith('Brand,Product Name,Category')).toBe(true);
    expect(PROVENANCE_LABEL.supplier_stated).toContain('not confirmed by the maker');
  });

  it('reads a file as base64 in the browser', async () => {
    expect(await fileBase64(new Blob(['Brand,Name\n']))).toBe(
      Buffer.from('Brand,Name\n').toString('base64'),
    );
  });
});
