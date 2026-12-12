// @vitest-environment jsdom
import { partItem } from '@tatva/design';
import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushFrames, installDom } from '../canvas/test-harness';
import { Editor } from '../Editor';
import { furnishedPlan } from '../fixture';
import { Editor3DFlag, FurnitureFlag } from '../furniture-flag';
import { polyfillDialog } from '../options/test-helpers';
import { openFreshStore } from '../store-test-utils';
import type * as View3DModule from '../View3D';
import type { View3D as RealView3D } from '../View3D';
import { SHELL_COPY } from './copy';

/**
 * AHS-P05.2: one selection for 2D and 3D in the real editor with `editor_3d` on. jsdom has no
 * WebGL, so the view shows its message; a thin wrapper records the props the editor passes, and
 * a 3D tap is the `pick.onSelect` call the view makes on pointer up.
 */
const seen: { props: ComponentProps<typeof RealView3D> | null } = { props: null };
vi.mock('../View3D', async (orig) => {
  const real = await orig<typeof View3DModule>();
  return {
    ...real,
    View3D: (props: ComponentProps<typeof RealView3D>) => {
      seen.props = props;
      return createElement(real.View3D, props);
    },
  };
});
vi.mock('../View3DLazy', async () => ({ View3D: (await import('../View3D')).View3D }));
vi.mock('./EditorShell3DLazy', async () => ({
  EditorShell3D: (await import('./EditorShell3D')).EditorShell3D,
}));

const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const nameOf = (el: Element) =>
  (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
const button = (name: string, within: ParentNode = document) =>
  [...within.querySelectorAll('button')].find((b) => nameOf(b) === name) ?? null;
const click = (el: Element | null) => act(() => (el as HTMLElement).click());
const row = (key: string) =>
  document.querySelector<HTMLElement>(`[role="treeitem"][data-key="${key}"]`);
const press = (el: Element, key: string, shiftKey = false) =>
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true }));
  });

let root: Root | null = null;
async function mount(mode?: 'simple') {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <Editor3DFlag.Provider value={true}>
        <FurnitureFlag.Provider value={true}>
          <Editor
            planId="ahs-p05-2"
            initial={furnishedPlan()}
            underlayUrl={null}
            onExit={() => undefined}
            {...(mode ? { simpleAvailable: true, mode, onModeChange: () => undefined } : {})}
          />
        </FurnitureFlag.Provider>
      </Editor3DFlag.Provider>,
    ),
  );
  flushFrames();
  await wait(20);
}

async function open3d() {
  click(button('3D'));
  await wait(20);
  expect(document.querySelector('[data-testid="editor3d-shell"]')).not.toBeNull();
}

beforeEach(async () => {
  installDom();
  polyfillDialog();
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
  window.localStorage.clear();
  seen.props = null;
  await openFreshStore();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('3D editor selection (AHS-P05.2)', () => {
  it('a 3D tap, the scene tree and 2D share one selection', async () => {
    await mount();
    await open3d();
    const pick = () => seen.props!.pick!;
    expect(pick()).toBeTruthy();
    // The BF-100 room-only props are not used with the shared selection.
    expect(seen.props!.onSelectRoom).toBeUndefined();
    expect(pick().boxSelect).toBe(true);

    // A tap on the sofa in 3D: the tree row says so, the details say what and how big.
    act(() => pick().onSelect([{ kind: 'furniture', id: 'sofa_1' }], false));
    await wait(10);
    expect(row('furniture:sofa_1')!.getAttribute('aria-selected')).toBe('true');
    expect(row('furniture:sofa_1')!.textContent).toContain('Selected');
    const words = 'Sofa selected, 1800 by 800 by 750 millimetres';
    expect(document.querySelector('[data-testid="editor3d-selection"]')!.textContent).toBe(words);
    expect(pick().words).toBe(words);

    // Shift and a tap on the table adds it; the same tap again takes it out.
    act(() => pick().onSelect([{ kind: 'furniture', id: 'table_1' }], true));
    await wait(10);
    expect(pick().selection.items.map((x) => x.id)).toEqual(['sofa_1', 'table_1']);
    act(() => pick().onSelect([{ kind: 'furniture', id: 'table_1' }], true));
    await wait(10);
    expect(pick().selection.items.map((x) => x.id)).toEqual(['sofa_1']);

    // The tree with the keyboard alone: the table, then its first part.
    const table = row('furniture:table_1')!;
    act(() => table.focus());
    press(table, 'Enter');
    await wait(10);
    expect(pick().selection.items).toEqual([{ kind: 'furniture', id: 'table_1' }]);
    press(row('furniture:table_1')!, 'ArrowRight');
    await wait(10);
    press(row('furniture:table_1')!, 'ArrowRight');
    const first = document.activeElement as HTMLElement;
    expect(first.dataset.key).toMatch(/^part:table_1:/);
    press(first, 'Enter');
    await wait(10);
    const partId = first.dataset.key!.split(':')[2]!;
    expect(pick().selection.items).toEqual([partItem('table_1', partId)]);
    expect(pick().words).toMatch(/ of Table selected, \d+ by \d+ by \d+ millimetres$/);

    // Back to the 2D plan: the part's piece is the one selected there.
    click(button(SHELL_COPY.back));
    await wait(20);
    expect(document.querySelector('[data-testid="editor3d-shell"]')).toBeNull();
    const marked = [...document.querySelectorAll('polygon[data-selected="true"]')];
    expect(marked).toHaveLength(1);
    expect(marked[0]!.getAttribute('aria-label')).toMatch(/^Table/);

    // And back to 3D: the same part is still selected.
    await open3d();
    expect(pick().selection.items).toEqual([partItem('table_1', partId)]);
    // A tap on nothing clears.
    act(() => pick().onSelect([], false));
    await wait(10);
    expect(pick().selection.items).toEqual([]);
    expect(document.querySelector('[data-testid="editor3d-selection"]')!.textContent).toBe(
      'Nothing selected.',
    );
  });

  it('hides a piece in the view only: the plan and its checks keep it; lock is a plan change', async () => {
    await mount();
    await open3d();
    const planBefore = seen.props!.plan;
    const checksBefore = document.querySelector('[data-testid="editor2d-layout"]')!.textContent;
    const sofa = row('furniture:sofa_1')!;
    act(() => sofa.focus());
    press(sofa, 'h');
    await wait(10);
    expect([...seen.props!.pick!.hidden]).toEqual(['sofa_1']);
    expect(row('furniture:sofa_1')!.textContent).toContain('Hidden in view');
    expect(seen.props!.plan).toBe(planBefore);
    expect(document.querySelector('[data-testid="editor2d-layout"]')!.textContent).toBe(
      checksBefore,
    );
    // The button under the tree shows it again.
    click(button('Show in view'));
    await wait(10);
    expect([...seen.props!.pick!.hidden]).toEqual([]);
    // L locks the piece through the plan (one undoable command).
    press(row('furniture:sofa_1')!, 'l');
    await wait(10);
    expect(seen.props!.plan.furniture.find((f) => f.id === 'sofa_1')!.locked).toBe(true);
    expect(row('furniture:sofa_1')!.textContent).toContain('Locked');
  });

  it('keeps the 2D side panels and what was typed there across 3D and back', async () => {
    await mount();
    const box = document.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(box).not.toBeNull();
    const desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
    act(() => {
      desc.set!.call(box, 'make the dining room wider');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(box.value).toBe('make the dining room wider');
    await open3d();
    // The 2D layout is still mounted, hidden, while the workspace shows.
    const kept = document.querySelector<HTMLElement>('[data-testid="editor2d-layout"]')!;
    expect(kept.hidden).toBe(true);
    expect(kept.querySelector('[data-testid="view3d"]')).toBeNull();
    click(button(SHELL_COPY.back));
    await wait(20);
    expect(document.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe(
      'make the dining room wider',
    );
    expect(document.querySelector('textarea')).toBe(box);
    expect(document.querySelector<HTMLElement>('[data-testid="editor2d-layout"]')!.hidden).toBe(
      false,
    );
  });

  it('Simple lists "In this room" in place of the tree, with no box select', async () => {
    await mount('simple');
    click(button('See my home in 3D'));
    await wait(20);
    expect(document.querySelector('[data-testid="editor3d-shell"]')).not.toBeNull();
    expect(document.querySelector('[role="tree"]')).toBeNull();
    expect(seen.props!.pick!.boxSelect).toBe(false);
    act(() => seen.props!.pick!.onSelect([{ kind: 'furniture', id: 'table_1' }], false));
    await wait(10);
    const list = document.querySelector('[data-testid="in-this-room"]')!;
    expect(list.querySelector('h3')!.textContent).toBe('In this room: Dining');
    const table = button('TableSelected', list)!;
    expect(table.getAttribute('aria-pressed')).toBe('true');
  });
  it('AHS-P05.4: a width typed in the 3D inspector is one undo step, and 2D shows it at once', async () => {
    await mount();
    await open3d();
    act(() => seen.props!.pick!.onSelect([{ kind: 'furniture', id: 'sofa_1' }], false));
    await wait(10);
    const shell = document.querySelector('[data-testid="editor3d-shell"]')!;
    const width = shell.querySelector<HTMLInputElement>('[data-testid="inspector-width"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        width,
        '2000',
      );
      width.dispatchEvent(new Event('input', { bubbles: true }));
    });
    press(width, 'Enter');
    act(() => {
      width.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    await wait(10);
    const sofa = () => seen.props!.plan.furniture.find((f) => f.id === 'sofa_1')!;
    expect(sofa().size.width_mm).toBe(2000);
    expect(document.querySelector('[data-testid="editor3d-selection"]')!.textContent).toBe(
      'Sofa selected, 2000 by 800 by 750 millimetres',
    );
    // One undo puts it back.
    act(() => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, metaKey: true, bubbles: true }),
      );
    });
    await wait(10);
    expect(sofa().size.width_mm).toBe(1800);
    expect(shell.querySelector<HTMLInputElement>('[data-testid="inspector-width"]')!.value).toBe(
      '1,800 mm',
    );
    // Redo, then the 2D plan shows the same new width at once (one plan, one history).
    act(() => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          ctrlKey: true,
          metaKey: true,
          shiftKey: true,
          bubbles: true,
        }),
      );
    });
    await wait(10);
    expect(sofa().size.width_mm).toBe(2000);
    click(button(SHELL_COPY.back));
    await wait(20);
    const polygon = document.querySelector('polygon[data-kind="furniture"][aria-label^="Sofa"]');
    expect(polygon?.getAttribute('aria-label')).toMatch(/2,000 mm by 800 mm/);
  });
});

describe('SceneTree on its own (AHS-P05.2)', () => {
  it('filters by search and offers no lock to a viewer', async () => {
    const { SceneTree } = await import('./SceneTree');
    const { buildSceneTree } = await import('./scene-tree');
    const { analysePlan, EMPTY_SELECTION } = await import('@tatva/design');
    const plan = furnishedPlan();
    const tree = buildSceneTree(plan, plan, analysePlan(plan), plan.levels[0]!.id, true);
    const onHide = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() =>
      root!.render(
        <SceneTree
          tree={tree}
          selection={EMPTY_SELECTION}
          onSelect={() => undefined}
          hidden={new Set()}
          onToggleHidden={onHide}
          locked={new Set()}
        />,
      ),
    );
    const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
    act(() => {
      desc.set!.call(search, 'lamp');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const labels = [...host.querySelectorAll('[role="treeitem"]')].map((r) =>
      r.getAttribute('data-key'),
    );
    expect(labels).toContain('furniture:lamp_1');
    expect(labels).not.toContain('furniture:sofa_1');
    const lamp = row('furniture:lamp_1')!;
    act(() => lamp.focus());
    press(lamp, 'l');
    expect(button('Lock', host)).toBeNull();
    press(lamp, 'h');
    expect(onHide).toHaveBeenCalledWith('lamp_1');
    act(() => {
      desc.set!.call(search, 'zzz');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.textContent).toContain('Nothing in the scene matches.');
  });
});
