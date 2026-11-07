// @vitest-environment jsdom
import { gridPlan } from '@tatva/design';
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
  it('hovering with the Wall tool does not re-render the static layer', () => {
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

  it('panning does not re-render plan shapes', () => {
    const d = mountEditor('render-pan', gridPlan(200));
    d.key('h');
    d.pointer('pointerdown', 9_000, 9_000);
    const shapes = canvasRenderCounts.shapes;
    for (let i = 0; i < 20; i++) d.pointer('pointermove', 9_000 + i * 120, 9_000 - i * 80);
    d.pointer('pointerup', 11_400, 7_400);
    expect(canvasRenderCounts.shapes - shapes).toBe(0);
    d.unmount();
  });
});
