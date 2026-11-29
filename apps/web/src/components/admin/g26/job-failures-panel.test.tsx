// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JobFailuresPanel } from './JobFailuresPanel';

/** G-26 gap: the dead-letter list on the Queues page; actions need the switch and a reason. */
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const row = {
  id: '00000000-0000-4000-8000-000000000001',
  queue: 'media',
  job_name: 'thumbs',
  job_id: '12',
  attempts: 3,
  error_class: 'TypeError',
  error_code: null,
  object_ref: { file_id: 'f1' },
  status: 'open' as const,
  created_at: '2026-11-26T00:00:00.000Z',
  handled_at: null,
};
const buttons = () => [...host.querySelectorAll('button')];

describe('JobFailuresPanel', () => {
  it('says so when nothing is waiting', () => {
    act(() => root.render(<JobFailuresPanel initial={{ enabled: true, data: [] }} />));
    expect(host.textContent).toContain('No failed jobs are waiting for a look.');
  });

  it('is read only with the switch off', () => {
    act(() => root.render(<JobFailuresPanel initial={{ enabled: false, data: [row] }} />));
    expect(host.textContent).toContain('switched off');
    expect(host.textContent).toContain('file_id f1');
    expect(buttons().every((b) => b.disabled)).toBe(true);
  });

  it('needs a reason before Retry works', () => {
    act(() => root.render(<JobFailuresPanel initial={{ enabled: true, data: [row] }} />));
    expect(buttons().every((b) => b.disabled)).toBe(true);
    const input = host.querySelector('input')!;
    act(() => {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- the standard way to set a React-controlled input value in a test
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(input, 'stuck after outage');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(buttons().some((b) => !b.disabled)).toBe(true);
  });
});

describe('ProviderHealth (G-25 gap)', () => {
  it('needs a reason before Check works, and says when nothing is set up', async () => {
    const { ProviderHealth } = await import('../g25/ProviderHealth');
    act(() => root.render(<ProviderHealth providers={[]} />));
    expect(host.textContent).toContain('No provider is set up');
    act(() => root.render(<ProviderHealth providers={['anthropic']} />));
    expect(buttons().every((b) => b.disabled)).toBe(true);
  });
});
