// @vitest-environment jsdom
import { createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VersionHistory } from './VersionHistory';

/** Scenario 2 W1.08: "Name this point" names the last saved version and the list shows the name. */
const PLAN = '11111111-1111-4111-8111-111111111111';
const author = { id: '22222222-2222-4222-8222-222222222222', label: 'You' };
const summary = (version: number, kind = 'save', label: string | null = null) => ({
  version,
  kind,
  note: null,
  status: 'user_edited',
  errors: 0,
  warnings: 0,
  author,
  created_at: '2026-11-30T06:00:00.000Z',
  restored_from: null,
  label,
});
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let host: HTMLDivElement;
let root: Root;
const posted: unknown[] = [];
let named = false;

beforeEach(() => {
  const proto = window.HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  named = false;
  posted.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/checkpoints') && init?.method === 'POST') {
        posted.push(JSON.parse(init.body as string));
        named = true;
        return Promise.resolve(json(201, summary(3, 'checkpoint', 'Client approved layout')));
      }
      if (url.includes('/versions?'))
        return Promise.resolve(
          json(200, {
            items: named
              ? [summary(3, 'checkpoint', 'Client approved layout'), summary(2), summary(1)]
              : [summary(2), summary(1)],
            next_cursor: null,
          }),
        );
      return Promise.resolve(
        json(200, {
          id: PLAN,
          title: 'Home',
          current_version: named ? 3 : 2,
          status: 'user_edited',
          errors: 0,
          warnings: 0,
          updated_at: '2026-11-30T06:00:00.000Z',
          project_id: null,
          scene: createBlankPlan('Home'),
          findings: [],
          ladder: [],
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

describe('VersionHistory checkpoints (W1.08)', () => {
  it('names the last saved version and lists it by name', async () => {
    act(() =>
      root.render(
        <VersionHistory
          open
          onClose={() => undefined}
          accountPlanId={PLAN}
          simple={false}
          onRestored={() => undefined}
        />,
      ),
    );
    await wait();
    const input = document.querySelector('input:not([type])') as HTMLInputElement;
    const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
    act(() => {
      // React tracks the native setter; calling it on the element is how a test types a value.
      value.set?.call(input, 'Client approved layout');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      (document.querySelector('form') as HTMLFormElement).requestSubmit();
    });
    await wait();
    expect(posted).toEqual([{ base_version: 2, label: 'Client approved layout' }]);
    expect(document.body.textContent).toContain('Named "Client approved layout".');
  });
});
