// @vitest-environment jsdom
import type { ChatFigure, ProjectMemoryItem } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '@/components/plan-studio/a11y/axe-check';
import {
  FigureList,
  MemoryList,
  figureValue,
  useProjectMemory,
  type MemoryApi,
} from './MemoryPanel';
import { t } from './workspace-copy';

/**
 * AI3-06: the engine figures in a chat reply and "What Tatva remembers" on the web. Every id,
 * figure and line here is a TEST FIXTURE; nothing is sent and nothing is real AI output.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FIGURES: ChatFigure[] = [
  {
    ref: 'r1.n1',
    tool: 'check_clearances',
    value: 600,
    unit: 'mm',
    label: 'bed side gap',
    basis: 'estimate',
  },
  {
    ref: 'r2.n1',
    tool: 'compute_quantities',
    value: 12.5,
    unit: 'm2',
    label: 'Floor finish area',
    basis: 'measured',
  },
];

const line = (id: string, text: string): ProjectMemoryItem => ({
  id,
  kind: 'requirement',
  text,
  source_turn_id: null,
  approved_by_member: true,
  created_at: '2026-12-01T00:00:00.000Z',
});

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};

/** Renders the list with its own hook, as the workspace page does. */
function Harness({ api }: { api: MemoryApi }) {
  const memory = useProjectMemory('p1', 0, api);
  return <MemoryList memory={memory} />;
}

const okApi = (items: ProjectMemoryItem[], removeOk = true) => {
  const remove = vi.fn((_p: string, _id: string) =>
    Promise.resolve(
      removeOk
        ? { ok: true as const, status: 204, data: null }
        : { ok: false as const, status: 500, code: 'INTERNAL', details: {} },
    ),
  );
  return {
    list: vi.fn(() => Promise.resolve({ ok: true as const, status: 200, data: { items } })),
    remove,
  } satisfies MemoryApi;
};

describe('AI3-06 figures in a reply', () => {
  it('shows each engine figure with its Estimate or Measured tag', async () => {
    act(() => root.render(<FigureList figures={FIGURES} />));
    expect(host.textContent).toContain(t('ws.chat.figures'));
    expect(host.textContent).toContain('bed side gap: 600 mm');
    expect(host.textContent).toContain('Floor finish area: 12.5 m²');
    expect(host.querySelector('[data-figure-basis="estimate"]')?.textContent).toContain('Estimate');
    expect(host.querySelector('[data-figure-basis="measured"]')?.textContent).toContain('Measured');
    expect(await seriousViolations(host)).toEqual([]);
  });

  it('shows nothing without figures, and writes values as the server does', () => {
    act(() => root.render(<FigureList figures={[]} />));
    expect(host.querySelector('[data-chat-figures]')).toBeNull();
    expect(figureValue({ value: 1200, unit: 'mm' })).toBe('1,200 mm');
    expect(figureValue({ value: 3, unit: 'nos' })).toBe('3');
  });
});

describe('AI3-06 What Tatva remembers', () => {
  it('lists the lines and removes one', async () => {
    const api = okApi([line('m1', 'We need a study corner'), line('m2', 'No dark wallpaper')]);
    act(() => root.render(<Harness api={api} />));
    await flush();
    expect(host.textContent).toContain(t('ws.memory.title'));
    expect(host.querySelectorAll('[data-memory-item]')).toHaveLength(2);
    const label = t('ws.memory.remove_label', { text: 'We need a study corner' });
    const remove = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.getAttribute('aria-label') === label,
    )!;
    act(() => remove.click());
    await flush();
    expect(api.remove).toHaveBeenCalledWith('p1', 'm1');
    expect(host.querySelectorAll('[data-memory-item]')).toHaveLength(1);
    expect(host.textContent).not.toContain('We need a study corner');
    expect(await seriousViolations(host)).toEqual([]);
  });

  it('is hidden while the switch is off (404) or when nothing is remembered', async () => {
    const off: MemoryApi = {
      list: () => Promise.resolve({ ok: false, status: 404, code: 'NOT_FOUND', details: {} }),
      remove: vi.fn(),
    };
    act(() => root.render(<Harness api={off} />));
    await flush();
    expect(host.querySelector('[data-memory]')).toBeNull();
    act(() => root.render(<Harness api={okApi([])} />));
    await flush();
    expect(host.querySelector('[data-memory]')).toBeNull();
  });

  it('keeps the line and says so when the remove fails', async () => {
    const api = okApi([line('m1', 'Keep the pooja corner')], false);
    act(() => root.render(<Harness api={api} />));
    await flush();
    act(() => host.querySelector<HTMLButtonElement>('[data-memory-item] button')!.click());
    await flush();
    expect(host.querySelectorAll('[data-memory-item]')).toHaveLength(1);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('ws.memory.remove_failed'));
  });
});
