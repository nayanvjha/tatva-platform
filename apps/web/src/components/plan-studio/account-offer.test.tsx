// @vitest-environment jsdom
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountFlag } from './account/account-flag';
import { OFFER_COPY, showAccountOffer } from './account/AccountOffer';
import { flushFrames, installDom } from './canvas/test-harness';
import { Editor } from './Editor';
import { newPlanId, savePlan } from './store';
import { openFreshStore } from './store-test-utils';

/**
 * BF-081 item 3 (D-BF-0810): "Save to my account" is offered only after the first design, in
 * Simple mode, signed out, with web sign-in available; "Not now" hides it for this design and
 * the project menu brings it back.
 */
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
const button = (name: string) =>
  [...document.querySelectorAll('button')].find(
    (b) => (b.textContent ?? '').replace(/\s+/g, ' ').trim() === name,
  ) ?? null;

const oneRoom = () =>
  applyPlanCommand(createBlankPlan('Our home'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Kitchen',
    room_type: 'kitchen',
    source: 'user',
  });

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Web sign-in on, signed out. */
function signedOutApi() {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      Promise.resolve(
        url.endsWith('/auth/web/status')
          ? json(200, { enabled: true })
          : json(401, { error: { code: 'UNAUTHENTICATED', message: 'x', details: {} } }),
      ),
    ),
  );
}

let root: Root | null = null;
let host: HTMLElement;
function mount(planId: string, initial = oneRoom(), enabled = true) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <AccountFlag.Provider value={{ enabled, openAccountPlanId: null }}>
        <Editor
          planId={planId}
          initial={initial}
          underlayUrl={null}
          onExit={() => undefined}
          simpleAvailable
          mode="simple"
          onModeChange={() => undefined}
        />
      </AccountFlag.Provider>,
    ),
  );
  flushFrames();
}

beforeEach(async () => {
  installDom();
  polyfillDialog();
  window.localStorage.clear();
  await openFreshStore();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  vi.unstubAllGlobals();
});

describe('account offer rule', () => {
  it('needs Simple, signed out, a first design, a browser save, not hidden and not linked', () => {
    const base = {
      simple: true,
      member: 'signed_out' as const,
      firstDesignChosen: true,
      savedOnDevice: true,
      hidden: false,
      linked: false,
    };
    expect(showAccountOffer(base)).toBe(true);
    expect(showAccountOffer({ ...base, simple: false })).toBe(false);
    expect(showAccountOffer({ ...base, member: 'signed_in' })).toBe(false);
    expect(showAccountOffer({ ...base, member: 'unavailable' })).toBe(false);
    expect(showAccountOffer({ ...base, firstDesignChosen: false })).toBe(false);
    expect(showAccountOffer({ ...base, savedOnDevice: false })).toBe(false);
    expect(showAccountOffer({ ...base, hidden: true })).toBe(false);
    expect(showAccountOffer({ ...base, linked: true })).toBe(false);
  });
});

describe('account offer in the simple workspace', () => {
  it('shows one calm line after the first design is saved, with both buttons', async () => {
    signedOutApi();
    const id = newPlanId();
    await savePlan(id, oneRoom());
    mount(id);
    await wait(700);
    const offer = host.querySelector('[data-testid="account-offer"]');
    expect(offer?.textContent).toContain(OFFER_COPY.text);
    expect(button(OFFER_COPY.save)).not.toBeNull();
    expect(button(OFFER_COPY.not_now)).not.toBeNull();
    // Not a modal: no dialog opened for it.
    expect(document.querySelector('dialog[open]')).toBeNull();
  });

  it('is not shown before a first design exists', async () => {
    signedOutApi();
    const id = newPlanId();
    mount(id, createBlankPlan('Empty'));
    await wait(700);
    expect(host.querySelector('[data-testid="account-offer"]')).toBeNull();
  });

  it('"Not now" hides it for this design, and it stays hidden after reopening', async () => {
    signedOutApi();
    const id = newPlanId();
    await savePlan(id, oneRoom());
    mount(id);
    await wait(700);
    act(() => button(OFFER_COPY.not_now)!.click());
    expect(host.querySelector('[data-testid="account-offer"]')).toBeNull();
    act(() => root?.unmount());
    host.remove();
    mount(id);
    await wait(700);
    expect(host.querySelector('[data-testid="account-offer"]')).toBeNull();
    // The project menu still has "Save to my account".
    act(() => button('Project')!.click());
    expect(button(OFFER_COPY.menu)).not.toBeNull();
  });

  it('with the server switch off nothing about accounts appears', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const id = newPlanId();
    await savePlan(id, oneRoom());
    mount(id, oneRoom(), false);
    await wait(700);
    expect(host.querySelector('[data-testid="account-offer"]')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
