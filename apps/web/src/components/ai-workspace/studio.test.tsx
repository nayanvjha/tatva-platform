// @vitest-environment jsdom
import type { AppFeatures, RedesignVersion } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pollStep } from '@/lib/use-job-status';
import {
  initialMask,
  keyAction,
  maskCoverage,
  maskReducer,
  rasterise,
  type MaskAction,
} from './mask-tool';
import { nextPollDelay, POLL_MAX_FAILURES, POLL_STALL_MS } from './workspace-model';

/** G-12: the Studio mask tool, the shared job-status rules and the tools' flag gating. */
vi.mock('@/lib/web-events', () => ({ webEvent: vi.fn() }));
const startEdit = vi.fn<(...a: unknown[]) => Promise<unknown>>();
vi.mock('./studio-client', () => ({
  uploadMask: vi.fn(),
  startEdit: (...a: unknown[]) => startEdit(...a),
  readEdit: vi.fn(),
  readImageRun: vi.fn(),
  startVariations: vi.fn(),
  startOutpaint: vi.fn(),
  startEnhance: vi.fn(),
  startUpscale: vi.fn(),
}));
const { StudioTools, toolOn } = await import('./StudioTools');

const run = (actions: MaskAction[]) => actions.reduce(maskReducer, initialMask());

describe('mask tool state', () => {
  it('draws a brush stroke, undoes and redoes it; an eraser stroke clears', () => {
    const s = run([
      { type: 'down', at: { x: 0.1, y: 0.1 } },
      { type: 'move', at: { x: 0.5, y: 0.1 } },
      { type: 'up' },
    ]);
    expect(s.strokes).toHaveLength(1);
    const undone = maskReducer(s, { type: 'undo' });
    expect(undone.strokes).toHaveLength(0);
    expect(maskReducer(undone, { type: 'redo' }).strokes).toHaveLength(1);
    const raster = rasterise(s.strokes, 100, 100);
    expect(raster[10 * 100 + 30]).toBe(255);
    expect(raster[90 * 100 + 90]).toBe(0);
    const erased = run([
      { type: 'down', at: { x: 0.1, y: 0.1 } },
      { type: 'move', at: { x: 0.5, y: 0.1 } },
      { type: 'up' },
      { type: 'tool', tool: 'eraser' },
      { type: 'down', at: { x: 0.3, y: 0.1 } },
      { type: 'up' },
    ]);
    expect(rasterise(erased.strokes, 100, 100)[10 * 100 + 30]).toBe(0);
  });

  it('box and lasso fill; a zero-size box or a two-point lasso is not kept; Escape clears in two steps', () => {
    const box = run([
      { type: 'tool', tool: 'box' },
      { type: 'down', at: { x: 0.2, y: 0.2 } },
      { type: 'move', at: { x: 0.6, y: 0.6 } },
      { type: 'up' },
    ]);
    expect(maskCoverage(rasterise(box.strokes, 50, 50))).toBe('ok');
    expect(
      run([{ type: 'tool', tool: 'box' }, { type: 'down', at: { x: 0.2, y: 0.2 } }, { type: 'up' }])
        .strokes,
    ).toHaveLength(0);
    const lasso = run([
      { type: 'tool', tool: 'lasso' },
      { type: 'down', at: { x: 0.1, y: 0.1 } },
      { type: 'move', at: { x: 0.9, y: 0.1 } },
      { type: 'move', at: { x: 0.5, y: 0.9 } },
      { type: 'up' },
    ]);
    expect(rasterise(lasso.strokes, 50, 50)[10 * 50 + 25]).toBe(255);
    const drawing = maskReducer(box, { type: 'down', at: { x: 0.1, y: 0.1 } });
    const once = maskReducer(drawing, { type: 'escape' });
    expect(once.drawing).toBeNull();
    expect(once.strokes).toHaveLength(1);
    expect(maskReducer(once, { type: 'escape' }).strokes).toHaveLength(0);
  });

  it('maps the keyboard: B, E, L, M, [ and ], Ctrl or Cmd Z (Shift redoes), Escape', () => {
    expect(keyAction({ key: 'b' })).toEqual({ type: 'tool', tool: 'brush' });
    expect(keyAction({ key: 'E' })).toEqual({ type: 'tool', tool: 'eraser' });
    expect(keyAction({ key: 'l' })).toEqual({ type: 'tool', tool: 'lasso' });
    expect(keyAction({ key: 'm' })).toEqual({ type: 'tool', tool: 'box' });
    expect(keyAction({ key: ']' })).toMatchObject({ type: 'size' });
    expect(keyAction({ key: 'z', ctrlKey: true })).toEqual({ type: 'undo' });
    expect(keyAction({ key: 'z', metaKey: true, shiftKey: true })).toEqual({ type: 'redo' });
    expect(keyAction({ key: 'Escape' })).toEqual({ type: 'escape' });
    expect(keyAction({ key: 'b', ctrlKey: true })).toBeNull();
    const big = run(Array.from({ length: 40 }, () => ({ type: 'size', delta: 0.01 })));
    expect(big.size).toBe(0.2);
  });

  it('refuses empty and full masks before any upload', () => {
    expect(maskCoverage(new Uint8Array(4))).toBe('empty');
    expect(maskCoverage(new Uint8Array(4).fill(255))).toBe('full');
  });
});

describe('job status (TD-11): the workspace poller rules', () => {
  const o = {
    terminal: (d: { s: string }) => d.s === 'done',
    signature: (d: { s: string }) => d.s,
  };
  const fresh: { delay: number | null; failures: number; signature: string | null; since: number } =
    { delay: null, failures: 0, signature: null, since: 0 };

  it('starts at 2 s and doubles to the ceiling; terminal stops', () => {
    const a = pollStep(fresh, { s: 'running' }, o, 0);
    expect(a.delay).toBe(nextPollDelay(null));
    const b = pollStep(
      { ...fresh, delay: a.delay, signature: a.signature, since: a.since },
      { s: 'running' },
      o,
      1000,
    );
    expect(b.delay).toBe(nextPollDelay(a.delay));
    expect(pollStep(fresh, { s: 'done' }, o, 0).next).toEqual({
      kind: 'done',
      data: { s: 'done' },
    });
  });

  it('stops after the failure limit and stalls when nothing changes for 10 minutes', () => {
    let st = { ...fresh };
    let kind = '';
    for (let i = 0; i < POLL_MAX_FAILURES; i++) {
      const last = pollStep(st, null, o, 0);
      st = {
        delay: last.delay,
        failures: last.failures,
        signature: last.signature,
        since: last.since,
      };
      kind = last.next.kind;
    }
    expect(kind).toBe('failed');
    const stalled = pollStep(
      { ...fresh, signature: 'running', since: 0 },
      { s: 'running' },
      o,
      POLL_STALL_MS,
    );
    expect(stalled.next.kind).toBe('stalled');
  });
});

const features = (on: string[]): AppFeatures => ({
  flags: Object.fromEntries(on.map((id) => [id, { state: 'on', missing: [] }])),
});
const version = (o: Partial<RedesignVersion> = {}): RedesignVersion => ({
  id: '00000000-0000-4000-8000-0000000000a1',
  project_id: '00000000-0000-4000-8000-0000000000b1',
  number: 2,
  kind: 'ai_redesign',
  file_id: '00000000-0000-4000-8000-0000000000f1',
  original_file_id: '00000000-0000-4000-8000-0000000000f0',
  made_with_ai: true,
  run_id: null,
  source_version_id: null,
  note: null,
  is_current: true,
  created_at: '2026-11-25T06:00:00.000Z',
  ...o,
});

describe('Studio tools', () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  const render = (on: string[], v = version()) =>
    act(() => {
      root.render(
        <StudioTools
          features={features(on)}
          projectId={v.project_id}
          version={v}
          image={{ src: '/x.png', alt: 'Bedroom' }}
          onChanged={() => undefined}
        />,
      );
    });

  it('shows nothing without the Studio flag, and only the tools whose flags are on', () => {
    render(['image_edit', 'image_upscale']);
    expect(host.innerHTML).toBe('');
    render(['studio_workspace_v2', 'image_upscale']);
    expect(
      [...host.querySelectorAll('[data-tool]')].map((b) => b.getAttribute('data-tool')),
    ).toEqual(['upscale']);
    expect(host.textContent).not.toContain('Change one part');
    render([
      'studio_workspace_v2',
      'image_edit',
      'image_generate',
      'image_outpaint',
      'image_enhance',
      'image_upscale',
    ]);
    expect(
      [...host.querySelectorAll('[data-tool]')].map((b) => b.getAttribute('data-tool')),
    ).toEqual(['variations', 'extend', 'enhance', 'upscale']);
    expect(host.textContent).toContain('Change one part');
    expect(host.textContent).not.toMatch(/Send to Canvas|Animate/);
    expect(toolOn(features(['studio_workspace_v2']), 'image_edit')).toBe(false);
  });

  it('variations are not offered on the original photo; the mask layer opens with its tools', () => {
    render(
      ['studio_workspace_v2', 'image_edit', 'image_generate'],
      version({ kind: 'original', made_with_ai: false }),
    );
    expect(host.querySelector('[data-tool="variations"]')).toBeNull();
    act(() => (host.querySelector('[aria-pressed]') as HTMLButtonElement).click());
    expect(host.querySelector('[data-testid="mask-layer"]')).not.toBeNull();
    expect(host.textContent).toContain('Brush');
    expect(host.textContent).toContain('Lasso');
  });
});
