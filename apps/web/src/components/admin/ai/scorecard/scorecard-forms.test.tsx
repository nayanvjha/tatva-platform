// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }));
const adminPost = vi.fn();
const adminSend = vi.fn();
vi.mock('@/lib/admin-client', async (orig) => ({
  ...(await orig<AdminClient>()),
  adminPost: (...a: unknown[]): unknown => adminPost(...a),
  adminSend: (...a: unknown[]): unknown => adminSend(...a),
}));

import type * as adminClient from '@/lib/admin-client';
import { AdminApiError } from '@/lib/admin-client';

type AdminClient = typeof adminClient;
import {
  DecideRunForm,
  RateRunForm,
  ratingBody,
  scorecardWriteError,
  StartRunForm,
  startBody,
} from './ScorecardForms';

/** MVP-T23: the three scorecard forms on the existing endpoints (start, rate, decide). */
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  push.mockReset();
  refresh.mockReset();
  adminPost.mockReset();
  adminSend.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const RUN = '00000000-0000-4000-8000-000000000001';
const button = (text: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === text)!;
const type = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
const flush = () => act(async () => {});

describe('scorecard forms (MVP-T23)', () => {
  it('builds the start and rating bodies and refuses an empty start', () => {
    expect(startBody(' r-1 ', ['room_redesign'], 'fake')).toEqual({
      ok: true,
      body: { release: 'r-1', capabilities: ['room_redesign'], adapter: 'fake' },
    });
    expect(startBody('', ['room_redesign'], 'fake')).toEqual({ ok: false, field: 'release' });
    expect(startBody('r-1', [], 'fake')).toEqual({ ok: false, field: 'capabilities' });
    expect(startBody('r-1', ['room_redesign'], ' ')).toEqual({ ok: false, field: 'adapter' });
    expect(ratingBody({ usefulness: 4, safety: 5, traceability: 3 }, ' leak\n\n x ')).toEqual({
      usefulness: 4,
      safety: 5,
      traceability: 3,
      safety_failures: ['leak', 'x'],
    });
  });

  it('words each refusal', () => {
    expect(scorecardWriteError(new AdminApiError('RATERS_MISSING', { raters: 1, needed: 2 }))).toBe(
      '1 of 2 raters have rated. The decision waits for the rest.',
    );
    expect(
      scorecardWriteError(
        new AdminApiError('VALIDATION_FAILED', { fields: { rater: 'already_rated' } }),
      ),
    ).toBe('You have already rated this run.');
    expect(
      scorecardWriteError(
        new AdminApiError('VALIDATION_FAILED', { fields: { id: 'run_decided' } }),
      ),
    ).toBe('This run already has a decision.');
  });

  it('starts a run and opens it', async () => {
    adminPost.mockResolvedValue({ id: RUN });
    act(() => root.render(<StartRunForm />));
    expect(button('Start run').getAttribute('aria-disabled')).toBe('true');
    act(() => type(host.querySelector('input')!, 'r-2026-12-10'));
    const box = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    act(() => box.click());
    expect(button('Start run').getAttribute('aria-disabled')).toBeNull();
    act(() => button('Start run').click());
    await flush();
    expect(adminPost).toHaveBeenCalledWith(
      '/ai/scorecard',
      expect.objectContaining({ release: 'r-2026-12-10', adapter: 'fake' }),
      expect.anything(),
    );
    expect(push).toHaveBeenCalledWith(`/ai/scorecard/${RUN}`);
  });

  it('saves a rating and shows a second rating as already rated', async () => {
    adminPost.mockResolvedValueOnce({ id: RUN });
    act(() => root.render(<RateRunForm runId={RUN} />));
    act(() => type(host.querySelector('textarea')!, 'Showed a phone number'));
    act(() => button('Save rating').click());
    await flush();
    expect(adminPost).toHaveBeenCalledWith(
      `/ai/scorecard/${RUN}/ratings`,
      { usefulness: 3, safety: 3, traceability: 3, safety_failures: ['Showed a phone number'] },
      expect.anything(),
    );
    expect(host.textContent).toContain('Your rating is saved.');
    act(() => root.unmount());
    root = createRoot(host);
    adminPost.mockRejectedValueOnce(
      new AdminApiError('VALIDATION_FAILED', { fields: { rater: 'already_rated' } }),
    );
    act(() => root.render(<RateRunForm runId={RUN} />));
    act(() => button('Save rating').click());
    await flush();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      'You have already rated this run.',
    );
  });

  it('records a decision with its reason, and says when raters are missing', async () => {
    act(() => root.render(<DecideRunForm runId={RUN} />));
    expect(button('Record decision').getAttribute('aria-disabled')).toBe('true');
    act(() => type(host.querySelector('input')!, 'Release review'));
    adminSend.mockRejectedValueOnce(new AdminApiError('RATERS_MISSING', { raters: 1, needed: 2 }));
    act(() => button('Record decision').click());
    await flush();
    expect(adminSend).toHaveBeenCalledWith(
      'POST',
      `/ai/scorecard/${RUN}/decide`,
      {},
      expect.anything(),
      'Release review',
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/1 of 2 raters/);
    adminSend.mockResolvedValueOnce({ id: '00000000-0000-4000-8000-000000000002' });
    act(() => button('Record decision').click());
    await flush();
    expect(push).toHaveBeenCalledWith('/ai/scorecard/00000000-0000-4000-8000-000000000002');
  });
});
