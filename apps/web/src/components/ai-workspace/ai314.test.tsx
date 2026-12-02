// @vitest-environment jsdom
import type {
  AiStatus,
  AppFeatures,
  ConceptSimilarProduct,
  DesignSpec,
  Me,
  WorkspaceProject,
  WorkspaceRun,
} from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiContext } from '@/components/ai-helpers/AiFrame';
import { seriousViolations } from '@/components/plan-studio/a11y/axe-check';
import { ToastProvider } from '@/components/ui/Toast';
import { ContextPanel } from './ContextPanel';
import { SimilarProducts, SIMILAR_COPY } from './SimilarProducts';
import { StudioStart } from './StudioStart';
import { UX_COPY, briefReadingId, spineSteps } from './studio-ux';
import { WS } from './workspace-copy';
import { ProjectWorkspace } from './WorkspacePages';
import { WorkspaceHome } from './WorkspaceHome';

/**
 * AI3-14: the Studio layout on the web behind `features.studio_ux`. Every project, run, version,
 * product and spec here is a TEST FIXTURE shaped like the API's answer; nothing is Tatva AI output.
 */

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace, back: vi.fn() }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PROJECT = ID(1);
const PHOTO = ID(2);
const V_ORIG = ID(3);
const V_AI = ID(4);
const RUN = ID(5);
const OUT1 = ID(6);
const READING = ID(11);

const features = (flags: Record<string, 'on' | 'off' | 'not_set_up'>): AppFeatures => ({
  flags: Object.fromEntries(Object.entries(flags).map(([k, state]) => [k, { state, missing: [] }])),
});
const BASE = {
  ai: 'on',
  room_upload: 'on',
  ai_redesign: 'on',
  ai_workspace: 'on',
  sharing: 'on',
  design_exports: 'on',
} as const;
const STUDIO = features({ ...BASE, studio_ux: 'on' });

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

const ctx: AiContext = {
  me: { id: 'me', active_role: 'homeowner', status: 'active', suspension: null } as unknown as Me,
  role: 'homeowner',
  suspended: false,
  features: STUDIO,
  status,
  statusFailed: false,
  reloadStatus: () => undefined,
  declined: false,
  withConsent: (a) => a(),
  openConsent: () => undefined,
};

const run = (): WorkspaceRun => ({
  run_id: RUN,
  status: 'done',
  stage: 'done',
  concept: null,
  of: 1,
  error_code: null,
  use_returned: false,
  concepts: [
    {
      output_id: OUT1,
      file_id: ID(8),
      concept_label: null,
      kept: true,
      version_id: V_AI,
      why: [],
      style_slug: null,
      palette: [],
      preservation: null,
      checks: null,
    },
  ],
  spec_id: null,
  seed: null,
  seed_applied: null,
  brief_source: null,
  description_dropped: false,
  references_as_words: 0,
  created_at: '2026-11-23T10:00:00.000Z',
});

const version = (id: string, n: number, kind: 'original' | 'ai_redesign') => ({
  id,
  project_id: PROJECT,
  number: n,
  kind,
  file_id: kind === 'original' ? PHOTO : ID(8),
  original_file_id: PHOTO,
  made_with_ai: kind !== 'original',
  run_id: kind === 'original' ? null : RUN,
  source_version_id: null,
  note: null,
  is_current: kind !== 'original',
  created_at: '2026-11-23T10:00:00.000Z',
});

const project = (over: Partial<WorkspaceProject> = {}): WorkspaceProject => ({
  id: PROJECT,
  title: 'TEST FIXTURE living room',
  room_type: 'auto',
  thumbnail_file_id: PHOTO,
  current_version_id: V_AI,
  updated_at: '2026-11-23T10:00:00.000Z',
  last_opened_at: null,
  active_run: false,
  settings: {},
  source_photo_set_id: ID(10),
  source_file_id: PHOTO,
  versions: [version(V_ORIG, 1, 'original'), version(V_AI, 2, 'ai_redesign')],
  runs: [run()],
  references: [],
  references_state: 'off',
  turns: [],
  uses: { remaining: 4, limit: 5, reset_at: '2026-11-30T00:00:00.000Z', period_days: 7 },
  limits: { max_concepts: 4, prompt_max_chars: 1000, max_references: 3, edit_feather_px: 8 },
  edits_state: 'off',
  edits: [],
  edit_uses: {},
  segments: { state: 'off', run_id: null, version_id: null, items: [] },
  seed_supported: false,
  prompt_assist: false,
  reading: null,
  vastu: null,
  ...over,
});

const SPEC: DesignSpec = {
  project_id: PROJECT,
  concept: { output_id: OUT1, label: 'TEST FIXTURE concept' },
  room: null,
  pieces: [],
  materials: [],
  lighting_points: [],
  lighting_ideas: [],
  open_items: [],
  design_status: 'visual_concept',
};

const json = (code: number, body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status: code,
      headers: { 'content-type': 'application/json' },
    }),
  );
const notFound = () =>
  json(404, { error: { code: 'NOT_FOUND', message: 'x', details: {}, request_id: 'r' } });

function stubApi(p: WorkspaceProject, opts: { spec?: boolean } = {}) {
  const f = vi.fn((url: string) => {
    if (url === `/api/v1/workspace/projects/${PROJECT}`) return json(200, p);
    if (url === '/api/v1/workspace/styles')
      return json(200, { items: [], auto: { slug: 'auto', display_name: 'Auto', summary: 'x' } });
    if (url === '/api/v1/workspace/room-types') return json(200, { items: [] });
    if (opts.spec && url.startsWith(`/api/v1/workspace/projects/${PROJECT}/spec`))
      return json(200, SPEC);
    return notFound();
  });
  vi.stubGlobal('fetch', f);
  return f;
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const flush = async (n = 14) => {
  for (let i = 0; i < n; i += 1) await act(() => Promise.resolve());
};
const text = () => host.textContent ?? '';
const tabs = () => [...host.querySelectorAll('[role="tab"]')].map((t) => t.textContent);
const click = (el: Element | null | undefined) =>
  act(() => {
    if (!el) throw new Error('element not found');
    (el as HTMLElement).click();
  });

async function open(p: WorkspaceProject, f: AppFeatures, opts: { spec?: boolean } = {}) {
  stubApi(p, opts);
  act(() =>
    root.render(
      <ToastProvider>
        <ProjectWorkspace ai={{ ...ctx, features: f }} features={f} id={PROJECT} />
      </ToastProvider>,
    ),
  );
  await flush();
}

describe('AI3-14 project steps (pure)', () => {
  it('room first; the first step not done is next; spec and checks only when their tab exists', () => {
    const none = spineSteps({ hasPhoto: false, designs: 0, saved: 0, spec: false, checks: false });
    expect(none.map((s) => [s.id, s.state])).toEqual([
      ['room', 'now'],
      ['designs', 'todo'],
      ['saved', 'todo'],
    ]);
    const some = spineSteps({ hasPhoto: true, designs: 3, saved: 1, spec: true, checks: true });
    expect(some.map((s) => [s.id, s.state])).toEqual([
      ['room', 'done'],
      ['designs', 'done'],
      ['saved', 'done'],
      ['spec', 'now'],
      ['checks', 'todo'],
    ]);
    expect(some[1]!.detail).toBe('3 made');
    expect(some[2]!.detail).toBe('1 saved');
  });

  it('a brief link only with the brief switch and a finished reading', () => {
    const reading = { run_id: READING, status: 'done' } as unknown as WorkspaceProject['reading'];
    const p = project({ reading });
    expect(briefReadingId(p, features({ design_brief: 'on' }))).toBe(READING);
    expect(briefReadingId(p, features({ design_brief: 'off' }))).toBeNull();
    for (const st of ['running', 'partial', 'failed'])
      expect(
        briefReadingId(
          project({
            reading: { run_id: READING, status: st } as unknown as WorkspaceProject['reading'],
          }),
          features({ design_brief: 'on' }),
        ),
      ).toBeNull();
  });
});

describe('AI3-14 Studio layout on the project page', () => {
  it("switch off: today's layout (Versions tab on the right, no project steps)", async () => {
    await open(project(), features({ ...BASE, studio_ux: 'off' }));
    expect(host.querySelector('[data-studio-steps]')).toBeNull();
    expect(tabs()).toContain(WS['ws.versions.title']);
    expect(host.querySelector('[data-layout="studio"]')).toBeNull();
  });

  it('switch on: Project on the left with steps and versions; Inspector on the right, no Versions tab', async () => {
    await open(project(), STUDIO);
    const left = host.querySelector('#ws-settings')!;
    expect(left.getAttribute('aria-label')).toBe(UX_COPY.project);
    expect(left.querySelector('[data-studio-steps]')).not.toBeNull();
    expect(left.textContent).toContain(UX_COPY.versions);
    expect(left.textContent).toContain(UX_COPY.designSettings);
    expect(host.querySelector('[data-layout="studio"]')).not.toBeNull();
    expect(tabs()).toEqual([UX_COPY.tabInspector]);
    // Checks, furniture and brief actions are hidden while their switches are off.
    expect(host.querySelector('[data-studio-action]')).toBeNull();
    // The steps read the project: photo, one made design, one saved version.
    const states = [...left.querySelectorAll('[data-step]')].map((b) => [
      b.getAttribute('data-step'),
      b.getAttribute('data-state'),
    ]);
    expect(states).toEqual([
      ['room', 'done'],
      ['designs', 'done'],
      ['saved', 'done'],
    ]);
  });

  it('Checks is its own tab with its switch on; the step and the action open it', async () => {
    await open(project(), features({ ...BASE, studio_ux: 'on', validation_records: 'on' }));
    expect(tabs()).toEqual([UX_COPY.tabInspector, UX_COPY.tabChecks]);
    click(host.querySelector('[data-step="checks"]'));
    const selected = host.querySelector('[role="tab"][aria-selected="true"]');
    expect(selected?.textContent).toBe(UX_COPY.tabChecks);
    click([...host.querySelectorAll('[role="tab"]')][0]);
    click(host.querySelector('[data-studio-action="checks"]'));
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe(
      UX_COPY.tabChecks,
    );
  });

  it('Spec tab and the furniture action with their switches on; the action opens Spec', async () => {
    await open(
      project(),
      features({ ...BASE, studio_ux: 'on', design_spec: 'on', furniture_spec: 'on' }),
      { spec: true },
    );
    expect(tabs()).toEqual([UX_COPY.tabInspector, WS['ws.spec.tab']]);
    click(host.querySelector('[data-studio-action="furniture"]'));
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe(
      WS['ws.spec.tab'],
    );
  });

  it('"Write a brief" links to the brief form from the room reading', async () => {
    const reading = {
      run_id: READING,
      status: 'done',
      version: 3,
      prompt_version: 'p3',
      v3: null,
      findings: null,
      edits: {},
      summary: [],
      provenance: null,
      refusal: null,
      error_code: null,
      use_returned: false,
      can_retry: false,
    } as unknown as WorkspaceProject['reading'];
    await open(project({ reading }), features({ ...BASE, studio_ux: 'on', design_brief: 'on' }));
    const link = host.querySelector<HTMLAnchorElement>('[data-studio-action="brief"]');
    expect(link?.getAttribute('href')).toBe(`/studio/ai/brief/new?from=${READING}`);
    expect(link?.textContent).toBe(UX_COPY.writeBrief);
  });

  it('region edit stays reachable: "Change one part" in the Inspector puts the edit bar on the left', async () => {
    await open(project({ edits_state: 'on' }), STUDIO);
    const edit = host.querySelector('[data-edit-action="edit-region"]');
    expect(edit).not.toBeNull();
    click(edit);
    const left = host.querySelector('#ws-settings')!;
    expect(left.querySelector('[data-edit-bar]')).not.toBeNull();
    expect(left.querySelector('[data-studio-steps]')).toBeNull();
  });

  it('has no serious accessibility findings', async () => {
    await open(project(), features({ ...BASE, studio_ux: 'on', validation_records: 'on' }));
    expect(await seriousViolations(host)).toEqual([]);
  });
});

describe('AI3-14 right panel', () => {
  it('opens on Tatva AI when chat is on and keeps the design status above the tabs', () => {
    act(() =>
      root.render(
        <ContextPanel
          layout="studio"
          versions={[]}
          currentId={null}
          picked={[]}
          busy={false}
          readOnly={false}
          details={null}
          designStatus="visual_concept"
          actions={{
            onView: () => undefined,
            onRestore: () => undefined,
            onBranch: () => undefined,
            onRename: () => Promise.resolve(true),
            onKeep: null,
            onPick: () => undefined,
            onShare: null,
            onExport: null,
          }}
          chat={<p data-chat="">TEST FIXTURE chat</p>}
        />,
      ),
    );
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe(
      UX_COPY.tabAssistant,
    );
    expect(host.querySelector('[data-chat]')).not.toBeNull();
    expect(host.querySelector('[data-design-status="visual_concept"]')).not.toBeNull();
    expect(tabs()).not.toContain(WS['ws.versions.title']);
  });
});

describe('AI3-14 Inspector similar products', () => {
  const product = (n: number): ConceptSimilarProduct =>
    ({
      label: 'similar',
      category: 'seating',
      category_label: 'Seating',
      reasons: ['style'],
      product: {
        id: ID(200 + n),
        name: `TEST FIXTURE chair ${n}`,
        brand: 'TEST FIXTURE maker',
        brand_slug: 'test-fixture-maker',
        cover: null,
      },
    }) as unknown as ConceptSimilarProduct;

  it('lists real products as "Similar product" with a link; nothing when the list is empty', async () => {
    const load = vi.fn(() =>
      Promise.resolve({ ok: true as const, status: 200, data: { products: [product(1)] } }),
    );
    act(() => root.render(<SimilarProducts projectId={PROJECT} outputId={OUT1} load={load} />));
    await flush();
    expect(text()).toContain(SIMILAR_COPY.title);
    expect(text()).toContain(SIMILAR_COPY.label);
    expect(text()).toContain('Same style');
    expect(host.querySelector('a')?.getAttribute('href')).toBe(`/products/item/${ID(201)}`);
    expect(text()).not.toMatch(/exact item is|₹/);

    const empty = vi.fn(() =>
      Promise.resolve({ ok: true as const, status: 200, data: { products: [] } }),
    );
    act(() => root.render(<SimilarProducts projectId={PROJECT} outputId={ID(77)} load={empty} />));
    await flush();
    expect(host.textContent).toBe('');
  });
});

describe('AI3-14 Studio home', () => {
  it('lists the photo start, and the floor plan start only while Plan Studio is on', () => {
    act(() => root.render(<StudioStart plan={false} />));
    expect(host.querySelector('[data-start="photo"]')?.getAttribute('href')).toBe(
      '/studio/ai/workspace?new=1',
    );
    expect(host.querySelector('[data-start="plan"]')).toBeNull();
    act(() => root.render(<StudioStart plan />));
    expect(host.querySelector('[data-start="plan"]')?.getAttribute('href')).toBe('/studio/plan');
  });

  it('the home shows the start section above the idea starts and your designs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => json(200, { items: [], next: null })),
    );
    act(() =>
      root.render(
        <ToastProvider>
          <WorkspaceHome start={<StudioStart plan />} idea={<p data-idea="">idea</p>} />
        </ToastProvider>,
      ),
    );
    await flush();
    const start = host.querySelector('[data-studio-start]')!;
    const idea = host.querySelector('[data-idea]')!;
    expect(start.compareDocumentPosition(idea) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(text()).toContain(WS['ws.home.recent']);
  });
});
