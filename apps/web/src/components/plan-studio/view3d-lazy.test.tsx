// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

/**
 * MVP-T52: the 3D view (three.js and the model loader) is loaded only when it is shown, so the
 * bundle that opens Plan Studio does not carry it. The real view is replaced by a marker that
 * counts how often its module is loaded.
 */
const load = vi.hoisted(() => ({ count: 0 }));
vi.mock('./View3D', () => {
  load.count++;
  return { View3D: () => createElement('div', { 'data-testid': 'real-3d' }) };
});

describe('the 3D view loads lazily (MVP-T52)', () => {
  it('does not load three.js until the 3D view is shown, says it is building, then shows it', async () => {
    const { View3D } = await import('./View3DLazy');
    expect(load.count).toBe(0);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(createElement(View3D as never, {})));
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Building your home in 3D');
    await vi.waitFor(() => expect(host.querySelector('[data-testid="real-3d"]')).not.toBeNull());
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(load.count).toBe(1);
    act(() => root.unmount());
  });

  it('keeps three.js out of the modules that open Plan Studio', () => {
    // The editor, the compare view and the catalogue panels are in the first bundle. A value import
    // of View3D, furniture-models or three would pull three.js back into it (type imports are
    // erased and are fine).
    const dir = __dirname;
    for (const file of ['Editor.tsx', 'options/Compare3D.tsx', 'real-products.tsx']) {
      const src = readFileSync(join(dir, file), 'utf8');
      const bad = src
        .split('\n')
        .filter((l) => /^import (?!type )/.test(l) || /^} from /.test(l))
        .filter((l) => /from '(\.\.?\/)+(View3D|3d\/furniture-models)'|from 'three/.test(l));
      expect(bad, file).toEqual([]);
    }
  });
});
