// @vitest-environment jsdom
import type { AiStatus, AppFeatures, Me, WorkspaceProject, WorkspaceRun } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiContext } from '@/components/ai-helpers/AiFrame';
import { seriousViolations } from '@/components/plan-studio/a11y/axe-check';
import { ToastProvider } from '@/components/ui/Toast';
import { WS } from './workspace-copy';
import { GuestWorkspace, ProjectWorkspace } from './WorkspacePages';
import { GuestHome, WorkspaceHome } from './WorkspaceHome';

/**
 * ARD 04A: the web workspace against a mocked API. Every project, run, concept and version is a
 * TEST FIXTURE shaped like the API's answer; nothing here is real AI output.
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
const STYLE = ID(7);

const features = (flags: Record<string, 'on' | 'off' | 'not_set_up'>): AppFeatures => ({
  flags: Object.fromEntries(Object.entries(flags).map(([k, state]) => [k, { state, missing: [] }])),
});
const ON = features({
  ai: 'on',
  room_upload: 'on',
  ai_redesign: 'on',
  ai_workspace: 'on',
  redesign_variations: 'on',
  sharing: 'on',
  design_exports: 'on',
});

const status = (over: Partial<AiStatus> = {}): AiStatus => ({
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
  ...over,
});

const ctxOf = (over: Partial<AiContext> = {}): AiContext => ({
  me: { id: 'me', active_role: 'homeowner', status: 'active', suspension: null } as unknown as Me,
  role: 'homeowner',
  suspended: false,
  features: ON,
  status: status(),
  statusFailed: false,
  reloadStatus: () => undefined,
  declined: false,
  withConsent: (a) => a(),
  openConsent: () => undefined,
  ...over,
});

const run = (over: Partial<WorkspaceRun> = {}): WorkspaceRun => ({
  run_id: RUN,
  status: 'done',
  stage: 'done',
  concept: null,
  of: 1,
  error_code: null,
  use_returned: false,
  concepts: [{ output_id: OUT1, file_id: ID(8), concept_label: null, kept: false }],
  spec_id: null,
  seed: null,
  seed_applied: null,
  created_at: '2026-11-23T10:00:00.000Z',
  ...over,
});

const version = (id: string, n: number, kind: 'original' | 'ai_redesign', current: boolean) => ({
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
  is_current: current,
  created_at: '2026-11-23T10:00:00.000Z',
});

const project = (over: Partial<WorkspaceProject> = {}): WorkspaceProject => ({
  id: PROJECT,
  title: 'TEST FIXTURE living room',
  room_type: 'auto',
  thumbnail_file_id: PHOTO,
  current_version_id: V_ORIG,
  updated_at: '2026-11-23T10:00:00.000Z',
  last_opened_at: null,
  active_run: false,
  settings: {},
  source_photo_set_id: ID(10),
  source_file_id: PHOTO,
  versions: [version(V_ORIG, 1, 'original', true)],
  runs: [],
  references: [],
  turns: [],
  uses: { remaining: 4, limit: 5, reset_at: '2026-11-30T00:00:00.000Z', period_days: 7 },
  limits: { max_concepts: 4, prompt_max_chars: 1000, max_references: 3 },
  seed_supported: false,
  reading: null,
  ...over,
});

const json = (status: number, body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  );
const fail = (status: number, code: string, details: Record<string, unknown> = {}) =>
  json(status, { error: { code, message: code, details, request_id: 'r' } });

type Handler = (url: string, init: RequestInit | undefined) => Promise<Response> | null;

/** The API: public lists, the project, and whatever the test adds. */
function stubApi(p: WorkspaceProject | (() => WorkspaceProject), extra: Handler = () => null) {
  const f = vi.fn((url: string, init?: RequestInit) => {
    const own = extra(url, init);
    if (own) return own;
    if (url === '/api/v1/workspace/styles')
      return json(200, { items: [{ id: STYLE, name: 'Japandi', slug: 'japandi' }] });
    if (url === '/api/v1/workspace/room-types')
      return json(200, {
        items: [
          { value: 'auto', label: 'Auto', order: 0 },
          { value: 'living', label: 'Living room', order: 1 },
          { value: 'pooja', label: 'Pooja room or corner', order: 2 },
        ],
      });
    if (url === `/api/v1/workspace/projects/${PROJECT}` && (!init?.method || init.method === 'GET'))
      return json(200, typeof p === 'function' ? p() : p);
    if (url === `/api/v1/workspace/projects/${PROJECT}` && init?.method === 'PATCH')
      return json(200, {
        ...(typeof p === 'function' ? p() : p),
        ...JSON.parse(init.body as string),
      });
    return fail(404, 'NOT_FOUND');
  });
  vi.stubGlobal('fetch', f);
  return f;
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  // jsdom has no modal dialogs; the kit Dialog calls these.

  if (!HTMLDialogElement.prototype.showModal)
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) {
        this.open = true;
      },
      close(this: HTMLDialogElement) {
        this.open = false;
      },
    });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  nav.push.mockReset();
  nav.replace.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const flush = async (n = 12) => {
  for (let i = 0; i < n; i += 1) await act(() => Promise.resolve());
};
const text = () => host.textContent ?? '';
const button = (label: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === label,
  );
const radio = (group: string, label: string) => {
  const g = [...host.querySelectorAll('[role="radiogroup"]')].find(
    (x) => x.getAttribute('aria-label') === group,
  );
  return [...(g?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])].find(
    (b) => b.textContent === label,
  );
};
const click = (el: Element | null | undefined) =>
  act(() => {
    if (!el) throw new Error('element not found');
    (el as HTMLElement).click();
  });
const genButton = () => host.querySelector<HTMLButtonElement>('button[data-action]')!;

async function open(
  p: WorkspaceProject | (() => WorkspaceProject),
  opts: { ctx?: Partial<AiContext>; features?: AppFeatures; extra?: Handler } = {},
) {
  const f = stubApi(p, opts.extra);
  act(() =>
    root.render(
      <ToastProvider>
        <ProjectWorkspace ai={ctxOf(opts.ctx)} features={opts.features ?? ON} id={PROJECT} />
      </ToastProvider>,
    ),
  );
  await flush();
  return f;
}

const generations = (f: ReturnType<typeof vi.fn>) =>
  f.mock.calls.filter((c) => String(c[0]).endsWith('/generations'));
const bodyOf = (c: unknown[]) =>
  JSON.parse((c[1] as RequestInit).body as string) as Record<string, unknown>;

describe('states from the project payload', () => {
  it('configuring: settings, uses line and Generate', async () => {
    await open(project());
    expect(text()).toContain(WS['ws.room.title']);
    expect(genButton().textContent).toBe('Generate');
    expect(text()).toMatch(/Uses 1 of 4 left until/);
    expect(host.querySelector('[data-tatva-theme="workspace"]')).not.toBeNull();
  });

  it('generating: the stage line and waiting concepts, Generate busy', async () => {
    await open(
      project({
        runs: [
          run({
            status: 'running',
            stage: 'generating',
            concept: 2,
            of: 3,
            concepts: [run().concepts[0]!],
          }),
        ],
      }),
    );
    expect(text()).toContain('Making concept 2 of 3');
    expect(text()).toContain('Concept 2 is on its way');
    expect(text()).toContain(WS['ws.state.reopened_running']);
    expect(genButton().textContent).toBe('Generating');
    expect(genButton().getAttribute('aria-disabled')).toBe('true');
  });

  it('success: the concept on the canvas with the AI chip, Keep and Compare', async () => {
    await open(project({ runs: [run()] }));
    expect(text()).toContain(WS['ws.canvas.ai_chip']);
    expect(button(WS['ws.canvas.keep'])).toBeTruthy();
    expect(button(WS['ws.canvas.compare'])).toBeTruthy();
  });

  it('partial: what arrived, and what could not be made', async () => {
    await open(project({ runs: [run({ status: 'done', stage: 'done', of: 3 })] }));
    expect(text()).toContain('Concept 2 could not be made');
  });

  it('failure: the reason, "Nothing was used up" only when the run says so, Try again', async () => {
    const failed = run({
      status: 'failed',
      stage: 'failed',
      concepts: [],
      error_code: 'PROVIDER_UNAVAILABLE',
    });
    await open(project({ runs: [{ ...failed, use_returned: true }] }));
    expect(text()).toContain(WS['ws.state.failure']);
    expect(text()).toContain(WS['ws.run.provider_unavailable']);
    expect(text()).toContain(WS['ws.state.failure_returned']);
    expect(genButton().textContent).toBe('Try again');
    act(() => root.unmount());
    root = createRoot(host);
    await open(project({ runs: [failed] }));
    expect(text()).not.toContain(WS['ws.state.failure_returned']);
  });

  it('not set up: a calm panel and Generate disabled, everything else works', async () => {
    await open(project(), {
      features: features({ ai: 'on', ai_workspace: 'on', ai_redesign: 'not_set_up' }),
    });
    expect(text()).toContain(WS['ws.state.not_set_up_body']);
    expect(text()).toContain(WS['ws.gen.disabled_not_set_up']);
    expect(radio(WS['ws.room.title'], 'Living room')).toBeTruthy();
  });

  it('a 503 not_set_up from Generate switches to the same state', async () => {
    const f = await open(project(), {
      extra: (url) =>
        url.endsWith('/generations') ? fail(503, 'AI_DISABLED', { reason: 'not_set_up' }) : null,
    });
    click(genButton());
    await flush();
    expect(generations(f)).toHaveLength(1);
    expect(text()).toContain(WS['ws.state.not_set_up_body']);
    expect(genButton().getAttribute('aria-disabled')).toBe('true');
  });

  it('limit reached (uses 0, or 429 with its date), paused, run in progress', async () => {
    await open(project({ uses: { remaining: 0, reset_at: '2026-11-30T00:00:00.000Z' } }));
    expect(text()).toContain(WS['ws.state.limit_body']);
    act(() => root.unmount());
    root = createRoot(host);
    await open(project(), {
      extra: (u) =>
        u.endsWith('/generations')
          ? fail(429, 'AI_LIMIT_REACHED', { reset_at: '2026-11-30T00:00:00.000Z' })
          : null,
    });
    click(genButton());
    await flush();
    expect(text()).toMatch(/No uses left until \d+ Nov/);
    act(() => root.unmount());
    root = createRoot(host);
    await open(project(), { ctx: { status: status({ paused: true }) } });
    expect(text()).toContain(WS['ws.state.paused_body']);
    act(() => root.unmount());
    root = createRoot(host);
    await open(project(), {
      extra: (u) => (u.endsWith('/generations') ? fail(409, 'AI_RUN_IN_PROGRESS') : null),
    });
    click(genButton());
    await flush();
    expect(text()).toContain(WS['ws.state.run_in_progress_body']);
  });

  it('consent needed: the button asks, and pressing it goes through withConsent', async () => {
    const withConsent = vi.fn();
    await open(project(), {
      ctx: {
        status: status({
          consent: { required: true, given_at: null, notice_id: ID(9), notice_version: '2' },
        }),
        withConsent,
      },
    });
    expect(genButton().textContent).toBe(WS['ws.gen.consent']);
    click(genButton());
    expect(withConsent).toHaveBeenCalledTimes(1);
  });

  it('offline: the banner, and Generate disabled', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await open(project());
    expect(text()).toContain(WS['ws.state.offline']);
    expect(genButton().getAttribute('aria-disabled')).toBe('true');
    online.mockRestore();
  });

  it('not found: the page says so with a way back', async () => {
    stubApi(project(), (u) =>
      u === `/api/v1/workspace/projects/${PROJECT}` ? fail(404, 'NOT_FOUND') : null,
    );
    act(() =>
      root.render(
        <ToastProvider>
          <ProjectWorkspace ai={ctxOf()} features={ON} id={PROJECT} />
        </ToastProvider>,
      ),
    );
    await flush();
    expect(text()).toContain(WS['ws.shell.not_found_title']);
  });
});

describe('every settings control changes the request', () => {
  const cases: [string, () => void, Record<string, unknown>][] = [
    [
      'room type',
      () => click(radio(WS['ws.room.title'], 'Pooja room or corner')),
      { room_type: 'pooja' },
    ],
    ['style', () => click(radio(WS['ws.style.title'], 'Japandi')), { style_id: STYLE }],
    [
      'what stays',
      () => click(radio(WS['ws.stays.title'], 'Flexible')),
      { preservation: 'flexible' },
    ],
    [
      'time of day',
      () => click(radio(WS['ws.fine.time.title'], 'Evening')),
      { lighting: { time_of_day: 'evening' } },
    ],
    [
      'lights',
      () => click(radio(WS['ws.fine.lights.title'], 'Warm')),
      { lighting: { fixtures: 'warm' } },
    ],
    [
      'furnishing',
      () => click(radio(WS['ws.fine.furnishing.title'], 'Minimal')),
      { furnishing: 'minimal' },
    ],
    ['plants', () => click(radio(WS['ws.fine.plants.title'], 'Lush')), { plants: 'lush' }],
    ['decor', () => click(radio(WS['ws.fine.decor.title'], 'Styled')), { accessories: 'styled' }],
    [
      'floor',
      () => click(radio(WS['ws.fine.floor.title'], 'Marble')),
      { materials: { floor: 'marble' } },
    ],
    [
      'walls',
      () => click(radio(WS['ws.fine.walls.title'], 'Wallpaper')),
      { materials: { walls: 'wallpaper' } },
    ],
    [
      'colour mood',
      () => click(radio(WS['ws.fine.mood.title'], 'Earthy')),
      { colour_mood: 'earthy' },
    ],
    [
      'camera',
      () => {
        click(radio(WS['ws.stays.title'], 'Flexible'));
        click(radio(WS['ws.fine.camera.title'], 'Manual'));
        click(radio(WS['ws.fine.camera.direction'], 'Corner left'));
      },
      { camera: { mode: 'manual', direction: 'corner_left', height: 'eye', lens: 'normal' } },
    ],
    [
      'concepts',
      () => click(host.querySelector(`button[aria-label="${WS['ws.fine.concepts.increase']}"]`)),
      { concepts: 4 },
    ],
  ];

  for (const [name, change, expected] of cases)
    it(name, async () => {
      const f = await open(project(), {
        extra: (u) =>
          u.endsWith('/generations')
            ? json(202, run({ status: 'queued', stage: 'queued', concepts: [] }))
            : null,
      });
      click(
        button(`${WS['ws.fine.title']}`) ??
          host.querySelector('button[aria-expanded="false"][aria-controls]'),
      );
      change();
      await flush();
      click(genButton());
      await flush();
      const body = bodyOf(generations(f)[0] as unknown[]);
      expect(body.settings).toMatchObject(expected);
      expect(body.regenerate).toBe(false);
      expect(body.concepts).toBe(name === 'concepts' ? 4 : 3);
    });

  it('the describe box sends its words; markup is refused before sending', async () => {
    const f = await open(project(), {
      extra: (u) =>
        u.endsWith('/generations')
          ? json(202, run({ status: 'queued', stage: 'queued', concepts: [] }))
          : null,
    });
    const box = host.querySelector('textarea')!;
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    act(() => {
      set.call(box, 'warm teak and brass');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    click(genButton());
    await flush();
    expect(bodyOf(generations(f)[0] as unknown[]).settings).toMatchObject({
      prompt: 'warm teak and brass',
    });
    act(() => {
      set.call(box, 'a <b> tag');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(text()).toContain(WS['ws.err.validation_failed']);
  });

  it('the seed row is not rendered unless the payload says seeds apply; concepts fixed at 1 without variations', async () => {
    await open(project(), {
      features: features({ ai: 'on', ai_workspace: 'on', ai_redesign: 'on' }),
    });
    click(host.querySelector('button[aria-expanded="false"][aria-controls]'));
    expect(text()).not.toContain(WS['ws.fine.seed.title']);
    expect(text()).toContain(WS['ws.fine.concepts.fixed']);
    expect(text()).not.toContain(WS['ws.refs.title']);
    expect(text()).not.toContain(WS['ws.describe.improve']);
  });

  it('Try again sends regenerate: true', async () => {
    const f = await open(
      project({ runs: [run({ status: 'failed', stage: 'failed', concepts: [] })] }),
      {
        extra: (u) =>
          u.endsWith('/generations')
            ? json(202, run({ run_id: ID(20), status: 'queued', stage: 'queued', concepts: [] }))
            : null,
      },
    );
    click(genButton());
    await flush();
    expect(bodyOf(generations(f)[0] as unknown[]).regenerate).toBe(true);
  });
});

describe('versions and concepts call the right routes', () => {
  const both = () =>
    project({
      current_version_id: V_AI,
      versions: [version(V_ORIG, 1, 'original', false), version(V_AI, 2, 'ai_redesign', true)],
      runs: [run()],
    });

  it('keep, restore, duplicate, rename', async () => {
    const list = {
      project_id: PROJECT,
      project_title: 'x',
      current_version_id: V_ORIG,
      items: both().versions,
    };
    const f = await open(both(), {
      extra: (u, init) => {
        if (u.endsWith(`/versions/${OUT1}/keep`)) return json(200, both());
        if (u.endsWith(`/rooms/versions/${V_ORIG}/restore`)) return json(200, list);
        if (u.endsWith(`/rooms/versions/${V_AI}/duplicate`))
          return json(201, { ...list, project_id: ID(30) });
        if (u.endsWith(`/rooms/versions/${V_AI}`) && init?.method === 'PATCH')
          return json(200, { ...version(V_AI, 2, 'ai_redesign', true), note: 'Warm one' });
        return null;
      },
    });
    click(button(WS['ws.canvas.keep']));
    await flush();
    click(button(WS['ws.versions.restore']));
    await flush();
    const row = host.querySelector(`[data-version="${V_AI}"]`)!;
    click(
      [...row.querySelectorAll('button')].find(
        (b) => b.textContent === WS['ws.versions.duplicate'],
      ),
    );
    await flush();
    expect(nav.push).toHaveBeenCalledWith(`/studio/ai/workspace/${ID(30)}`);
    click(
      [...row.querySelectorAll('button')].find((b) => b.textContent === WS['ws.versions.rename']),
    );
    const input = row.querySelector('input')!;
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      set.call(input, 'Warm one');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => row.querySelector('form')!.requestSubmit());
    await flush();
    const urls = f.mock.calls.map((c) => `${c[1]?.method ?? 'GET'} ${String(c[0])}`);
    expect(urls).toContain(`POST /api/v1/workspace/projects/${PROJECT}/versions/${OUT1}/keep`);
    expect(urls).toContain(`POST /api/v1/rooms/versions/${V_ORIG}/restore`);
    expect(urls).toContain(`POST /api/v1/rooms/versions/${V_AI}/duplicate`);
    expect(urls).toContain(`PATCH /api/v1/rooms/versions/${V_AI}`);
    const restore = f.mock.calls.find((c) => String(c[0]).endsWith('/restore'))!;
    expect(bodyOf(restore as unknown[])).toEqual({ expected_current_version_id: V_AI });
  });

  it('a restore conflict reloads and says so', async () => {
    const f = await open(both(), {
      extra: (u) => (u.endsWith('/restore') ? fail(409, 'DESIGN_VERSION_CONFLICT') : null),
    });
    click(button(WS['ws.versions.restore']));
    await flush();
    expect(text()).toContain(WS['ws.versions.conflict']);
    expect(
      f.mock.calls.filter((c) => String(c[0]) === `/api/v1/workspace/projects/${PROJECT}`).length,
    ).toBeGreaterThan(1);
  });

  it('compare two versions shows both with their names', async () => {
    await open(both());
    for (const id of [V_ORIG, V_AI]) {
      const row = host.querySelector(`[data-version="${id}"]`)!;
      click(
        [...row.querySelectorAll('button')].find(
          (b) => b.textContent === WS['ws.versions.compare'],
        ),
      );
    }
    expect(host.querySelector('[data-view="compare-two"]')).not.toBeNull();
    expect(text()).toContain('Left: Original photo');
  });
});

describe('guest preview and home', () => {
  it('guest: samples and every setting; Generate reads "Sign in to generate" and keeps the draft', async () => {
    stubApi(project());
    act(() =>
      root.render(
        <ToastProvider>
          <GuestWorkspace features={ON} sample="living-evening-window.jpg" />
        </ToastProvider>,
      ),
    );
    await flush();
    expect(genButton().textContent).toBe('Sign in to generate');
    expect(text()).toContain('Living room wall');
    click(radio(WS['ws.room.title'], 'Living room'));
    click(genButton());
    expect(JSON.parse(sessionStorage.getItem('tatva:workspace-draft')!)).toEqual({
      settings: { room_type: 'living' },
      sample: 'living-evening-window.jpg',
    });
    expect(nav.push).toHaveBeenCalledWith(expect.stringMatching(/^\/sign-in\?next=/));
  });

  it('home: cards, empty state, delete asks first', async () => {
    const f = vi.fn((url: string, init?: RequestInit) =>
      url.startsWith('/api/v1/workspace/projects?') || url === '/api/v1/workspace/projects'
        ? json(200, {
            items: [
              {
                id: PROJECT,
                title: 'TEST FIXTURE living room',
                room_type: 'living',
                thumbnail_file_id: PHOTO,
                current_version_id: V_ORIG,
                updated_at: '2026-11-23T10:00:00.000Z',
                last_opened_at: null,
                active_run: false,
              },
            ],
            next: null,
          })
        : init?.method === 'DELETE'
          ? Promise.resolve(new Response(null, { status: 204 }))
          : fail(404, 'NOT_FOUND'),
    );
    vi.stubGlobal('fetch', f);
    act(() =>
      root.render(
        <ToastProvider>
          <WorkspaceHome />
        </ToastProvider>,
      ),
    );
    await flush();
    expect(text()).toContain('TEST FIXTURE living room');
    const del = host.querySelector<HTMLButtonElement>(
      `button[aria-label="${WS['ws.home.delete']}: TEST FIXTURE living room"]`,
    );
    click(del);
    expect(f.mock.calls.some((c) => c[1]?.method === 'DELETE')).toBe(false);
    expect(text()).toContain(WS['ws.home.delete_body']);
  });
});

describe('accessibility (axe-core, no serious or critical findings)', () => {
  it('project workspace, guest preview and home', async () => {
    await open(project({ runs: [run()] }));
    expect(await seriousViolations(host)).toEqual([]);
    act(() => root.unmount());
    root = createRoot(host);
    stubApi(project());
    act(() =>
      root.render(
        <ToastProvider>
          <GuestWorkspace features={ON} sample={null} />
        </ToastProvider>,
      ),
    );
    await flush();
    expect(await seriousViolations(host)).toEqual([]);
    act(() => root.unmount());
    root = createRoot(host);
    act(() =>
      root.render(
        <ToastProvider>
          <GuestHome />
        </ToastProvider>,
      ),
    );
    await flush();
    expect(await seriousViolations(host)).toEqual([]);
  });
});

describe('ARD 05: the room reading on the project page', () => {
  const READING_ON = features({
    ai: 'on',
    room_upload: 'on',
    ai_redesign: 'on',
    ai_workspace: 'on',
    photo_analysis: 'on',
  });
  const queued = {
    run_id: ID(20),
    status: 'queued',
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
  };

  it('starts the reading once by itself and shows "Reading your room" in Your room', async () => {
    const f = await open(project({ source_photo_set_id: ID(30) }), {
      features: READING_ON,
      extra: (url, init) =>
        url === `/api/v1/workspace/projects/${PROJECT}/reading` && init?.method === 'POST'
          ? json(202, queued)
          : null,
    });
    const posts = f.mock.calls.filter((c) => String(c[0]).endsWith('/reading'));
    expect(posts).toHaveLength(1);
    expect(bodyOf(posts[0]!)).toEqual({ accept_warnings: true });
    expect(text()).toContain(WS['ws.reading.title']);
    expect(text()).toContain(WS['ws.reading.reading']);
  });

  it('does not start while room reading is not set up, and says so', async () => {
    const f = await open(project({ source_photo_set_id: ID(30) }), {
      features: {
        ...READING_ON,
        flags: { ...READING_ON.flags, photo_analysis: { state: 'not_set_up', missing: [] } },
      },
    });
    expect(f.mock.calls.filter((c) => String(c[0]).endsWith('/reading'))).toHaveLength(0);
    expect(text()).toContain(WS['ws.reading.not_set_up']);
  });

  it('a 503 from the start route shows not set up', async () => {
    await open(project({ source_photo_set_id: ID(30) }), {
      features: READING_ON,
      extra: (url) =>
        url.endsWith('/reading') ? fail(503, 'AI_DISABLED', { reason: 'not_set_up' }) : null,
    });
    expect(text()).toContain(WS['ws.reading.not_set_up']);
  });
});
