// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RequirementsSection } from './RequirementsSection';

/** Scenario 2 W1.10: requirements with their status in words; a wish can be confirmed. */
const PROJECT = '11111111-1111-4111-8111-111111111111';
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const row = (over: object) => ({
  key: 'bedrooms',
  label: '3 bedrooms',
  status: 'met',
  reason: 'The plan (version 4) has it',
  evidence: { kind: 'check', check: 'bedrooms', version: 4, observed: 3 },
  assumed: false,
  confirmable: false,
  options: [],
  ...over,
});
let host: HTMLDivElement;
let root: Root;
const posts: unknown[] = [];
beforeEach(() => {
  posts.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posts.push(JSON.parse(init.body as string));
        return Promise.resolve(json(201, row({ key: 'wish:x', status: 'met', confirmable: true })));
      }
      return Promise.resolve(
        json(200, {
          plan_id: '22222222-2222-4222-8222-222222222222',
          version: 4,
          rows: [
            row({}),
            row({
              key: 'wish:x',
              label: 'Sunny reading corner',
              status: 'open',
              reason: 'Tatva cannot check this from the plan',
              evidence: null,
              confirmable: true,
            }),
          ],
        }),
      );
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

describe('RequirementsSection (W1.10)', () => {
  it('writes each status in words and lets the owner confirm a wish on the current version', async () => {
    act(() => root.render(<RequirementsSection projectId={PROJECT} canConfirm />));
    await wait();
    const text = document.body.textContent ?? '';
    expect(text).toContain('Met: 3 bedrooms. The plan (version 4) has it.');
    expect(text).toContain('Open: Sunny reading corner. Tatva cannot check this from the plan.');
    const buttons = [...document.querySelectorAll('button')];
    expect(buttons).toHaveLength(1);
    act(() => buttons[0]!.click());
    await wait();
    expect(posts).toEqual([{ key: 'wish:x', version: 4 }]);
  });
});
