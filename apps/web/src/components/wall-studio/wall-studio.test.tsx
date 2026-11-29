// @vitest-environment jsdom
import type { AiRun, AiStatus, AppFeatures, Me, RoomRedesign } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiContext } from '@/components/ai-helpers/AiFrame';
import { HubBody } from '@/components/ai-helpers/AiHub';
import { isNeverIndexed } from '@/proxy';
import { DESIGN, RESULT, START, STAGES, WALL } from './copy';
import { WallDesign } from './WallDesign';
import { WallIntro } from './WallIntro';
import { WallResult } from './WallResult';
import { WallStart } from './WallStart';
import {
  EMPTY_WALL_ANSWERS,
  WALL_TEXT_MAX,
  appendWords,
  createBody,
  reviseBody,
  wallFileProblem,
} from './wall-model';

/**
 * Wall Studio: the start, design and result pages against a mocked API. Every redesign, file and
 * product below is a TEST FIXTURE shaped like the API's answer; nothing here is real AI output.
 */

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: vi.fn(), back: vi.fn() }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SET_ID = '00000000-0000-4000-8000-0000000b1001';
const FILE_ID = '00000000-0000-4000-8000-0000000b1002';
const RUN_ID = '00000000-0000-4000-8000-0000000b1003';
const OUT_A = '00000000-0000-4000-8000-0000000b1004';
const OUT_B = '00000000-0000-4000-8000-0000000b1005';
const NEW_RUN = '00000000-0000-4000-8000-0000000b1006';
const PROJECT = '00000000-0000-4000-8000-0000000b1007';
const PRODUCT = '00000000-0000-4000-8000-0000000b1008';

beforeAll(() => {
  // jsdom's Blob has no arrayBuffer(); the browser's does. Read it through FileReader.
  if (typeof Blob.prototype.arrayBuffer !== 'function') {
    Blob.prototype.arrayBuffer = function arrayBuffer(this: Blob) {
      return new Promise<ArrayBuffer>((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result as ArrayBuffer);
        r.readAsArrayBuffer(this);
      });
    };
  }
});

const json = (status: number, body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
const fail = (status: number, code: string, details: Record<string, unknown> = {}) =>
  json(status, { error: { code, message: code, details, request_id: 'r' } });

const features = (flags: Record<string, 'on' | 'off' | 'not_set_up'>): AppFeatures => ({
  flags: Object.fromEntries(Object.entries(flags).map(([k, state]) => [k, { state, missing: [] }])),
});

const status = (over: Partial<AiStatus> = {}): AiStatus => ({
  enabled: true,
  paused: false,
  consent: {
    required: false,
    given_at: '2026-11-20T10:00:00.000Z',
    notice_id: '00000000-0000-4000-8000-0000000b1009',
    notice_version: '1',
  },
  active_run_id: null,
  capabilities: { room_redesign: { enabled: true } },
  data_processing_regions: ['global'],
  ...over,
});

const ON = features({ ai: 'on', room_upload: 'on', photo_analysis: 'on', ai_redesign: 'on' });

const ctxOf = (over: Partial<AiContext> = {}): AiContext => ({
  me: { id: 'me', active_role: 'homeowner', status: 'active', suspension: null } as unknown as Me,
  role: 'homeowner',
  suspended: false,
  features: ON,
  status: status(),
  statusFailed: false,
  reloadStatus: () => undefined,
  declined: false,
  withConsent: (a) => a(),
  openConsent: () => undefined,
  ...over,
});

const aiRun = (over: Partial<AiRun> = {}): AiRun => ({
  id: RUN_ID,
  capability: 'room_redesign',
  status: 'done',
  created_at: '2026-11-22T10:00:00.000Z',
  kept_count: 0,
  cover_output_id: null,
  progress: { stage: 'storing' },
  output: null,
  outputs: [
    {
      id: OUT_B,
      variant_index: 1,
      file_id: OUT_B,
      kept: false,
      feedback: null,
      feedback_text: null,
    },
    {
      id: OUT_A,
      variant_index: 0,
      file_id: OUT_A,
      kept: false,
      feedback: null,
      feedback_text: null,
    },
  ],
  provenance: {
    provider: 'test-fixture',
    model_id: 'test-fixture',
    region: 'global',
    prompt_version: 'p1',
    data_left_india: true,
  },
  error_code: null,
  finished_at: '2026-11-22T10:01:00.000Z',
  ...over,
});

const redesign = (run: AiRun, over: Partial<RoomRedesign> = {}): RoomRedesign => ({
  run,
  project_id: PROJECT,
  project_title: 'TEST FIXTURE project',
  base_version: 0,
  set_id: SET_ID,
  source_file_id: FILE_ID,
  parent_run_id: null,
  request: {
    description: '',
    style_id: null,
    style_name: null,
    budget: 'moderate',
    keep: [],
    area: null,
    variations: 2,
  },
  saved_file_id: null,
  saved_at: null,
  created_at: '2026-11-22T10:00:00.000Z',
  ...over,
});

const CARD = {
  id: PRODUCT,
  name: 'TEST FIXTURE oak shelf',
  brand: 'TEST brand',
  brand_slug: 'test-brand',
  category: 'bookshelf',
  styles: [],
  materials: [],
  colours: [],
  cover: null,
  data_state: 'verified',
  size: {
    min_width_mm: 800,
    max_width_mm: 800,
    min_depth_mm: 300,
    max_depth_mm: 300,
    min_height_mm: 1800,
    max_height_mm: 1800,
  },
  size_count: 1,
};

const PRODUCTS = {
  run_id: RUN_ID,
  room: 'living',
  lines: [
    {
      label: 'similar',
      category: 'bookshelf',
      category_label: 'Bookshelf',
      product: CARD,
      note: 'Looks similar, not the same item',
    },
    {
      label: 'approximation',
      category: 'rug',
      category_label: 'Rug',
      product: null,
      note: 'Drawn by Tatva AI. Not a real product.',
    },
  ],
  priced_lines: 0,
  unpriced_lines: 2,
  total: null,
  price_display: 'not_shown',
  no_longer_listed: 0,
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  nav.push.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const flush = async (n = 10) => {
  for (let i = 0; i < n; i += 1) await act(() => Promise.resolve());
};
const byText = (text: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === text)!;
const click = (el: Element) =>
  act(() => {
    (el as HTMLElement).click();
  });
const urlOf = (c: unknown[]) => String(c[0]);
const bodyOf = (c: unknown[]) => JSON.parse((c[1] as RequestInit).body as string) as unknown;
const headersOf = (c: unknown[]) => (c[1] as RequestInit).headers as Record<string, string>;

describe('wall rules', () => {
  it('maps the form to the create body: budget words, keeps in order, 200 characters, 1 to 3', () => {
    const body = createBody(SET_ID, {
      text: `  ${'a'.repeat(250)}  `,
      budget: 'refresh',
      keep: ['lighting', 'windows'],
      count: 9,
    });
    expect(body).toEqual({
      set_id: SET_ID,
      description: 'a'.repeat(WALL_TEXT_MAX),
      budget: 'refresh',
      keep: ['windows', 'lighting'],
      variations: 3,
    });
    expect(createBody(SET_ID, EMPTY_WALL_ANSWERS)).toMatchObject({
      budget: 'moderate',
      variations: 3,
      description: '',
    });
    expect(reviseBody(OUT_A, ' Warmer tones ')).toEqual({
      from_file_id: OUT_A,
      description: 'Warmer tones',
      variations: 1,
    });
  });

  it('suggestions append once and never pass the limit', () => {
    expect(appendWords('', 'Minimal')).toBe('Minimal');
    expect(appendWords('Calm', 'More plants')).toBe('Calm, More plants');
    expect(appendWords('Calm, minimal', 'Minimal')).toBe('Calm, minimal');
    const full = 'x'.repeat(195);
    expect(appendWords(full, 'Shelves')).toBe(full);
  });

  it('checks the file type and size in the browser, and never indexes the pages', () => {
    expect(wallFileProblem({ type: 'image/heic', size: 10 })).toBe('type');
    expect(wallFileProblem({ type: 'image/jpeg', size: 13_000_000 })).toBe('size');
    expect(wallFileProblem({ type: 'image/webp', size: 10 })).toBeNull();
    expect(isNeverIndexed('/studio/wall')).toBe(true);
    expect(isNeverIndexed('/studio/wall/result/x')).toBe(true);
  });
});

describe('intro and hub', () => {
  it('intro: three steps and one Start link', () => {
    act(() => root.render(<WallIntro ctx={ctxOf()} />));
    expect(host.querySelectorAll('ol li')).toHaveLength(3);
    const start = host.querySelector('a[href="/studio/wall/start"]')!;
    expect(start.textContent).toBe(WALL.start);
  });

  it('hub: a "Design your wall" card for homeowners while redesign is not off', () => {
    act(() => root.render(<HubBody ctx={ctxOf()} />));
    expect(host.querySelector('li[data-helper="wall"] a[href="/studio/wall"]')).not.toBeNull();
    act(() =>
      root.render(
        <HubBody ctx={ctxOf({ features: features({ ai: 'on', ai_redesign: 'off' }) })} />,
      ),
    );
    expect(host.querySelector('li[data-helper="wall"]')).toBeNull();
  });
});

describe('start page', () => {
  it('camera and upload inputs take only photos; the camera asks for the back camera', () => {
    act(() => root.render(<WallStart ctx={ctxOf()} />));
    const camera = host.querySelector('input[data-input="camera"]')!;
    expect(camera.getAttribute('accept')).toBe('image/jpeg,image/png,image/webp');
    expect(camera.getAttribute('capture')).toBe('environment');
    expect(host.querySelector('input[data-input="upload"]')!.hasAttribute('capture')).toBe(false);
    expect(host.querySelectorAll('button[data-sample]')).toHaveLength(4);
  });

  it('a sample wall goes through upload, photo check and a saved room, then to the form', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (url.startsWith('/wall-samples/'))
        return Promise.resolve(
          new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } }),
        );
      if (url === '/api/v1/files' && method === 'POST')
        return json(201, {
          file_id: FILE_ID,
          upload: {
            url: 'https://bucket.test-fixture.example/upload',
            fields: { key: 'incoming/x' },
            expires_at: '2026-11-22T11:00:00.000Z',
          },
        });
      if (url.startsWith('https://bucket'))
        return Promise.resolve(new Response(null, { status: 204 }));
      if (url.endsWith('/complete'))
        return json(200, {
          file_id: FILE_ID,
          purpose: 'ai_input',
          scan_status: 'clean',
          moderation_status: 'not_applicable',
          exif_stripped: true,
          ready: true,
          width: 1024,
          height: 1024,
        });
      if (url === '/api/v1/ai/room-photos')
        return json(200, { file_id: FILE_ID, result: 'ok', reasons: [] });
      if (url === '/api/v1/rooms/photo-sets')
        return json(201, {
          id: SET_ID,
          photos: [
            {
              file_id: FILE_ID,
              position: 0,
              is_main: true,
              width: 1024,
              height: 1024,
              warnings: [],
            },
          ],
          reading_run_id: null,
          created_at: '2026-11-22T10:00:00.000Z',
        });
      return fail(404, 'NOT_FOUND');
    });
    vi.stubGlobal('fetch', fetch);
    act(() => root.render(<WallStart ctx={ctxOf()} />));
    click(host.querySelector('button[data-sample="bedroom-panelled-headboard.jpg"]')!);
    await flush();
    expect(host.textContent).toContain(START.use);
    expect(host.querySelector('img')!.getAttribute('src')).toBe(
      '/wall-samples/bedroom-panelled-headboard.jpg',
    );
    click(byText(START.use));
    // The upload chain reads the sample file; on a slow runner it needs more than a fixed number of
    // ticks, and a chain still running would call the next test's fetch.
    await vi.waitFor(
      async () => {
        await flush();
        expect(nav.push).toHaveBeenCalled();
      },
      { timeout: 5000 },
    );
    const calls = fetch.mock.calls.map((c) => urlOf(c as unknown[]));
    expect(calls).toEqual([
      '/wall-samples/bedroom-panelled-headboard.jpg',
      '/api/v1/files',
      'https://bucket.test-fixture.example/upload',
      `/api/v1/files/${FILE_ID}/complete`,
      '/api/v1/ai/room-photos',
      '/api/v1/rooms/photo-sets',
    ]);
    const created = bodyOf(fetch.mock.calls[1] as unknown[]) as Record<string, unknown>;
    expect(created).toMatchObject({ purpose: 'ai_input', mime: 'image/jpeg', size_bytes: 3 });
    expect(bodyOf(fetch.mock.calls[5] as unknown[])).toEqual({ file_ids: [FILE_ID] });
    expect(nav.push).toHaveBeenCalledWith(`/studio/wall/design/${SET_ID}`);
  });

  it('a file that is not a photo is stopped before anything is sent', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    act(() => root.render(<WallStart ctx={ctxOf()} />));
    const input = host.querySelector('input[data-input="upload"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', {
      value: [new File(['x'], 'doc.pdf', { type: 'application/pdf' })],
      configurable: true,
    });
    act(() => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(host.textContent).toContain(START.wrongType);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('design page', () => {
  it('builds the body from the form and sends an idempotency key', async () => {
    const fetch = vi.fn(() => json(202, redesign(aiRun({ status: 'queued', outputs: [] }))));
    vi.stubGlobal('fetch', fetch);
    act(() => root.render(<WallDesign ctx={ctxOf()} setId={SET_ID} />));
    click(byText('Warmer tones'));
    click(byText('Shelves'));
    const textarea = host.querySelector('textarea')!;
    expect(textarea.value).toBe('Warmer tones, Shelves');
    expect(textarea.getAttribute('maxlength')).toBe(String(WALL_TEXT_MAX));
    expect(host.textContent).toContain(DESIGN.counter(21, WALL_TEXT_MAX));
    const radio = (name: string) =>
      [...host.querySelectorAll('label')]
        .find((l) => l.textContent === name)!
        .querySelector('input')!;
    click(radio(DESIGN.budget.makeover.label));
    click(radio(DESIGN.keepWords.flooring));
    click(radio('2'));
    act(() => {
      host
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(fetch).toHaveBeenCalledTimes(1);
    const call = fetch.mock.calls[0] as unknown[];
    expect(urlOf(call)).toBe('/api/v1/rooms/redesigns');
    expect(bodyOf(call)).toEqual({
      set_id: SET_ID,
      description: 'Warmer tones, Shelves',
      budget: 'makeover',
      keep: ['flooring'],
      variations: 2,
    });
    expect(headersOf(call)['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(nav.push).toHaveBeenCalledWith(`/studio/wall/result/${RUN_ID}`);
  });

  it('designs not switched on: a calm panel instead of the button, with a way out', () => {
    const ctx = ctxOf({
      features: features({ ai: 'on', room_upload: 'on', ai_redesign: 'not_set_up' }),
    });
    act(() => root.render(<WallDesign ctx={ctx} setId={SET_ID} />));
    expect(host.textContent).toContain(DESIGN.notOnTitle);
    expect(byText(DESIGN.make)).toBeUndefined();
    expect(host.querySelector('[data-panel="not-on"] a[href="/studio/wall/start"]')).not.toBeNull();
  });

  it('the server saying not set up switches to the same panel; quota words are plain', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => fail(503, 'AI_DISABLED', { reason: 'not_set_up' })),
    );
    act(() => root.render(<WallDesign ctx={ctxOf()} setId={SET_ID} />));
    click(byText(DESIGN.make));
    await flush();
    expect(host.textContent).toContain(DESIGN.notOnTitle);

    act(() => root.unmount());
    root = createRoot(host);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => fail(429, 'AI_LIMIT_REACHED')),
    );
    act(() => root.render(<WallDesign ctx={ctxOf()} setId={SET_ID} />));
    click(byText(DESIGN.make));
    await flush();
    expect(host.textContent).toContain("You've used this month's Tatva AI designs");
  });

  it('consent needed: the consent step shows first', () => {
    const asks = status({
      consent: { required: true, given_at: null, notice_id: 'n', notice_version: '1' },
    });
    act(() => root.render(<WallDesign ctx={ctxOf({ status: asks })} setId={SET_ID} />));
    expect(host.textContent).toContain(DESIGN.consentTitle);
  });
});

describe('result page', () => {
  it('polls while running with named stages, then shows the slider, keep, refine and pieces', async () => {
    vi.useFakeTimers();
    let reads = 0;
    const fetch = vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (url === `/api/v1/rooms/redesigns/${RUN_ID}` && method === 'GET') {
        reads += 1;
        return json(
          200,
          reads === 1
            ? redesign(
                aiRun({
                  status: 'running',
                  outputs: [],
                  progress: { stage: 'generating', concept: 1, of: 2 },
                }),
              )
            : redesign(aiRun()),
        );
      }
      if (url.endsWith('/products')) return json(200, PRODUCTS);
      if (url.endsWith('/save')) return json(200, redesign(aiRun(), { saved_file_id: OUT_B }));
      if (url.endsWith('/revise'))
        return json(202, redesign(aiRun({ id: NEW_RUN, status: 'queued', outputs: [] })));
      return fail(404, 'NOT_FOUND');
    });
    vi.stubGlobal('fetch', fetch);
    act(() => root.render(<WallResult ctx={ctxOf()} runId={RUN_ID} />));
    await flush();
    expect(host.textContent).toContain(STAGES[1]);
    expect(host.querySelector('li[aria-current="step"]')!.textContent).toBe(STAGES[1]);
    expect(host.textContent).toContain(RESULT.designOf(1, 2));
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    await flush();
    expect(reads).toBe(2);

    // Done: the compare slider over the photo, labels, and the designs in order.
    const range = host.querySelector('input[type="range"]') as HTMLInputElement;
    expect(range).not.toBeNull();
    expect(host.querySelector('label[for]')!.textContent).toBe(RESULT.compare);
    const imgs = [...host.querySelectorAll('img')].map((i) => i.getAttribute('src'));
    expect(imgs[0]).toBe(`/api/v1/files/${FILE_ID}?variant=display`);
    expect(imgs[1]).toBe(`/api/v1/files/${OUT_A}?variant=display`);
    expect(host.textContent).toContain(RESULT.tag);
    expect(host.textContent).toContain(RESULT.notPlan);
    expect(host.textContent).toContain(RESULT.keepsPhoto);

    // Switch to design 2 and keep it.
    click(host.querySelector(`button[aria-label="${RESULT.variation(2)}"]`)!);
    click(byText(RESULT.keep));
    await flush();
    const save = fetch.mock.calls.find((c) => urlOf(c as unknown[]).endsWith('/save')) as unknown[];
    expect(bodyOf(save)).toEqual({ file_id: OUT_B });
    expect(host.textContent).toContain(RESULT.kept);

    // Refine from the shown design.
    click(byText('Less busy'));
    click(byText(RESULT.refine));
    await flush();
    const revise = fetch.mock.calls.find((c) =>
      urlOf(c as unknown[]).endsWith('/revise'),
    ) as unknown[];
    expect(urlOf(revise)).toBe(`/api/v1/rooms/redesigns/${RUN_ID}/revise`);
    expect(bodyOf(revise)).toEqual({
      from_file_id: OUT_B,
      description: 'Less busy',
      variations: 1,
    });
    expect(headersOf(revise)['Idempotency-Key']).toBeTruthy();
    expect(nav.push).toHaveBeenCalledWith(`/studio/wall/result/${NEW_RUN}`);

    // Pieces with the contract's label words, and no price anywhere.
    expect(host.textContent).toContain('Similar product');
    expect(host.textContent).toContain('Tatva AI approximation');
    expect(host.textContent).toContain('TEST FIXTURE oak shelf');
    expect(host.textContent).toContain(RESULT.noPrices);
    expect(host.textContent).not.toMatch(/₹|Rs\.?\s?\d|MRP|INR|\btotal\b/i);
  });

  it('no matched pieces says the items are drawn by Tatva AI', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        url.endsWith('/products')
          ? json(200, { ...PRODUCTS, lines: [], unpriced_lines: 0 })
          : json(200, redesign(aiRun())),
      ),
    );
    act(() => root.render(<WallResult ctx={ctxOf()} runId={RUN_ID} />));
    await flush();
    expect(host.textContent).toContain(RESULT.piecesEmpty);
  });

  it('a failed run says so plainly and offers Try again on the same wall', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        json(200, redesign(aiRun({ status: 'failed', outputs: [], error_code: 'TIMED_OUT' }))),
      ),
    );
    act(() => root.render(<WallResult ctx={ctxOf()} runId={RUN_ID} />));
    await flush();
    expect(host.textContent).toContain(RESULT.failedTitle);
    const again = [...host.querySelectorAll('a')].find((a) => a.textContent === RESULT.tryAgain)!;
    expect(again.getAttribute('href')).toBe(`/studio/wall/design/${SET_ID}`);
    expect(host.querySelector('input[type="range"]')).toBeNull();
  });
});
