// @vitest-environment jsdom
import type { AiImageRun, AppFeatures } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiContext } from '@/components/ai-helpers/AiFrame';

/** AI3-07: "Start from an idea" on the web (entry gating, the brief form, the results view). */
const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn() }),
}));
const startConcept = vi.fn<(...a: unknown[]) => Promise<unknown>>();
const readImageRun = vi.fn<(...a: unknown[]) => Promise<unknown>>();
vi.mock('./studio-client', () => ({
  startConcept: (...a: unknown[]) => startConcept(...a),
  readImageRun: (...a: unknown[]) => readImageRun(...a),
}));
const { IdeaEntry, IdeaRun, IdeaStart } = await import('./IdeaStudio');
const { bodyFromDraft, emptyDraft, runState } = await import('./idea-model');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RUN = '00000000-0000-4000-8000-000000000071';
const features = (on: string[]): AppFeatures => ({
  flags: Object.fromEntries(on.map((id) => [id, { state: 'on', missing: [] }])),
});
const ai = (over: Partial<AiContext> = {}): AiContext =>
  ({
    features: features(['image_generate']),
    status: { consent: { required: false, given_at: '2026-12-01T00:00:00.000Z' } },
    withConsent: (fn: () => void) => fn(),
    ...over,
  }) as unknown as AiContext;
const run = (over: Partial<AiImageRun> = {}): AiImageRun => ({
  run_id: RUN,
  capability: 'image_generate',
  status: 'done',
  error_code: null,
  outputs: [
    {
      output_id: '00000000-0000-4000-8000-0000000000a1',
      file_id: '00000000-0000-4000-8000-0000000000f1',
      variant_index: 0,
    },
  ],
  labels: ['made_with_ai'],
  notes: [],
  home_project_id: null,
  created_at: '2026-12-01T10:00:00.000Z',
  concept_category: 'ceiling',
  design_status: 'visual_concept',
  ...over,
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  push.mockReset();
  startConcept.mockReset();
  readImageRun.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('the entry', () => {
  it('is hidden while image_generate is off and lists the four categories when it is on', () => {
    act(() => root.render(<IdeaEntry features={features([])} />));
    expect(host.innerHTML).toBe('');
    act(() => root.render(<IdeaEntry features={features(['image_generate'])} />));
    expect(host.textContent).toContain('Start from an idea');
    expect(host.textContent).toContain('Tatva AI');
    expect(
      [...host.querySelectorAll('[data-category]')].map((a) => a.getAttribute('href')),
    ).toEqual([
      '/studio/ai/workspace/idea?category=furniture',
      '/studio/ai/workspace/idea?category=ceiling',
      '/studio/ai/workspace/idea?category=wall',
      '/studio/ai/workspace/idea?category=exterior',
    ]);
  });
});

describe('the brief form', () => {
  it('builds a strict body from the form (lists split and capped, empty fields left out)', () => {
    const d = {
      ...emptyDraft('wall'),
      subject: 'tv_wall',
      materials: 'oak, cane, , stone',
      style: ' ',
    };
    expect(bodyFromDraft(d)).toEqual({
      brief: { category: 'wall', subject: 'tv_wall', materials: ['oak', 'cane', 'stone'] },
      count: 2,
      aspect: '4:3',
    });
    expect(bodyFromDraft({ ...d, subject: 'sofa' })).toBeNull();
  });

  it('starts a concept run and opens its results; an error shows plain words', async () => {
    startConcept.mockResolvedValueOnce({ ok: true, status: 202, data: run({ status: 'queued' }) });
    act(() => root.render(<IdeaStart ai={ai()} initial="ceiling" />));
    const radios = [...host.querySelectorAll('[role="radio"]')];
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual([
      'false',
      'true',
      'false',
      'false',
    ]);
    await act(async () => {
      host
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(startConcept).toHaveBeenCalledWith({
      brief: { category: 'ceiling', subject: 'living_room' },
      count: 2,
      aspect: '4:3',
    });
    expect(push).toHaveBeenCalledWith(`/studio/ai/workspace/idea/${RUN}`);

    startConcept.mockResolvedValueOnce({
      ok: false,
      status: 404,
      code: 'FEATURE_OFF',
      details: {},
    });
    await act(async () => {
      host
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(host.querySelector('[role="alert"]')?.textContent?.length).toBeGreaterThan(0);
    expect(host.textContent).not.toContain('FEATURE_OFF');
  });

  it('asks for consent first when it is needed', async () => {
    const withConsent = vi.fn();
    act(() =>
      root.render(
        <IdeaStart
          ai={ai({ status: { consent: { required: true, given_at: null } } as never, withConsent })}
          initial="furniture"
        />,
      ),
    );
    await act(async () => {
      host
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(withConsent).toHaveBeenCalledTimes(1);
    expect(startConcept).not.toHaveBeenCalled();
  });
});

describe('the results', () => {
  it('shows each picture as a Visual idea made with Tatva AI', async () => {
    readImageRun.mockResolvedValue({ ok: true, status: 200, data: run() });
    await act(async () => {
      root.render(<IdeaRun runId={RUN} />);
      await Promise.resolve();
    });
    expect(host.querySelector('[data-run-state]')?.getAttribute('data-run-state')).toBe('done');
    expect(host.textContent).toContain('Visual idea');
    expect(host.textContent).toContain('Made with Tatva AI');
    expect(host.querySelector('img')?.getAttribute('src')).toBe(
      '/api/v1/files/00000000-0000-4000-8000-0000000000f1?variant=display',
    );
  });

  it('reads a run in progress as working and a missing run as not found', async () => {
    expect(runState(run({ status: 'partial' }))).toBe('working');
    expect(runState(run({ status: 'blocked_policy' }))).toBe('failed');
    readImageRun.mockResolvedValue({ ok: false, status: 404, code: 'NOT_FOUND', details: {} });
    await act(async () => {
      root.render(<IdeaRun runId={RUN} />);
      await Promise.resolve();
    });
    expect(host.textContent).toContain('We could not find these pictures.');
  });

  it('a read that fails for another reason says it could not check, not "not found"; a failed run uses the run words', async () => {
    readImageRun.mockResolvedValue({ ok: false, status: 0, code: 'NETWORK', details: {} });
    await act(async () => {
      root.render(<IdeaRun runId={RUN} />);
      await Promise.resolve();
    });
    expect(host.textContent).toContain('We could not check on these pictures.');
    readImageRun.mockResolvedValue({
      ok: true,
      status: 200,
      data: run({ status: 'failed', error_code: 'NO_ADAPTER', outputs: [] }),
    });
    act(() => root.unmount());
    root = createRoot(host);
    await act(async () => {
      root.render(<IdeaRun runId={RUN} />);
      await Promise.resolve();
    });
    expect(host.querySelector('[data-run-state]')?.getAttribute('data-run-state')).toBe('failed');
    expect(host.textContent).not.toContain('NO_ADAPTER');
  });
});
