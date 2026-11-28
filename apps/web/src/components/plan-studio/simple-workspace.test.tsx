// @vitest-environment jsdom
import type { PlanDisplayUnits } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan, emptyRequirements } from '@tatva/design';
import { readFileSync } from 'node:fs';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushFrames, installDom } from './canvas/test-harness';
import { CHECKS_COPY } from './ChecksPill';
import { moveDraftToPlan, writeDraft } from './conversation/draft-store';
import { Editor } from './Editor';
import { assertNoAiWord, HONESTY_LABELS } from './honesty';
import type { PlanMode } from './prefs';
import { ProjectMenu } from './ProjectMenu';
import { SIMPLE_SAVE_TEXT } from './SimpleTopBar';
import { newPlanId, savePlan } from './store';
import { openFreshStore } from './store-test-utils';

/**
 * BF-060: the simple workspace. The real `Editor` renders it in Simple mode; a small host holds
 * the mode the way `PlanStudioApp` does (D-BF-0115), so a switch never remounts the editor.
 */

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
const button = (name: string) =>
  [...document.querySelectorAll('button')].find((b) => nameOf(b) === name) ?? null;
const header = () => host.querySelector('header')!;
const headerControls = () =>
  [...header().querySelectorAll('button, input')].map(nameOf).filter(Boolean);
const nameInput = () => host.querySelector<HTMLInputElement>('input[aria-label="Plan name"]')!;

let root: Root | null = null;
let host: HTMLElement;

function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  flushFrames();
}

/** A kitchen 4,000 by 3,000 mm and a study 3,000 by 3,000 mm. */
const twoRooms = () => {
  let p = createBlankPlan('Our home');
  p = applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Kitchen',
    room_type: 'kitchen',
    source: 'user',
  });
  return applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 4_000,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Study',
    room_type: 'study',
    source: 'user',
  });
};

/** Types a new name and leaves the field, as a person would. */
function rename(name: string) {
  const input = nameInput();
  act(() => {
    Reflect.set(HTMLInputElement.prototype, 'value', name, input);
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
}

/** Holds the mode as `PlanStudioApp` does; the editor gets it as a prop. */
function Host({
  planId,
  start = 'simple',
  simpleAvailable = true,
  onExit = () => undefined,
  onOpenProject,
}: {
  planId: string;
  start?: PlanMode;
  simpleAvailable?: boolean;
  onExit?: () => void;
  onOpenProject?: () => void;
}) {
  const [mode, setMode] = useState<PlanMode>(start);
  return (
    <Editor
      planId={planId}
      initial={twoRooms()}
      underlayUrl={null}
      onExit={onExit}
      simpleAvailable={simpleAvailable}
      mode={mode}
      onModeChange={setMode}
      onOpenProject={onOpenProject}
    />
  );
}

/** A plan made from a conversation whose requirements say these units. */
async function planWithUnits(units: PlanDisplayUnits): Promise<string> {
  const id = newPlanId();
  await savePlan(id, twoRooms());
  writeDraft({ id, conversation: { turns: [] }, requirements: { ...emptyRequirements(), units } });
  expect(moveDraftToPlan(id)).toBe(true);
  return id;
}

const roomLabels = () =>
  [...host.querySelectorAll('svg text')].map((t) => t.textContent ?? '').filter(Boolean);

beforeEach(async () => {
  installDom();
  polyfillDialog();
  window.localStorage.clear();
  await openFreshStore();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('the simple workspace (BF-060)', () => {
  it('shows exactly the top bar of requirement 3, and no Render, Share, Isometric, mm or Shortcuts', async () => {
    mount(<Host planId="w1" />);
    await wait(20);
    expect(host.querySelector('[data-testid="simple-workspace"]')).not.toBeNull();
    expect(headerControls()).toEqual([
      'Plan name',
      // The save status words are the "What does this mean?" button (BF-080, int-6).
      'What does this mean?',
      'Undo',
      'Redo',
      '2D',
      '3D',
      'Get drawings',
      'Project',
      'Advanced editing',
    ]);
    for (const name of ['Render', 'Share', 'Isometric', 'Walk', 'mm', 'ft', 'Shortcuts', 'Plans'])
      expect(button(name), name).toBeNull();
    // No drawing tools, side panels, tabs or status ladder badge.
    expect(host.querySelector('[role="toolbar"][aria-label="Drawing tools"]')).toBeNull();
    expect(host.querySelector('aside')).toBeNull();
    expect(host.querySelector('[role="tablist"]')).toBeNull();
    expect(header().textContent).not.toMatch(/Tatva AI generated|User edited/);
    // Three regions: the top bar, the plan and the conversation.
    expect(host.querySelector('main')).not.toBeNull();
    expect(host.querySelector('section[data-layout]')).not.toBeNull();
    // "Read my plan as a list" stays under the plan; every top bar button shows words.
    expect(button('Read my plan as a list')).not.toBeNull();
    for (const b of header().querySelectorAll('button'))
      expect(b.textContent?.trim(), nameOf(b)).not.toBe('');
    // No bronze (primary) button in the top bar.
    expect(header().querySelector('[class*="btnPrimary"]')).toBeNull();
  });

  it('save status words come from one constant', async () => {
    mount(<Host planId="w1" />);
    await wait(20);
    expect(SIMPLE_SAVE_TEXT).toEqual({ saving: 'Saving', saved: 'Saved on this device only' });
    expect(header().querySelector('[role="status"]')!.textContent).toBe(SIMPLE_SAVE_TEXT.saved);
  });

  it('undo survives Simple to Advanced to Simple: one history, never remounted', () => {
    mount(<Host planId="w2" />);
    rename('First');
    rename('Second');
    expect(nameInput().value).toBe('Second');
    // To Advanced: the undo there undoes the last change made in Simple.
    act(() => button('Advanced editing')!.click());
    flushFrames();
    expect(button('Back to simple view')).not.toBeNull();
    act(() => button('Undo')!.click());
    expect(nameInput().value).toBe('First');
    // A change in Advanced, then back to Simple: the undo there undoes it.
    rename('Third');
    act(() => button('Back to simple view')!.click());
    flushFrames();
    expect(button('Advanced editing')).not.toBeNull();
    act(() => button('Undo')!.click());
    expect(nameInput().value).toBe('First');
    act(() => button('Undo')!.click());
    expect(nameInput().value).toBe('Our home');
    act(() => button('Redo')!.click());
    expect(nameInput().value).toBe('First');
  });

  it('labels rooms with their size in feet and inches when the requirements say feet', async () => {
    const id = await planWithUnits('imperial');
    mount(<Host planId={id} />);
    await wait(20);
    const labels = roomLabels();
    expect(labels).toContain('Kitchen');
    expect(labels).toContain('13 ft 1 in x 9 ft 10 in');
    expect(labels).toContain('9 ft 10 in x 9 ft 10 in');
    expect(labels.join(' ')).not.toMatch(/\bmm\b/);
  });

  it('labels rooms in metres when the requirements say metres', async () => {
    const id = await planWithUnits('metric');
    mount(<Host planId={id} />);
    await wait(20);
    const labels = roomLabels();
    expect(labels).toContain('4.0 m x 3.0 m');
    expect(labels).toContain('3.0 m x 3.0 m');
  });

  it('uses feet and inches when the units are not known (SD-29 recommendation)', async () => {
    mount(<Host planId="w3" />);
    await wait(20);
    expect(roomLabels()).toContain('13 ft 1 in x 9 ft 10 in');
  });

  it('keeps the per-plan automatic room size choice untouched', async () => {
    mount(<Host planId="w4" />);
    await wait(20);
    expect(window.localStorage.getItem('tatva.plans.room-sizes.v1.w4')).toBeNull();
  });

  it('the pill opens "Checks on your design" in plain words (BF-120 replaced the interim pill)', async () => {
    mount(<Host planId="w5" />);
    await wait(20);
    const pill = host.querySelector<HTMLButtonElement>('[data-testid="checks-pill"]')!;
    expect(pill.querySelector('svg')).not.toBeNull();
    act(() => pill.click());
    const dialog = document.querySelector('dialog[open]')!;
    expect(dialog.textContent).toContain(CHECKS_COPY['checks.title']);
    expect(dialog.textContent).toContain(CHECKS_COPY['checks.screening']);
    expect(dialog.querySelector('[data-testid="checks-list"]')).not.toBeNull();
  });

  it('the status ladder is hidden in Simple and shown in Advanced (BF-120)', async () => {
    mount(<Host planId="w7" />);
    await wait(20);
    const ladder = /Tatva AI generated|User edited|Rule checked|Geometry validated/;
    expect(host.textContent).not.toMatch(ladder);
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="checks-pill"]')!.click());
    expect(document.querySelector('dialog[open]')!.textContent).not.toMatch(ladder);
    act(() => button('Close')!.click());
    act(() => button('Advanced editing')!.click());
    flushFrames();
    expect(header().textContent).toMatch(ladder);
  });

  it('"Show on plan" selects, outlines and switches to the finding\'s floor (BF-120)', async () => {
    const two = applyPlanCommand(twoRooms(), {
      type: 'add_level',
      name: 'First floor',
      height_mm: 3_000,
      copy: 'outline',
      copy_from: twoRooms().levels[0]!.id,
    });
    const id = newPlanId();
    await savePlan(id, two);
    mount(
      <Editor
        planId={id}
        initial={two}
        underlayUrl={null}
        onExit={() => undefined}
        simpleAvailable
        mode="simple"
        onModeChange={() => undefined}
      />,
    );
    await wait(20);
    const floorButton = (name: string) =>
      [...host.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find((b) =>
        (b.textContent ?? '').includes(name),
      )!;
    // Start on the first floor; the kitchen's finding is on the ground floor.
    act(() => floorButton('First').click());
    flushFrames();
    expect(floorButton('First').getAttribute('aria-pressed')).toBe('true');
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="checks-pill"]')!.click());
    const dialog = document.querySelector('dialog[open]')!;
    const card = [...dialog.querySelectorAll('[data-testid="finding-card"]')].find(
      (c) =>
        (c.textContent ?? '').includes('Kitchen, Ground floor') &&
        [...c.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Show on plan'),
    )!;
    expect(card).toBeDefined();
    const show = [...card.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Show on plan',
    )!;
    act(() => show.click());
    flushFrames();
    expect(document.querySelector('dialog[open]')).toBeNull();
    expect(floorButton('Ground').getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('[data-testid="plan-highlight"]')).not.toBeNull();
  });

  it('shows the empty-plan words when the design has no rooms', async () => {
    mount(
      <Editor
        planId="w6"
        initial={createBlankPlan('Empty')}
        underlayUrl={null}
        onExit={() => undefined}
        simpleAvailable
        mode="simple"
      />,
    );
    await wait(20);
    expect(host.textContent).toContain(
      'This design has no rooms yet. Tell Tatva what you would like, or open Advanced editing to draw.',
    );
  });

  it('says "Tatva AI" only inside the exact honesty labels', async () => {
    mount(<Host planId="w7" />);
    await wait(20);
    const names = [...host.querySelectorAll('[aria-label],[placeholder],[title]')].flatMap((n) => [
      n.getAttribute('aria-label') ?? '',
      n.getAttribute('placeholder') ?? '',
      n.getAttribute('title') ?? '',
    ]);
    const text = [host.textContent ?? '', ...names].join('\n');
    expect(() => assertNoAiWord(text)).not.toThrow();
    expect(Object.values(HONESTY_LABELS).length).toBeGreaterThan(0);
    // 3D keeps its hint without the word.
    act(() => button('3D')!.click());
    await wait(20);
    expect(() => assertNoAiWord(host.textContent ?? '')).not.toThrow();
  });

  it('with the switch off, the PS-1 top bar renders as before', async () => {
    mount(<Host planId="w8" simpleAvailable={false} start="advanced" />);
    await wait(20);
    expect(host.querySelector('[data-testid="simple-workspace"]')).toBeNull();
    const controls = headerControls();
    expect(controls[0]).toBe('Plans');
    for (const name of ['Isometric', 'mm', 'Shortcuts', 'Render', 'Share', 'Export'])
      expect(controls, name).toContain(name);
    expect(controls).not.toContain('Project');
    expect(controls).not.toContain('Get drawings');
    expect(host.querySelector('[role="toolbar"][aria-label="Drawing tools"]')).not.toBeNull();
  });
});

describe('the project menu (BF-060, D-BF-0601)', () => {
  const menuItems = () =>
    [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map(nameOf);
  const key = (el: Element, k: string) =>
    act(() => {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    });

  it('opens from "Project", is keyboard operable, and Escape returns focus', () => {
    const picked = vi.fn();
    mount(
      <ProjectMenu
        label="Project"
        entries={[
          { id: 'rename', label: 'Rename', onSelect: () => void picked('rename') },
          // The hook BF-080 uses: an extra entry passed in as a prop.
          { id: 'download', label: 'Download my project', onSelect: () => void picked('download') },
          { id: 'new', label: 'Start a new design', onSelect: () => void picked('new') },
        ]}
      />,
    );
    const project = button('Project')!;
    expect(project.getAttribute('aria-haspopup')).toBe('menu');
    expect(project.getAttribute('aria-expanded')).toBe('false');
    act(() => project.click());
    flushFrames();
    expect(project.getAttribute('aria-expanded')).toBe('true');
    expect(menuItems()).toEqual(['Rename', 'Download my project', 'Start a new design']);
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(document.activeElement).toBe(items[0]);
    const menu = document.querySelector('[role="menu"]')!;
    key(menu, 'ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    key(menu, 'ArrowUp');
    key(menu, 'ArrowUp');
    expect(document.activeElement).toBe(items[2]);
    key(menu, 'Home');
    expect(document.activeElement).toBe(items[0]);
    key(menu, 'Escape');
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(project);
    // ArrowDown on the button opens it; choosing an entry runs it and closes the menu.
    key(project, 'ArrowDown');
    flushFrames();
    act(() => button('Download my project')!.click());
    expect(picked).toHaveBeenCalledWith('download');
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it('in the workspace: Rename focuses the name; BF-080 entries; Start a new design asks first', async () => {
    const exit = vi.fn();
    mount(<Host planId="w9" onExit={exit} onOpenProject={() => undefined} />);
    await wait(20);
    act(() => button('Project')!.click());
    flushFrames();
    expect(menuItems()).toEqual([
      'Rename',
      'Download my project',
      'Open a project file',
      // BF-141 (D-BF-1414): the check report.
      'Check report',
      'What will it take to build?',
      'Start a new design',
    ]);
    act(() => button('Rename')!.click());
    expect(document.activeElement).toBe(nameInput());
    // "Download my project" left the Export ("Get drawings") dialog in Simple.
    act(() => button('Get drawings')!.click());
    expect(document.querySelector('dialog[open]')!.textContent).not.toContain('Your project');
    act(() => button('Close')!.click());
    act(() => button('Project')!.click());
    flushFrames();
    act(() => button('Start a new design')!.click());
    const dialog = document.querySelector('dialog[open]')!;
    expect(dialog.textContent).toContain(
      'Start a new design? This one stays in Continue my design.',
    );
    const cancel = [...dialog.querySelectorAll('button')].find((b) => nameOf(b) === 'Cancel')!;
    act(() => cancel.click());
    expect(exit).not.toHaveBeenCalled();
    act(() => button('Project')!.click());
    flushFrames();
    act(() => button('Start a new design')!.click());
    const go = [...document.querySelectorAll('dialog[open] button')].find(
      (b) => nameOf(b) === 'Start a new design',
    ) as HTMLButtonElement;
    act(() => go.click());
    expect(exit).toHaveBeenCalledOnce();
  });
});

describe('mode rule (D-BF-0115)', () => {
  it('switching calls onModeChange; the workspace and the editor hold no mode state', () => {
    const change = vi.fn();
    mount(
      <Editor
        planId="w10"
        initial={twoRooms()}
        underlayUrl={null}
        onExit={() => undefined}
        simpleAvailable
        mode="simple"
        onModeChange={change}
      />,
    );
    act(() => button('Advanced editing')!.click());
    expect(change).toHaveBeenCalledWith('advanced');
    // The mode came in as a prop and stayed: the editor did not switch itself.
    expect(button('Advanced editing')).not.toBeNull();
    for (const file of ['./Editor.tsx', './SimpleWorkspace.tsx', './SimpleTopBar.tsx']) {
      const src = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(src, file).not.toMatch(/useState<PlanMode>|readMode|writeMode/);
    }
  });
});
