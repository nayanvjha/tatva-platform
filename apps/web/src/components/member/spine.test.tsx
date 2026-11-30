// @vitest-environment jsdom
import type {
  ProjectAsset,
  ProjectAssetList,
  ProjectMemberList,
  SpineProject as SpineProjectRow,
} from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** G-10: the web project and library screens in each state, against the member API mocked. */
type Reply = { ok: true; data: unknown; status: number } | { ok: false; status: number };
const memberFetch =
  vi.fn<
    (path: string, schema: unknown, init?: { method?: string; body?: unknown }) => Promise<Reply>
  >();
vi.mock('@/lib/member-api', () => ({
  memberFetch: (path: string, schema: unknown, init?: { method?: string; body?: unknown }) =>
    memberFetch(path, schema, init),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const lib = await import('@/lib/project-spine');
const { SpineProjects } = await import('./SpineProjects');
const { SpineProject } = await import('./SpineProject');
const { SpineLibrary } = await import('./SpineLibrary');
const { AssetCard } = await import('./AssetGrid');
const { renderToStaticMarkup } = await import('react-dom/server');

const T = '2026-11-25T06:00:00.000Z';
const PID = '00000000-0000-4000-8000-0000000000a1';
const asset = (o: Partial<ProjectAsset> = {}): ProjectAsset => ({
  id: '00000000-0000-4000-8000-0000000000b1',
  project_id: PID,
  kind: 'studio_design',
  ref_id: '00000000-0000-4000-8000-0000000000d1',
  plan_version: null,
  title: 'Sage L-shaped kitchen',
  file_id: '00000000-0000-4000-8000-0000000000f1',
  source_kind: 'collection',
  made_with_ai: false,
  credit: 'Photo: Tatva Environment',
  available: true,
  provenance: { origin: 'collection' },
  added_by_first_name: 'Asha',
  created_at: T,
  ...o,
});
const project = (o: Partial<SpineProjectRow> = {}): SpineProjectRow => ({
  id: PID,
  name: 'Our flat',
  role: 'owner',
  invite_id: null,
  cover_file_id: null,
  asset_count: 2,
  last_activity_at: T,
  owner_first_name: 'Asha',
  ...o,
});
const list = (
  data: ProjectAsset[],
  counts: ProjectAssetList['counts'] = { studio_design: data.length },
): ProjectAssetList => ({
  data,
  next_cursor: null,
  counts,
  viewer_role: 'owner',
});
const people = (o: Partial<ProjectMemberList> = {}): ProjectMemberList => ({
  owner_first_name: 'Asha',
  data: [
    {
      id: '00000000-0000-4000-8000-0000000000e1',
      role: 'editor',
      status: 'active',
      first_name: 'Ravi',
      phone_last4: null,
      pending_account: false,
      created_at: T,
    },
    {
      id: '00000000-0000-4000-8000-0000000000e2',
      role: 'viewer',
      status: 'invited',
      first_name: null,
      phone_last4: '4321',
      pending_account: true,
      created_at: T,
    },
  ],
  viewer_role: 'owner',
  viewer_member_id: null,
  max_members: 8,
  ...o,
});
const ok = (data: unknown): Reply => ({ ok: true, data, status: 200 });

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  memberFetch.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const render = async (el: React.ReactElement) => {
  act(() => {
    root.render(el);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};

describe('helpers', () => {
  it('reads filters from the address and drops unknown values', () => {
    expect(
      lib.filtersFrom(new URLSearchParams('kind=plan_version&source=upload&made_with_ai=true&x=1')),
    ).toEqual({
      kind: 'plan_version',
      source: 'upload',
      made_with_ai: true,
    });
    expect(lib.filtersFrom(new URLSearchParams('kind=photo&source=pinterest'))).toEqual({});
    expect(lib.assetQuery({ kind: 'board', made_with_ai: true }, 'c1')).toBe(
      'kind=board&made_with_ai=true&cursor=c1&limit=24',
    );
  });

  it('draws only public pictures, links only what the web can open, and labels Tatva AI and unavailable items', () => {
    expect(lib.showsPicture(asset())).toBe(true);
    expect(lib.showsPicture(asset({ kind: 'redesign_version' }))).toBe(false);
    expect(lib.showsPicture(asset({ available: false }))).toBe(false);
    expect(lib.assetHref(asset({ kind: 'plan_version' }))).toBe(
      '/studio/plan?plan=00000000-0000-4000-8000-0000000000d1',
    );
    expect(lib.assetHref(asset())).toBeNull();
    expect(lib.assetMeta(asset({ made_with_ai: true, credit: null }))).toEqual([
      'From Collections',
      'Made with Tatva AI',
    ]);
    expect(lib.assetMeta(asset({ available: false }))).toEqual([
      'From Collections',
      'Photo: Tatva Environment',
      'No longer available',
    ]);
  });

  it('draws private pictures through the project signed read, and offers Make cover on pictures only', () => {
    const upload = asset({ kind: 'file', source_kind: 'upload', credit: null });
    expect(lib.showsMemberPicture(upload)).toBe(true);
    expect(lib.showsMemberPicture(asset())).toBe(false);
    expect(lib.showsMemberPicture(asset({ kind: 'ai_output', available: false }))).toBe(false);
    expect(lib.memberImageSrc(upload, 'thumb')).toBe(
      `/api/v1/home-projects/${PID}/assets/${upload.id}/image?variant=thumb`,
    );
    expect(lib.coverImageSrc(PID, 'display')).toBe(
      `/api/v1/home-projects/${PID}/cover/image?variant=display`,
    );
    const html = renderToStaticMarkup(<AssetCard asset={upload} onMakeCover={() => undefined} />);
    expect(html).toContain(
      `/api/v1/home-projects/${PID}/assets/${upload.id}/image?variant=display`,
    );
    expect(html).toContain('Make cover');
    expect(
      renderToStaticMarkup(<AssetCard asset={upload} onMakeCover={() => undefined} isCover />),
    ).toContain('Project cover');
    expect(
      renderToStaticMarkup(
        <AssetCard
          asset={asset({ kind: 'plan_version', file_id: null })}
          onMakeCover={() => undefined}
        />,
      ),
    ).not.toContain('Make cover');
    expect(renderToStaticMarkup(<AssetCard asset={upload} />)).not.toContain('Make cover');
  });

  it('has no placeholder actions on a card', () => {
    const html = renderToStaticMarkup(<AssetCard asset={asset()} />);
    expect(html).not.toMatch(/Open in Studio|Send to Canvas|Animate/);
    expect(html).toContain('Photo: Tatva Environment');
  });
});

describe('/projects', () => {
  it('loading, then the list with last activity; an invitation shows Accept and no project name', async () => {
    memberFetch.mockResolvedValueOnce(
      ok({
        data: [
          project(),
          project({
            id: '00000000-0000-4000-8000-0000000000a2',
            name: 'Secret',
            role: 'viewer',
            invite_id: '00000000-0000-4000-8000-0000000000e9',
          }),
        ],
      }),
    );
    await render(<SpineProjects />);
    const cards = host.querySelectorAll('[data-testid="project-card"]');
    expect(cards).toHaveLength(2);
    expect(cards[0]!.textContent).toContain('Our flat');
    expect(cards[0]!.textContent).toContain('2 items');
    expect(cards[1]!.textContent).toContain('Asha invited you to a home project');
    expect(cards[1]!.textContent).not.toContain('Secret');
    memberFetch.mockResolvedValueOnce(ok({})).mockResolvedValueOnce(ok({ data: [project()] }));
    await act(async () => {
      [...cards[1]!.querySelectorAll('button')].find((b) => b.textContent === 'Accept')!.click();
      await Promise.resolve();
    });
    expect(memberFetch).toHaveBeenCalledWith(
      '/me/project-invites/00000000-0000-4000-8000-0000000000e9/accept',
      expect.anything(),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('empty and error states', async () => {
    memberFetch.mockResolvedValueOnce(ok({ data: [] }));
    await render(<SpineProjects />);
    expect(host.textContent).toContain('No projects yet');
    act(() => root.unmount());
    root = createRoot(host);
    memberFetch.mockResolvedValueOnce({ ok: false, status: 500 });
    await render(<SpineProjects />);
    expect(host.textContent).toContain('Something went wrong on our side.');
  });
});

describe('/projects/[id]', () => {
  const routes = (
    o: {
      role?: SpineProjectRow['role'];
      assets?: ProjectAsset[];
      members?: ProjectMemberList;
      jobs?: unknown[];
      brief?: unknown;
      approvals?: unknown[];
    } = {},
  ) =>
    memberFetch.mockImplementation((path: string) => {
      if (path === '/me/projects')
        return Promise.resolve(ok({ data: [project({ role: o.role ?? 'owner' })] }));
      if (path.endsWith('/members')) return Promise.resolve(ok(o.members ?? people()));
      if (path.endsWith('/jobs')) return Promise.resolve(ok({ data: o.jobs ?? [] }));
      if (path.endsWith('/approvals')) return Promise.resolve(ok({ data: o.approvals ?? [] }));
      if (path === `/home-projects/${PID}`)
        return Promise.resolve(
          ok({
            id: PID,
            name: 'Our flat',
            archived: false,
            plan_count: 1,
            updated_at: T,
            cover: null,
            brief: o.brief ?? null,
            requirements: null,
            design: null,
            plans: [],
          }),
        );
      if (path.endsWith('/steps'))
        return Promise.resolve(
          ok({
            project_id: PID,
            items: [
              {
                id: '00000000-0000-4000-8000-0000000000c1',
                title: 'Measure the kitchen',
                who: null,
                due_on: null,
                done: false,
                done_at: null,
                done_by_first_name: null,
                created_at: T,
              },
            ],
            max: 50,
          }),
        );
      if (path.includes('/assets'))
        return Promise.resolve(
          ok(
            list(
              o.assets ?? [
                asset(),
                asset({
                  id: '00000000-0000-4000-8000-0000000000b2',
                  kind: 'plan_version',
                  title: 'Ground floor',
                  file_id: null,
                }),
              ],
              { studio_design: 1, plan_version: 1 },
            ),
          ),
        );
      return Promise.resolve({ ok: false, status: 404 });
    });

  it('owner: assets with kind chips, people with roles and the invite form, and steps', async () => {
    routes();
    await render(<SpineProject id={PID} />);
    expect(host.querySelector('h1')!.textContent).toBe('Our flat');
    expect(host.querySelectorAll('[data-testid="asset-card"]')).toHaveLength(2);
    expect(host.textContent).toContain('All (2)');
    expect(host.textContent).toContain('Plans (1)');
    const ppl = host.querySelector('[data-testid="people"]')!.textContent;
    expect(ppl).toContain('Ravi');
    expect(ppl).toContain('Can edit');
    expect(ppl).toContain('Number ending 4321');
    expect(host.querySelector('input[name="phone"]')).not.toBeNull();
    expect(host.textContent).toContain('Measure the kitchen');
    expect(host.textContent).toContain('Remove from project');
  });

  it('viewer: no invite form, no remove, a Leave button', async () => {
    routes({
      role: 'viewer',
      members: people({
        viewer_role: 'viewer',
        viewer_member_id: '00000000-0000-4000-8000-0000000000e1',
      }),
    });
    await render(<SpineProject id={PID} />);
    expect(host.querySelector('input[name="phone"]')).toBeNull();
    expect(host.textContent).not.toContain('Remove from project');
    expect(host.textContent).toContain('Leave this project');
  });

  it('W0.04: lists the approvals history in words, newest first, with an empty state', async () => {
    routes({
      approvals: [
        {
          id: '00000000-0000-4000-8000-0000000000c9',
          home_project_id: PID,
          subject_kind: 'estimate',
          subject_id: '00000000-0000-4000-8000-0000000000c8',
          subject_version: 2,
          scope: 'commercial',
          decision: 'superseded',
          approver_name: 'Asha Rao',
          approver_role: 'homeowner',
          wording_version: 'estimate-accept-v1',
          content_hash: 'a'.repeat(64),
          supersedes_id: null,
          backfilled: false,
          decided_at: T,
        },
      ],
    });
    await render(<SpineProject id={PID} />);
    const list = host.querySelector('[data-testid="approvals"]')!.textContent;
    expect(list).toContain('Estimate, version 2. Replaced by a newer approval');
    expect(list).toContain('Asha Rao, Homeowner');
    act(() => root.unmount());
    root = createRoot(host);
    routes();
    await render(<SpineProject id={PID} />);
    expect(host.querySelector('[data-testid="approvals"]')!.textContent).toContain(
      'No approvals yet.',
    );
  });

  it('W0.03: lists the jobs linked to the project, with an empty state', async () => {
    routes({
      jobs: [
        {
          id: '00000000-0000-4000-8000-0000000000a9',
          title: 'Kitchen and living',
          status: 'active',
          professional_name: 'Sharma Interiors',
          accepted_estimate_version: 2,
          updated_at: T,
        },
      ],
    });
    await render(<SpineProject id={PID} />);
    const jobs = host.querySelector('[data-testid="jobs"]')!.textContent;
    expect(jobs).toContain('Kitchen and living');
    expect(jobs).toContain('Sharma Interiors · In progress · estimate version 2 accepted');
    act(() => root.unmount());
    root = createRoot(host);
    routes();
    await render(<SpineProject id={PID} />);
    expect(host.querySelector('[data-testid="jobs"]')!.textContent).toContain('No jobs yet');
  });

  it('W0.03: the brief shows read-only to a member; the invite offers Professional with its line', async () => {
    routes({
      role: 'professional',
      brief: {
        home: 'apartment',
        plot_width_mm: 9000,
        plot_depth_mm: 12000,
        facing: null,
        bedrooms: 2,
        bathrooms: 2,
        kitchen: 'open',
        extras: [],
        priorities: [],
        vastu: false,
      },
      members: people({
        viewer_role: 'professional',
        viewer_member_id: '00000000-0000-4000-8000-0000000000e1',
      }),
    });
    await render(<SpineProject id={PID} />);
    const brief = host.querySelector('[data-testid="brief"]')!.textContent;
    expect(brief).toContain('Apartment · 2 bedrooms · 2 bathrooms · open kitchen');
    expect(brief).toContain('Read only');
    expect(host.querySelector('input[name="phone"]')).toBeNull();
    expect(host.textContent).toContain('New canvas in this project');
    act(() => root.unmount());
    root = createRoot(host);
    routes();
    await render(<SpineProject id={PID} />);
    expect(host.querySelector('option[value="professional"]')!.textContent).toBe('Professional');
    expect(host.textContent).toContain('Cannot add people, rename, archive or delete.');
    expect(host.querySelector('[data-testid="brief"]')!.textContent).not.toContain('Read only');
  });

  it('empty project and a project the person cannot use', async () => {
    routes({ assets: [] });
    await render(<SpineProject id={PID} />);
    expect(host.textContent).toContain('Nothing here yet');
    act(() => root.unmount());
    root = createRoot(host);
    memberFetch.mockImplementation((path: string) =>
      Promise.resolve(path === '/me/projects' ? ok({ data: [] }) : { ok: false, status: 404 }),
    );
    await render(<SpineProject id={PID} />);
    expect(host.textContent).toContain('This project is not available');
  });
});

describe('/library', () => {
  it('lists assets, filters by Made with Tatva AI through the API, and offers to clear an empty filter', async () => {
    memberFetch.mockResolvedValueOnce(
      ok(
        list([
          asset(),
          asset({
            id: '00000000-0000-4000-8000-0000000000b3',
            made_with_ai: true,
            credit: null,
            title: 'Tatva AI bedroom',
          }),
        ]),
      ),
    );
    await render(<SpineLibrary initial={{}} />);
    expect(host.querySelectorAll('[data-testid="asset-card"]')).toHaveLength(2);
    memberFetch.mockResolvedValueOnce(ok(list([])));
    await act(async () => {
      [...host.querySelectorAll('button')]
        .find((b) => b.textContent === 'Made with Tatva AI')!
        .click();
      await Promise.resolve();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(memberFetch).toHaveBeenLastCalledWith(
      '/me/library?made_with_ai=true&limit=24',
      expect.anything(),
      undefined,
    );
    expect(host.textContent).toContain('Nothing matches these filters');
  });

  it('an empty library', async () => {
    memberFetch.mockResolvedValueOnce(ok(list([], {})));
    await render(<SpineLibrary initial={{}} />);
    expect(host.textContent).toContain('Your library is empty');
  });
});
