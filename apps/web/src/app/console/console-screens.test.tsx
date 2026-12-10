import type { AdminCategory, AdminLocality, AdminMe, AdminService } from '@tatva/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/categories/abc',
  useSearchParams: () => new URLSearchParams(),
}));

const { AdminShell, badgeName, isCurrent, MAINTENANCE_COPY } =
  await import('@/components/admin/AdminShell');
const { navFor } = await import('@/components/admin/nav');
const { DataTable, loadFailed, noResults } = await import('@/components/ui/DataTable');
const { ReasonDialog, reasonProblem, REASON_MISSING, REASON_SHORT } =
  await import('@/components/admin/ReasonDialog');
const { PageState } = await import('@/components/admin/PageState');
const { ToastProvider } = await import('@/components/ui/Toast');
const { CategoryEditor, conflictLine, editorDialog, COA_LINE, SUPPORT_LINE, LIVE_READ_ONLY } =
  await import('./(app)/categories/[id]/CategoryEditor');
const { ServicesPanel, servicesSummary } = await import('./(app)/categories/[id]/ServicesPanel');
const { versionLine } = await import('./(app)/categories/[id]/EditorHeader');
const { categoryColumns } = await import('./(app)/categories/columns');
const { areaColumns } = await import('./(app)/areas/columns');
const { AreaRowActions, AddLocality, localityErrors, turnOffBody } =
  await import('./(app)/areas/AreaDialogs');
const { imageColumns } = await import('./(app)/images/columns');
const { ReviewActions } = await import('./(app)/images/ReviewActions');

const html = (ui: ReactElement) =>
  renderToStaticMarkup(ui)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
const noop = () => undefined;
/** The "Add service" button itself (secondary, with its plus icon), not the dialog's confirm. */
const hasAddService = (out: string) =>
  /data-icon="add"[^>]*>(<path[^>]*><\/path>)+<\/svg>Add service<\/button>/.test(out);

const me = (role: AdminMe['role']): AdminMe => ({
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Meera Nair',
  email: 'meera@tatva.example',
  role,
  status: 'active',
  totp_enrolled: true,
  session_expires_at: '2099-01-01T00:00:00.000Z',
  idle_expires_at: '2099-01-01T00:00:00.000Z',
  active_grants: [],
});

describe('Console shell', () => {
  it('rail: brand block, groups, the active section, the footer with Sign out', () => {
    const out = html(
      <AdminShell me={me('ops')}>
        <p>page</p>
      </AdminShell>,
    );
    expect(out).toContain('aria-label="Admin"');
    expect(out).toContain('>Operations</span>');
    expect(out).toMatch(/aria-current="page"[^>]*>.*Categories/);
    expect(out).toContain('Meera Nair');
    expect(out).toContain('Sign out');
    expect(out).toContain('Tatva operations console');
    expect(out).toContain('Skip to content');
    expect(out).not.toContain(MAINTENANCE_COPY);
  });

  it('queue badge: neutral when on time, warning past 24 hours, named for screen readers', () => {
    const late = html(
      <AdminShell me={me('ops')} counts={{ '/images': { count: 5, late: 2 } }}>
        <p />
      </AdminShell>,
    );
    expect(late).toContain('aria-label="Image review, 5 waiting, 2 past 24 hours"');
    expect(late).toMatch(/data-late="true"[^>]*>5</);
    const onTime = html(
      <AdminShell me={me('ops')} counts={{ '/images': { count: 2, late: 0 } }}>
        <p />
      </AdminShell>,
    );
    expect(onTime).not.toContain('data-late');
    expect(badgeName('Reports', { count: 2, late: 0 })).toBe('Reports, 2 waiting');
  });

  it('maintenance banner under the top bar', () => {
    const out = html(
      <AdminShell me={me('super_admin')} maintenance>
        <p />
      </AdminShell>,
    );
    expect(out).toContain('Maintenance mode is on. App users see the maintenance screen.');
  });

  it('role-filtered rail: Support sees the queues, People, Categories, Styles, Studio, Library and Feature status', () => {
    const labels = navFor('support').flatMap((g) => g.items.map((i) => i.label));
    expect(labels).toEqual([
      'Today',
      'Image review',
      'Ideas',
      'Removal requests',
      'Reports',
      'People',
      'Categories',
      'Styles',
      'Studio',
      'Library',
      'Catalogue',
      'Rate cards',
      'Feature status',
      'Suppliers',
      'Vastu rules',
      // MVP-T17: support reads the console project list as it reads ADM-PR-01.
      'Projects',
      // W4.01 ADM-PR-02: support reads the overdue snags as it reads ADM-PR-01.
      'Overdue snags',
    ]);
    const today = navFor('ops')[0]!.items[0]!;
    expect(isCurrent(today, '/')).toBe(true);
    expect(isCurrent(today, '/categories')).toBe(false);
    // TC3.5: Library sits under the Studio path; only the deeper item is current there.
    const items = navFor('ops').flatMap((g) => g.items);
    const studio = items.find((i) => i.href === '/studio')!;
    const library = items.find((i) => i.href === '/studio/library')!;
    expect(isCurrent(studio, '/studio')).toBe(true);
    expect(isCurrent(studio, '/studio/library/abc')).toBe(false);
    expect(isCurrent(library, '/studio/library/abc')).toBe(true);
  });
});

type Row = { id: string; name: string; n: number };
const cols = [
  { key: 'name', label: 'Name', render: (r: Row) => r.name },
  { key: 'n', label: 'Version', align: 'end' as const, wide: true, render: (r: Row) => r.n },
];
const table = (over: Partial<Parameters<typeof DataTable<Row>>[0]> = {}) =>
  html(
    <DataTable<Row>
      caption="Sample"
      columns={cols}
      rows={[{ id: 'a', name: 'Architect', n: 3 }]}
      rowKey={(r) => r.id}
      empty={{ kind: 'cleared', title: 'No categories yet.', line: 'Create the first one.' }}
      resultCount="1 category"
      pager={{ range: '1 to 1 of 1' }}
      {...over}
    />,
  );

describe('Table states (admin shell 38.1)', () => {
  it('ready: headers, the count, the pager with Previous and Next disabled at the ends', () => {
    const out = table();
    expect(out).toContain('<th scope="col"');
    expect(out).toContain('1 category');
    expect(out).toContain('1 to 1 of 1');
    expect(out.match(/role="link" aria-disabled="true"/g)).toHaveLength(2);
  });

  it('a column that leaves the list below 1280 is marked; the changed row is highlighted', () => {
    const out = table({ highlight: 'a' });
    expect(out).toMatch(/<tr class="[^"]*changed/);
    expect(out).toMatch(/<th scope="col" class="[^"]*wide/);
  });

  it('loading: five skeleton rows under the real headers; no count, no pager', () => {
    const out = table({ state: 'loading', rows: [] });
    expect(out).toContain('aria-busy="true"');
    expect(out.match(/<tr aria-hidden="true">/g)).toHaveLength(5);
    expect(out).toContain('>Version</th>');
    expect(out).not.toContain('1 category');
    expect(out).not.toContain('Previous');
  });

  it('empty before seeding: the success tick, title and line, inside the table', () => {
    const out = table({ rows: [] });
    expect(out).toContain('data-kind="cleared"');
    expect(out).toContain('No categories yet.');
    expect(out).toContain('colSpan="2"');
    expect(out).not.toContain('Previous');
  });

  it('filtered empty: neutral icon and Clear filters', () => {
    const out = table({ rows: [], empty: noResults('/categories') });
    expect(out).toContain('data-kind="filtered"');
    expect(out).toContain('No results for these filters');
    expect(out).toContain('Clear filters');
  });

  it('load failed: the region error names the read, secondary Try again, headers stay', () => {
    const out = table({
      state: 'error',
      rows: [],
      error: loadFailed("We couldn't load this list.", '/categories'),
    });
    expect(out).toContain('role="alert"');
    expect(out).toContain("We couldn't load this list.");
    expect(out).toContain(
      'Try again. If it keeps failing, tell the developer the time it happened.',
    );
    expect(out).toMatch(/class="[^"]*secondary[^"]*"[^>]*>Try again</);
    expect(out).toContain('>Name</th>');
  });
});

describe('ReasonDialog', () => {
  it('"Reason (required)", the level help and the caption under the buttons', () => {
    const out = html(
      <ReasonDialog
        open={false}
        title="Deactivate Furniture?"
        body="It leaves the category pickers within 60 seconds."
        confirmLabel="Deactivate category"
        confirmLoadingLabel="Deactivating"
        level="C2"
        destructive
        submitting={false}
        error={null}
        onConfirm={noop}
        onClose={noop}
      />,
    );
    expect(out).toContain('role="alertdialog"');
    expect(out).toContain('Reason (required)');
    expect(out).toContain('At least 10 characters. Recorded in the audit log.');
    expect(out).toContain('Add a reason to continue');
    expect(reasonProblem('', 'R')).toBe(REASON_MISSING);
    expect(REASON_MISSING).toBe('Add a reason. It is saved in the audit log.');
    expect(reasonProblem('Copied', 'C2')).toBe(REASON_SHORT);
    expect(reasonProblem('Copied', 'C1')).toBeNull();
  });

  it('saving shows the participle and locks the dialog; a failure is shown inside it', () => {
    const out = html(
      <ReasonDialog
        open={false}
        title="Publish Landscape and Garden?"
        body="x"
        confirmLabel="Publish category"
        confirmLoadingLabel="Publishing"
        level="C1"
        submitting
        error="We couldn't save this change. Nothing was changed. Try again."
        onConfirm={noop}
        onClose={noop}
      />,
    );
    expect(out).toContain('Publishing');
    expect(out).toContain("We couldn't save this change. Nothing was changed. Try again.");
  });
});

const category = (over: Partial<AdminCategory> = {}): AdminCategory => ({
  id: '00000000-0000-4000-8000-0000000000a1',
  slug: 'architect',
  name: 'Architect',
  description: 'Registered architects for new homes, renovations and approvals.',
  status: 'active',
  requires_registration: 'coa',
  target_count: 20,
  version: 3,
  published_at: '2026-10-03T06:00:00.000Z',
  sort_order: 4,
  services_count: 6,
  verified_count: 5,
  updated_at: '2026-10-03T06:00:00.000Z',
  ...over,
});
const svc = (name: string, active: boolean): AdminService => ({
  id: `00000000-0000-4000-8000-${String(name.length).padStart(12, '0')}`,
  category_id: '00000000-0000-4000-8000-0000000000a1',
  slug: name.toLowerCase().replace(/\W+/g, '-'),
  name,
  sort_order: 0,
  active,
  professionals_count: 0,
});
const SERVICES = [svc('Residential architecture', true), svc('Interior architecture', false)];

const editor = (
  role: AdminMe['role'],
  c: AdminCategory | null,
  services: AdminService[] | null = SERVICES,
) =>
  html(
    <ToastProvider>
      <CategoryEditor category={c} role={role} services={services} replacements={[]} />
    </ToastProvider>,
  );

describe('ADM-14 editor', () => {
  it('Architect, Active, Super admin: fields, COA banner, Save changes and Deactivate apart', () => {
    const out = editor('super_admin', category());
    for (const label of [
      'Name',
      'Slug',
      'Description',
      'Sort order',
      'Registration required',
      'Internal target',
    ])
      expect(out).toContain(`>${label}</label>`);
    expect(out).toContain('Fixed after the first save.');
    expect(out).toContain(COA_LINE);
    expect(out).toContain('Internal. Never shown in the apps.');
    expect(out).toContain('>Save changes</button>');
    expect(out).toMatch(/class="[^"]*apart[^"]*"><button[^>]*>Deactivate category</);
    expect(out).toContain('role="switch"');
    expect(out).toContain('aria-label="Residential architecture, active"');
    expect(out).toContain('1 active, 1 off');
  });

  it('Draft, Super admin: Publish category primary, Save draft secondary', () => {
    const out = editor(
      'super_admin',
      category({ status: 'draft', published_at: null, version: 1 }),
    );
    expect(out.indexOf('Publish category')).toBeLessThan(out.indexOf('Save draft'));
    expect(hasAddService(out)).toBe(true);
  });

  it('Draft, Operations: Save draft, Publish disabled with the role line; switches disabled', () => {
    const out = editor('ops', category({ status: 'draft', published_at: null }));
    expect(out).toMatch(/aria-describedby="[^"]+"[^>]*aria-disabled="true"[^>]*>Publish category</);
    expect(out).toContain('Requires Super admin role');
    expect(out).toContain('Switches: Requires Super admin role');
    expect(out).toMatch(/role="switch"[^>]*aria-disabled="true"/);
  });

  it('Active, Operations: fields read-only with the line; actions disabled with the role line', () => {
    const out = editor('ops', category());
    expect(out).toContain(LIVE_READ_ONLY);
    expect(out).toMatch(/aria-disabled="true"[^>]*>Save changes</);
    expect(out).toMatch(/aria-disabled="true"[^>]*>Deactivate category</);
  });

  it('Support: no target field, no switches, no buttons, one line', () => {
    const out = editor('support', category({ target_count: null }));
    expect(out).not.toContain('Internal target');
    expect(out).not.toContain('role="switch"');
    expect(hasAddService(out)).toBe(false);
    expect(out).not.toContain('Save changes');
    expect(out).toContain(SUPPORT_LINE);
    expect(out).toContain('Residential architecture');
  });

  it('Inactive, Super admin: Reactivate category; empty services say what happens', () => {
    const out = editor(
      'super_admin',
      category({ name: 'Furniture', status: 'inactive', requires_registration: null }),
      [],
    );
    expect(out).toContain('Reactivate category');
    expect(out).toContain(
      'No services yet. Professionals in this category skip the services step until you add some.',
    );
    expect(out).not.toContain(COA_LINE);
  });

  it('new category: the slug fills from the name; one action, Save draft', () => {
    const out = editor('ops', null, []);
    expect(out).toContain('Fills from the name until you edit it.');
    expect(out).toContain('>Save draft</button>');
    expect(out).not.toContain('Publish category');
    expect(hasAddService(out)).toBe(false);
  });

  it('every dialog as the sheet writes it', () => {
    expect(editorDialog('saveDraft', 'X', 1)).toMatchObject({
      title: 'Save this draft?',
      body: 'The draft is saved. Nothing changes in the apps.',
      label: 'Save draft',
      level: 'R',
    });
    expect(editorDialog('publish', 'Landscape and Garden', 1)).toMatchObject({
      title: 'Publish Landscape and Garden?',
      body: 'This category appears in the apps within 60 seconds. Professionals can choose it straight away.',
      busy: 'Publishing',
      level: 'C1',
    });
    expect(editorDialog('save', 'Architect', 3)).toMatchObject({
      title: 'Save changes to Architect?',
      body: 'Changes are live in the apps within 60 seconds. This becomes version 4.',
    });
    expect(editorDialog('deactivate', 'Furniture', 1)).toMatchObject({
      title: 'Deactivate Furniture?',
      label: 'Deactivate category',
      level: 'C2',
      danger: true,
    });
    expect(editorDialog('reactivate', 'Furniture', 2)).toMatchObject({
      body: 'It returns to the category pickers within 60 seconds.',
      label: 'Reactivate category',
    });
  });

  it('conflict on save names who and when; header version line', () => {
    expect(conflictLine('Ritu Malhotra', '2026-10-05T09:35:00.000Z')).toBe(
      'This category was changed by Ritu Malhotra at 3:05 pm. Reload to see the current version.',
    );
    expect(versionLine(category())).toBe('Version 3 · published Sat 3 Oct 2026');
    expect(versionLine(category({ status: 'draft', published_at: null }))).toBe(
      'Not published yet',
    );
  });

  it('services summary and list rows', () => {
    expect(servicesSummary(SERVICES)).toBe('1 active, 1 off');
    expect(servicesSummary([])).toBe('None');
    const out = html(
      <ToastProvider>
        <ServicesPanel
          categoryId="00000000-0000-4000-8000-0000000000a1"
          categoryName="Modular"
          categoryStatus="inactive"
          services={SERVICES}
          role="ops"
          offline={false}
          frozen={false}
        />
      </ToastProvider>,
    );
    // Operations cannot add a service to an inactive category.
    expect(hasAddService(out)).toBe(false);
    expect(out).toContain('role="switch"');
  });
});

describe('ADM-14 list columns', () => {
  it('Support has no Target column; Version and Published on leave below 1280', () => {
    const labels = (role: AdminMe['role']) =>
      categoryColumns(role).map((c) => (typeof c.label === 'string' ? c.label : c.key));
    expect(labels('super_admin')).toEqual([
      'Name',
      'Status',
      'Registration',
      'Services',
      'verified',
      'Target',
      'Version',
      'Published on',
    ]);
    expect(labels('support')).not.toContain('Target');
    expect(
      categoryColumns('ops')
        .filter((c) => c.wide)
        .map((c) => c.key),
    ).toEqual(['version', 'published']);
    const published = categoryColumns('ops').find((c) => c.key === 'published')!;
    expect(published.render(category({ status: 'draft', published_at: null }))).toBe('Not yet');
    expect(published.render(category({ published_at: '2026-09-28T06:00:00.000Z' }))).toBe(
      '28 Sep 2026',
    );
  });
});

const locality = (over: Partial<AdminLocality> = {}): AdminLocality => ({
  id: '00000000-0000-4000-8000-0000000000b1',
  city_slug: 'gurugram',
  slug: 'sushant-lok',
  name: 'Sushant Lok',
  zone: 'Central',
  pincode: null,
  sort_order: 8,
  active: true,
  verified_professionals: 8,
  ...over,
});

describe('ADM-15 Areas', () => {
  it('columns: "Not set" for a missing pincode; Slug leaves below 1280; no Actions for Operations', () => {
    const withActions = areaColumns(() => 'x');
    expect(withActions.map((c) => c.key)).toEqual([
      'name',
      'slug',
      'zone',
      'pincode',
      'pros',
      'status',
      'actions',
    ]);
    expect(areaColumns(null).map((c) => c.key)).not.toContain('actions');
    expect(withActions.find((c) => c.key === 'slug')!.wide).toBe(true);
    expect(html(<>{withActions.find((c) => c.key === 'pincode')!.render(locality())}</>)).toContain(
      'Not set',
    );
  });

  it('row actions: Edit and Turn off named with the locality; one Edit below 1024', () => {
    const out = html(
      <ToastProvider>
        <AreaRowActions locality={locality()} zones={['Central']} />
      </ToastProvider>,
    );
    expect(out).toContain('aria-label="Edit Sushant Lok"');
    expect(out).toContain('aria-label="Turn off Sushant Lok"');
    expect(out).toMatch(/wideOnly/);
    expect(out).toMatch(/narrowOnly/);
    expect(out).toContain('Turn off locality');
    expect(out).toContain(turnOffBody(locality()));
    expect(turnOffBody(locality())).toBe(
      'It leaves the area pickers and filters for new choices. 8 professionals who serve it keep it until they edit their areas.',
    );
    const off = html(
      <ToastProvider>
        <AreaRowActions locality={locality({ active: false })} zones={[]} />
      </ToastProvider>,
    );
    expect(off).toContain('aria-label="Turn on Sushant Lok"');
    expect(off).toContain('It appears in the area pickers within 60 seconds.');
  });

  it('add locality: the dialog fields; Operations sees it disabled with the role line', () => {
    const add = html(
      <ToastProvider>
        <AddLocality canAdd zones={['Central']} />
      </ToastProvider>,
    );
    for (const label of ['Name', 'Slug', 'Zone', 'Pincode (optional)', 'Reason (required)'])
      expect(add).toContain(`>${label}</label>`);
    expect(add).toContain('placeholder="6 digits"');
    expect(add).toContain('Fills from the name.');
    const ops = html(
      <ToastProvider>
        <AddLocality canAdd={false} zones={[]} />
      </ToastProvider>,
    );
    expect(ops).toMatch(/aria-disabled="true"[^>]*>.*Add locality/);
    expect(ops).toContain('Requires Super admin role');
  });

  it('field errors as the sheet words them', () => {
    expect(
      localityErrors({ name: '', slug: 'sector-56', zone: '', pincode: '1220', reason: '' }, true),
    ).toEqual({
      name: 'Enter a name.',
      slug: null,
      pincode: 'Enter a 6-digit pincode, or leave it empty.',
      reason: 'Add a reason. It is saved in the audit log.',
    });
  });
});

describe('Page states (admin shell 38.2)', () => {
  it('forbidden by role: Support on Areas by direct URL', () => {
    const out = html(
      <PageState
        eyebrow="Not allowed"
        title="Areas require the Operations or Super admin role."
        action={{ href: '/', label: 'Back to Today' }}
        code="STAFF_ROLE_REQUIRED"
      >
        You are signed in as Support.
      </PageState>,
    );
    expect(out).toContain('<h1');
    expect(out).toContain('Areas require the Operations or Super admin role.');
    expect(out).toContain('Back to Today');
    expect(out).toContain('Error code STAFF_ROLE_REQUIRED');
  });
});

describe('Image review (ADM-21 pattern)', () => {
  it('wait in hours and the "Past 24 h" pill only when late', () => {
    const now = Date.parse('2026-10-05T12:00:00.000Z');
    const c = imageColumns(null, now);
    const row = (created_at: string) => ({
      file_id: '00000000-0000-4000-8000-0000000000c1',
      purpose: 'portfolio' as const,
      moderation_status: 'pending' as const,
      owner_user_id: '00000000-0000-4000-8000-0000000000c2',
      owner_name: 'Sharma Woodworks',
      width: null,
      height: null,
      created_at,
      project: null,
      duplicate_of: [],
    });
    const status = c.find((x) => x.key === 'status')!;
    expect(html(<>{status.render(row('2026-10-04T10:00:00.000Z'))}</>)).toContain('Past 24 h');
    expect(status.render(row('2026-10-05T06:00:00.000Z'))).toBeNull();
    expect(c.find((x) => x.key === 'waiting')!.render(row('2026-10-05T06:00:00.000Z'))).toBe('6 h');
  });

  const item = (
    project: { title: string; status: 'draft' | 'published' | 'hidden' | 'held_for_review' } | null,
  ) => ({
    file_id: '00000000-0000-4000-8000-0000000000c1',
    purpose: project ? ('portfolio' as const) : ('cover' as const),
    moderation_status: 'pending' as const,
    owner_user_id: '00000000-0000-4000-8000-0000000000c2',
    owner_name: 'Sharma Woodworks',
    width: 800,
    height: 600,
    created_at: '2026-10-05T06:00:00.000Z',
    project: project ? { id: '00000000-0000-4000-8000-0000000000c3', ...project } : null,
    duplicate_of: [] as { file_id: string; kind: 'exact' | 'near'; distance: number }[],
  });

  it('a portfolio photo names its project and the project status (D-P6-26); a profile image does not', () => {
    const kind = imageColumns(null).find((x) => x.key === 'kind')!;
    const portfolio = html(
      <>{kind.render(item({ title: 'Kitchen in Sector 56', status: 'draft' }))}</>,
    );
    expect(portfolio).toContain('Portfolio photo');
    expect(portfolio).toContain('Kitchen in Sector 56');
    expect(portfolio).toContain('Draft');
    expect(portfolio).not.toContain('<a ');
    for (const [status, label] of [
      ['published', 'Published'],
      ['hidden', 'Hidden'],
      ['held_for_review', 'Held for review'],
    ] as const) {
      expect(html(<>{kind.render(item({ title: 'Study', status }))}</>)).toContain(label);
    }
    const cover = html(<>{kind.render(item(null))}</>);
    expect(cover).toBe('Profile image');
  });

  it('the review control keeps its name and role rule', () => {
    const ops = html(
      <ToastProvider>
        <ReviewActions item={item({ title: 'Study', status: 'published' })} canDecide />
      </ToastProvider>,
    );
    expect(ops).toContain('aria-label="Review portfolio photo from Sharma Woodworks"');
    expect(ops).not.toContain('title="Requires Ops role"');
    const support = html(
      <ToastProvider>
        <ReviewActions item={item(null)} canDecide={false} />
      </ToastProvider>,
    );
    expect(support).toContain('aria-label="Review profile image from Sharma Woodworks"');
    expect(support).toContain('aria-disabled="true"');
    expect(support).toContain('title="Requires Ops role"');
  });
});
