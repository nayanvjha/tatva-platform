// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MODE_LABEL } from '../ModeSwitch';
import { polyfillDialog } from '../options/test-helpers';
import type { PlanMode } from '../prefs';
import { DOCK_TAB_EMPTY, SHELL_COPY } from './copy';
import { EditorShell3D } from './EditorShell3D';
import type { ShellWidth } from './layout';

/**
 * AHS-P05.1: the shell's regions per width class, the Simple and Professional panels, the honest
 * empty states, the "View only" chip, and focus going back to the opener when a drawer closes.
 */
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  polyfillDialog();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function show({
  width,
  mode = 'advanced',
  viewOnly = false,
  onBack = () => {},
  onModeChange = () => {},
  inspector,
}: {
  inspector?: ReactNode;
  width: ShellWidth;
  mode?: PlanMode;
  viewOnly?: boolean;
  onBack?: () => void;
  onModeChange?: (m: PlanMode) => void;
}) {
  act(() =>
    root.render(
      <EditorShell3D
        width={width}
        mode={mode}
        modeSwitchAvailable
        onModeChange={onModeChange}
        viewOnly={viewOnly}
        onBack={onBack}
        viewport={<div data-testid="view3d" />}
        inspector={inspector}
      />,
    ),
  );
}

const regions = () =>
  [...host.querySelectorAll('[data-region]')].map((e) => e.getAttribute('data-region'));
const button = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name) ?? null;
const text = () => host.textContent ?? '';

describe('EditorShell3D (AHS-P05.1)', () => {
  it('1440 Professional: every region, the one viewer, four dock tabs', () => {
    show({ width: 'wide' });
    const shell = host.querySelector('[data-testid="editor3d-shell"]')!;
    expect(shell.getAttribute('aria-label')).toBe(SHELL_COPY.region);
    expect(shell.getAttribute('data-width')).toBe('wide');
    expect(regions()).toEqual(['scene', 'viewport', 'inspector', 'dock', 'assistant']);
    expect(host.querySelectorAll('[data-testid="view3d"]')).toHaveLength(1);
    expect([...host.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual([
      'History',
      'Operations',
      'Validation',
      'Jobs',
    ]);
    expect(button(MODE_LABEL.simple)).not.toBeNull();
    expect(text()).toContain(SHELL_COPY.sceneEmpty);
    expect(text()).toContain(SHELL_COPY.assistantEmpty);
    expect(text()).toContain(DOCK_TAB_EMPTY.history);
    expect(host.querySelector('[data-testid="editor3d-view-only"]')).toBeNull();
  });

  it('1440 Simple: no scene, two dock tabs, the switch says "Advanced editing"', () => {
    const onModeChange = vi.fn();
    show({ width: 'wide', mode: 'simple', onModeChange });
    expect(regions()).toEqual(['viewport', 'inspector', 'dock', 'assistant']);
    expect([...host.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual([
      'History',
      'Validation',
    ]);
    act(() => button(MODE_LABEL.advanced)!.click());
    expect(onModeChange).toHaveBeenCalledWith('advanced');
  });

  it('1024 Professional: the scene drawer opens, closes on Escape, and focus returns', () => {
    show({ width: 'medium' });
    expect(regions()).toEqual(['viewport', 'inspector', 'dock']);
    const opener = button(SHELL_COPY.sceneOpen)!;
    expect(opener.getAttribute('aria-expanded')).toBe('false');
    act(() => opener.click());
    const drawer = host.querySelector<HTMLElement>('[data-region="scene"]')!;
    expect(document.activeElement).toBe(drawer);
    expect(opener.getAttribute('aria-expanded')).toBe('true');
    act(() => {
      drawer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(host.querySelector('[data-region="scene"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
    // The close button does the same.
    act(() => opener.click());
    act(() => button(SHELL_COPY.sceneClose)!.click());
    expect(document.activeElement).toBe(opener);
    // Tatva AI is a dock tab here, with its empty state.
    act(() => button('Tatva AI')!.click());
    expect(text()).toContain(SHELL_COPY.assistantEmpty);
  });

  it('dock tabs move with the arrow keys, and the dock collapses to its strip', () => {
    show({ width: 'wide' });
    const history = button('History')!;
    act(() => {
      history.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(document.activeElement).toBe(button('Operations'));
    expect(text()).toContain(DOCK_TAB_EMPTY.operations);
    act(() => button(SHELL_COPY.dockCollapse)!.click());
    const shell = host.querySelector('[data-testid="editor3d-shell"]')!;
    expect(shell.getAttribute('data-dock')).toBe('collapsed');
    expect(host.querySelector('[role="tabpanel"]')!.hasAttribute('hidden')).toBe(true);
    act(() => button(SHELL_COPY.dockExpand)!.click());
    expect(shell.getAttribute('data-dock')).toBe('open');
  });

  it('768: Simple only, sheet inspector, Ask Tatva AI sheet with focus return', () => {
    show({ width: 'narrow', mode: 'advanced' });
    // AHS-P05.8: the sheet keeps History and Validation as tabs under the summary.
    expect(regions()).toEqual(['viewport', 'sheet', 'checks-summary', 'dock']);
    expect([...host.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual([
      'History',
      'Validation',
    ]);
    expect(button(MODE_LABEL.simple)).toBeNull();
    expect(host.querySelector('[data-testid="editor3d-larger-screen"]')?.textContent).toBe(
      SHELL_COPY.largerScreen,
    );
    // "Ask Tatva AI" opens Plan Studio's dialog as a sheet; closing it returns focus to the opener.
    const ask = button(SHELL_COPY.askOpen)!;
    expect(host.querySelector('dialog[open]')).toBeNull();
    ask.focus();
    act(() => ask.click());
    const sheet = host.querySelector<HTMLDialogElement>('dialog[open]')!;
    expect(sheet.querySelector('h2')?.textContent).toBe('Tatva AI');
    expect(sheet.textContent).toContain(SHELL_COPY.assistantEmpty);
    act(() => sheet.querySelector<HTMLButtonElement>('button[aria-label]')!.click());
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(document.activeElement).toBe(ask);
  });

  it('768 Simple: no larger-screen line', () => {
    show({ width: 'narrow', mode: 'simple' });
    expect(host.querySelector('[data-testid="editor3d-larger-screen"]')).toBeNull();
  });

  it('view only: the chip, no operations, no Tatva AI', () => {
    for (const width of ['wide', 'medium', 'narrow'] as ShellWidth[]) {
      show({ width, viewOnly: true });
      expect(host.querySelector('[data-testid="editor3d-view-only"]')?.textContent).toBe(
        SHELL_COPY.viewOnly,
      );
      expect(button('Operations')).toBeNull();
      expect(button('Tatva AI')).toBeNull();
      expect(button(SHELL_COPY.askOpen)).toBeNull();
      expect(text()).not.toContain(SHELL_COPY.assistantEmpty);
      const shell = host.querySelector('[data-testid="editor3d-shell"]')!;
      expect(shell.getAttribute('data-assistant')).toBe('hidden');
    }
  });

  it('AHS-P05.4: the inspector slot replaces the placeholder at every width', () => {
    for (const width of ['wide', 'medium', 'narrow'] as ShellWidth[]) {
      show({ width, inspector: <p data-testid="object-inspector">fields</p> });
      expect(host.querySelectorAll('[data-testid="object-inspector"]')).toHaveLength(1);
      expect(text()).not.toContain('For now, select and change things on the 2D plan');
      expect(button('Edit on the 2D plan')).toBeNull();
    }
  });

  it('every way back goes to the 2D plan', () => {
    const onBack = vi.fn();
    show({ width: 'wide', onBack });
    act(() => button(SHELL_COPY.back)!.click());
    act(() => button(SHELL_COPY.view2d)!.click());
    act(() => button(SHELL_COPY.assistantAction)!.click());
    expect(onBack).toHaveBeenCalledTimes(3);
    expect(button(SHELL_COPY.view3d)!.getAttribute('aria-pressed')).toBe('true');
  });
});
