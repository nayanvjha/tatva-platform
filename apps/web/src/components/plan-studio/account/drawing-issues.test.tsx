// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingIssues } from './DrawingIssues';

/** Scenario 2 W1.09: the issued drawings list says revision, purpose, state and what replaced it. */
const PLAN = '11111111-1111-4111-8111-111111111111';
const issue = (revision: string, over: object = {}) => ({
  id: `00000000-0000-4000-8000-00000000000${revision === 'A' ? 1 : 2}`,
  plan_id: PLAN,
  version: 3,
  revision,
  purpose: 'client_approval',
  note: null,
  paper: 'A3',
  lint_summary: { errors: 0, warnings: 1 },
  status_at_issue: 'rule_checked',
  issued_by: 'You',
  render_status: 'ready',
  approval: 'none',
  superseded_by: null,
  created_at: '2026-11-30T06:00:00.000Z',
  ...over,
});
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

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
        return Promise.resolve(json(201, issue('B')));
      }
      return Promise.resolve(
        json(200, {
          items: [issue('B', { approval: 'approved' }), issue('A', { superseded_by: 'B' })],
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

describe('DrawingIssues (W1.09)', () => {
  it('lists revisions in words and issues the chosen purpose and paper', async () => {
    act(() => root.render(<DrawingIssues accountPlanId={PLAN} />));
    await wait();
    const text = document.body.textContent ?? '';
    expect(text).toContain('Revision B, For client approval, plan version 3. Ready. Approved.');
    expect(text).toContain(
      'Revision A, For client approval, plan version 3. Ready. Not approved yet. Superseded by B.',
    );
    act(() => (document.querySelector('form') as HTMLFormElement).requestSubmit());
    await wait();
    expect(posts).toEqual([
      {
        purpose: 'client_approval',
        paper: 'A3',
        schedules: { doors: true, windows: true, furniture: true, materials: true },
      },
    ]);
  });
});
