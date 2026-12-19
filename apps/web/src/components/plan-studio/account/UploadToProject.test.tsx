// @vitest-environment jsdom
import type { HomeProjectSummary } from '@tatva/contracts';
import { applyPlanCommand, calibrationFromReference, createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountFlag } from './account-flag';
import { useAccountSaving } from './useAccountSaving';
import {
  defaultProject,
  isUploadedPlan,
  saveUploadToProject,
  UPLOAD_PROJECT_COPY,
  UPLOAD_PROJECT_KEY,
  UploadToProject,
} from './UploadToProject';

/**
 * PS-06 (FR-2 to FR-4, AC-2, section 13): an uploaded plan says "Not scaled yet" until a length is
 * typed, "Save to my project" picks a project (the hub's, else the most recent) or a new one and
 * writes the plan there with `source: "upload"`, and a signed-out member is asked to sign in with
 * the plan kept. With the switch off the editor shows none of it.
 */
const USER = '22222222-2222-4222-8222-222222222222';
const PLAN = '55555555-5555-4555-8555-555555555555';
const P_OLD = '66666666-6666-4666-8666-666666666666';
const P_NEW = '77777777-7777-4777-8777-777777777777';
const P_MADE = '88888888-8888-4888-8888-888888888888';

const calls = vi.hoisted(() => ({
  list: [] as { path: string; method: string; body: unknown }[],
  fail: new Set<string>(),
}));
const project = (id: string, name: string, updated_at: string): HomeProjectSummary => ({
  id,
  name,
  archived: false,
  plan_count: 0,
  updated_at,
  cover: null,
});
const PROJECTS = [
  project(P_OLD, 'Old flat', '2026-11-01T10:00:00.000Z'),
  project(P_NEW, 'Flat 4B, Gurugram', '2026-12-18T10:00:00.000Z'),
];

vi.mock('@/lib/member-api', () => ({
  memberFetch: vi.fn(
    async (path: string, _schema: unknown, init: { method?: string; body?: unknown } = {}) => {
      await Promise.resolve();
      const method = init.method ?? 'GET';
      calls.list.push({ path, method, body: init.body });
      if (calls.fail.has(`${method} ${path}`))
        return { ok: false, status: 0, code: 'NETWORK', details: {} };
      if (path.startsWith('/home-projects?'))
        return { ok: true, status: 200, data: { items: PROJECTS, next_cursor: null } };
      if (path === '/home-projects' && method === 'POST')
        return { ok: true, status: 201, data: { id: P_MADE, name: 'Made from plan' } };
      if (path === '/plans' && method === 'POST')
        return {
          ok: true,
          status: 201,
          data: {
            id: PLAN,
            current_version: 1,
            project_id: (init.body as { project_id: string }).project_id,
          },
        };
      if (path.startsWith('/home-projects/') && method === 'GET')
        return { ok: true, status: 200, data: { id: P_NEW, name: 'Flat 4B, Gurugram' } };
      return { ok: true, status: 204, data: undefined };
    },
  ),
}));
const device = vi.hoisted(() => ({ designs: [] as { meta: unknown; moved: boolean }[] }));
vi.mock('./move-to-account', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  deviceDesigns: vi.fn(() => Promise.resolve(device.designs)),
}));
vi.mock('./member-client', () => ({
  readMember: vi.fn(() => Promise.resolve({ kind: 'signed_in', me: { id: USER, name: 'Asha' } })),
}));

const uploaded = () =>
  applyPlanCommand(
    {
      ...createBlankPlan('Builder plan'),
      origin: { kind: 'uploaded', variant: null, seed: null, edited: false },
    },
    {
      type: 'set_underlay',
      underlay: {
        file_name: 'TEST-plan.png',
        width_px: 1_000,
        height_px: 800,
        mm_per_px: 10,
        calibrated: false,
        opacity: 0.6,
      },
    },
  );
const calibrated = () => {
  const r = calibrationFromReference({
    mmPerPx: 10,
    a: { x: 0, y: 0 },
    b: { x: 4_000, y: 0 },
    realLengthMm: 3_000,
  });
  if (!r.ok) throw new Error('calibration');
  return applyPlanCommand(uploaded(), { type: 'calibrate_underlay', factor: r.factor });
};

let root: Root | null = null;
let host: HTMLDivElement;
const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
const render = async (node: React.ReactNode) => {
  act(() => {
    root = createRoot(host);
    root.render(node);
  });
  await flush();
};
const button = (text: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text)) ?? null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  calls.list = [];
  calls.fail.clear();
  window.sessionStorage.clear();
  window.localStorage.clear();
  device.designs = [];
  const proto = window.HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('PS-06 upload to project, pure parts', () => {
  it('an uploaded plan is recognised by its origin or an image under a level', () => {
    expect(isUploadedPlan(uploaded())).toBe(true);
    expect(isUploadedPlan(createBlankPlan('Drawn'))).toBe(false);
  });

  it("the default project is the hub project when it is the member's, else the most recent", () => {
    expect(defaultProject(PROJECTS, P_OLD)).toBe(P_OLD);
    expect(defaultProject(PROJECTS, 'not-mine')).toBe(P_NEW);
    expect(defaultProject([], null)).toBe('new');
  });

  it('saves into the chosen project with source upload, version 1, owner link', async () => {
    const r = await saveUploadToProject(uploaded(), P_NEW, USER);
    expect(r.ok).toBe(true);
    const post = calls.list.find((c) => c.path === '/plans')!;
    expect(post.body).toMatchObject({ project_id: P_NEW, source: 'upload' });
    expect(r.ok && r.link).toEqual({
      moved_to: PLAN,
      project_id: P_NEW,
      version: 1,
      user_id: USER,
      role: 'owner',
    });
    expect(calls.list.some((c) => c.path === '/home-projects' && c.method === 'POST')).toBe(false);
  });

  it('a new project whose plan fails is removed again, and the save says not saved', async () => {
    calls.fail.add('POST /plans');
    const r = await saveUploadToProject(uploaded(), 'new', USER);
    expect(r.ok).toBe(false);
    expect(
      calls.list.some((c) => c.path === `/home-projects/${P_MADE}` && c.method === 'DELETE'),
    ).toBe(true);
  });
});

describe('PS-06 upload to project, the panel', () => {
  it('not scaled: says so, offers Set the scale, and no area figure', async () => {
    const onSetScale = vi.fn();
    await render(
      <UploadToProject
        scene={uploaded()}
        userId={USER}
        onSignIn={() => {}}
        onSetScale={onSetScale}
        onSaved={() => {}}
      />,
    );
    expect(host.textContent).toContain(UPLOAD_PROJECT_COPY.notScaled);
    expect(host.textContent).not.toMatch(/m²|sq ?ft/);
    act(() => button(UPLOAD_PROJECT_COPY.setScale)!.click());
    expect(onSetScale).toHaveBeenCalledTimes(1);
  });

  it('scaled from a typed length: says so and hides Set the scale', async () => {
    await render(
      <UploadToProject
        scene={calibrated()}
        userId={USER}
        onSignIn={() => {}}
        onSetScale={() => {}}
        onSaved={() => {}}
      />,
    );
    expect(host.textContent).toContain(UPLOAD_PROJECT_COPY.scaled);
    expect(button(UPLOAD_PROJECT_COPY.setScale)).toBeNull();
  });

  it('picks the hub project by default and saves into it', async () => {
    window.sessionStorage.setItem(UPLOAD_PROJECT_KEY, P_OLD);
    const onSaved = vi.fn();
    await render(
      <UploadToProject
        scene={uploaded()}
        userId={USER}
        onSignIn={() => {}}
        onSetScale={() => {}}
        onSaved={onSaved}
      />,
    );
    const select = host.querySelector('select') as HTMLSelectElement;
    expect(select.value).toBe(P_OLD);
    expect(host.textContent).toContain(UPLOAD_PROJECT_COPY.privacy);
    act(() => {
      button(UPLOAD_PROJECT_COPY.save)!.click();
    });
    await flush();
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ project_id: P_OLD }),
      'Old flat',
    );
    expect(window.sessionStorage.getItem(UPLOAD_PROJECT_KEY)).toBeNull();
  });

  it('a failed save keeps the plan and offers Try again', async () => {
    calls.fail.add('POST /plans');
    const onSaved = vi.fn();
    await render(
      <UploadToProject
        scene={uploaded()}
        userId={USER}
        onSignIn={() => {}}
        onSetScale={() => {}}
        onSaved={onSaved}
      />,
    );
    act(() => {
      button(UPLOAD_PROJECT_COPY.save)!.click();
    });
    await flush();
    expect(onSaved).not.toHaveBeenCalled();
    expect(host.textContent).toContain(UPLOAD_PROJECT_COPY.failed);
    calls.fail.clear();
    act(() => {
      button(UPLOAD_PROJECT_COPY.tryAgain)!.click();
    });
    await flush();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('signed out: the button asks to sign in and nothing is sent', async () => {
    const onSignIn = vi.fn();
    await render(
      <UploadToProject
        scene={uploaded()}
        userId={null}
        onSignIn={onSignIn}
        onSetScale={() => {}}
        onSaved={() => {}}
      />,
    );
    act(() => button(UPLOAD_PROJECT_COPY.signIn)!.click());
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(calls.list).toHaveLength(0);
  });
});

function Editor({ on, scene }: { on: boolean; scene: ReturnType<typeof uploaded> }) {
  const saving = useAccountSaving({
    planId: '44444444-4444-4444-8444-444444444444',
    simple: false,
    doc: scene,
    locks: [],
    requirements: null,
    savedOnDevice: true,
    onReplaceScene: () => {},
    upload: { on, onSetScale: () => {} },
  });
  return (
    <>
      {saving.notices}
      {saving.dialogs}
    </>
  );
}

describe('PS-06 in the editor (useAccountSaving)', () => {
  const withFlag = (node: React.ReactNode) => (
    <AccountFlag.Provider value={{ enabled: true, openAccountPlanId: null }}>
      {node}
    </AccountFlag.Provider>
  );

  it('switch on: an uploaded plan not yet saved shows the panel; a drawn plan does not', async () => {
    await render(withFlag(<Editor on scene={uploaded()} />));
    expect(host.querySelector('[data-testid="upload-to-project"]')).not.toBeNull();
    act(() => root?.unmount());
    await render(withFlag(<Editor on scene={createBlankPlan('Drawn')} />));
    expect(host.querySelector('[data-testid="upload-to-project"]')).toBeNull();
  });

  it('an unmoved browser design does not open the move dialog over the upload panel', async () => {
    device.designs = [
      {
        meta: {
          id: '44444444-4444-4444-8444-444444444444',
          name: 'Builder plan',
          updated_at: '2026-12-18T10:00:00.000Z',
          rooms: 0,
        },
        moved: false,
      },
    ];
    await render(withFlag(<Editor on scene={uploaded()} />));
    await flush();
    expect(host.querySelector('[data-testid="upload-to-project"]')).not.toBeNull();
    expect(host.querySelector('dialog[open]')).toBeNull();
  });

  it('switch off: no panel (the account behaves as before)', async () => {
    await render(withFlag(<Editor on={false} scene={uploaded()} />));
    expect(host.querySelector('[data-testid="upload-to-project"]')).toBeNull();
  });

  it('after saving, the plan links back with Project: <name>', async () => {
    window.sessionStorage.setItem(UPLOAD_PROJECT_KEY, P_NEW);
    await render(withFlag(<Editor on scene={uploaded()} />));
    act(() => {
      button(UPLOAD_PROJECT_COPY.save)!.click();
    });
    await flush();
    expect(host.querySelector('[data-testid="upload-to-project"]')).toBeNull();
    const link = host.querySelector('[data-testid="plan-project-link"]') as HTMLAnchorElement;
    expect(link.textContent).toBe(UPLOAD_PROJECT_COPY.projectChip('Flat 4B, Gurugram'));
    expect(link.getAttribute('href')).toBe(`/projects/${P_NEW}`);
  });
});
