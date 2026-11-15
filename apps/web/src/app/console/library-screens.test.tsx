import {
  COMMUNITY_SCREENS,
  type LibraryAsset,
  type LibraryAssetList,
  type LibraryDuplicate,
  type LibraryLicence,
  type LibrarySource,
} from '@tatva/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/studio/library',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error('notFound');
  },
}));
const adminGet = vi.fn<(path: string) => Promise<unknown>>();
vi.mock('@/lib/admin-api', () => ({ adminGet: (path: string) => adminGet(path) }));
const role = { current: 'ops' as 'ops' | 'support' | 'super_admin' };
vi.mock('@/lib/admin-session', () => ({
  requireStaff: () => Promise.resolve({ id: 's1', role: role.current }),
  signInAgain: vi.fn(),
}));

const { ToastProvider } = await import('@/components/ui/Toast');
const { AdminApiError } = await import('@/lib/admin-client');
const model = await import('@/lib/library-model');
const { ADMIN_NAV, navFor } = await import('@/components/admin/nav');
const cols = await import('./(app)/studio/library/columns');
const parts = await import('./(app)/studio/library/AssetParts');
const dialogs = await import('./(app)/studio/library/LibraryDialogs');
const { default: LibraryPage } = await import('./(app)/studio/library/page');
const { default: LibraryLoading } = await import('./(app)/studio/library/loading');
const { default: LibraryAssetPage } = await import('./(app)/studio/library/[id]/page');
const { default: SourcesPage } = await import('./(app)/studio/library/sources/page');

const html = (ui: ReactElement) =>
  renderToStaticMarkup(<ToastProvider>{ui}</ToastProvider>)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AT = '2026-11-05T05:00:00.000Z';

const asset = (over: Partial<LibraryAsset> = {}): LibraryAsset => ({
  id: id(1),
  status: 'under_review',
  source_id: id(2),
  licence_id: id(3),
  file_id: id(4),
  reference_url: null,
  original_creator: null,
  provider_asset_id: null,
  title: 'Planted balcony',
  summary: null,
  room_type: 'balcony',
  category_id: id(5),
  research_notes: null,
  trend_label: null,
  home_type_band: null,
  budget_band: null,
  room_size_band: null,
  content_kind: 'editorial',
  product: null,
  quality: null,
  checklist: null,
  studio_design_id: null,
  approved_by_staff: null,
  published_at: null,
  expires_at: null,
  removed_at: null,
  created_by_staff: null,
  created_at: AT,
  updated_at: AT,
  ...over,
});
const source = (over: Partial<LibrarySource> = {}): LibrarySource => ({
  id: id(2),
  channel: 'tatva_editorial',
  name: 'Tatva editorial',
  agreement_ref: null,
  professional_id: null,
  status: 'active',
  notes: null,
  created_by_staff: null,
  created_at: AT,
  updated_at: AT,
  ...over,
});
const licence = (over: Partial<LibraryLicence> = {}): LibraryLicence => ({
  id: id(3),
  source_id: id(2),
  licence_type: 'tatva-assignment',
  rights_holder: 'Tatva Environment',
  creator_name: null,
  original_source_url: null,
  allowed_display: true,
  allowed_commercial: true,
  allowed_edit: true,
  allowed_ai_features: false,
  allowed_ai_training: false,
  attribution_required: true,
  attribution_text: 'Photo for Tatva (test image)',
  attribution_url: null,
  hotlink_only: false,
  starts_at: AT,
  expires_at: null,
  review_due_at: '2027-05-01T00:00:00.000Z',
  takedown_contact: null,
  evidence_file_id: null,
  created_by_staff: null,
  created_at: AT,
  updated_at: AT,
  ...over,
});
const counts = () =>
  Object.fromEntries(
    Object.keys(model.STATUS_LABEL).map((s) => [s, 0]),
  ) as LibraryAssetList['counts'];
const ok = <T,>(data: T) => ({ ok: true, data });

/** Answers the page reads by path. */
function serve(routes: Record<string, unknown>) {
  adminGet.mockImplementation((path: string) => {
    const key = Object.keys(routes).find((k) => path.startsWith(k));
    return Promise.resolve(key ? routes[key] : { ok: false, status: 404 });
  });
}

beforeEach(() => {
  adminGet.mockReset();
  role.current = 'ops';
});

describe('library console model (TC3.5)', () => {
  it('takes its screen ids from COMMUNITY_SCREENS', () => {
    expect(model.LIBRARY_SCREENS.list).toEqual({ id: 'ADM-30', name: COMMUNITY_SCREENS['ADM-30'] });
    expect(model.LIBRARY_SCREENS.asset.id).toBe('ADM-31');
    expect(model.LIBRARY_SCREENS.sources.id).toBe('ADM-32');
    const item = ADMIN_NAV.flatMap((g) => g.items).find((i) => i.href === '/studio/library')!;
    expect(item.screen).toBe('ADM-30');
  });

  it('tabs: All and the thirteen statuses in words; unknown values fall back', () => {
    expect(model.LIBRARY_TABS).toHaveLength(14);
    expect(model.LIBRARY_TABS.map((t) => t.label).slice(0, 3)).toEqual([
      'All',
      'Research reference',
      'Awaiting permission',
    ]);
    expect(model.libraryTab('published')).toBe('published');
    expect(model.libraryTab('nope')).toBe('all');
    expect(model.libraryView('duplicates')).toBe('duplicates');
    expect(model.libraryView(undefined)).toBe('assets');
    expect(model.assetsText(1)).toBe('1 asset');
    expect(model.pairsText(3)).toBe('3 pairs');
  });

  it('per-tab empty lines', () => {
    expect(model.emptyLine('all').title).toBe('No library assets yet.');
    expect(model.emptyLine('published').title).toBe('Nothing is published from the library.');
    expect(model.emptyLine('takedown_requested').title).toBe('No takedown is waiting.');
    expect(model.emptyLine('rejected').title).toBe('No assets are rejected.');
  });

  it('staff moves come from the graph: no system moves, no re-link as a move', () => {
    expect(model.staffMoves('licensed')).toEqual([]);
    expect(model.staffMoves('uploaded')).toEqual([]);
    expect(model.staffMoves('metadata_pending')).toEqual(['under_review']);
    expect(model.staffMoves('under_review')).toEqual(['approved', 'rejected']);
    expect(model.staffMoves('approved')).toEqual(['rejected', 'published']);
    expect(model.staffMoves('published')).toEqual(['removed']);
    expect(model.staffMoves('takedown_requested')).toEqual(['removed']);
    expect(model.staffMoves('removed')).toEqual([]);
    expect(model.staffMoves('research_reference')).toEqual(['awaiting_permission']);
  });

  it('refusal items and import refusals in words, never codes', () => {
    expect(model.missingText('licence_hotlink_only')).toBe(
      'The licence allows linking only, never a stored copy.',
    );
    expect(model.missingText('rights_incomplete:review_due_at')).toBe(
      'The rights record is missing review due at.',
    );
    expect(model.missingText('something_new')).toBe('Something this move needs is missing.');
    expect(model.importRefusalText('licensed_content_off')).toBe(
      'Licensed content is switched off, so no import can run.',
    );
    const lines = dialogs.refusalLines(
      new AdminApiError('LIBRARY_TRANSITION_REFUSED', { missing: ['title', 'checklist'] }),
    );
    expect(lines).toEqual(['Add a title.', 'Answer every checklist question.']);
    const list = html(<dialogs.RefusalList lines={lines} />);
    expect(list).toContain('<li>Add a title.</li>');
    expect(list).not.toContain('LIBRARY_TRANSITION_REFUSED');
  });

  it('the nav lists Library after Studio, for Operations and Support', () => {
    for (const r of ['ops', 'support'] as const) {
      const labels = navFor(r).flatMap((g) => g.items.map((i) => i.label));
      expect(labels.indexOf('Library')).toBe(labels.indexOf('Studio') + 1);
    }
  });
});

describe('library columns and parts (TC3.5)', () => {
  it('asset columns, status pills and the duplicate mark', () => {
    const c = cols.assetColumns(new Map([[id(2), source()]]), new Map());
    expect(c.map((x) => x.key)).toEqual([
      'title',
      'status',
      'source',
      'kind',
      'category',
      'duplicate',
      'updated',
    ]);
    expect(c.find((x) => x.key === 'source')!.render(asset())).toBe('Tatva editorial');
    expect(
      c.find((x) => x.key === 'duplicate')!.render(asset({ quality: { duplicate_of: id(9) } })),
    ).toBe('Marked');
    expect(
      c
        .find((x) => x.key === 'title')!
        .render(asset({ title: null, status: 'research_reference' })),
    ).toBe('Research reference');
    expect(html(<cols.LibraryStatusPill status="takedown_requested" />)).toContain(
      'Takedown requested',
    );
    expect(html(<cols.LibraryStatusPill status="published" />)).toContain('Published');
  });

  it('duplicate and licence columns read in words', () => {
    const d: LibraryDuplicate = {
      asset_id: id(1),
      asset_status: 'under_review',
      asset_title: 'Planted balcony',
      file_id: id(4),
      other_kind: 'removed',
      other_id: id(8),
      other_asset_id: null,
      match: 'near',
      distance: 3,
      marked: true,
    };
    const dc = cols.duplicateColumns();
    expect(dc.find((x) => x.key === 'other')!.render(d)).toBe('Removed content');
    expect(dc.find((x) => x.key === 'match')!.render(d)).toBe('Near, 3 bits apart');
    const lc = cols.licenceColumns(new Map([[id(2), source()]]), null);
    expect(lc.find((x) => x.key === 'use')!.render(licence({ hotlink_only: true }))).toBe(
      'Link only',
    );
    expect(lc.find((x) => x.key === 'use')!.render(licence())).toBe('Display, Commercial');
  });

  it('a reference URL is shown as text, never as a link or an image', () => {
    const out = html(<parts.ReferenceText url="https://www.pinterest.com/pin/123" />);
    expect(out).toContain('https://www.pinterest.com/pin/123');
    expect(out).not.toContain('<img');
    expect(out).not.toContain('<a ');
    expect(out).not.toContain('src=');
  });

  it('the rights panel lists missing rights fields one by one', () => {
    const out = html(
      <parts.RightsPanel
        source={source()}
        licence={licence()}
        file={{
          id: id(4),
          source_kind: 'licensed',
          scan_status: 'clean',
          moderation_status: 'pending',
          width: 2400,
          height: 1600,
          rights: null,
          rights_complete: false,
          rights_missing: ['author', 'licence_record_id'],
        }}
      />,
    );
    expect(out).toContain('Tatva assignment');
    expect(out).toContain('Photo for Tatva (test image)');
    expect(out).toContain('The rights record is missing author.');
    expect(out).toContain('The rights record is missing licence record id.');
  });
});

describe('ADM-31 controls by role (TC3.5)', () => {
  it('the moves the graph allows, as buttons', () => {
    const out = html(<dialogs.AssetMoves asset={asset({ status: 'approved' })} canAct />);
    expect(out).toContain('>Publish<');
    expect(out).toContain('>Reject<');
    expect(out).not.toContain('>Approve<');
    expect(html(<dialogs.AssetMoves asset={asset({ status: 'removed' })} canAct />)).toContain(
      'No staff move is open from removed.',
    );
  });

  it('Support sees every control locked with the role line', () => {
    const out = html(<dialogs.AssetMoves asset={asset()} canAct={false} />);
    expect(out).toContain('Requires Ops role');
    expect(out).toContain('disabled');
    expect(html(<dialogs.ClearDuplicate asset={asset()} canAct={false} />)).toContain(
      'Requires Ops role',
    );
    expect(html(<dialogs.EditDetails asset={asset()} categories={[]} canAct={false} />)).toContain(
      'Requires Ops role',
    );
    expect(html(<dialogs.AddAsset canAct={false} sources={[]} licences={[]} />)).toContain(
      'Requires Ops role',
    );
  });

  it('upload only while licensed; re-link only once approved; import for Super admins', () => {
    expect(
      html(<dialogs.UploadPhoto asset={asset({ status: 'licensed', file_id: null })} canAct />),
    ).toContain('Upload photo');
    expect(html(<dialogs.UploadPhoto asset={asset()} canAct />)).not.toContain('Upload photo');
    expect(
      html(<dialogs.Relink asset={asset({ status: 'published' })} licences={[]} canAct />),
    ).toContain('Re-link licence');
    expect(html(<dialogs.Relink asset={asset()} licences={[]} canAct />)).not.toContain('Re-link');
    expect(html(<dialogs.StartImport canImport={false} sources={[]} licences={[]} />)).toContain(
      'Requires Super admin role',
    );
    expect(html(<dialogs.StartImport canImport sources={[]} licences={[]} />)).toContain(
      'Start import',
    );
  });
});

describe('ADM-30 to ADM-32 pages (TC3.5)', () => {
  const common = {
    '/studio/library/sources': ok({ data: [source()] }),
    '/studio/library/licences': ok({ data: [licence()] }),
    '/studio/categories': ok({ data: [] }),
  };

  it('ADM-30: status tabs with counts, the rows linking to ADM-31', async () => {
    serve({
      ...common,
      '/studio/library/assets': ok({
        data: [asset()],
        total: 1,
        page: 1,
        counts: { ...counts(), under_review: 1, published: 2 },
      }),
    });
    const out = html(await LibraryPage({ searchParams: Promise.resolve({}) }));
    expect(out).toContain('aria-label="All, 3"');
    expect(out).toContain('aria-label="Under review, 1"');
    expect(out).toContain('aria-label="Published, 2"');
    expect(out).toContain(`href="/studio/library/${id(1)}"`);
    expect(out).toContain('1 asset');
    expect(out).toContain('Sources and licences');
  });

  it('ADM-30: the per-tab empty line and the load failure with retry', async () => {
    serve({
      ...common,
      '/studio/library/assets': ok({ data: [], total: 0, page: 1, counts: counts() }),
    });
    const empty = html(
      await LibraryPage({ searchParams: Promise.resolve({ status: 'takedown_requested' }) }),
    );
    expect(empty).toContain('No takedown is waiting.');
    serve({ ...common, '/studio/library/assets': { ok: false, status: 500 } });
    const failed = html(await LibraryPage({ searchParams: Promise.resolve({}) }));
    expect(failed).toContain("We couldn't load the library.");
    expect(failed).toContain('Try again');
  });

  it('ADM-30: skeleton rows while loading', () => {
    const out = html(<LibraryLoading />);
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain('Library assets, loading');
  });

  it('ADM-30: the duplicates view', async () => {
    serve({
      ...common,
      '/studio/library/duplicates': ok({ data: [], total: 0, page: 1 }),
    });
    const out = html(await LibraryPage({ searchParams: Promise.resolve({ view: 'duplicates' }) }));
    expect(out).toContain('No duplicates found.');
  });

  it('ADM-31: the asset, its rights panel, history and moves; a reference URL as text', async () => {
    serve({
      ...common,
      '/studio/library/assets/': ok({
        asset: asset({
          status: 'research_reference',
          file_id: null,
          source_id: null,
          licence_id: null,
          reference_url: 'https://www.instagram.com/p/xyz',
          title: null,
        }),
        source: null,
        licence: null,
        file: null,
        events: [
          {
            id: 1,
            asset_id: id(1),
            from_status: null,
            to_status: 'research_reference',
            actor_type: 'staff',
            staff_id: id(9),
            reason: 'Found in a trend board',
            details: null,
            created_at: AT,
          },
        ],
      }),
    });
    const out = html(await LibraryAssetPage({ params: Promise.resolve({ id: id(1) }) }));
    expect(out).toContain('https://www.instagram.com/p/xyz');
    expect(out).not.toContain('src="https://www.instagram.com');
    expect(out).not.toContain('href="https://www.instagram.com');
    expect(out).toContain('Created as research reference');
    expect(out).toContain('Found in a trend board');
    expect(out).toContain('Ask for permission');
    expect(out).toContain('No source yet.');
  });

  it('ADM-31: not found and a failed read', async () => {
    serve({ ...common });
    const missing = html(await LibraryAssetPage({ params: Promise.resolve({ id: id(1) }) }));
    expect(missing).toContain('Asset not found');
    serve({ ...common, '/studio/library/assets/': { ok: false, status: 503 } });
    const failed = html(await LibraryAssetPage({ params: Promise.resolve({ id: id(1) }) }));
    expect(failed).toContain("We couldn't load this asset");
  });

  it('ADM-32: two tables with their create forms; licence edits for Operations only', async () => {
    serve(common);
    const out = html(await SourcesPage());
    expect(out).toContain('Library sources');
    expect(out).toContain('Library licences');
    expect(out).toContain('Add source');
    expect(out).toContain('Add licence');
    expect(out).toContain('Edit dates');
    expect(out).toContain('Requires Super admin role');
    role.current = 'support';
    const support = html(await SourcesPage());
    expect(support).not.toContain('Edit dates');
    expect(support).toContain('Requires Ops role');
    serve({
      '/studio/library/sources': { ok: false, status: 500 },
      '/studio/library/licences': ok({ data: [] }),
    });
    role.current = 'ops';
    expect(html(await SourcesPage())).toContain("We couldn't load the sources.");
  });
});
