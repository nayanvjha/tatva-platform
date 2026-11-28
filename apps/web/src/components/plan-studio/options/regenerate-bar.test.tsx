// @vitest-environment jsdom
import type { Lock, PlanScene } from '@tatva/contracts';
import { DEFAULT_BRIEF, generateHome, lockFromRef, roomZone } from '@tatva/design';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDom } from '../canvas/test-harness';
import { readPlanLocks, readPlanRegenerate, writePlanLocks } from '../conversation/draft-store';
import { assertNoAiWord } from '../honesty';
import type * as StoreModule from '../store';
import { OPTIONS_COPY as C } from './copy';
import { RegenerateBar } from './RegenerateBar';
import { RegeneratePanel } from './RegeneratePanel';
import { button, click, flush, polyfillDialog, settle, textOf } from './test-helpers';

const versions = vi.hoisted(() => ({ added: [] as { label: string; scene: unknown }[] }));
vi.mock('../store', async (orig) => ({
  ...(await orig<typeof StoreModule>()),
  addVersion: vi.fn((_id: string, label: string, scene: unknown) => {
    versions.added.push({ label, scene });
    return Promise.resolve({ ok: true });
  }),
  listVersions: vi.fn(() => Promise.resolve([])),
}));

/**
 * BF-051: the regenerate bar (four toggle chips, the button, the kept line) and the panel under
 * the plan: the current design first, new designs with what changed, choose saves a version and
 * rebinds the locks (Undo brings them back), keeping the current design changes nothing.
 */

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  installDom();
  polyfillDialog();
  window.localStorage.clear();
  versions.added.length = 0;
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('copy (section 16)', () => {
  it('no Simple-path string has a rupee sign, "Rs" or "cheapest"; "Tatva AI" only in exact labels', async () => {
    const { CONV_COPY } = await import('../conversation/copy');
    const { PREFERENCE_LABELS, VASTU_TIE_BREAK_NOTE } = await import('@tatva/design');
    const all = [
      ...Object.values(C),
      ...Object.values(CONV_COPY),
      ...Object.values(PREFERENCE_LABELS),
      VASTU_TIE_BREAK_NOTE,
    ];
    for (const s of all) {
      expect(s).not.toMatch(/₹|\bRs\.?\b|cheapest/i);
      expect(() => assertNoAiWord(s)).not.toThrow();
    }
  });
});

describe('RegenerateBar', () => {
  it('four chips are toggle buttons with a pressed state; the button runs; locks are said', () => {
    const onPrefer = vi.fn();
    const onRun = vi.fn();
    root = createRoot(host);
    act(() =>
      root!.render(
        createElement(RegenerateBar, {
          prefer: ['lower_cost'],
          onPrefer,
          onRun,
          kept: ['pooja room', 'outside walls'],
        }),
      ),
    );
    const chips = [...host.querySelectorAll('ul button')];
    expect(chips.map((b) => textOf(b))).toEqual([
      'Bigger living room',
      'More affordable',
      'More light',
      'Follow Vastu',
    ]);
    expect(chips.map((b) => b.getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
      'false',
      'false',
    ]);
    act(() => (chips[0] as HTMLButtonElement).click());
    expect(onPrefer).toHaveBeenLastCalledWith(['lower_cost', 'bigger_living']);
    act(() => (chips[1] as HTMLButtonElement).click());
    expect(onPrefer).toHaveBeenLastCalledWith([]);
    act(() => button(host, 'Show me other designs').click());
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(textOf(host)).toContain('Kept: pooja room, outside walls.');
    expect(textOf(host)).not.toMatch(/₹|\bRs\b|cheapest/i);
  });

  it('allows at most three preferences', () => {
    root = createRoot(host);
    act(() =>
      root!.render(
        createElement(RegenerateBar, {
          prefer: ['lower_cost', 'more_light', 'vastu'],
          onPrefer: vi.fn(),
          onRun: vi.fn(),
          kept: [],
        }),
      ),
    );
    expect(button(host, 'Bigger living room').disabled).toBe(true);
    expect(button(host, 'More light').disabled).toBe(false);
  });
});

const AT = '2026-11-15T10:00:00.000Z';
const PLAN_ID = 'plan-regen-1';
const plan: PlanScene = (() => {
  const h = generateHome(
    { ...DEFAULT_BRIEF, bedrooms: 3, bathrooms: 2, extras: ['pooja'], facing: 'east' },
    null,
    { engine: 'v2' },
  );
  if (!h.ok) throw new Error('no plan');
  return h.options[0]!.scene;
})();
const pooja: Lock = (() => {
  const r = lockFromRef(plan, { type: 'pooja' }, 'keep the pooja room', {
    id: 'lock-1',
    created_at: AT,
  });
  if (!r.ok) throw new Error('no pooja');
  return r.lock;
})();

function panel(scene: PlanScene, onReplace = vi.fn()) {
  if (!root) root = createRoot(host);
  act(() =>
    root!.render(createElement(RegeneratePanel, { planId: PLAN_ID, plan: scene, onReplace })),
  );
  return onReplace;
}

describe('RegeneratePanel', () => {
  it('shows the current design first, then new designs with what changed', async () => {
    writePlanLocks(PLAN_ID, [pooja]);
    panel(plan);
    expect(textOf(host)).toContain('Kept: pooja room.');
    await click(host, 'Show me other designs');
    await settle(6);
    const items = [...host.querySelectorAll(`ul[aria-label="${C['options.list_aria']}"] > li`)];
    expect(items.length).toBeGreaterThanOrEqual(2);
    const first = items[0]!.querySelector('article')!;
    expect(first.hasAttribute('data-current')).toBe(true);
    expect(textOf(first)).toContain('Your current design');
    expect(button(first, 'Keep my current design')).toBeTruthy();
    for (const li of items.slice(1)) expect(textOf(li)).toContain('What changed');
    const n = items.length - 1;
    expect(textOf(host)).toContain(
      n === 1 ? C['regen.announce_one'] : `${n} new designs and your current design`,
    );
    // Unsaved edits are kept as a version before the run (item 12).
    expect(versions.added.map((v) => v.label)).toEqual(['Before new designs']);
    expect(() => assertNoAiWord(textOf(host))).not.toThrow();
    expect(readPlanRegenerate(PLAN_ID)?.variation).toBe(1);
  });

  it('choosing saves a version, replaces the plan and rebinds the locks; Undo restores them', async () => {
    writePlanLocks(PLAN_ID, [pooja]);
    const onReplace = panel(plan);
    await click(host, 'Show me other designs');
    await settle(6);
    await click(host, 'Choose new design A');
    expect(onReplace).toHaveBeenCalledTimes(1);
    const next = onReplace.mock.calls[0]![0] as PlanScene;
    expect(versions.added.map((v) => v.label)).toEqual([
      'Before new designs',
      'Before choosing a new design',
    ]);
    expect(versions.added[1]!.scene).toBe(plan);
    const stored = readPlanLocks(PLAN_ID);
    const room = next.rooms.find((r) => r.id === stored[0]!.room_id)!;
    expect(room.type).toBe('pooja');
    expect(roomZone(next, room.id)).toBe(pooja.zone);
    expect(textOf(host)).toContain(C['regen.chosen']);
    // The editor shows the new plan, then Undo shows the old one: the old locks come back.
    panel(next, onReplace);
    await flush();
    panel(plan, onReplace);
    await flush();
    expect(readPlanLocks(PLAN_ID)).toEqual([pooja]);
  });

  it('keeping the current design changes nothing', async () => {
    writePlanLocks(PLAN_ID, [pooja]);
    const onReplace = panel(plan);
    await click(host, 'Show me other designs');
    await settle(6);
    await click(host, 'Keep my current design');
    expect(onReplace).not.toHaveBeenCalled();
    expect(readPlanLocks(PLAN_ID)).toEqual([pooja]);
    expect(host.querySelector('[data-current]')).toBeNull();
    expect(readPlanRegenerate(PLAN_ID)?.lastResult).toBeNull();
  });

  it('a more affordable option says square feet, never rupees', async () => {
    panel(plan);
    await click(host, 'More affordable');
    await click(host, 'Show me other designs');
    await settle(6);
    const text = textOf(host);
    expect(text).not.toMatch(/₹|\bRs\b|cheapest/i);
    if (host.querySelector('[data-current]'))
      expect(text).toMatch(/A smaller home to build: about [\d,]+ sq ft less built-up area/);
  });
});
