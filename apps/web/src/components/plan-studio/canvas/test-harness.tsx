import type { PlanScene } from '@tatva/contracts';
import { act, Profiler, type ProfilerOnRenderCallback } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Editor } from '../Editor';

/**
 * Drives the real plan editor in jsdom (DS-027): the behaviour script and the render-cost
 * measurement share it, so "before" and "after" run the same steps. jsdom has no SVG layout, so
 * the canvas is given a fixed 1,000 by 750 pixel size and a screen matrix worked out from its
 * viewBox the way a browser does (`xMidYMid meet`). Animation frames are queued and flushed after
 * every event, so frame-batched code and unbatched code see the same sequence.
 */

export const CANVAS_W = 1_000;
export const CANVAS_H = 750;

class Matrix {
  constructor(
    public a: number,
    public b: number,
    public c: number,
    public d: number,
    public e: number,
    public f: number,
  ) {}
  inverse() {
    const det = this.a * this.d - this.b * this.c;
    return new Matrix(
      this.d / det,
      -this.b / det,
      -this.c / det,
      this.a / det,
      (this.c * this.f - this.d * this.e) / det,
      (this.b * this.e - this.a * this.f) / det,
    );
  }
}

function screenMatrix(svg: Element): Matrix {
  const [vx, vy, vw, vh] = (svg.getAttribute('viewBox') ?? '0 0 1 1').split(' ').map(Number);
  const s = Math.min(CANVAS_W / vw!, CANVAS_H / vh!);
  return new Matrix(
    s,
    0,
    0,
    s,
    (CANVAS_W - vw! * s) / 2 - vx! * s,
    (CANVAS_H - vh! * s) / 2 - vy! * s,
  );
}

let frames: FrameRequestCallback[] = [];

export function installDom() {
  const g = globalThis as unknown as Record<string, unknown>;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  const proto = window.SVGSVGElement.prototype as unknown as Record<string, unknown>;
  proto.createSVGPoint = () => ({
    x: 0,
    y: 0,
    matrixTransform(this: { x: number; y: number }, m: Matrix) {
      return { x: m.a * this.x + m.c * this.y + m.e, y: m.b * this.x + m.d * this.y + m.f };
    },
  });
  proto.getScreenCTM = function (this: Element) {
    return screenMatrix(this);
  };
  for (const [k, v] of [
    ['clientWidth', CANVAS_W],
    ['clientHeight', CANVAS_H],
  ] as const)
    Object.defineProperty(window.SVGSVGElement.prototype, k, { configurable: true, get: () => v });
  g.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  window.requestAnimationFrame = (cb) => {
    frames.push(cb);
    return frames.length;
  };
  window.cancelAnimationFrame = () => {};
  frames = [];
}

export function flushFrames() {
  let guard = 0;
  while (frames.length && guard++ < 10) {
    const run = frames;
    frames = [];
    for (const cb of run) cb(performance.now());
  }
}

export interface EditorDriver {
  root: Root;
  host: HTMLElement;
  svg(): SVGSVGElement;
  toClient(x: number, y: number): { x: number; y: number };
  key(
    key: string,
    mods?: { ctrlKey?: boolean; shiftKey?: boolean; repeat?: boolean; type?: 'keydown' | 'keyup' },
  ): void;
  /** A pointer event at plan millimetres, on `target` (default: the canvas). */
  pointer(
    type: 'pointerdown' | 'pointermove' | 'pointerup',
    x: number,
    y: number,
    target?: Element | null,
    opts?: {
      altKey?: boolean;
      shiftKey?: boolean;
      ctrlKey?: boolean;
      metaKey?: boolean;
      detail?: number;
      button?: number;
    },
  ): void;
  click(x: number, y: number, target?: Element | null): void;
  drag(from: [number, number], to: [number, number], target: Element | null, steps?: number): void;
  wheel(x: number, y: number, deltaY: number): void;
  find(selector: string): Element;
  savedPlan(id: string): Promise<PlanScene>;
  unmount(): void;
}

export function mountEditor(
  planId: string,
  initial: PlanScene,
  onRender?: ProfilerOnRenderCallback,
  /** BF-062: open the editor in the simple workspace (Simple mode, as `PlanStudioApp` would). */
  opts: { simple?: boolean } = {},
): EditorDriver {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    const editor = (
      <Editor
        planId={planId}
        initial={initial}
        underlayUrl={null}
        onExit={() => {}}
        {...(opts.simple
          ? { simpleAvailable: true, mode: 'simple' as const, onModeChange: () => {} }
          : {})}
      />
    );
    root.render(
      onRender ? (
        <Profiler id="editor" onRender={onRender}>
          {editor}
        </Profiler>
      ) : (
        editor
      ),
    );
  });
  flushFrames();
  const svg = () => host.querySelector('svg[role="application"]') as SVGSVGElement;
  const toClient = (x: number, y: number) => {
    const m = screenMatrix(svg());
    return { x: m.a * x + m.e, y: m.d * y + m.f };
  };
  const pointer: EditorDriver['pointer'] = (type, x, y, target, opts = {}) => {
    const c = toClient(x, y);
    act(() => {
      (target ?? svg()).dispatchEvent(
        new window.MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: c.x,
          clientY: c.y,
          button: opts.button ?? 0,
          buttons: type === 'pointerup' ? 0 : 1,
          altKey: opts.altKey ?? false,
          shiftKey: opts.shiftKey ?? false,
          ctrlKey: opts.ctrlKey ?? false,
          metaKey: opts.metaKey ?? false,
          detail: opts.detail ?? 1,
        }),
      );
      flushFrames();
    });
  };
  return {
    root,
    host,
    svg,
    toClient,
    key(key, { type = 'keydown', ...mods } = {}) {
      act(() => {
        document.body.dispatchEvent(
          new window.KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...mods }),
        );
        flushFrames();
      });
    },
    pointer,
    click(x, y, target) {
      pointer('pointerdown', x, y, target);
      pointer('pointerup', x, y, target);
    },
    drag(from, to, target, steps = 8) {
      pointer('pointerdown', from[0], from[1], target);
      for (let i = 1; i <= steps; i++)
        pointer(
          'pointermove',
          from[0] + ((to[0] - from[0]) * i) / steps,
          from[1] + ((to[1] - from[1]) * i) / steps,
        );
      pointer('pointerup', to[0], to[1]);
    },
    wheel(x, y, deltaY) {
      const c = toClient(x, y);
      act(() => {
        svg().dispatchEvent(
          new window.WheelEvent('wheel', {
            bubbles: true,
            cancelable: true,
            clientX: c.x,
            clientY: c.y,
            deltaY,
          }),
        );
        flushFrames();
      });
    },
    find(selector) {
      const el = host.querySelector(selector);
      if (!el) throw new Error(`Not on the canvas: ${selector}`);
      return el;
    },
    async savedPlan(id) {
      // The editor saves 500 ms after the last change.
      await act(async () => {
        await new Promise((r) => setTimeout(r, 650));
      });
      const raw = window.localStorage.getItem(`tatva.plans.plan.v1.${id}`);
      if (!raw) throw new Error('The editor did not save the plan');
      return JSON.parse(raw) as PlanScene;
    },
    unmount() {
      act(() => root.unmount());
      host.remove();
    },
  };
}
