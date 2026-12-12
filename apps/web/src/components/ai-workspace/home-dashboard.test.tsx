// @vitest-environment jsdom
import type { PlanSummary, WorkspaceProjectSummary } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '@/components/plan-studio/a11y/axe-check';
import { ToastProvider } from '@/components/ui/Toast';
import { DASHBOARD_COPY, HomeDashboard, plan3dHref, planHref } from './HomeDashboard';
import { WorkspaceHome } from './WorkspaceHome';

/**
 * AHS-P05.10: the Tatva AI dashboard rows. Every plan and project here is a TEST FIXTURE shaped
 * like the API's answer.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const plan = (n: number, patch: Partial<PlanSummary> = {}): PlanSummary => ({
  id: ID(n),
  title: `Test plan ${n}`,
  current_version: n + 2,
  status: 'user_edited',
  errors: 0,
  warnings: 0,
  updated_at: `2026-12-0${n}T10:00:00.000Z`,
  project_id: null,
  ...patch,
});
const picture = (
  n: number,
  patch: Partial<WorkspaceProjectSummary> = {},
): WorkspaceProjectSummary => ({
  id: ID(100 + n),
  title: `Test room ${n}`,
  room_type: 'living',
  thumbnail_file_id: null,
  current_version_id: null,
  updated_at: '2026-12-05T10:00:00.000Z',
  last_opened_at: null,
  active_run: false,
  ...patch,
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
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const flush = async (n = 10) => {
  for (let i = 0; i < n; i += 1) await act(() => Promise.resolve());
};
const text = () => host.textContent ?? '';

function stub(plans: PlanSummary[] | 'fail', pictures: WorkspaceProjectSummary[] = []) {
  const f = vi.fn((url: string) => {
    if (url.startsWith('/api/v1/plans'))
      return plans === 'fail'
        ? json(500, { error: { code: 'INTERNAL', message: 'x', details: {}, request_id: 'r' } })
        : json(200, { items: plans });
    return json(200, { items: pictures, next: null });
  });
  vi.stubGlobal('fetch', f);
  return f;
}

describe('HomeDashboard', () => {
  it('one row per job with last version and stage; "Open in 3D" opens the 3D editor', async () => {
    stub([plan(1), plan(2, { errors: 2 }), plan(3, { warnings: 1 })]);
    act(() => root.render(<HomeDashboard pictures={[picture(1, { active_run: true })]} />));
    await flush();
    const rows = [...host.querySelectorAll('[data-job]')];
    expect(rows.map((r) => r.getAttribute('data-job'))).toEqual([
      'plan',
      'plan',
      'plan',
      'pictures',
    ]);
    // Newest first, with version and stage words.
    expect(rows[0]!.textContent).toContain('Test plan 3');
    expect(rows[0]!.textContent).toContain('Version 5, User edited');
    const open = host.querySelector('[data-testid="dashboard-open-3d"]');
    expect(open?.getAttribute('href')).toBe(plan3dHref(ID(3)));
    expect(plan3dHref(ID(3))).toBe(`/studio/plan?plan=${ID(3)}&view=3d`);
    expect(text()).toContain(DASHBOARD_COPY.making);
    const waiting = host.querySelector('[data-testid="dashboard-waiting"]')!;
    expect(waiting.textContent).toContain(DASHBOARD_COPY.waitingErrors(2, 'Test plan 2'));
    expect(waiting.textContent).toContain(DASHBOARD_COPY.waitingWarnings(1, 'Test plan 3'));
    expect(waiting.querySelector('a')?.getAttribute('href')).toBe(planHref(ID(3)));
    expect(text().replaceAll('Tatva AI', '')).not.toMatch(/\bAI\b/);
    expect(await seriousViolations(host)).toEqual([]);
  });

  it('empty: "Start with your plan or a room photo"; nothing waiting', async () => {
    stub([]);
    act(() => root.render(<HomeDashboard pictures={[]} />));
    await flush();
    expect(text()).toContain(DASHBOARD_COPY.emptyTitle);
    expect(text()).toContain(DASHBOARD_COPY.waitingNone);
    expect(host.querySelector('[data-job]')).toBeNull();
  });

  it('a failed load says so and tries again', async () => {
    const f = stub('fail');
    act(() => root.render(<HomeDashboard pictures={[]} />));
    await flush();
    expect(text()).toContain(DASHBOARD_COPY.loadError);
    stub([plan(1)]);
    const retry = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Try again');
    act(() => retry!.click());
    await flush();
    expect(host.querySelectorAll('[data-job="plan"]')).toHaveLength(1);
    expect(f).toHaveBeenCalled();
  });

  it('shows at most five plans', async () => {
    stub([1, 2, 3, 4, 5, 6, 7].map((n) => plan(n)));
    act(() => root.render(<HomeDashboard pictures={null} />));
    await flush();
    expect(host.querySelectorAll('[data-job="plan"]')).toHaveLength(5);
  });
});

describe('WorkspaceHome dashboard switch', () => {
  it('shows the rows only when the page found editor_3d on', async () => {
    const f = stub([plan(1)], [picture(1)]);
    act(() =>
      root.render(
        <ToastProvider>
          <WorkspaceHome />
        </ToastProvider>,
      ),
    );
    await flush();
    expect(host.querySelector('[data-testid="home-dashboard"]')).toBeNull();
    expect(f.mock.calls.some(([u]) => String(u).startsWith('/api/v1/plans'))).toBe(false);
    act(() =>
      root.render(
        <ToastProvider>
          <WorkspaceHome dashboard />
        </ToastProvider>,
      ),
    );
    await flush();
    expect(host.querySelector('[data-testid="home-dashboard"]')).toBeTruthy();
    expect(host.querySelectorAll('[data-job="pictures"]')).toHaveLength(1);
  });
});
