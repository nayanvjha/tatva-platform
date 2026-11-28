// @vitest-environment jsdom
import type { BudgetBand, PlanScene } from '@tatva/contracts';
import {
  applyPlanCommand,
  createBlankPlan,
  DEFAULT_BRIEF,
  ESTIMATE_COPY,
  estimateView,
  generatePlans,
} from '@tatva/design';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushFrames, installDom } from './canvas/test-harness';
import { Editor } from './Editor';
import { EstimateView } from './EstimateView';
import { assertNoAiWord } from './honesty';
import type { PlanMode } from './prefs';
import { openFreshStore } from './store-test-utils';

/**
 * BF-130 section 15 (web): "What it takes to build your home". The copy and sections, building
 * and interior apart, the budget states and "Change", the four labels, no money in any rendered
 * text, "price" only inside "Vendor-confirmed price", no "AI" outside the honesty labels, and the
 * cost question in the Simple workspace opening the view with the rule-based reply.
 */

/** `MONEY_RE` exactly as `packages/ai/src/hooks.ts` builds it (rebuilt from that file's text). */
function moneyRe(): RegExp {
  const src = readFileSync(join(__dirname, '../../../../../packages/ai/src/hooks.ts'), 'utf8');
  const m = /const BUDGET_RE =\s*\/(.+)\/i;/.exec(src);
  if (!m) throw new Error('BUDGET_RE not found in packages/ai/src/hooks.ts');
  return new RegExp(
    `${new RegExp(m[1]!, 'i').source.replace(String.raw`|\bbudget\b`, '')}|लाख|करोड़`,
    'i',
  );
}
const MONEY: readonly RegExp[] = [
  moneyRe(),
  /₹/,
  /\bRs\.?\s?\d/i,
  /\bINR\b/i,
  /lakh/i,
  /crore/i,
  /per sq/i,
];

/** Every text node on its own (a quantity cell is not joined to the item beside it). */
function textNodes(root: Node): string[] {
  const out: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.textContent?.trim();
    if (t) out.push(t);
  }
  return out;
}

function expectNoMoney(root: Node) {
  for (const t of textNodes(root))
    for (const re of MONEY) expect(re.test(t), `${re}: ${t}`).toBe(false);
  for (const el of (root as Element).querySelectorAll?.('[aria-label]') ?? [])
    for (const re of MONEY) expect(re.test(el.getAttribute('aria-label')!)).toBe(false);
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

function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  flushFrames();
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const generated = (): PlanScene => {
  const res = generatePlans(DEFAULT_BRIEF);
  if (!res.ok) throw new Error('generator refused');
  return res.variants[0]!.scene;
};

function Panel({
  scene,
  budget = 'unknown',
  phone = false,
  onBudget = () => undefined,
  onSmaller,
}: {
  scene: PlanScene;
  budget?: BudgetBand;
  phone?: boolean;
  onBudget?: (b: BudgetBand, label: string) => void;
  onSmaller?: () => void;
}) {
  const [band, setBand] = useState<BudgetBand>(budget);
  return (
    <EstimateView
      view={estimateView(scene, { budget: band }, { units: 'imperial' })}
      title="Our home"
      phone={phone}
      onBudget={(b, label) => {
        setBand(b);
        onBudget(b, label);
      }}
      {...(onSmaller ? { onSmaller } : {})}
    />
  );
}

const view = () => host.querySelector<HTMLElement>('[data-testid="estimate-view"]')!;
const headings = (tag: string) =>
  [...view().querySelectorAll(tag)].map((h) => h.textContent?.trim());

describe('BF-130 estimate view (web)', () => {
  beforeEach(() => installDom());

  it('shows the rupee line first, the sections, building and interior apart', () => {
    mount(<Panel scene={generated()} />);
    expect(view().querySelector('[data-testid="estimate-rupee-line"]')!.textContent).toBe(
      'Rupee estimates arrive once rate data is approved',
    );
    expect(view().firstElementChild!.textContent).toBe(ESTIMATE_COPY.rupee_line);
    expect(headings('h3')).toEqual([
      'Building work',
      'Interior work',
      'About your home',
      'What these words mean',
    ]);
    const building = view().querySelector('section[aria-labelledby]')!;
    expect(building.querySelector('h4')!.textContent).toBe('Walls and masonry');
    // No furniture in a generated plan: interior says so.
    expect(view().textContent).toContain('No furniture placed yet.');
    // Every line carries the label; tables have headers.
    const rows = view().querySelectorAll('tbody tr');
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.textContent).toContain('Rule-calculated quantity');
    expect([...view().querySelectorAll('thead th')].every((th) => th.getAttribute('scope'))).toBe(
      true,
    );
    expect(view().textContent).toMatch(/sq ft/);
  });

  it('names the four labels with their meanings and availability', () => {
    mount(<Panel scene={generated()} />);
    const words = [...view().querySelectorAll('dl > div')].map((d) =>
      d.textContent.replace(/\s+/g, ' ').trim(),
    );
    expect(words).toEqual([
      "Rule-calculated quantity: measured from your plan by Tatva's rules. Available now",
      'Indicative estimate: a rupee range from approved rate data. Not available yet. After rate data is approved',
      'Vendor-confirmed price: an amount a seller has confirmed for a product. Not available yet. After products and partners are set up',
      'Professional quotation: a written quotation from your architect or contractor. From your architect or contractor',
    ]);
  });

  it('shows each budget state as a choice; Change picks one of three on the existing enum', () => {
    const picked = vi.fn();
    const line = () => host.querySelector('[data-testid="estimate-budget"] p')!.textContent;
    for (const [band, label] of [
      ['unknown', 'Not chosen yet'],
      ['essential', 'Budget-friendly'],
      ['comfort', 'Balanced'],
      ['premium', 'Premium'],
      ['luxury', 'Premium'],
    ] as const) {
      mount(<Panel scene={generated()} budget={band} />);
      expect(line()).toBe(`Your budget choice: ${label}. Your choice, used later for estimates.`);
      act(() => root?.unmount());
      document.body.innerHTML = '';
    }
    mount(<Panel scene={generated()} onBudget={picked} />);
    act(() => button('Change')!.click());
    const radios = [...view().querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((r) => r.parentElement!.textContent)).toEqual([
      'Budget-friendly',
      'Balanced',
      'Premium',
    ]);
    act(() => radios[1]!.click());
    expect(picked).toHaveBeenCalledWith('comfort', 'Balanced');
    expect(line()).toBe('Your budget choice: Balanced. Your choice, used later for estimates.');
  });

  it('has no money in any rendered text, at either width, for every budget', () => {
    let scene = generated();
    scene = applyPlanCommand(scene, {
      type: 'set_wall_source',
      ids: [scene.walls[0]!.id],
      source: 'ai_estimate',
    });
    for (const phone of [false, true])
      for (const budget of ['unknown', 'essential', 'comfort', 'premium', 'luxury'] as const) {
        mount(<Panel scene={scene} budget={budget} phone={phone} onSmaller={() => undefined} />);
        expectNoMoney(view());
        expect(view().textContent).toContain(ESTIMATE_COPY.caution);
        act(() => root?.unmount());
        document.body.innerHTML = '';
      }
  });

  it('says "price" only inside "Vendor-confirmed price", and "Tatva AI" only in honesty labels', () => {
    mount(<Panel scene={generated()} onSmaller={() => undefined} />);
    act(() => button('Change')!.click());
    const text = view().textContent;
    expect(text.split('Vendor-confirmed price').join('')).not.toMatch(/price/i);
    assertNoAiWord(text);
  });

  it('the component file holds no money words', () => {
    const src = readFileSync(join(__dirname, 'EstimateView.tsx'), 'utf8');
    for (const line of src.split('\n'))
      for (const re of MONEY) expect(re.test(line), `${re}: ${line}`).toBe(false);
  });

  it('on a phone the tables are lists; an empty plan says to make a design first', () => {
    mount(<Panel scene={generated()} phone />);
    expect(view().querySelector('table')).toBeNull();
    expect(view().querySelectorAll('li').length).toBeGreaterThan(0);
    act(() => root?.unmount());
    document.body.innerHTML = '';
    mount(<Panel scene={createBlankPlan('Blank')} />);
    expect(view().textContent).toContain('Make or open a design first.');
    expect(button('Download quantities')).toBeNull();
  });

  it('Download quantities makes the DS-056 CSV; a failure says so', () => {
    const made: string[] = [];
    const url = vi.fn((b: Blob) => {
      made.push(b.type);
      return 'blob:x';
    });
    Object.assign(URL, { createObjectURL: url, revokeObjectURL: () => undefined });
    const smaller = vi.fn();
    mount(<Panel scene={generated()} onSmaller={smaller} />);
    act(() => button('Download quantities')!.click());
    expect(made).toEqual(['text/csv;charset=utf-8']);
    expect(view().querySelector('[role="alert"]')).toBeNull();
    Object.assign(URL, {
      createObjectURL: () => {
        throw new Error('no');
      },
    });
    act(() => button('Download quantities')!.click());
    expect(view().querySelector('[role="alert"]')!.textContent).toBe(
      'The file could not be made. Try again.',
    );
    act(() => button('See a smaller design')!.click());
    expect(smaller).toHaveBeenCalledOnce();
  });
});

describe('BF-130 the cost question in the Simple workspace', () => {
  beforeEach(async () => {
    installDom();
    polyfillDialog();
    window.localStorage.clear();
    await openFreshStore();
  });

  function Host() {
    const [mode, setMode] = useState<PlanMode>('simple');
    return (
      <Editor
        planId="bf130"
        initial={{ ...generated(), brief: { ...DEFAULT_BRIEF } }}
        underlayUrl={null}
        onExit={() => undefined}
        simpleAvailable
        mode={mode}
        onModeChange={setMode}
      />
    );
  }

  const conv = () => host.querySelector<HTMLElement>('section[data-layout]')!;
  async function say(words: string) {
    const t = conv().querySelector('textarea')!;
    act(() => {
      Reflect.set(HTMLTextAreaElement.prototype, 'value', words, t);
      t.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => button('Send')!.click());
    await wait(20);
  }
  const dialogOpen = () =>
    [...document.querySelectorAll('dialog[open]')].find((d) =>
      d.textContent?.includes(ESTIMATE_COPY.title),
    ) ?? null;

  it.each(['how much will it cost?', 'budget kitna lagega', 'कितना खर्चा होगा'])(
    '"%s" opens the view with the rule-based reply',
    async (words) => {
      mount(<Host />);
      await wait(20);
      expect(dialogOpen()).toBeNull();
      await say(words);
      expect(dialogOpen()).not.toBeNull();
      expect(conv().textContent).toContain(ESTIMATE_COPY.reply);
      // An answer resting on a source reads "From Tatva's rule table" (the DS-056 quantity rules).
      expect(conv().textContent).toContain("From Tatva's rule table");
      assertNoAiWord(conv().textContent);
      expectNoMoney(dialogOpen()!);
    },
  );

  it('the chip and the Project menu open it too', async () => {
    mount(<Host />);
    await wait(20);
    const chip = button(ESTIMATE_COPY.entry, conv());
    expect(chip).not.toBeNull();
    act(() => button('Project')!.click());
    flushFrames();
    const item = [...document.querySelectorAll('[role="menuitem"]')].find(
      (b) => nameOf(b) === ESTIMATE_COPY.entry,
    ) as HTMLElement;
    act(() => item.click());
    expect(dialogOpen()).not.toBeNull();
  });
});
