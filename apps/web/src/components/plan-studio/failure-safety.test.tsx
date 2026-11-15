// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { analysePlan, applyPlanCommand, createBlankPlan, DEFAULT_BRIEF } from '@tatva/design';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushFrames, installDom } from './canvas/test-harness';
import { readPlanLocks } from './conversation/draft-store';
import { Editor } from './Editor';
import type { PlanMode } from './prefs';
import { SAFETY_COPY } from './save-queue';
import { loadPlan, type SaveResult } from './store';
import { openFreshStore } from './store-test-utils';
import type * as InterpretModule from './conversation/interpret';
import type * as StoreModule from './store';

/**
 * BF-073 section 15: failure safety in the Simple workspace, on the real editor. A failing save
 * keeps the change on screen and in history and offers Retry; the message box waits for the save
 * of an applied change; a reader that throws leaves the plan unchanged and offers Try again; the
 * undo toast's Undo restores the plan AND the locks (the design history).
 */

const flags = vi.hoisted(() => ({
  hold: null as null | { promise: Promise<SaveResult> },
  throwRead: false,
}));

vi.mock('./store', async (orig) => {
  const real = await orig<typeof StoreModule>();
  return {
    ...real,
    savePlan: (id: string, scene: PlanScene) =>
      flags.hold ? flags.hold.promise : real.savePlan(id, scene),
  };
});

vi.mock('./conversation/interpret', async (orig) => {
  const real = await orig<typeof InterpretModule>();
  return {
    ...real,
    ruleInterpretNow: (...args: Parameters<typeof real.ruleInterpretNow>) => {
      if (flags.throwRead) throw new Error('reader broke');
      return real.ruleInterpretNow(...args);
    },
  };
});

function polyfillDialog() {
  const proto = window.HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
}

const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const nameOf = (el: Element) =>
  (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
const button = (name: string, within: ParentNode = document) =>
  [...within.querySelectorAll('button')].find((b) => nameOf(b) === name) ?? null;

let root: Root | null = null;
let host: HTMLElement;

const home = () => {
  let p = createBlankPlan('Our home');
  const room = (name: string, type: 'kitchen' | 'study' | 'pooja', x: number, w: number) =>
    (p = applyPlanCommand(p, {
      type: 'add_rect_room',
      x_mm: x,
      y_mm: 0,
      w_mm: w,
      h_mm: 3_000,
      name,
      room_type: type,
      source: 'ai_estimate',
    }));
  room('Kitchen', 'kitchen', 0, 4_000);
  room('Study', 'study', 4_000, 4_000);
  room('Pooja', 'pooja', 8_000, 1_500);
  return { ...p, facing: 'north' as const, brief: { ...DEFAULT_BRIEF } };
};

function Host({ planId }: { planId: string }) {
  const [mode, setMode] = useState<PlanMode>('simple');
  return (
    <Editor
      planId={planId}
      initial={home()}
      underlayUrl={null}
      onExit={() => undefined}
      simpleAvailable
      mode={mode}
      onModeChange={setMode}
    />
  );
}

function mount(planId: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<Host planId={planId} />));
  flushFrames();
}

const conv = () => host.querySelector<HTMLElement>('section[data-layout]')!;
const field = () => conv().querySelector('textarea')!;
const topUndo = () => button('Undo', host.querySelector('header')!)!;
const toast = () => host.querySelector<HTMLElement>('[data-testid="undo-toast"]');
const lastTatva = () =>
  [...conv().querySelectorAll('li')].filter((li) => li.textContent?.startsWith('Tatva')).at(-1)!;

function type(words: string) {
  const t = field();
  act(() => {
    Reflect.set(HTMLTextAreaElement.prototype, 'value', words, t);
    t.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function say(words: string) {
  // BF-073: an applied change is saved before the next turn; wait for the message box.
  for (let i = 0; i < 100 && conv().querySelector('[data-testid="composer-hold"]'); i++)
    await wait(10);
  type(words);
  act(() => button('Send')!.click());
  await wait(10);
}
async function applyPreview() {
  const card = conv().querySelector<HTMLElement>('[data-testid="edit-preview"]');
  if (!card) throw new Error(`No preview in: ${conv().textContent}`);
  act(() => button('Apply', card)!.click());
  await wait(10);
}
const kitchenArea = (p: PlanScene | null) =>
  p ? analysePlan(p).rooms.find((r) => r.room.name === 'Kitchen')!.area_mm2 : 0;

beforeEach(async () => {
  installDom();
  polyfillDialog();
  window.localStorage.clear();
  flags.hold = null;
  flags.throwRead = false;
  await openFreshStore();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

describe('failure safety (BF-073)', () => {
  it('waits for the save, keeps a change whose save failed, and Retry saves it', async () => {
    mount('f1');
    await wait(30);
    const before = kitchenArea(await loadPlan('f1'));
    await say('make the kitchen 1 ft wider');
    let release: (r: SaveResult) => void = () => undefined;
    flags.hold = { promise: new Promise<SaveResult>((r) => (release = r)) };
    await applyPreview();
    // Item 7: the message box says "Saving your change" and Send waits.
    expect(conv().querySelector('[data-testid="composer-hold"]')?.textContent).toBe(
      SAFETY_COPY['save.saving_change'],
    );
    type('make the study 1 ft wider');
    expect(button('Send')!.disabled).toBe(true);
    // The save fails: the change stays on screen and in history (item 9).
    await act(async () => {
      release({
        ok: false,
        reason: 'The design could not be saved in this browser.',
        code: 'failed',
      });
      await Promise.resolve();
    });
    await wait(10);
    flags.hold = null;
    expect(conv().querySelector('[data-testid="composer-hold"]')).toBeNull();
    expect(button('Send')!.disabled).toBe(false);
    expect(lastTatva().textContent).toContain(SAFETY_COPY['save.kept_not_saved']);
    expect(host.textContent).toContain('Not saved yet. Retry');
    expect(topUndo().disabled).toBe(false);
    const retry = host.querySelector<HTMLElement>('[data-testid="save-retry"]')!;
    expect(retry).not.toBeNull();
    expect(kitchenArea(await loadPlan('f1'))).toBe(before);
    act(() => button('Retry', retry)!.click());
    for (let i = 0; i < 200 && host.querySelector('[data-testid="save-retry"]'); i++)
      await wait(10);
    expect(host.querySelector('[data-testid="save-retry"]')).toBeNull();
    expect(kitchenArea(await loadPlan('f1'))).toBeGreaterThan(before);
  });

  it('a reader that throws leaves the plan unchanged; Try again sends the same words', async () => {
    mount('f2');
    await wait(30);
    flags.throwRead = true;
    await say('make the kitchen 1 ft wider');
    expect(conv().textContent).toContain(SAFETY_COPY['edit.read_error']);
    expect(conv().querySelector('[data-testid="edit-preview"]')).toBeNull();
    expect(topUndo().disabled).toBe(true);
    flags.throwRead = false;
    act(() => button('Try again', conv())!.click());
    await wait(10);
    expect(conv().querySelector('[data-testid="edit-preview"]')).not.toBeNull();
  });

  it('the toast says what changed, and its Undo restores the plan and the locks', async () => {
    mount('f3');
    await wait(30);
    await say('keep the pooja room');
    await applyPreview();
    expect(toast()!.getAttribute('role')).toBe('status');
    expect(toast()!.textContent).toContain('Changed: Keep the Pooja room from now on.');
    for (let i = 0; i < 200 && !readPlanLocks('f3').length; i++) await wait(10);
    expect(readPlanLocks('f3').map((l) => l.kind)).toEqual(['room']);
    // Undo from the toast is the top bar's Undo: the lock goes with its history entry.
    act(() => button('Undo', toast()!)!.click());
    expect(toast()).toBeNull();
    for (let i = 0; i < 300 && readPlanLocks('f3').length; i++) await wait(10);
    expect(readPlanLocks('f3')).toEqual([]);
    expect(topUndo().disabled).toBe(true);
    // A plan change: one entry; the toast's Undo brings the plan back exactly.
    const before = kitchenArea(await loadPlan('f3'));
    await say('make the kitchen 1 ft wider');
    await applyPreview();
    expect(host.querySelectorAll('[data-testid="undo-toast"]')).toHaveLength(1);
    const saved = async (want: (a: number) => boolean) => {
      for (let i = 0; i < 300; i++) {
        if (want(kitchenArea(await loadPlan('f3')))) return;
        await wait(10);
      }
    };
    await saved((a) => a > before);
    expect(kitchenArea(await loadPlan('f3'))).toBeGreaterThan(before);
    act(() => button('Undo', toast()!)!.click());
    await saved((a) => a === before);
    expect(kitchenArea(await loadPlan('f3'))).toBe(before);
    expect(topUndo().disabled).toBe(true);
  });

  it('a kept room holds a change in words, with "Stop keeping the Pooja room"', async () => {
    mount('f4');
    await wait(30);
    await say('keep the pooja room');
    await applyPreview();
    await wait(30);
    await say('move the pooja room to the south west');
    const card = conv().querySelector<HTMLElement>('[data-testid="edit-preview"]');
    expect(card, conv().textContent ?? '').not.toBeNull();
    expect(button('Apply', card!)!.disabled).toBe(true);
    expect(card!.querySelector('[data-testid="preview-blocked"]')).not.toBeNull();
    const stop = button('Stop keeping the Pooja room', card!)!;
    expect(stop).not.toBeNull();
    act(() => stop.click());
    const next = conv().querySelector<HTMLElement>('[data-testid="edit-preview"]')!;
    expect(next.textContent).toContain('Stop keeping the Pooja room?');
    await applyPreview();
    for (let i = 0; i < 200 && readPlanLocks('f4').length; i++) await wait(10);
    expect(readPlanLocks('f4')).toEqual([]);
  });
});
