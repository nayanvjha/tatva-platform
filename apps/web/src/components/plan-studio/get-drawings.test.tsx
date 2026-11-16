// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Format from './format';
import { SHEETS_SIGNED_OUT, type SheetsAccount, type SheetsClient } from './DrawingSheetsCard';
import { ExportDialog } from './ExportDialog';
import { PACK_COPY } from './pack/copy';
import { readZip } from './pack/zip';
import { onePlan } from './pack/test-plans';

const downloads: { name: string; mime: string; data: BlobPart }[] = [];
vi.mock('./format', async (importOriginal) => {
  const real = await importOriginal<typeof Format>();
  return {
    ...real,
    download: (name: string, mime: string, data: BlobPart) => {
      downloads.push({ name, mime, data });
    },
  };
});

const { GetDrawingsDialog } = await import('./GetDrawingsDialog');

/** BF-160: the Simple "Get drawings" dialog and the sheets wiring. */

const client: SheetsClient = {
  create: () => Promise.resolve('off' as const),
  get: () => Promise.resolve('gone' as const),
  remove: () => Promise.resolve(undefined),
};
const ACCOUNT: SheetsAccount = {
  planId: '11111111-1111-4111-8111-111111111111',
  savedVersion: 2,
  unsaved: false,
  client,
};

function polyfillDialog() {
  const proto = window.HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  polyfillDialog();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  downloads.length = 0;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function render(over: Partial<Parameters<typeof GetDrawingsDialog>[0]> = {}) {
  const onMore = vi.fn();
  act(() =>
    root.render(
      <GetDrawingsDialog
        open
        onClose={() => undefined}
        plan={onePlan()}
        planId="device-plan-1"
        status="user_edited"
        requirements={null}
        units="imperial"
        onMore={onMore}
        {...over}
      />,
    ),
  );
  return { onMore, dialog: host.querySelector('[data-testid="get-drawings"]')! };
}

describe('GetDrawingsDialog (BF-160 item 8)', () => {
  it('offers the pack first, then Print drawing sheets, then More file types', () => {
    const { dialog } = render();
    const buttons = [...dialog.querySelectorAll('button')].map((b) => b.textContent ?? '');
    expect(buttons[0]).toContain(PACK_COPY['pack.button']);
    expect(buttons[1]).toContain(PACK_COPY['pack.print']);
    expect(buttons[2]).toContain(PACK_COPY['pack.more']);
    expect(dialog.textContent).toContain(PACK_COPY['pack.help']);
  });

  it('never shows SVG, DXF or JSON in Simple', () => {
    const { dialog } = render({ sheets: ACCOUNT });
    expect(dialog.textContent).not.toMatch(/\b(SVG|DXF|JSON)\b/i);
    for (const text of Object.values(PACK_COPY)) expect(text).not.toMatch(/\b(SVG|DXF|JSON)\b/i);
  });

  it('offers "Include drawing sheets", ticked, only with an account', () => {
    const { dialog } = render();
    expect(dialog.textContent).not.toContain(PACK_COPY['pack.include_sheets']);
    const signed = render({ sheets: ACCOUNT });
    const box = signed.dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(signed.dialog.textContent).toContain(PACK_COPY['pack.include_sheets']);
    expect(box.checked).toBe(true);
  });

  it('opens More file types', () => {
    const { dialog, onMore } = render();
    const more = [...dialog.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(PACK_COPY['pack.more']),
    )!;
    act(() => more.click());
    expect(onMore).toHaveBeenCalledOnce();
  });

  it('cannot make a pack of an empty plan, and says why', () => {
    const blank = { ...onePlan(), walls: [], rooms: [], nodes: [] };
    const { dialog } = render({ plan: blank });
    expect(dialog.querySelector<HTMLButtonElement>('[data-testid="pack-download"]')!.disabled).toBe(
      true,
    );
    expect(dialog.textContent).toContain(PACK_COPY['pack.empty_plan']);
  });

  it('downloads the ZIP and says so in the live region', async () => {
    const { dialog } = render();
    const button = dialog.querySelector<HTMLButtonElement>('[data-testid="pack-download"]')!;
    await act(() => {
      button.click();
      return Promise.resolve();
    });
    await vi.waitFor(
      () => {
        // jsdom draws no pictures, so the note about them follows the success words.
        expect(host.querySelector('[data-testid="pack-status"]')!.textContent).toMatch(
          new RegExp(`^${PACK_COPY['pack.success']}`),
        );
      },
      { timeout: 20_000 },
    );
    expect(downloads).toHaveLength(1);
    expect(downloads[0]!.name).toMatch(/^Our-house-for-architect-\d{4}-\d{2}-\d{2}\.zip$/);
    expect(downloads[0]!.mime).toBe('application/zip');
    const files = readZip(downloads[0]!.data as Uint8Array).map((e) => e.path);
    expect(files).toContain('Our-house-summary.pdf');
    expect(files).toContain('cad/Our-house-ground-floor.dxf');
  });
});

describe('DrawingSheetsCard wiring (BF-160 item 7)', () => {
  it('keeps the signed-out copy without an account, and the make button with one', () => {
    const plan = onePlan();
    act(() =>
      root.render(
        <ExportDialog
          open
          onClose={() => undefined}
          plan={plan}
          status="user_edited"
          has3d={false}
        />,
      ),
    );
    expect(host.querySelector('[data-testid="sheets-card"]')!.textContent).toContain(
      SHEETS_SIGNED_OUT,
    );
    act(() =>
      root.render(
        <ExportDialog
          open
          onClose={() => undefined}
          plan={plan}
          status="user_edited"
          has3d={false}
          sheets={ACCOUNT}
        />,
      ),
    );
    const card = host.querySelector('[data-testid="sheets-card"]')!;
    expect(card.textContent).not.toContain(SHEETS_SIGNED_OUT);
    expect(card.textContent).toContain('Make drawing sheets');
  });
});
