// @vitest-environment jsdom
import { DEFAULT_BRIEF, generatePlans } from '@tatva/design';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type EditorDriver, flushFrames, installDom, mountEditor } from '../canvas/test-harness';

let d: EditorDriver;
beforeEach(() => {
  installDom();
  window.localStorage.clear();
});
afterEach(() => {
  d?.unmount();
  document.body.innerHTML = '';
});

describe('plan as a list in the editor (DS-030)', () => {
  it(
    'opens from the top bar with focus on its heading; a row selects that room',
    { timeout: 30_000 },
    () => {
      const res = generatePlans({ ...DEFAULT_BRIEF, bedrooms: 3 });
      if (!res.ok) throw new Error('no plan');
      const plan = res.variants[0]!.scene;
      d = mountEditor('ol1', plan);
      act(() => d.host.querySelector<HTMLButtonElement>('[data-testid="plan-as-list"]')!.click());
      act(() => flushFrames());
      const list = d.host.querySelector('[data-testid="plan-outline"]');
      expect(list).not.toBeNull();
      expect(document.activeElement?.textContent).toBe('Plan as a list');
      const room = plan.rooms[1]!;
      const btn = [...list!.querySelectorAll<HTMLButtonElement>('h3 button')].find(
        (b) => b.textContent === room.name,
      )!;
      act(() => btn.click());
      const name = d.host.querySelector<HTMLInputElement>('aside[aria-label="Inspector"] input');
      expect(name?.value).toBe(room.name);
      // The tab is a real tab with its panel.
      const tab = d.host.querySelector('[role="tab"][aria-selected="true"]')!;
      expect(tab.textContent).toBe('Plan list');
      const panel = document.getElementById(tab.getAttribute('aria-controls')!);
      expect(panel?.getAttribute('role')).toBe('tabpanel');
    },
  );
});
