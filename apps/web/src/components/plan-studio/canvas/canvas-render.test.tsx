// @vitest-environment jsdom
import { gridPlan } from '@tatva/design';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canvasRenderCounts } from './StaticLayer';
import { installDom, mountEditor } from './test-harness';

beforeEach(() => {
  installDom();
  window.localStorage.clear();
});
afterEach(() => {
  document.body.innerHTML = '';
});

describe('plan canvas layers (DS-027)', () => {
  it('hovering with the Wall tool does not re-render the static layer', { timeout: 30_000 }, () => {
    const d = mountEditor('render-check', gridPlan(400));
    d.key('w');
    d.click(4_650, 4_650);
    const shapes = canvasRenderCounts.shapes;
    const labels = canvasRenderCounts.labels;
    expect(shapes).toBeGreaterThan(0);
    for (let i = 0; i < 30; i++) d.pointer('pointermove', 6_000 + i * 97, 7_000 + i * 53);
    // The preview and the hint followed the pointer...
    expect(d.host.querySelector('circle[class*="snap"]')).not.toBeNull();
    // ...while the plan shapes and labels were not rendered again.
    expect(canvasRenderCounts.shapes - shapes).toBe(0);
    expect(canvasRenderCounts.labels - labels).toBe(0);
    d.unmount();
  });

  it('panning does not re-render plan shapes', { timeout: 30_000 }, () => {
    const d = mountEditor('render-pan', gridPlan(200));
    d.key('h');
    d.pointer('pointerdown', 9_000, 9_000);
    const shapes = canvasRenderCounts.shapes;
    for (let i = 0; i < 20; i++) d.pointer('pointermove', 9_000 + i * 120, 9_000 - i * 80);
    d.pointer('pointerup', 11_400, 7_400);
    expect(canvasRenderCounts.shapes - shapes).toBe(0);
    d.unmount();
  });

  it(
    'handles moves once per frame and still commits the last drag position',
    { timeout: 30_000 },
    async () => {
      const start = gridPlan(50);
      const at = (id: string) => start.nodes.find((n) => n.id === id)!;
      // An interior wall on the line x = 6,000 (3 m cells).
      const target = start.walls.find(
        (w) => w.kind === 'interior' && at(w.a).x_mm === 6_000 && at(w.b).x_mm === 6_000,
      )!;
      const y = (at(target.a).y_mm + at(target.b).y_mm) / 2;
      const d = mountEditor('render-batch', start);
      d.key('v');
      const el = d.find(`polygon[data-kind="wall"][data-id="${target.id}"]`);
      d.pointer('pointerdown', 6_000, y, el);
      const shapes = canvasRenderCounts.shapes;
      let renders = 0;
      const svg = d.svg();
      const watch = new MutationObserver(() => renders++);
      watch.observe(svg, { subtree: true, attributes: true, childList: true });
      // Three moves in one frame: nothing is drawn until the frame...
      act(() => {
        for (const x of [6_150, 6_320, 6_480]) {
          const c = d.toClient(x, y);
          svg.dispatchEvent(
            new window.MouseEvent('pointermove', { bubbles: true, clientX: c.x, clientY: c.y }),
          );
        }
      });
      await Promise.resolve();
      expect(renders).toBe(0);
      watch.disconnect();
      // ...and the release handles them first, so the wall lands on the last position.
      d.pointer('pointerup', 6_480, y);
      const plan = await d.savedPlan('render-batch');
      const w = plan.walls.find((x) => x.id === target.id)!;
      const a = plan.nodes.find((n) => n.id === w.a)!;
      expect(a.x_mm).toBe(6_500);
      expect(canvasRenderCounts.shapes).toBeGreaterThan(shapes);
      d.unmount();
    },
  );
});
