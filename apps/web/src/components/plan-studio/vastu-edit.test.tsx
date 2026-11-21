// @vitest-environment jsdom
import type { PlanScene, RoomType } from '@tatva/contracts';
import {
  applyPlanCommand,
  createBlankPlan,
  DEFAULT_BRIEF,
  evaluateVastu,
  VASTU_EDIT_COPY,
  VASTU_NO_DIRECTION_TEXT,
  vastuWordingOk,
} from '@tatva/design';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushFrames, installDom } from './canvas/test-harness';
import { EDIT_UI_COPY } from './conversation/workspace-edits';
import { PREVIEW_COPY } from './ChangePreview';
import { Editor } from './Editor';
import { assertNoAiWord, HONESTY_LABELS } from './honesty';
import type { PlanMode } from './prefs';
import { openFreshStore } from './store-test-utils';

/**
 * BF-194 section 15 (web): Vastu edits in words in the Simple workspace. The chip and typed words
 * give the one preview with "What changes", Vastu before and after and the changed preferences;
 * "Show the other choice" previews the next one; Apply is one undo step and Cancel changes
 * nothing; Vastu off and no direction ask with their buttons; a search that runs out of time shows
 * the error words with Try again. No text on this path says "AI" outside the honest labels.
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

let root: Root | null = null;
let host: HTMLElement;

function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  flushFrames();
}

/** A 12 m square home of nine 4 m rooms (test sizes only); pooja south-west, master bedroom
 * north-east, kitchen north-west: all three default preferences do not match (north up). */
const CELLS: [string, RoomType, number, number][] = [
  ['Kitchen', 'kitchen', 0, 0],
  ['Bedroom 3', 'bedroom', 1, 0],
  ['Master bedroom', 'master_bedroom', 2, 0],
  ['Bathroom', 'bathroom', 0, 1],
  ['Living', 'living', 1, 1],
  ['Study', 'study', 2, 1],
  ['Pooja', 'pooja', 0, 2],
  ['Dining', 'dining', 1, 2],
  ['Bedroom 2', 'bedroom', 2, 2],
];
const home = (vastu = true, facing: PlanScene['facing'] = 'north'): PlanScene => {
  let p = createBlankPlan('Our home', { width_mm: 12_000, depth_mm: 12_000, source: 'user' });
  for (const [name, type, cx, cy] of CELLS)
    p = applyPlanCommand(p, {
      type: 'add_rect_room',
      x_mm: cx * 4_000,
      y_mm: cy * 4_000,
      w_mm: 4_000,
      h_mm: 4_000,
      name,
      room_type: type,
    });
  return { ...p, facing, brief: { ...DEFAULT_BRIEF, vastu, extras: ['pooja'] } };
};

function Host({ initial }: { initial: PlanScene }) {
  const [mode, setMode] = useState<PlanMode>('simple');
  return (
    <Editor
      planId="p-vastu"
      initial={initial}
      underlayUrl={null}
      onExit={() => undefined}
      simpleAvailable
      mode={mode}
      onModeChange={setMode}
    />
  );
}

const conv = () => host.querySelector<HTMLElement>('section[data-layout]')!;
const field = () => conv().querySelector('textarea')!;
const preview = () => conv().querySelector<HTMLElement>('[data-testid="edit-preview"]');

async function settle() {
  // BF-196 item 8: up to about 5 s under load; it stops as soon as the work is done.
  for (let i = 0; i < 500; i++) {
    await wait(10);
    if (!conv().querySelector('[data-testid="vastu-working"]')) break;
  }
}

async function say(words: string) {
  for (let i = 0; i < 100 && conv().querySelector('[data-testid="composer-hold"]'); i++)
    await wait(10);
  const t = field();
  act(() => {
    Reflect.set(HTMLTextAreaElement.prototype, 'value', words, t);
    t.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => button('Send')!.click());
  await settle();
}

const lastTatva = () =>
  [...conv().querySelectorAll('li')].filter((li) => li.textContent?.startsWith('Tatva')).at(-1)!;

beforeEach(async () => {
  // A still clock: the search's time budget never runs out under a busy test run (the budget
  // itself is tested in `improve.test.ts` and in the last test here).
  vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
  installDom();
  polyfillDialog();
  window.localStorage.clear();
  await openFreshStore();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  vi.restoreAllMocks();
});

describe('BF-194 Vastu edits in the Simple workspace', () => {
  it('the chip previews a Vastu change: What changes, before and after, the other choice', async () => {
    const plan = home();
    expect(evaluateVastu(plan, { vastu_mode: 'follow' }).label).toBe('Needs attention');
    mount(<Host initial={plan} />);
    const chip = button(VASTU_EDIT_COPY.chip);
    expect(chip).not.toBeNull();
    act(() => chip!.click());
    await settle();
    const p = preview()!;
    expect(p).not.toBeNull();
    const text = p.textContent ?? '';
    expect(text).toContain(PREVIEW_COPY['preview.what_changes']);
    expect(p.querySelector('[data-testid="preview-vastu-line"]')?.textContent).toBe(
      'Vastu: Mostly aligned, was Some considerations.',
    );
    expect(text).toContain('Pooja room: Matches, was Does not match.');
    expect(text).toContain(HONESTY_LABELS.ruleReader);
    assertNoAiWord(text);
    for (const line of [...p.querySelectorAll('p, li')].map((x) => x.textContent ?? ''))
      expect(vastuWordingOk(line), line).toBe(true);
    const first = p.querySelector('[data-testid="preview-summary"]')?.textContent;
    expect(text).toMatch(/Choice 1 of [23]/);
    act(() => button(PREVIEW_COPY['preview.other_choice'])!.click());
    const second = preview()!;
    expect(second.textContent).toMatch(/Choice 2 of [23]/);
    expect(second.querySelector('[data-testid="preview-summary"]')?.textContent).not.toBe(first);
    // The chip waits while a preview is open.
    expect(button(VASTU_EDIT_COPY.chip)).toBeNull();
  });

  it('Cancel changes nothing; Apply is one undo step', async () => {
    const plan = home();
    mount(<Host initial={plan} />);
    await say('make this more Vastu friendly');
    expect(preview()).not.toBeNull();
    act(() => button('Cancel')!.click());
    expect(lastTatva().textContent).toContain(EDIT_UI_COPY['edit.discarded']);
    await say('check the pooja room placement');
    expect(lastTatva().textContent).toContain('Pooja room: Does not match.');
    await say('make this more Vastu friendly');
    act(() => button('Apply')!.click());
    await wait(50);
    expect(lastTatva().textContent).toContain(EDIT_UI_COPY['edit.done_plan']);
    await say('check the pooja room placement');
    expect(lastTatva().textContent).toContain('Pooja room: Matches.');
  });

  it('no change helps: the section 8 words and reasons; the chip rests until the design changes', async () => {
    let p = createBlankPlan('Kept pooja', { width_mm: 12_000, depth_mm: 12_000, source: 'user' });
    for (const [name, type, cx, cy] of [
      ['Kitchen', 'kitchen', 2, 2],
      ['Master bedroom', 'master_bedroom', 0, 2],
      ['Pooja', 'pooja', 1, 0],
      ['Study', 'study', 2, 0],
      // BF-195: the living room in the east, so VR-ROOM-01 matches and only the pooja room is out.
      ['Living', 'living', 2, 1],
    ] as [string, RoomType, number, number][])
      p = applyPlanCommand(p, {
        type: 'add_rect_room',
        x_mm: cx * 4_000,
        y_mm: cy * 4_000,
        w_mm: 4_000,
        h_mm: 4_000,
        name,
        room_type: type,
      });
    mount(<Host initial={{ ...p, facing: 'north', brief: { ...DEFAULT_BRIEF, vastu: true } }} />);
    await say('keep the pooja room');
    act(() => button('Apply')!.click());
    // BF-196 item 8: the chip is waited for (up to 5 s) rather than a fixed 50 ms, so a loaded
    // machine does not fail it; what is checked is unchanged.
    for (let i = 0; i < 500 && !button(VASTU_EDIT_COPY.chip); i++) await wait(10);
    expect(button(VASTU_EDIT_COPY.chip)).not.toBeNull();
    act(() => button(VASTU_EDIT_COPY.chip)!.click());
    await settle();
    for (
      let i = 0;
      i < 500 && !(lastTatva().textContent ?? '').includes(VASTU_EDIT_COPY.no_help);
      i++
    )
      await wait(10);
    const t = lastTatva().textContent ?? '';
    expect(t).toContain(VASTU_EDIT_COPY.no_help);
    expect(t).toContain('Pooja room in the north-east: you asked to keep the pooja.');
    expect(preview()).toBeNull();
    expect(button(VASTU_EDIT_COPY.chip)).toBeNull();
  }, 20_000);

  it('a check explains from the rule table and shows no preview', async () => {
    mount(<Host initial={home()} />);
    await say('check the master bedroom placement');
    expect(preview()).toBeNull();
    const t = lastTatva().textContent ?? '';
    expect(t).toContain("From Tatva's rule table");
    expect(t).toContain('Master bedroom: Does not match.');
    // BF-195 (D-BF-1955): a percentage is the guarantee refusal, with the check run.
    await say('is my home 100% Vastu?');
    expect(lastTatva().textContent).toContain(VASTU_EDIT_COPY.certify_never);
    expect(lastTatva().textContent).toMatch(/\d+ of \d+ preferences checked match\./);
    await say('is my home fully Vastu?');
    expect(lastTatva().textContent).toContain(VASTU_EDIT_COPY.certainty);
  });

  it('Vastu off asks to turn it on, with its buttons', async () => {
    mount(<Host initial={home(false)} />);
    expect(button(VASTU_EDIT_COPY.chip)).toBeNull();
    await say('improve vastu');
    expect(lastTatva().textContent).toContain(VASTU_EDIT_COPY.mode_off);
    expect(button(VASTU_EDIT_COPY.turn_on)).not.toBeNull();
    expect(button(VASTU_EDIT_COPY.not_now)).not.toBeNull();
    act(() => button(VASTU_EDIT_COPY.turn_on)!.click());
    await settle();
    expect(lastTatva().textContent).toContain(EDIT_UI_COPY['vastu.turned_on']);
  });

  it('no direction asks with the BF-191 words and offers the compass', async () => {
    mount(<Host initial={home(true, null)} />);
    await say('make it as per vastu');
    expect(lastTatva().textContent).toContain(VASTU_NO_DIRECTION_TEXT);
    act(() => button(VASTU_EDIT_COPY.show_compass)!.click());
    await settle();
    expect(lastTatva().textContent).toContain(EDIT_UI_COPY['vastu.compass_help']);
    expect(conv().querySelector('[role="slider"], input[type="number"]')).not.toBeNull();
  });

  it('a search that runs out of time keeps the design and offers Try again', async () => {
    mount(<Host initial={home()} />);
    let t = 0;
    vi.restoreAllMocks();
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => (t += 1_000));
    await say('make this more Vastu friendly');
    const err = conv().querySelector('[data-testid="vastu-error"]');
    expect(err?.textContent).toContain(VASTU_EDIT_COPY.error);
    expect(preview()).toBeNull();
    spy.mockReturnValue(1_700_000_000_000);
    act(() => button(EDIT_UI_COPY['vastu.retry'])!.click());
    expect(preview()).not.toBeNull();
  });
});
