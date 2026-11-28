// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDom } from './canvas/test-harness';
import { HOME_COPY, HOME_EXAMPLES, HomeAsk } from './HomeAsk';
import PlanStudioApp from './PlanStudioApp';
import { savePlan } from './store';

/**
 * BF-012: the Simple home screen, "What would you like to build?". The real `PlanStudioApp` (which
 * holds the mode and every start) and `HomeAsk` alone, read by accessible names.
 */

function oneRoom(name: string): PlanScene {
  return applyPlanCommand(createBlankPlan(name), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Kitchen',
    room_type: 'kitchen',
    source: 'user',
  });
}

function polyfillDialog() {
  const proto = window.HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
}

const nameOf = (el: Element) =>
  (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();

let root: Root | null = null;
let host: HTMLElement;

async function mount(node: React.ReactNode) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  // BF-080: the studio opens the browser store before its first screen shows.
  for (let i = 0; i < 6; i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
}

const buttons = () => [...document.querySelectorAll('button')];
const button = (name: string) => buttons().find((b) => nameOf(b) === name) ?? null;
const click = (name: string) => {
  const b = button(name);
  if (!b) throw new Error(`No button ${name}`);
  act(() => b.click());
};
const clickStarting = (start: string) => {
  const b = buttons().find((x) => nameOf(x).startsWith(start));
  if (!b) throw new Error(`No button starting ${start}`);
  act(() => b.click());
};
const ask = () => host.querySelector<HTMLTextAreaElement>('textarea')!;
const type = (area: HTMLTextAreaElement, text: string) =>
  act(() => {
    Reflect.set(HTMLTextAreaElement.prototype, 'value', text, area);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });

beforeEach(() => {
  installDom();
  polyfillDialog();
  window.localStorage.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

describe('home screen switch (BF-012)', () => {
  it('switch off keeps the PS-1 start screen', async () => {
    await mount(<PlanStudioApp />);
    expect(host.querySelector('h1')!.textContent).toBe('Plan your home, then make it real.');
    expect(host.textContent).not.toContain(HOME_COPY['home.title']);
    expect(button('New plan')).toBeTruthy();
    expect(buttons().some((b) => nameOf(b).startsWith('Generate from a brief'))).toBe(true);
  });

  it('switch on shows "What would you like to build?" in the sheet order, with no word Tatva AI', async () => {
    await mount(<PlanStudioApp simpleAvailable />);
    expect(host.querySelectorAll('h1')).toHaveLength(1);
    expect(host.querySelector('h1')!.textContent).toBe(HOME_COPY['home.title']);
    const text = host.textContent;
    const order = [
      HOME_COPY['home.title'],
      HOME_COPY['home.welcome'],
      HOME_COPY['home.ask_label'],
      HOME_COPY['home.submit'],
      ...HOME_EXAMPLES,
      HOME_COPY['home.upload'],
      HOME_COPY['home.examples'],
      HOME_COPY['home.other_ways'],
    ].map((s) => text.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text).not.toMatch(/\bAI\b/);
    expect(text).toContain(HOME_COPY['home.saving']);
    // The ask box: labelled, multi-line, 2,000 characters at most; the hint describes it.
    const area = ask();
    expect(host.querySelector(`label[for="${area.id}"]`)!.textContent).toBe(
      HOME_COPY['home.ask_label'],
    );
    expect(area.maxLength).toBe(2_000);
    expect(area.rows).toBeGreaterThanOrEqual(4);
    const hint = document.getElementById(area.getAttribute('aria-describedby')!.split(' ')[0]!);
    expect(hint!.textContent).toBe(HOME_COPY['home.ask_hint']);
    // Only one bronze button on the screen.
    expect(host.querySelectorAll('button[class*="btnPrimary"]')).toHaveLength(1);
    // "See examples" is a link to the examples page.
    const link = [...host.querySelectorAll('a')].find((a) => nameOf(a) === 'See examples');
    expect(link!.getAttribute('href')).toBe('/studio/plan/examples');
  });

  it('starts focus on the ask box when nothing is saved, on the heading otherwise', async () => {
    await mount(<PlanStudioApp simpleAvailable />);
    expect(document.activeElement).toBe(ask());
    act(() => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    await savePlan('p1', oneRoom('Our new home'));
    await mount(<PlanStudioApp simpleAvailable />);
    expect(document.activeElement).toBe(host.querySelector('h1'));
  });
});

describe('ask box (BF-012)', () => {
  it('a chip fills the box and moves focus to it, without submitting', async () => {
    const onAsk = vi.fn();
    await mount(
      <HomeAsk
        plans={[]}
        canSave
        onAsk={onAsk}
        onOpen={() => {}}
        onDelete={() => {}}
        onUpload={() => {}}
        onOtherWays={() => {}}
      />,
    );
    act(() => host.querySelector<HTMLButtonElement>('h1')!.focus());
    click(HOME_EXAMPLES[2]);
    expect(ask().value).toBe(HOME_EXAMPLES[2]);
    expect(document.activeElement).toBe(ask());
    expect(onAsk).not.toHaveBeenCalled();
  });

  it('an empty or blank submit shows the error, linked and announced, and does not proceed', async () => {
    const onAsk = vi.fn();
    await mount(
      <HomeAsk
        plans={[]}
        canSave
        onAsk={onAsk}
        onOpen={() => {}}
        onDelete={() => {}}
        onUpload={() => {}}
        onOtherWays={() => {}}
      />,
    );
    click(HOME_COPY['home.submit']);
    type(ask(), '   \n  ');
    click(HOME_COPY['home.submit']);
    expect(onAsk).not.toHaveBeenCalled();
    const area = ask();
    expect(area.getAttribute('aria-invalid')).toBe('true');
    const ids = area.getAttribute('aria-describedby')!.split(' ');
    const alert = document.getElementById(ids[1]!)!;
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toBe(HOME_COPY['home.error_empty']);
    // Typing clears it.
    type(area, 'A 2BHK flat');
    expect(alert.textContent).toBe('');
  });

  it('a valid submit calls onAsk with the words', async () => {
    const onAsk = vi.fn();
    await mount(
      <HomeAsk
        plans={[]}
        canSave
        onAsk={onAsk}
        onOpen={() => {}}
        onDelete={() => {}}
        onUpload={() => {}}
        onOtherWays={() => {}}
      />,
    );
    type(ask(), '  A 3BHK house on a 30 by 40 feet plot  ');
    click(HOME_COPY['home.submit']);
    expect(onAsk).toHaveBeenCalledWith('A 3BHK house on a 30 by 40 feet plot');
  });

  it('hands the words to the conversation; the wizard stays behind "Other ways to start" (BF-020)', async () => {
    await mount(<PlanStudioApp simpleAvailable />);
    type(ask(), 'Teen kamre ka ghar chahiye, ek pooja room bhi');
    click(HOME_COPY['home.submit']);
    await act(async () => {});
    const log = document.querySelector('[role="log"]')!;
    expect(log.textContent).toContain('Teen kamre ka ghar chahiye, ek pooja room bhi');
    expect(document.querySelector('dialog[open]')).toBeNull();
    // Back home, then "Other ways to start" and Generate: the Describe step starts empty.
    click('Back');
    click(HOME_COPY['home.other_ways']);
    clickStarting('Generate');
    expect(document.querySelector<HTMLTextAreaElement>('dialog[open] textarea')!.value).toBe('');
  });

  it('shows markup as text, never as HTML', async () => {
    await mount(<PlanStudioApp simpleAvailable />);
    const markup = '<b>bold</b><img src=x onerror=alert(1)>';
    type(ask(), markup);
    click(HOME_COPY['home.submit']);
    await act(async () => {});
    expect(document.querySelector('[role="log"]')!.textContent).toContain(markup);
    expect(document.querySelector('b, img')).toBeNull();
  });

  it('says when this browser cannot save', async () => {
    await mount(
      <HomeAsk
        plans={[]}
        canSave={false}
        onAsk={() => {}}
        onOpen={() => {}}
        onDelete={() => {}}
        onUpload={() => {}}
        onOtherWays={() => {}}
      />,
    );
    expect(host.textContent).toContain(HOME_COPY['home.saving_blocked']);
    expect(host.textContent).not.toContain(HOME_COPY['home.saving']);
  });
});

describe('other starts (BF-012)', () => {
  it('"Other ways to start" opens the choose dialog with every PS-1 start and the file', async () => {
    await mount(<PlanStudioApp simpleAvailable />);
    click(HOME_COPY['home.other_ways']);
    const dialog = document.querySelector('dialog[open]')!;
    expect(dialog.textContent).toContain('Start a plan');
    for (const name of ['GenerateFrom a brief', 'UploadPNG, JPG, PDF', 'BlankDraw it yourself'])
      expect(dialog.querySelector('button') && button(name)).toBeTruthy();
    click('Open a Tatva plan file');
    expect(document.querySelector('dialog[open]')!.textContent).toContain(
      'Choose a .tatva-plan.json file',
    );
  });

  it('"Upload a plan I have" opens the upload dialog', async () => {
    await mount(<PlanStudioApp simpleAvailable />);
    click(HOME_COPY['home.upload']);
    expect(document.querySelector('dialog[open]')!.textContent).toContain('Upload a floor plan');
  });
});

describe('Continue my design (BF-012)', () => {
  it('is hidden with no saved plan', async () => {
    await mount(<PlanStudioApp simpleAvailable />);
    expect(button(HOME_COPY['home.continue'])).toBeNull();
  });

  it('Continue lists saved projects', async () => {
    await savePlan('p1', oneRoom('Our new home'));
    await savePlan('p2', oneRoom('<i>Second</i> home'));
    await mount(<PlanStudioApp simpleAvailable />);
    const more = button(HOME_COPY['home.continue'])!;
    expect(more.getAttribute('aria-expanded')).toBe('false');
    click(HOME_COPY['home.continue']);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const items = [...host.querySelectorAll('li')].filter((li) => li.querySelector('svg[role]'));
    // Newest first; the names are text, never markup.
    expect(items.map((li) => li.querySelector('span')!.textContent)).toEqual([
      '<i>Second</i> home',
      'Our new home',
    ]);
    expect(host.querySelector('i')).toBeNull();
    const today = new Date().toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    expect(items[0]!.textContent).toContain(`Last changed ${today}`);
    expect(host.textContent).toContain(HOME_COPY['save.device']);
    // Open goes to the editor, as today.
    click('Open Our new home');
    expect(host.querySelector('input[aria-label="Plan name"]')).toBeTruthy();
  });

  it('keeps the "could not be read" handling for a damaged saved plan', async () => {
    await savePlan('p1', oneRoom('Fine'));
    window.localStorage.setItem('tatva.plans.plan.v1.p1', '{"broken":true}');
    await mount(<PlanStudioApp simpleAvailable />);
    click(HOME_COPY['home.continue']);
    expect(host.textContent).toContain(HOME_COPY['home.unreadable']);
    expect(button('Open Fine')!.disabled).toBe(true);
  });
});
