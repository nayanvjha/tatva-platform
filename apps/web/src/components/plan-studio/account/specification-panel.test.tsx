// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SPEC_COPY, SpecificationPanel } from './SpecificationPanel';

/** Scenario 2 W3.01: the Specification panel shows codes as text and the refusal reasons. */
const PLAN = '11111111-1111-4111-8111-111111111111';
const COLOUR = '33333333-3333-4333-8333-333333333333';
const line = {
  id: '22222222-2222-4222-8222-222222222222',
  plan_id: PLAN,
  subject_kind: 'wall_face',
  subject_id: 'room1:w1:0',
  room_id: 'room1',
  orphan: false,
  state: 'proposed',
  requires_exact: true,
  sheen: null,
  coats: 2,
  notes: null,
  proposed_at_version: 3,
  locked_at_version: null,
  product: {
    kind: 'colour',
    maker: 'Fixture Paints',
    code: 'FX 1001',
    sku: null,
    name: 'Chalk',
    finish: 'maker',
    family: 'paint',
    size_mm: null,
    sheen: 'eggshell',
    source: 'maker_published: Fixture shade card 2026, page 7',
    retired: false,
  },
  availability: null,
  updated_at: '2026-12-03T06:00:00.000000Z',
  sample_state: 'none',
  sample: null,
};
const PROJECT = '55555555-5555-4555-8555-555555555555';
const SAMPLE = '66666666-6666-4666-8666-666666666666';
let decider = false;
const list = (lines: unknown[]) => ({
  current_version: 3,
  project_id: PROJECT,
  can_write: true,
  can_decide_samples: decider,
  lines,
  subjects: [{ kind: 'wall_face', id: 'room1:w1:0', room_id: 'room1', label: 'Living wall 1' }],
});
const options = {
  finishes: [],
  colours: [
    {
      id: COLOUR,
      maker_id: '44444444-4444-4444-8444-444444444444',
      maker: 'Fixture Paints',
      system: 'maker',
      code: 'FX 1001',
      name: 'Chalk',
      base: null,
      sheen: 'eggshell',
      source_kind: 'maker_published',
      source_ref: 'Fixture shade card 2026, page 7',
    },
  ],
  variants: [],
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let host: HTMLDivElement;
let root: Root;
let answer: (url: string, init?: RequestInit) => Response;
const puts: unknown[] = [];
const posts: { url: string; body: unknown }[] = [];
beforeEach(() => {
  puts.length = 0;
  posts.length = 0;
  decider = false;
  // jsdom has no modal dialog; the shared sheet only needs it to open and close.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  // eslint-disable-next-line @typescript-eslint/unbound-method
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  answer = (url) => (url.includes('/options') ? json(200, options) : json(200, list([line])));
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') puts.push(JSON.parse(init.body as string));
      if (init?.method === 'POST') posts.push({ url, body: JSON.parse(init.body as string) });
      return Promise.resolve(answer(url, init));
    }),
  );
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const wait = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
const select = async (el: HTMLSelectElement, value: string) => {
  act(() => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await wait();
};

describe('SpecificationPanel (W3.01)', () => {
  it('shows each line with its maker, code, coats and source as text', async () => {
    act(() => root.render(<SpecificationPanel accountPlanId={PLAN} />));
    await wait();
    const text = host.querySelector('[data-line]')?.textContent ?? '';
    expect(text).toContain('Living wall 1');
    expect(text).toContain('Fixture Paints, FX 1001 Chalk, eggshell, 2 coats');
    expect(text).toContain('maker_published: Fixture shade card 2026, page 7');
    expect(host.textContent).toContain(SPEC_COPY.csv);
  });

  it('says there is no specification yet, and hides itself while switched off', async () => {
    answer = (url) => (url.includes('/options') ? json(200, options) : json(200, list([])));
    act(() => root.render(<SpecificationPanel accountPlanId={PLAN} />));
    await wait();
    expect(host.textContent).toContain(SPEC_COPY.empty);
    answer = () =>
      json(404, { error: { code: 'NOT_FOUND', message: 'Not found', request_id: 'r' } });
    act(() => root.render(<SpecificationPanel accountPlanId={`${PLAN.slice(0, -1)}2`} />));
    await wait();
    expect(host.querySelector('[data-testid="spec-panel"]')).toBeNull();
  });

  it('proposes a sourced colour line, and shows the refusal reason when the server refuses', async () => {
    act(() => root.render(<SpecificationPanel accountPlanId={PLAN} />));
    await wait();
    const [subject, , product] = [...host.querySelectorAll('select')];
    await select(subject!, 'wall_face|room1:w1:0');
    await select(product!, COLOUR);
    const propose = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === SPEC_COPY.propose,
    )!;
    act(() => {
      propose.click();
    });
    await wait();
    expect(puts[0]).toMatchObject({
      subject_kind: 'wall_face',
      subject_id: 'room1:w1:0',
      colour_id: COLOUR,
      requires_exact: true,
      state: 'proposed',
    });
    answer = (url, init) =>
      init?.method === 'PUT'
        ? json(422, {
            error: { code: 'SPEC_CODE_UNSOURCED', message: 'unsourced', request_id: 'r' },
          })
        : url.includes('/options')
          ? json(200, options)
          : json(200, list([line]));
    await select(product!, COLOUR);
    act(() => {
      propose.click();
    });
    await wait();
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      'A colour code needs its source (the maker shade card or a licensed table).',
    );
  });
});

const recorded = {
  ...line,
  sample_state: 'recorded',
  sample: {
    id: SAMPLE,
    line_id: line.id,
    state: 'recorded',
    requested_at: '2026-12-03T06:00:00.000000Z',
    recorded_at: '2026-12-03T07:00:00.000000Z',
    note: 'North wall, morning light',
    batch_ref: 'B-2611',
    photo_url: 'https://storage.test/sample.jpg?sig=1',
    photo_path: null,
    stale: false,
    reject_reason: null,
    approval: null,
  },
};

describe('SpecificationPanel samples (W3.02)', () => {
  it('says a sample is needed, that screen colour is not approval, and asks for one', async () => {
    act(() => root.render(<SpecificationPanel accountPlanId={PLAN} />));
    await wait();
    const block = host.querySelector('[data-testid="spec-sample"]')!;
    expect(block.textContent).toContain(SPEC_COPY.sampleState.none);
    expect(block.textContent).toContain(SPEC_COPY.screenNote);
    const ask = [...block.querySelectorAll('button')].find(
      (b) => b.textContent === SPEC_COPY.requestSample,
    )!;
    act(() => ask.click());
    await wait();
    expect(posts[0]!.url).toContain(`/specification/lines/${line.id}/samples`);
  });

  it('shows the photo with the line as alt text; only the homeowner sees Approve and Reject', async () => {
    answer = (url) => (url.includes('/options') ? json(200, options) : json(200, list([recorded])));
    act(() => root.render(<SpecificationPanel accountPlanId={PLAN} />));
    await wait();
    const img = host.querySelector('[data-testid="spec-sample"] img')!;
    expect(img.getAttribute('alt')).toContain('Fixture Paints, FX 1001 Chalk');
    expect(host.textContent).toContain('Batch B-2611');
    expect(host.textContent).not.toContain(SPEC_COPY.approve);

    decider = true;
    act(() => root.render(<SpecificationPanel accountPlanId={`${PLAN.slice(0, -1)}3`} />));
    await wait();
    const approve = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === SPEC_COPY.approve,
    )!;
    act(() => approve.click());
    await wait();
    // The shared approval sheet: what, the material scope and the wording.
    const sheet = host.querySelector('[data-testid="approval-sheet"]')!;
    expect(sheet.textContent).toContain('The physical sample of this material');
    expect(sheet.textContent).toContain('Screen colour is not approval');
  });

  it('a rejection sends its reason through the approvals route', async () => {
    decider = true;
    answer = (url, init) =>
      init?.method === 'POST'
        ? json(201, {})
        : url.includes('/options')
          ? json(200, options)
          : json(200, list([recorded]));
    act(() => root.render(<SpecificationPanel accountPlanId={PLAN} />));
    await wait();
    const reject = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === SPEC_COPY.reject,
    )!;
    act(() => reject.click());
    await wait();
    const area = host.querySelector('textarea')!;
    act(() => {
      // React tracks the value; set it through the native setter so the change event is seen.
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      set.call(area, 'Too yellow in daylight');
      area.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const confirm = [...host.querySelectorAll('dialog button')].find(
      (b) => b.textContent === SPEC_COPY.reject,
    )!;
    act(() => (confirm as HTMLButtonElement).click());
    await wait();
    const sent = posts.find((p) => p.url.includes('/approvals'))!;
    expect(sent.url).toContain(`/home-projects/${PROJECT}/approvals`);
    expect(sent.body).toMatchObject({
      subject_kind: 'sample',
      subject_id: SAMPLE,
      scope: 'material',
      decision: 'rejected',
      reason: 'Too yellow in daylight',
    });
  });
});
