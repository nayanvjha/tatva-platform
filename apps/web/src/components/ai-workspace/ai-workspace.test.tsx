// @vitest-environment jsdom
import {
  AUTO_STYLE_CARD,
  STYLE_SPECS,
  swatchLabel,
  type AiStatus,
  type AppFeatures,
  type Me,
  type WorkspaceProject,
  type WorkspaceRun,
  type WorkspaceStyleList,
} from '@tatva/contracts';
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
  concepts: [
    {
      output_id: OUT1,
      file_id: ID(8),
      concept_label: null,
      kept: false,
      version_id: null,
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

/** ARD 07: the style list as `GET /workspace/styles` sends it (TEST FIXTURE ids; Japandi is STYLE). */
const STYLE_LIST: WorkspaceStyleList = {
  items: STYLE_SPECS.map((spec, i) => ({
    id: spec.slug === 'japandi' ? STYLE : ID(100 + i),
    slug: spec.slug,
    display_name: spec.display_name,
    summary: spec.summary,
    swatch: [...spec.swatch],
    swatch_label: swatchLabel(spec.swatch),
    materials: spec.materials.slice(0, 3),
    best_room_types: [...spec.best_room_types],
  })),
  auto: { ...AUTO_STYLE_CARD },
};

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
    if (url === '/api/v1/workspace/styles') return json(200, STYLE_LIST);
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
/** ARD 07: a style card by its name (the card also holds the swatch and material words). */
const styleCard = (name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('[data-style-picker] [role="radio"]')].find(
    (b) => document.getElementById(b.getAttribute('aria-labelledby') ?? '')?.textContent === name,
  );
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

  it('success: the concept on the canvas with Tatva AI chip, Keep and Compare', async () => {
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
    expect(text()).toContain(WS['ws.state.failure_concepts']);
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
    ['style', () => click(styleCard('Japandi')), { style_id: STYLE }],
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

  it('keep, restore, branch, rename (label)', async () => {
    const list = {
      project_id: PROJECT,
      project_title: 'x',
      current_version_id: V_ORIG,
      items: both().versions,
    };
    const BRANCH = ID(31);
    const branched = {
      ...list,
      current_version_id: BRANCH,
      items: [
        ...both().versions.map((v) => ({ ...v, is_current: false })),
        {
          ...version(BRANCH, 3, 'ai_redesign', true),
          kind: 'copy' as const,
          file_id: ID(32),
          source_version_id: V_AI,
        },
      ],
    };
    const f = await open(both(), {
      extra: (u, init) => {
        if (u.endsWith(`/versions/${OUT1}/keep`)) return json(200, both());
        if (u.endsWith(`/rooms/versions/${V_ORIG}/restore`)) return json(200, list);
        if (u.endsWith(`/rooms/versions/${V_AI}/duplicate`)) return json(201, branched);
        if (u.endsWith(`/rooms/versions/${V_AI}`) && init?.method === 'PATCH')
          return json(200, { ...version(V_AI, 2, 'ai_redesign', true), label: 'Warm one' });
        return null;
      },
    });
    click(button(WS['ws.canvas.keep']));
    await flush();
    click(button(WS['ws.versions.restore']));
    await flush();
    const row = () => host.querySelector(`[data-version="${V_AI}"]`)!;
    const inRow = (label: string) =>
      [...row().querySelectorAll(':scope > div button')].find((b) => b.textContent === label);
    click(inRow(WS['ws.versions.branch']));
    await flush();
    expect(nav.push).not.toHaveBeenCalled();
    // The branch sits under the version it came from and is shown on the canvas.
    expect(row().querySelector(`[data-version="${BRANCH}"]`)).not.toBeNull();
    expect(host.querySelector(`img[src="/api/v1/files/${ID(32)}?variant=display"]`)).not.toBeNull();
    // The "Branch made" toast waits behind the restore toast (one at a time).
    click(inRow(WS['ws.versions.rename']));
    const input = row().querySelector('input')!;
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      set.call(input, 'Warm one');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => row().querySelector('form')!.requestSubmit());
    await flush();
    expect(row().querySelector('[data-version-name]')?.textContent).toBe('Warm one');
    const urls = f.mock.calls.map((c) => `${c[1]?.method ?? 'GET'} ${String(c[0])}`);
    expect(urls).toContain(`POST /api/v1/workspace/projects/${PROJECT}/versions/${OUT1}/keep`);
    expect(urls).toContain(`POST /api/v1/rooms/versions/${V_ORIG}/restore`);
    expect(urls).toContain(`POST /api/v1/rooms/versions/${V_AI}/duplicate`);
    expect(urls).toContain(`PATCH /api/v1/rooms/versions/${V_AI}`);
    const restore = f.mock.calls.find((c) => String(c[0]).endsWith('/restore'))!;
    expect(bodyOf(restore as unknown[])).toEqual({ expected_current_version_id: V_AI });
    const dup = f.mock.calls.find((c) => String(c[0]).endsWith('/duplicate'))!;
    expect(bodyOf(dup as unknown[])).toEqual({ same_project: true });
    const patch = f.mock.calls.find(
      (c) => c[1]?.method === 'PATCH' && String(c[0]).includes('/rooms/versions/'),
    )!;
    expect(bodyOf(patch as unknown[])).toEqual({ label: 'Warm one' });
  });

  it('restore offers Undo for 10 seconds; Undo restores the previous version from this one', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const list = (current: string) => ({
      project_id: PROJECT,
      project_title: 'x',
      current_version_id: current,
      items: both().versions.map((v) => ({ ...v, is_current: v.id === current })),
    });
    const f = await open(both(), {
      extra: (u) => {
        if (u.endsWith(`/rooms/versions/${V_ORIG}/restore`)) return json(200, list(V_ORIG));
        if (u.endsWith(`/rooms/versions/${V_AI}/restore`)) return json(200, list(V_AI));
        return null;
      },
    });
    click(button(WS['ws.versions.restore']));
    await flush();
    expect(text()).toContain(WS['ws.versions.restored']);
    // Still there after the usual 4 seconds.
    await act(async () => {
      vi.advanceTimersByTime(6_000);
      await Promise.resolve();
    });
    click(button(WS['ws.versions.undo_restore']));
    await flush();
    const undo = f.mock.calls.find((c) =>
      String(c[0]).endsWith(`/rooms/versions/${V_AI}/restore`),
    )!;
    expect(bodyOf(undo as unknown[])).toEqual({ expected_current_version_id: V_ORIG });
    // A second restore's Undo goes away after 10 seconds.
    click(button(WS['ws.versions.restore']));
    await flush();
    expect(button(WS['ws.versions.undo_restore'])).toBeDefined();
    await act(async () => {
      vi.advanceTimersByTime(10_500);
      await Promise.resolve();
    });
    await flush();
    expect(button(WS['ws.versions.undo_restore'])).toBeUndefined();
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
    expect(text()).toContain('Left: Version 1');
    expect(text()).toContain('Compare Version 1 with Version 2');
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

// ---- ARD 06: the image engine on the web -------------------------------------------------------

const OUT2 = ID(11);
const FILE2 = ID(12);
const V_C1 = ID(13);
const V_C2 = ID(14);
const concept = (over: Partial<WorkspaceRun['concepts'][number]> = {}) => ({
  output_id: OUT1,
  file_id: ID(8),
  concept_label: null,
  kept: false,
  version_id: null,
  why: [],
  style_slug: null,
  palette: [],
  preservation: null,
  checks: null,
  ...over,
});
const engineRun = (over: Partial<WorkspaceRun> = {}) =>
  run({
    of: 2,
    spec_id: ID(15),
    brief_source: 'brief',
    concepts: [
      concept({
        concept_label: 'Warm teak',
        version_id: V_C1,
        why: [
          { text: 'TEST FIXTURE: teak warms the north light', cites: ['direction.palette[0]'] },
          { text: 'TEST FIXTURE: brass picks up the lamp', cites: ['direction.materials'] },
        ],
        style_slug: 'contemporary-indian',
        palette: ['#8b5a2b', '#f2e8dc', '#b08d57'],
        preservation: 'strict',
        checks: { size: true, aspect: true, blank: true, unchanged: true },
      }),
      concept({
        output_id: OUT2,
        file_id: FILE2,
        concept_label: 'A very long concept name that keeps going past the limit',
        kept: true,
        version_id: V_C2,
        why: [{ text: 'TEST FIXTURE: a second reason', cites: ['direction'] }],
        palette: ['#202020', '#eeeeee', '#c0392b'],
        preservation: 'conceptual',
        checks: { size: true, aspect: true, blank: true, unchanged: true },
      }),
    ],
    ...over,
  });
const setBox = (value: string) => {
  const box = host.querySelector('textarea')!;
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  act(() => {
    set.call(box, value);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const improveButton = () => host.querySelector<HTMLButtonElement>('button[data-improve]');
const assistCalls = (f: ReturnType<typeof vi.fn>) =>
  f.mock.calls.filter((c) => String(c[0]).endsWith('/prompt-assist'));

describe('ARD 06: concepts, why, stages and Improve', () => {
  it('concept names (cut to 32 characters) and Kept or Not kept on each concept', async () => {
    await open(project({ runs: [engineRun()] }));
    const options = [...host.querySelectorAll('[role="option"]')];
    expect(options).toHaveLength(2);
    expect(options[0]!.textContent).toContain('Concept 1: Warm teak');
    expect(options[0]!.textContent).toContain(WS['ws.canvas.not_kept']);
    expect(options[1]!.textContent).toContain('Concept 2: A very long concept name that k…');
    expect(options[1]!.textContent).not.toContain('past the limit');
    expect(options[1]!.textContent).toContain(WS['ws.canvas.kept']);
  });

  it('arrow keys still move between concepts and select them', async () => {
    await open(project({ runs: [engineRun()] }));
    const options = [...host.querySelectorAll<HTMLElement>('[role="option"]')];
    act(() => {
      options[0]!.focus();
      options[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    await flush();
    const now = [...host.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(now[1]!.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(now[1]);
  });

  it('Why this design: the lines and the palette chips with names, no hex read out', async () => {
    await open(project({ runs: [engineRun()] }));
    const why = host.querySelector('[data-why]')!;
    expect(why.textContent).toContain(WS['ws.canvas.why']);
    expect(why.textContent).toContain('TEST FIXTURE: teak warms the north light');
    expect(why.textContent).toContain('TEST FIXTURE: brass picks up the lamp');
    const chips = [...why.querySelectorAll('[role="img"]:not([data-why-dot])')].map((c) =>
      c.getAttribute('aria-label'),
    );
    expect(chips).toEqual(['Colour 1 of 3', 'Colour 2 of 3', 'Colour 3 of 3']);
    expect(why.textContent).not.toContain('#8b5a2b');
    expect(why.textContent).not.toContain(WS['ws.canvas.why_from_choices']);
    expect(why.textContent).not.toContain(WS['ws.stays.conceptual_label']);
  });

  it('"Brief made from your choices" and the Conceptual idea chip for the selected concept', async () => {
    await open(project({ runs: [engineRun({ brief_source: 'controls' })] }));
    expect(host.querySelector('[data-why]')!.textContent).toContain(
      WS['ws.canvas.why_from_choices'],
    );
    const second = host.querySelectorAll<HTMLElement>('[role="option"]')[1]!;
    click(second);
    await flush();
    const why = host.querySelector('[data-why]')!;
    expect(why.textContent).toContain('TEST FIXTURE: a second reason');
    expect(why.textContent).toContain(WS['ws.stays.conceptual_label']);
  });

  it('nothing about why for an older run with no why lines', async () => {
    await open(project({ runs: [run()] }));
    expect(host.querySelector('[data-why]')).toBeNull();
    expect(text()).not.toContain(WS['ws.canvas.why']);
  });

  it.each([
    ['queued', {}, WS['ws.state.queued']],
    ['preparing_brief', {}, WS['ws.state.preparing_brief']],
    ['generating', { concept: 2, of: 3 }, 'Making concept 2 of 3'],
    ['generating', { concept: null, of: 1 }, WS['ws.state.generating_one']],
    ['checking', {}, WS['ws.state.checking']],
    ['saving', {}, WS['ws.state.saving']],
  ] as const)('the stage line for %s %o', async (stage, extra, words) => {
    await open(
      project({
        runs: [
          run({
            status: stage === 'queued' ? 'queued' : 'running',
            stage,
            concepts: [],
            of: 3,
            ...extra,
          }),
        ],
      }),
    );
    const line = host.querySelector('[role="status"][aria-live="polite"][data-stage]')!;
    expect(line.getAttribute('data-stage')).toBe(stage);
    expect(line.textContent).toContain(words);
  });

  it('failure with no concept: the words in order, the check code line and Try again', async () => {
    const failed = run({
      status: 'failed',
      stage: 'failed',
      concepts: [],
      error_code: 'CHECK_FAILED',
      use_returned: true,
    });
    await open(project({ runs: [failed] }));
    const panel = host.querySelector('[data-stage="failure"]')!;
    const lines = [...panel.querySelectorAll('p')].map((x) => x.textContent);
    expect(lines).toEqual([
      'No concept could be made.',
      'Nothing was used up.',
      'The result did not pass our checks.',
    ]);
    expect(genButton().textContent).toBe(WS['ws.gen.try_again']);
    act(() => root.unmount());
    root = createRoot(host);
    await open(project({ runs: [{ ...failed, use_returned: false }] }));
    expect(text()).toContain('No concept could be made.');
    expect(text()).not.toContain('Nothing was used up.');
  });

  it('partial while working, and partial when it ended; ready concepts can be chosen at once', async () => {
    const first = engineRun().concepts[0]!;
    await open(
      project({
        runs: [run({ status: 'partial', stage: 'partial', of: 3, concepts: [first] })],
      }),
    );
    expect(text()).toContain('1 of 3 concepts are ready. The rest are on their way.');
    const ready = host.querySelector('[role="option"][data-state="ready"]')!;
    expect(ready.getAttribute('aria-disabled')).toBeNull();
    act(() => root.unmount());
    root = createRoot(host);
    await open(
      project({ runs: [run({ status: 'done', stage: 'done', of: 3, concepts: [first] })] }),
    );
    // A run that ended partial says so once it is seen ending; here it shows its missing concepts.
    expect(text()).toContain('Concept 2 could not be made');
  });

  it('"Part of your description was not used" when the newest run dropped some words', async () => {
    await open(project({ runs: [engineRun({ description_dropped: true })] }));
    expect(text()).toContain(WS['ws.describe.not_used']);
    act(() => root.unmount());
    root = createRoot(host);
    await open(project({ runs: [engineRun()] }));
    expect(text()).not.toContain(WS['ws.describe.not_used']);
  });

  it('versions: unkept concept versions say Not kept, kept ones Kept', async () => {
    const versions = [
      version(V_ORIG, 1, 'original', false),
      { ...version(V_C1, 2, 'ai_redesign', false), file_id: ID(8) },
      { ...version(V_C2, 3, 'ai_redesign', true), file_id: FILE2 },
    ];
    await open(project({ runs: [engineRun()], versions, current_version_id: V_C2 }));
    const row = (vid: string) => host.querySelector(`[data-version="${vid}"]`)!;
    expect(row(V_C1).querySelector('[data-kept]')!.textContent).toBe(WS['ws.canvas.not_kept']);
    expect(row(V_C2).querySelector('[data-kept]')!.textContent).toBe(WS['ws.canvas.kept']);
    expect(row(V_ORIG).querySelector('[data-kept]')).toBeNull();
  });

  it('Improve is not rendered while prompt_assist is false', async () => {
    await open(project({ settings: { prompt: 'warm room' } }));
    expect(improveButton()).toBeNull();
    expect(text()).not.toContain(WS['ws.describe.improve']);
  });

  it('Improve is disabled with its reason while the box is empty', async () => {
    const f = await open(project({ prompt_assist: true }));
    const b = improveButton()!;
    expect(b.getAttribute('aria-disabled')).toBe('true');
    expect(text()).toContain(WS['ws.describe.improve_disabled']);
    click(b);
    await flush();
    expect(assistCalls(f)).toHaveLength(0);
  });

  it('Improve replaces the words, says so, goes into the draft, and Undo puts the old words back', async () => {
    const f = await open(project({ prompt_assist: true, settings: { prompt: 'warm room' } }), {
      extra: (u, init) =>
        u.endsWith('/prompt-assist')
          ? json(200, { prompt: 'A warm living room with teak and soft brass light' })
          : u.endsWith('/generations') && init?.method === 'POST'
            ? json(202, run({ status: 'queued', stage: 'queued', concepts: [] }))
            : null,
    });
    click(improveButton());
    await flush();
    const call = assistCalls(f)[0]!;
    expect(bodyOf(call as unknown[])).toEqual({ prompt: 'warm room' });
    expect((call[1] as RequestInit).method).toBe('POST');
    expect(host.querySelector('textarea')!.value).toBe(
      'A warm living room with teak and soft brass light',
    );
    expect(text()).toContain(WS['ws.describe.improved']);
    click(genButton());
    await flush();
    expect(bodyOf(generations(f)[0] as unknown[]).settings).toMatchObject({
      prompt: 'A warm living room with teak and soft brass light',
    });
    click(button(WS['ws.describe.undo']));
    await flush();
    expect(host.querySelector('textarea')!.value).toBe('warm room');
    expect(button(WS['ws.describe.undo'])).toBeUndefined();
  });

  it('an Improve error leaves the words unchanged and says so', async () => {
    await open(project({ prompt_assist: true, settings: { prompt: 'warm room' } }), {
      extra: (u) => (u.endsWith('/prompt-assist') ? fail(503, 'AI_DISABLED') : null),
    });
    click(improveButton());
    await flush();
    expect(host.querySelector('textarea')!.value).toBe('warm room');
    expect(text()).toContain(WS['ws.describe.improve_error']);
    expect(button(WS['ws.describe.undo'])).toBeUndefined();
  });

  it('Improve asks for Tatva AI consent on 403, then tries once more', async () => {
    let n = 0;
    const consent = vi.fn((a: () => void) => a());
    const f = await open(project({ prompt_assist: true }), {
      ctx: { withConsent: consent },
      extra: (u) => {
        if (!u.endsWith('/prompt-assist')) return null;
        n += 1;
        return n === 1 ? fail(403, 'AI_CONSENT_REQUIRED') : json(200, { prompt: 'Better words' });
      },
    });
    setBox('some words');
    click(improveButton());
    await flush();
    expect(consent).toHaveBeenCalled();
    expect(assistCalls(f)).toHaveLength(2);
    expect(host.querySelector('textarea')!.value).toBe('Better words');
  });

  it('a second consent answer is an error, never a loop', async () => {
    const f = await open(project({ prompt_assist: true, settings: { prompt: 'warm room' } }), {
      extra: (u) => (u.endsWith('/prompt-assist') ? fail(403, 'AI_CONSENT_REQUIRED') : null),
    });
    click(improveButton());
    await flush();
    expect(assistCalls(f)).toHaveLength(2);
    expect(host.querySelector('textarea')!.value).toBe('warm room');
    expect(text()).toContain(WS['ws.describe.improve_error']);
  });
});
