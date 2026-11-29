// @vitest-environment jsdom
import type { AiStatus, AppFeatures, Me, RedesignVersion, SpineProject } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiContext } from '@/components/ai-helpers/AiFrame';
import { seriousViolations } from '@/components/plan-studio/a11y/axe-check';
import { ToastProvider } from '@/components/ui/Toast';
import {
  HomeProjectPicker,
  defaultHomeProject,
  newProjectBody,
  pickableProjects,
} from './HomeProjectPicker';
import { VersionList, type VersionActions } from './VersionList';
import { StartWorkspace } from './WorkspacePages';
import { WS } from './workspace-copy';

/**
 * G-12 gaps on the web (behind `studio_workspace_v2`): "Add to a home project" on a new design and
 * the history line per version. Every project and version is a TEST FIXTURE; nothing is sent.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const proj = (n: number, over: Partial<SpineProject> = {}): SpineProject => ({
  id: ID(n),
  name: `TEST FIXTURE project ${n}`,
  role: 'owner',
  invite_id: null,
  cover_file_id: null,
  asset_count: 0,
  last_activity_at: '2026-11-26T10:00:00.000Z',
  owner_first_name: 'Asha',
  ...over,
});
// Newest activity first, as `GET /me/projects` answers.
const LIST = [
  proj(1, { role: 'viewer' }),
  proj(2, { role: 'owner', invite_id: ID(90) }),
  proj(3, { role: 'editor' }),
  proj(4, { role: 'owner' }),
];

const features = (flags: Record<string, 'on' | 'off'>): AppFeatures => ({
  flags: Object.fromEntries(Object.entries(flags).map(([k, state]) => [k, { state, missing: [] }])),
});
const BASE = { ai: 'on', room_upload: 'on', ai_redesign: 'on', ai_workspace: 'on' } as const;
const status: AiStatus = {
  enabled: true,
  paused: false,
  consent: {
    required: false,
    given_at: '2026-11-20T10:00:00.000Z',
    notice_id: ID(9),
    notice_version: '1',
  },
  active_run_id: null,
  capabilities: { room_redesign: { enabled: true } },
  data_processing_regions: ['global'],
};
const ai = (f: AppFeatures): AiContext => ({
  me: { id: 'me', active_role: 'homeowner', status: 'active', suspension: null } as unknown as Me,
  role: 'homeowner',
  suspended: false,
  features: f,
  status,
  statusFailed: false,
  reloadStatus: () => undefined,
  declined: false,
  withConsent: (a) => a(),
  openConsent: () => undefined,
});

const json = (code: number, body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status: code,
      headers: { 'content-type': 'application/json' },
    }),
  );

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const flush = async (n = 12) => {
  for (let i = 0; i < n; i += 1) await act(() => Promise.resolve());
};
const picker = () =>
  host.querySelector<HTMLSelectElement>('[data-testid="home-project-picker"] select');

describe('home project picker rules', () => {
  it('keeps owner and editor projects with accepted invitations, in list order', () => {
    expect(pickableProjects(LIST).map((p) => p.id)).toEqual([ID(3), ID(4)]);
  });

  it('defaults to the most recently active project the member can add to, else none', () => {
    expect(defaultHomeProject(LIST)).toBe(ID(3));
    expect(defaultHomeProject([proj(1, { role: 'viewer' })])).toBeNull();
    expect(defaultHomeProject([])).toBeNull();
  });

  it('sends the field only with the Studio switch on and a project chosen', () => {
    expect(newProjectBody(ID(7), true, ID(3))).toEqual({
      source_photo_set_id: ID(7),
      home_project_id: ID(3),
    });
    expect(newProjectBody(ID(7), true, null)).toEqual({ source_photo_set_id: ID(7) });
    expect(newProjectBody(ID(7), false, ID(3))).toEqual({ source_photo_set_id: ID(7) });
  });

  it('renders the choices plus None, and nothing while loading or with no project', () => {
    const onChange = vi.fn();
    act(() => root.render(<HomeProjectPicker projects={null} value={null} onChange={onChange} />));
    expect(picker()).toBeNull();
    act(() => root.render(<HomeProjectPicker projects={[]} value={null} onChange={onChange} />));
    expect(picker()).toBeNull();
    const list = pickableProjects(LIST);
    act(() => root.render(<HomeProjectPicker projects={list} value={ID(3)} onChange={onChange} />));
    const sel = picker()!;
    expect(host.textContent).toContain(WS['ws.home_project.label']);
    expect([...sel.options].map((o) => o.textContent)).toEqual([
      'TEST FIXTURE project 3',
      'TEST FIXTURE project 4',
      WS['ws.home_project.none'],
    ]);
    expect(sel.value).toBe(ID(3));
    act(() => {
      sel.value = '';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith(null);
    act(() => {
      sel.value = ID(4);
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith(ID(4));
  });
});

describe('new design screen', () => {
  const stub = (projects: () => Promise<Response>) => {
    const f = vi.fn((url: string) => {
      if (url === '/api/v1/me/projects') return projects();
      if (url === '/api/v1/workspace/styles') return json(200, { items: [] });
      if (url === '/api/v1/workspace/room-types') return json(200, { items: [] });
      return json(404, {
        error: { code: 'NOT_FOUND', message: 'x', details: {}, request_id: 'r' },
      });
    });
    vi.stubGlobal('fetch', f);
    return f;
  };
  const render = (f: AppFeatures) =>
    act(() =>
      root.render(
        <ToastProvider>
          <StartWorkspace ctx={{ guest: false, features: f, ai: ai(f) }} sample={null} />
        </ToastProvider>,
      ),
    );

  it('with Studio on: shows the picker on "None", the most recently active editable project listed first', async () => {
    const f = stub(() => json(200, { data: LIST }));
    render(features({ ...BASE, studio_workspace_v2: 'on' }));
    await flush();
    expect(f.mock.calls.some((c) => c[0] === '/api/v1/me/projects')).toBe(true);
    // A pick shares the room photo with the project, so nothing is chosen for the member.
    expect(picker()!.value).toBe('');
    expect([...picker()!.options].map((o) => o.value)[0]).toBe(ID(3));
    expect(await seriousViolations(host)).toEqual([]);
  });

  it('with Studio off: no list is asked for and no picker is shown', async () => {
    const f = stub(() => json(200, { data: LIST }));
    render(features({ ...BASE, studio_workspace_v2: 'off' }));
    await flush();
    expect(f.mock.calls.some((c) => c[0] === '/api/v1/me/projects')).toBe(false);
    expect(picker()).toBeNull();
  });

  it('when the list cannot load (project spine off): no picker', async () => {
    stub(() =>
      json(404, { error: { code: 'FEATURE_OFF', message: 'x', details: {}, request_id: 'r' } }),
    );
    render(features({ ...BASE, studio_workspace_v2: 'on' }));
    await flush();
    expect(picker()).toBeNull();
  });
});

describe('history line per version', () => {
  const version = (n: number, over: Partial<RedesignVersion> = {}): RedesignVersion => ({
    id: ID(n),
    project_id: ID(99),
    number: n,
    kind: 'ai_redesign',
    file_id: ID(50 + n),
    original_file_id: ID(51),
    made_with_ai: true,
    run_id: ID(70 + n),
    source_version_id: null,
    note: null,
    label: null,
    is_current: false,
    created_at: '2026-11-24T10:00:00.000Z',
    ...over,
  });
  const VERSIONS = [
    version(1, {
      kind: 'original',
      made_with_ai: false,
      run_id: null,
      instruction_summary: null,
      model: null,
    }),
    version(2, {
      instruction_summary: 'Warm and calm, more plants',
      model: { provider: 'fake', model_id: 'fake-image-1' },
    }),
    version(3, {
      kind: 'ai_edit',
      instruction_summary: null,
      model: { provider: 'fake', model_id: 'fake-edit-1' },
    }),
  ];
  const actions: VersionActions = {
    onView: vi.fn(),
    onRestore: vi.fn(),
    onBranch: vi.fn(),
    onRename: vi.fn(() => Promise.resolve(true)),
    onPick: vi.fn(),
    onShare: null,
    onExport: null,
  };
  const row = (n: number) => host.querySelector(`li[data-version="${ID(n)}"]`)!;
  const show = (history: boolean) =>
    act(() =>
      root.render(
        <VersionList
          versions={VERSIONS}
          currentId={null}
          picked={[]}
          busy={false}
          readOnly={false}
          actions={actions}
          history={history}
        />,
      ),
    );

  it('shows the stored words and the model, and leaves out what is not there', () => {
    show(true);
    expect(row(2).querySelector('[data-version-asked]')!.textContent).toBe(
      'You asked: Warm and calm, more plants',
    );
    expect(row(2).querySelector('[data-version-model]')!.textContent).toBe('Model: fake-image-1');
    expect(row(3).querySelector('[data-version-asked]')).toBeNull();
    expect(row(3).querySelector('[data-version-model]')!.textContent).toBe('Model: fake-edit-1');
    expect(row(1).querySelector('[data-version-asked]')).toBeNull();
    expect(row(1).querySelector('[data-version-model]')).toBeNull();
  });

  it('shows neither line with the Studio switch off', () => {
    show(false);
    expect(host.querySelector('[data-version-asked]')).toBeNull();
    expect(host.querySelector('[data-version-model]')).toBeNull();
  });
});
