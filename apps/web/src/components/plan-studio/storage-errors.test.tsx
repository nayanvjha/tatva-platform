// @vitest-environment jsdom
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushFrames, installDom } from './canvas/test-harness';
import { readPlanConversation, writePlanConversation } from './conversation/draft-store';
import { Editor } from './Editor';
import { ProjectDb } from './project-db';
import { SAVE_COPY, StorageNotice } from './SaveNotice';
import PlanStudioApp from './PlanStudioApp';
import {
  loadPlan,
  openProjectStore,
  resetProjectStoreForTests,
  savePlan,
  STORAGE_COPY,
} from './store';
import { openFreshStore } from './store-test-utils';

/**
 * BF-080 items 12 to 14: the save status words, storage full and private windows. The person's
 * change always stays on screen.
 */

const QUOTA_COPY =
  "This browser's storage is full. Download your project to keep it, then delete an old design.";
const PRIVATE_COPY =
  'This browser is not keeping your design, which happens in private windows. Download your project before you close this tab.';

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

const nameOf = (el: Element) =>
  (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
const button = (name: string) =>
  [...document.querySelectorAll('button')].find((b) => nameOf(b) === name) ?? null;

let root: Root | null = null;
let host: HTMLElement;

function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  flushFrames();
}

const room = () =>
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

/** Renames the plan as a person would: type in the name field and leave it. */
function rename(name: string) {
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Plan name"]')!;
  act(() => {
    Reflect.set(HTMLInputElement.prototype, 'value', name, input);
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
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
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('storage notices (BF-080 items 13 and 14)', () => {
  it('uses the exact words', () => {
    expect(STORAGE_COPY.quota).toBe(QUOTA_COPY);
    expect(STORAGE_COPY.private).toBe(PRIVATE_COPY);
    expect(SAVE_COPY['save.device']).toBe('Saved on this device only');
  });

  it('storage full: the words, "Download my project" and "See my designs"', () => {
    const download = vi.fn();
    const see = vi.fn();
    mount(<StorageNotice problem="quota" onDownload={download} onSeeDesigns={see} />);
    const alert = host.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain(QUOTA_COPY);
    act(() => button('Download my project')!.click());
    act(() => button('See my designs')!.click());
    expect(download).toHaveBeenCalledOnce();
    expect(see).toHaveBeenCalledOnce();
  });

  it('private window: the words, through a status region', () => {
    mount(<StorageNotice problem="private" onDownload={() => undefined} />);
    expect(host.querySelector('[role="status"]')!.textContent).toContain(PRIVATE_COPY);
    expect(button('See my designs')).toBeNull();
  });
});

describe('the editor when saving fails', () => {
  it('Simple says "Saved on this device only" and explains it in a dialog', async () => {
    await savePlan('s1', room());
    mount(
      <Editor
        planId="s1"
        initial={room()}
        underlayUrl={null}
        onExit={() => undefined}
        simpleAvailable
        mode="simple"
      />,
    );
    await wait(50);
    const status = [...host.querySelectorAll('header [role="status"]')].map((e) => e.textContent);
    expect(status).toContain('Saved on this device only');
    const what = button('What does this mean?')!;
    act(() => what.focus());
    act(() => what.click());
    const dialog = document.querySelector('dialog[open]')!;
    expect(dialog.textContent).toContain(SAVE_COPY['save.explain']);
    act(() => button('Close')!.click());
    expect(document.querySelector('dialog[open]')).toBeNull();
    expect(document.activeElement).toBe(what);
  });

  it('storage full shows the exact copy and keeps the change on screen', async () => {
    await savePlan('q1', room());
    const quota = new DOMException('full', 'QuotaExceededError');
    vi.spyOn(ProjectDb.prototype, 'put').mockRejectedValue(quota);
    mount(
      <Editor
        planId="q1"
        initial={room()}
        underlayUrl={null}
        onExit={() => undefined}
        simpleAvailable
        mode="simple"
      />,
    );
    rename('Our new home');
    await wait(700);
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(QUOTA_COPY);
    expect(button('Download my project')).toBeTruthy();
    expect(button('See my designs')).toBeTruthy();
    // The change is still on screen; only the stored copy is behind.
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Plan name"]')!.value).toBe(
      'Our new home',
    );
    expect((await loadPlan('q1'))!.name).toBe('Our home');
    // A conversation write that cannot be stored stays for this visit.
    expect(writePlanConversation('q1', { turns: [] })).toBe(true);
    expect(readPlanConversation('q1')).toEqual({ turns: [] });
  });

  it('private window (IndexedDB blocked) shows the exact copy in the editor', async () => {
    mount(
      <Editor
        planId="b1"
        initial={room()}
        underlayUrl={null}
        onExit={() => undefined}
        simpleAvailable
        mode="simple"
        privateMode
      />,
    );
    await wait(50);
    expect(host.textContent).toContain(PRIVATE_COPY);
    expect(button('Download my project')).toBeTruthy();
  });

  it('the home screen says so when IndexedDB will not open (private window)', async () => {
    resetProjectStoreForTests();
    const blocked = {
      open() {
        throw new DOMException('blocked', 'InvalidStateError');
      },
    } as unknown as IDBFactory;
    await openProjectStore({ factory: blocked });
    mount(<PlanStudioApp simpleAvailable />);
    await wait(20);
    expect(host.querySelector('[data-testid="storage-private"]')!.textContent).toContain(
      PRIVATE_COPY,
    );
  });
});
