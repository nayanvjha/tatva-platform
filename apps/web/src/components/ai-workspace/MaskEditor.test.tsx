// @vitest-environment jsdom
import {
  MaskSelection as MaskSelectionSchema,
  encodeHitGrid,
  validateSelection,
  type MaskSelection,
  type WorkspaceSegments,
} from '@tatva/contracts';
import { act, createElement, useEffect, useReducer } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '@/components/plan-studio/a11y/axe-check';
import { MaskEditor } from './MaskEditor';
import {
  DEFAULT_WIDTH,
  HISTORY_MAX,
  boxFrom,
  decimate,
  editFailureLines,
  editRefusalOf,
  emptyHistory,
  finishStroke,
  historyReducer,
  opsToSelection,
  toNormal,
  type MaskHistory,
  type MaskOp,
} from './mask-model';
import { WS } from './workspace-copy';

/**
 * ARD 09 (prompt 09 I.6): the web mask editor. Every picture, segment run and hit grid here is a
 * TEST FIXTURE; nothing is drawn by an AI or sent anywhere. The layer is 400 x 300 on screen over
 * a 1200 x 900 picture, so a screen point (x, y) is the normalised point (x / 400, y / 300).
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const RUN = ID(90);
const BASE = ID(91);

/** A 96 x 72 hit grid that is on inside the normalised box. */
function grid(x0: number, y0: number, x1: number, y1: number) {
  const cols = 96;
  const rows = 72;
  const bits: number[] = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x = (c + 0.5) / cols;
      const y = (r + 0.5) / rows;
      bits.push(x >= x0 && x <= x1 && y >= y0 && y <= y1 ? 1 : 0);
    }
  return encodeHitGrid(bits, cols, rows);
}

const readySegments: WorkspaceSegments = {
  state: 'ready',
  run_id: RUN,
  version_id: BASE,
  items: [
    {
      label: 'sofa',
      file_id: ID(92),
      score: 0.9,
      bounds: { x0: 0.1, y0: 0.5, x1: 0.5, y1: 0.9 },
      hit_grid: grid(0.1, 0.5, 0.5, 0.9),
    },
    {
      label: 'window',
      file_id: ID(93),
      score: 0.8,
      bounds: { x0: 0.6, y0: 0.1, x1: 0.9, y1: 0.4 },
      hit_grid: grid(0.6, 0.1, 0.9, 0.4),
    },
  ],
};

let host: HTMLDivElement;
let root: Root;
const seen: { history: MaskHistory } = { history: emptyHistory() };
const onWhole = vi.fn();
const onFind = vi.fn();

function Harness({
  segments = null,
  featherPx = 8,
}: {
  segments?: WorkspaceSegments | null;
  featherPx?: number;
}) {
  const [history, dispatch] = useReducer(historyReducer, undefined, emptyHistory);
  useEffect(() => {
    seen.history = history;
  });
  return createElement(
    'div',
    null,
    createElement('input', { 'aria-label': 'TEST FIXTURE field', 'data-field': '' }),
    createElement(MaskEditor, {
      src: '/api/v1/files/test-fixture',
      alt: 'TEST FIXTURE room',
      natural: { w: 1200, h: 900 },
      history,
      dispatch,
      segments,
      baseVersionId: BASE,
      onFindObjects: onFind,
      onWhole,
      featherPx,
    }),
  );
}

function mount(props: { segments?: WorkspaceSegments | null; featherPx?: number } = {}) {
  act(() => root.render(createElement(Harness, props)));
  const svg = layer();
  svg.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300, x: 0, y: 0 }) as DOMRect;
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  seen.history = emptyHistory();
  onWhole.mockReset();
  onFind.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const layer = () => host.querySelector<SVGSVGElement>('svg[data-tool]')!;
const pointer = (type: string, x: number, y: number) =>
  act(() => {
    layer().dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }),
    );
  });
const drag = (points: [number, number][]) => {
  const [first, ...rest] = points;
  pointer('pointerdown', first![0], first![1]);
  for (const p of rest) pointer('pointermove', p[0], p[1]);
  const last = points[points.length - 1]!;
  pointer('pointerup', last[0], last[1]);
};
const key = (k: string, mods: Partial<KeyboardEventInit> = {}, target: EventTarget = window) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...mods }));
  });
const button = (label: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === label,
  )!;
const click = (el: Element) =>
  act(() => {
    (el as HTMLElement).click();
  });
const selection = (): MaskSelection | null => opsToSelection(seen.history.present, RUN);
const tool = () => layer().getAttribute('data-tool');

describe('mask model', () => {
  it('maps a screen point through the fitted picture, clamped to its edge', () => {
    // A 4:3 picture in a 600 x 300 box is 400 wide, centred: 100 px bars at each side.
    const rect = { left: 0, top: 0, width: 600, height: 300 };
    expect(toNormal(100, 0, rect, { w: 1200, h: 900 })).toEqual([0, 0]);
    expect(toNormal(300, 150, rect, { w: 1200, h: 900 })).toEqual([0.5, 0.5]);
    expect(toNormal(50, 400, rect, { w: 1200, h: 900 })).toEqual([0, 1]);
    expect(toNormal(10, 10, { left: 0, top: 0, width: 0, height: 0 }, { w: 1, h: 1 })).toBeNull();
  });

  it('keeps strokes within 2 to 2000 points and boxes inside the picture', () => {
    expect(finishStroke([[0.2, 0.2]])).toEqual([
      [0.2, 0.2],
      [0.2, 0.2],
    ]);
    const many = Array.from({ length: 5001 }, (_, i) => [i / 5001, 0.5] as [number, number]);
    const kept = decimate(many, 2000);
    expect(kept.length).toBeLessThanOrEqual(2000);
    expect(kept[0]).toEqual(many[0]);
    expect(kept[kept.length - 1]).toEqual(many[many.length - 1]);
    expect(boxFrom([0.5, 0.5], [0.5, 0.5])).toBeNull();
    expect(boxFrom([0.8, 0.9], [0.2, 0.1])).toEqual({
      kind: 'box',
      x: 0.2,
      y: 0.1,
      w: 0.6,
      h: 0.8,
    });
  });

  it('history keeps the last 50 changes and a new change drops redo', () => {
    let h = emptyHistory();
    for (let i = 0; i < 60; i++)
      h = historyReducer(h, { type: 'set', ops: [{ kind: 'segment', label: `l${i}` }] });
    expect(h.past).toHaveLength(HISTORY_MAX);
    h = historyReducer(h, { type: 'undo' });
    expect(h.future).toHaveLength(1);
    h = historyReducer(h, { type: 'set', ops: [] });
    expect(h.future).toHaveLength(0);
    expect(historyReducer(h, { type: 'reset' })).toEqual(emptyHistory());
  });

  it('neighbouring strokes share one brush part; more parts make a composite in order', () => {
    const ops: MaskOp[] = [
      {
        kind: 'stroke',
        mode: 'paint',
        width: 0.04,
        points: [
          [0.1, 0.1],
          [0.2, 0.2],
        ],
      },
      {
        kind: 'stroke',
        mode: 'erase',
        width: 0.02,
        points: [
          [0.1, 0.1],
          [0.15, 0.15],
        ],
      },
      { kind: 'box', x: 0.5, y: 0.5, w: 0.2, h: 0.2 },
      { kind: 'segment', label: 'sofa' },
    ];
    const sel = opsToSelection(ops, RUN)!;
    expect(sel.kind).toBe('composite');
    expect(MaskSelectionSchema.safeParse(sel).success).toBe(true);
    if (sel.kind !== 'composite') throw new Error('composite');
    expect(sel.parts.map((p) => p.kind)).toEqual(['brush', 'box', 'segment']);
    // Without a segment run the segment part is left out.
    expect(opsToSelection([ops[3]!], null)).toBeNull();
  });

  it('maps every refusal and failure to its words', () => {
    const r = (status: number, code: string, details: Record<string, unknown> = {}) =>
      editRefusalOf({ status, code, details }).text;
    expect(r(503, 'AI_DISABLED', { reason: 'no_adapter' })).toBe(WS['ws.edit.not_set_up']);
    expect(r(409, 'AI_RUN_IN_PROGRESS')).toBe(WS['ws.edit.busy']);
    expect(r(429, 'AI_LIMIT_REACHED', { reset_at: '2026-11-30T00:00:00.000Z' })).toBe(
      'You have used all your changes for now. More from 30 Nov.',
    );
    const v = (rule: string) => r(400, 'VALIDATION_FAILED', { issues: [{ path: '$', rule }] });
    expect(v('selection_required')).toBe(WS['ws.edit.select_first']);
    expect(v('mask_empty')).toBe(WS['ws.edit.select_first']);
    expect(v('mask_size_mismatch')).toBe(WS['ws.edit.mask_invalid']);
    expect(v('mask_too_large_for_local')).toBe(WS['ws.edit.mask_too_large']);
    expect(editRefusalOf({ status: 403, code: 'AI_CONSENT_REQUIRED', details: {} }).kind).toBe(
      'consent',
    );
    expect(editFailureLines({ failure_code: 'POLICY_BLOCKED', use_returned: true })).toEqual([
      WS['ws.edit.blocked'],
    ]);
    expect(editFailureLines({ failure_code: 'TIMED_OUT', use_returned: true })).toEqual([
      WS['ws.edit.try_again'],
      WS['ws.edit.nothing_used'],
    ]);
    expect(editFailureLines({ failure_code: 'PROVIDER_UNAVAILABLE', use_returned: false })).toEqual(
      [WS['ws.edit.try_again']],
    );
  });
});

describe('MaskEditor', () => {
  it('brush: a drag becomes one paint stroke in normalised picture coordinates', () => {
    mount();
    expect(tool()).toBe('brush');
    drag([
      [40, 30],
      [80, 60],
      [120, 90],
    ]);
    expect(selection()).toEqual({
      kind: 'brush',
      strokes: [
        {
          mode: 'paint',
          width: DEFAULT_WIDTH,
          points: [
            [0.1, 0.1],
            [0.2, 0.2],
            [0.3, 0.3],
          ],
        },
      ],
    });
    expect(validateSelection(selection()!, { aspect: 4 / 3 })).toEqual([]);
    // The preview is drawn from the same geometry: one polyline in the mask.
    expect(host.querySelectorAll('mask polyline')).toHaveLength(1);
  });

  it('eraser, box and lasso by shortcut make a composite in the order drawn', () => {
    mount();
    drag([
      [40, 30],
      [200, 150],
    ]);
    key('e');
    expect(tool()).toBe('eraser');
    drag([
      [40, 30],
      [80, 60],
    ]);
    key('x');
    expect(tool()).toBe('box');
    drag([
      [200, 150],
      [300, 240],
    ]);
    key('l');
    expect(tool()).toBe('lasso');
    drag([
      [40, 150],
      [120, 150],
      [120, 270],
      [40, 270],
    ]);
    const sel = selection()!;
    expect(MaskSelectionSchema.safeParse(sel).success).toBe(true);
    expect(sel).toEqual({
      kind: 'composite',
      parts: [
        {
          kind: 'brush',
          strokes: [
            {
              mode: 'paint',
              width: DEFAULT_WIDTH,
              points: [
                [0.1, 0.1],
                [0.5, 0.5],
              ],
            },
            {
              mode: 'erase',
              width: DEFAULT_WIDTH,
              points: [
                [0.1, 0.1],
                [0.2, 0.2],
              ],
            },
          ],
        },
        { kind: 'box', x: 0.5, y: 0.5, w: 0.25, h: 0.3, mode: 'paint' },
        {
          kind: 'lasso',
          points: [
            [0.1, 0.5],
            [0.3, 0.5],
            [0.3, 0.9],
            [0.1, 0.9],
          ],
          mode: 'paint',
        },
      ],
    });
    key('b');
    expect(tool()).toBe('brush');
  });

  it('undo and redo by button and by Ctrl or Cmd Z, Shift for redo; Clear empties', () => {
    mount();
    drag([
      [40, 30],
      [80, 60],
    ]);
    key('x');
    drag([
      [200, 150],
      [300, 240],
    ]);
    expect(seen.history.present).toHaveLength(2);
    click(button(WS['ws.edit.undo']));
    expect(seen.history.present).toHaveLength(1);
    click(button(WS['ws.edit.redo']));
    expect(seen.history.present).toHaveLength(2);
    key('z', { ctrlKey: true });
    expect(seen.history.present).toHaveLength(1);
    key('z', { metaKey: true });
    expect(seen.history.present).toHaveLength(0);
    expect(button(WS['ws.edit.undo']).disabled).toBe(true);
    key('z', { ctrlKey: true, shiftKey: true });
    key('Z', { metaKey: true, shiftKey: true });
    expect(seen.history.present).toHaveLength(2);
    expect(button(WS['ws.edit.redo']).disabled).toBe(true);
    click(button(WS['ws.edit.clear']));
    expect(seen.history.present).toHaveLength(0);
    click(button(WS['ws.edit.undo']));
    expect(seen.history.present).toHaveLength(2);
  });

  it('Escape cancels the stroke being drawn and keeps the earlier marks', () => {
    mount();
    drag([
      [40, 30],
      [80, 60],
    ]);
    pointer('pointerdown', 200, 150);
    pointer('pointermove', 260, 200);
    key('Escape');
    pointer('pointerup', 300, 240);
    expect(seen.history.present).toHaveLength(1);
  });

  it('shortcuts do nothing while typing in a field', () => {
    mount();
    const field = host.querySelector<HTMLInputElement>('[data-field]')!;
    key('e', {}, field);
    expect(tool()).toBe('brush');
  });

  it('tools are labelled buttons; the size slider sets the brush width', () => {
    mount();
    const toolbar = host.querySelector('[role="toolbar"]')!;
    expect(toolbar.getAttribute('aria-label')).toBe(WS['ws.edit.title']);
    for (const label of [
      'ws.edit.brush',
      'ws.edit.eraser',
      'ws.edit.box',
      'ws.edit.lasso',
    ] as const)
      expect(button(WS[label])).toBeTruthy();
    // No tap tool without ready objects.
    expect(button(WS['ws.edit.tap'])).toBeUndefined();
    click(button(WS['ws.edit.box']));
    expect(tool()).toBe('box');
    expect(host.querySelector('input[type="range"]')).toBeNull();
    click(button(WS['ws.edit.brush']));
    const slider = host.querySelector<HTMLInputElement>('input[type="range"]')!;
    act(() => {
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(slider, '120');
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(slider.getAttribute('aria-valuetext')).toBe(WS['ws.edit.size_large']);
    drag([
      [40, 30],
      [80, 60],
    ]);
    const sel = selection();
    expect(sel?.kind === 'brush' && sel.strokes[0]!.width).toBe(0.12);
  });

  it('the soft edge preview blurs the mask by the stored feather', () => {
    mount({ featherPx: 12 });
    drag([
      [40, 30],
      [80, 60],
    ]);
    const tint = () => host.querySelector('rect[mask]')!;
    expect(tint().hasAttribute('data-feather')).toBe(false);
    click(button(WS['ws.edit.feather']));
    expect(tint().hasAttribute('data-feather')).toBe(true);
    expect(host.querySelector('mask g')!.getAttribute('filter')).toMatch(/^url\(#/);
    expect(host.querySelector('feGaussianBlur')!.getAttribute('stdDeviation')).toBe('6');
    expect(host.textContent).toContain(WS['ws.edit.feather_help']);
  });

  it('"Select whole picture" asks for Lighting', () => {
    mount();
    click(button(WS['ws.edit.select_whole']));
    expect(onWhole).toHaveBeenCalledTimes(1);
  });

  it('tap to select: label toggles and a tap on the picture select objects as segment parts', () => {
    mount({ segments: readySegments });
    expect(host.textContent).toContain(WS['ws.edit.objects']);
    const sofa = host.querySelector<HTMLButtonElement>('[data-label="sofa"]')!;
    expect(sofa.getAttribute('aria-pressed')).toBe('false');
    click(sofa);
    expect(sofa.getAttribute('aria-pressed')).toBe('true');
    expect(selection()).toEqual({ kind: 'segment', segment_run_id: RUN, label: 'sofa' });
    click(button(WS['ws.edit.tap']));
    expect(tool()).toBe('tap');
    // A tap on the window (0.75, 0.25 of the picture).
    pointer('pointerdown', 300, 75);
    pointer('pointerup', 300, 75);
    expect(selection()).toEqual({
      kind: 'composite',
      parts: [
        { kind: 'segment', segment_run_id: RUN, label: 'sofa' },
        { kind: 'segment', segment_run_id: RUN, label: 'window' },
      ],
    });
    // Tapping the sofa again deselects it; undo brings it back.
    pointer('pointerdown', 100, 210);
    pointer('pointerup', 100, 210);
    expect(selection()).toEqual({ kind: 'segment', segment_run_id: RUN, label: 'window' });
    click(button(WS['ws.edit.undo']));
    expect(sofa.getAttribute('aria-pressed')).toBe('true');
  });

  it('tap to select states: off, not set up, none, loading, failed, another version', () => {
    mount({ segments: { state: 'off', run_id: null, version_id: null, items: [] } });
    expect(host.querySelector('[data-segments]')).toBeNull();
    mount({ segments: { state: 'not_set_up', run_id: null, version_id: null, items: [] } });
    expect(host.textContent).toContain(WS['ws.edit.segments_unavailable']);
    // Drawing still works with no segmentation (D-ARD-16).
    drag([
      [40, 30],
      [80, 60],
    ]);
    expect(seen.history.present).toHaveLength(1);
    mount({ segments: { state: 'none', run_id: null, version_id: null, items: [] } });
    click(button(WS['ws.edit.segments_find']));
    expect(onFind).toHaveBeenCalledTimes(1);
    mount({ segments: { state: 'loading', run_id: RUN, version_id: BASE, items: [] } });
    expect(host.querySelector('[data-segments="loading"]')!.textContent).toBe(
      WS['ws.edit.segments_loading'],
    );
    mount({ segments: { state: 'failed', run_id: RUN, version_id: BASE, items: [] } });
    expect(host.textContent).toContain(WS['ws.edit.segments_failed']);
    mount({ segments: { ...readySegments, version_id: ID(99) } });
    expect(host.querySelector('[data-segments="none"]')).not.toBeNull();
    expect(button(WS['ws.edit.tap'])).toBeUndefined();
  });

  it('has no serious or critical axe findings, with and without objects', async () => {
    mount({ segments: readySegments });
    drag([
      [40, 30],
      [80, 60],
    ]);
    click(button(WS['ws.edit.feather']));
    expect(await seriousViolations(host)).toEqual([]);
  });
});
