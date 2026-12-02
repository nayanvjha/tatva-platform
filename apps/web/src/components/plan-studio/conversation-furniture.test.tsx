// @vitest-environment jsdom
import type { PlanToolCall } from '@tatva/contracts';
import {
  applyPlanCommand,
  createBlankPlan,
  DEFAULT_BRIEF,
  FURNITURE_COPY,
  FURNITURE_SUGGESTIONS,
  parsePlacementConfig,
  SANITARY_ESTIMATE_LINE,
} from '@tatva/design';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushFrames, installDom } from './canvas/test-harness';
import { FurnishPreviewList } from './ChangePreview';
import { MessageList } from './conversation/MessageList';
import { buildPreview, EDIT_UI_COPY, pieceAfter } from './conversation/workspace-edits';
import { Editor } from './Editor';
import { FurnitureFlag } from './furniture-flag';
import { assertNoAiWord, HONESTY_LABELS } from './honesty';
import type { PlanMode } from './prefs';
import { openFreshStore } from './store-test-utils';
import { changedText } from './UndoToast';

/**
 * BF-091 sections 8, 9 and 15: furniture by words in the Simple workspace. "add a double bed"
 * shows the preview ("Add Double bed to Bedroom 1", the piece line, "Generic, not a real
 * product"), Apply adds it with the toast "Added Double bed.", and "turn it" turns that piece; a
 * piece that does not fit is a held preview with the engine's reason; "furnish the bedroom"
 * lists its pieces; with the switch off, furniture words get "Furniture is not available in this
 * version yet."; and no text on this path says "AI" except the exact label.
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

/** A bedroom 4,000 by 3,600 mm and a small 1,800 by 2,000 mm study. */
const home = () => {
  let p = createBlankPlan('Our home');
  const room = (name: string, type: 'bedroom' | 'study', x: number, w: number, h: number) =>
    (p = applyPlanCommand(p, {
      type: 'add_rect_room',
      x_mm: x,
      y_mm: 0,
      w_mm: w,
      h_mm: h,
      name,
      room_type: type,
      source: 'ai_estimate',
    }));
  room('Bedroom 1', 'bedroom', 0, 4_000, 3_600);
  room('Study', 'study', 4_000, 1_800, 2_000);
  return { ...p, brief: { ...DEFAULT_BRIEF } };
};

function Host({ planId, furniture }: { planId: string; furniture: boolean }) {
  const [mode, setMode] = useState<PlanMode>('simple');
  return (
    <FurnitureFlag.Provider value={furniture}>
      <Editor
        planId={planId}
        initial={home()}
        underlayUrl={null}
        onExit={() => undefined}
        simpleAvailable
        mode={mode}
        onModeChange={setMode}
      />
    </FurnitureFlag.Provider>
  );
}

const conv = () => host.querySelector<HTMLElement>('section[data-layout]')!;
const field = () => conv().querySelector('textarea')!;
async function say(words: string) {
  for (let i = 0; i < 100 && conv().querySelector('[data-testid="composer-hold"]'); i++)
    await wait(10);
  const t = field();
  act(() => {
    Reflect.set(HTMLTextAreaElement.prototype, 'value', words, t);
    t.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => button('Send')!.click());
  await wait(10);
}
const lastTatva = () =>
  [...conv().querySelectorAll('li')].filter((li) => li.textContent?.startsWith('Tatva')).at(-1)!;
const preview = () => conv().querySelector<HTMLElement>('[data-testid="edit-preview"]');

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

describe('BF-091 preview pieces and helpers', () => {
  const opts = { selection: [], level_id: null, units: 'imperial' as const, locks: [] };
  const place = (item: string, room: string): PlanToolCall =>
    ({ name: 'place_furniture', args: { item, room: { name: room } } }) as PlanToolCall;

  it('a placement lists the piece and the generic badge', () => {
    const b = buildPreview(
      [place('bed_double', 'Bedroom 1')],
      home(),
      'add a double bed',
      opts,
      'x',
    );
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(b.preview.blocked).toBeNull();
    expect(b.preview.proposal?.summary).toBe('Add Double bed to Bedroom 1');
    expect(b.preview.pieces[0]).toMatch(
      /^Double bed, 4 ft 5 in x 6 ft 5 in, against the \w+ wall$/,
    );
    expect(b.preview.pieces).toContain('Generic, not a real product');
  });

  it('a piece that does not fit is held, with the engine numbers as the reason', () => {
    const b = buildPreview([place('bed_king', 'Study')], home(), 'add a king-size bed', opts, 'x');
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(b.preview.commands).toEqual([]);
    expect(b.preview.blocked).toMatch(
      /^A King-size bed needs .+ Study is .+, so it does not fit\./,
    );
    expect(b.preview.pieces).toEqual([]);
  });

  it('IE-M1b: a real product that does not fit lists the verified ones that do, nothing swapped', () => {
    const bed = (id: string, product: string, w: number, d: number, verified = true) => ({
      catalogue_id: `${id}0000000-0000-4000-8000-000000000000`,
      product_id: `${id}0000000-0000-4000-8000-00000000000a`,
      brand: 'Example Maker',
      product,
      variant_label: 'One',
      category: 'bed' as const,
      width_mm: w,
      depth_mm: d,
      height_mm: 900,
      front_access: 'none' as const,
      verified,
    });
    const catalogue = [
      bed('a', 'Giant bed', 9_000, 9_000),
      bed('b', 'Single bed', 1_000, 2_000),
      bed('c', 'Demo single', 1_000, 2_000, false),
    ];
    const call = {
      name: 'place_furniture',
      args: { item: { catalogue_id: catalogue[0]!.catalogue_id }, room: { name: 'Bedroom 1' } },
    } as PlanToolCall;
    const b = buildPreview([call], home(), 'add the giant bed', { ...opts, catalogue }, 'x');
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(b.preview.commands).toEqual([]);
    expect(b.preview.blocked).toBeTruthy();
    expect(b.preview.pieces[0]).toBe('Real products that fit here:');
    expect(b.preview.pieces.slice(1).map((l) => l.split(' (')[0])).toEqual([
      'Example Maker Single bed',
    ]);
  });

  it('IE-M1e: with the bathroom set on, "furnish the bathroom" lists its pieces and says the sizes are estimates', () => {
    const bath = applyPlanCommand(createBlankPlan('Bath'), {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 2_400,
      h_mm: 1_800,
      name: 'Bathroom',
      room_type: 'bathroom',
    });
    const call = {
      name: 'furnish_room',
      args: { room: { name: 'Bathroom' }, style: 'standard' },
    } as PlanToolCall;
    const off = buildPreview([call], bath, 'furnish the bathroom', opts, 'x');
    expect(off.ok).toBe(false);
    const placement = parsePlacementConfig('clearance,free_standing,bathroom_set');
    const on = buildPreview([call], bath, 'furnish the bathroom', { ...opts, placement }, 'x');
    expect(on.ok).toBe(true);
    if (!on.ok) return;
    expect(on.preview.commands.length).toBeGreaterThan(0);
    expect(on.preview.pieces).toContain(SANITARY_ESTIMATE_LINE);
  });

  it('IE-M1c: with clearance on, a double bed goes to a spot with walking space', () => {
    const call = place('bed_double', 'Bedroom 1');
    const at = (b: ReturnType<typeof buildPreview>) =>
      b.ok ? JSON.stringify(b.preview.commands) : null;
    const off = at(buildPreview([call], home(), 'add a double bed', opts, 'x'));
    const placement = parsePlacementConfig('clearance');
    const on = at(buildPreview([call], home(), 'add a double bed', { ...opts, placement }, 'x'));
    expect(off).not.toBeNull();
    expect(on).not.toBeNull();
    expect(on).not.toEqual(off);
  });

  it('pieceAfter: the piece "it" means after Apply', () => {
    expect(
      pieceAfter([{ type: 'add_furniture', key: 'bed_king', room_id: 'r', id: 'f3' }], null),
    ).toBe('f3');
    expect(pieceAfter([{ type: 'rotate_furniture', id: 'f2', rotation_deg: 90 }], 'f3')).toBe('f2');
    expect(pieceAfter([{ type: 'remove_furniture', id: 'f2' }], 'f2')).toBeNull();
    expect(pieceAfter([{ type: 'update_room', id: 'room1', name: 'X' }], 'f2')).toBeNull();
  });

  it('the undo toast says "Added {label}." for a placement', () => {
    expect(changedText('Added King-size bed.')).toBe('Added King-size bed.');
    expect(changedText('Kitchen 1 ft wider.')).toBe('Changed: Kitchen 1 ft wider.');
  });

  it('FurnishPreviewList and the furniture "not understood" sentence', () => {
    mount(
      <FurnishPreviewList
        pieces={[
          'Bed, 1 x 2, against the left wall',
          'Could not fit: Sofa. Too big.',
          'Generic, not a real product',
        ]}
      />,
    );
    expect(host.querySelectorAll('[data-testid="preview-pieces"] li')).toHaveLength(2);
    expect(host.querySelector('[data-testid="preview-generic"]')!.textContent).toBe(
      'Generic, not a real product',
    );
    act(() => root!.unmount());
    root = null;
    mount(
      <MessageList
        turns={[
          {
            id: 't1',
            at: '2026-11-16T00:00:00.000Z',
            from: 'tatva',
            text: '',
            result: {
              kind: 'not_understood',
              reader: 'rule',
              suggestions: [...FURNITURE_SUGGESTIONS],
            },
          },
        ]}
        onChoose={() => undefined}
      />,
    );
    expect(host.textContent).toContain(FURNITURE_COPY.not_understood);
    expect(host.textContent).toContain(HONESTY_LABELS.ruleReader);
  });
});

describe('BF-091 furniture by words in the Simple workspace', () => {
  it('add, Apply with the toast, then "turn it"; no Tatva AI word outside the label', async () => {
    mount(<Host planId="fw1" furniture />);
    await wait(20);
    await say('add a double bed to bedroom 1');
    const card = preview();
    expect(card, conv().textContent ?? '').not.toBeNull();
    expect(card!.querySelector('[data-testid="preview-summary"]')!.textContent).toBe(
      'Add Double bed to Bedroom 1',
    );
    expect(card!.querySelector('[data-testid="preview-pieces"]')!.textContent).toMatch(
      /Double bed, /,
    );
    expect(card!.textContent).toContain('Generic, not a real product');
    expect(lastTatva().textContent).toContain(HONESTY_LABELS.ruleReader);
    assertNoAiWord(conv().textContent ?? '');
    act(() => button(EDIT_UI_COPY['edit.apply'])!.click());
    await wait(20);
    expect(host.querySelector('[data-testid="undo-toast"]')?.textContent).toContain(
      'Added Double bed.',
    );
    await say('turn it');
    expect(preview()?.querySelector('[data-testid="preview-summary"]')?.textContent).toBe(
      'Turn the double bed a quarter turn',
    );
  });

  it('a piece that does not fit shows the reason with Apply off', async () => {
    mount(<Host planId="fw2" furniture />);
    await wait(20);
    await say('add a king-size bed to the study');
    const card = preview()!;
    expect(card.querySelector('[data-testid="preview-blocked"]')!.textContent).toMatch(
      /so it does not fit/,
    );
    expect(button(EDIT_UI_COPY['edit.apply'])!.disabled).toBe(true);
  });

  it('"furnish the bedroom" lists each piece', async () => {
    mount(<Host planId="fw3" furniture />);
    await wait(20);
    await say('furnish the bedroom');
    expect(preview()!.querySelector('[data-testid="preview-summary"]')!.textContent).toBe(
      'Furnish Bedroom 1 with 3 pieces',
    );
    expect(preview()!.querySelectorAll('[data-testid="preview-pieces"] li')).toHaveLength(3);
  });

  it('with the switch off, a furniture sentence gets the switch-off line', async () => {
    mount(<Host planId="fw4" furniture={false} />);
    await wait(20);
    await say('add a double bed to bedroom 1');
    expect(lastTatva().textContent).toContain(FURNITURE_COPY.switch_off);
    expect(preview()).toBeNull();
  });
});
