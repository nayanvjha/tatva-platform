// @vitest-environment jsdom
import { applyPlanCommand, createBlankPlan, PLAN_DXF_DISCLAIMER } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Format from './format';

/** EC-014 (D-EC-1404): the 3D picture carries the drawing note and status (spec 12.7 item 2). */

const downloads: { name: string; mime: string }[] = [];
vi.mock('./format', async (importOriginal) => {
  const real = await importOriginal<typeof Format>();
  return {
    ...real,
    download: (name: string, mime: string) => {
      downloads.push({ name, mime });
    },
  };
});

const { ExportDialog } = await import('./ExportDialog');
const { bandHeight, PICTURE_STAMP_FAILED, pictureNote, stampPicture } =
  await import('./picture-stamp');

interface Call {
  op: string;
  args: unknown[];
}

/** A stand-in 2D context that records what is drawn and measures 6 px per letter at 10 px. */
function fakeCanvas(withContext = true) {
  const calls: Call[] = [];
  const ctx = {
    fillStyle: '',
    font: '10px sans-serif',
    textBaseline: '',
    drawImage: (...args: unknown[]) => calls.push({ op: 'drawImage', args }),
    fillRect: (...args: unknown[]) => calls.push({ op: 'fillRect', args }),
    fillText: (...args: unknown[]) => calls.push({ op: 'fillText', args: [...args, ctx.font] }),
    measureText: (t: string) => ({ width: t.length * 0.6 * parseInt(ctx.font, 10) }),
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => (withContext ? ctx : null),
  } as unknown as HTMLCanvasElement;
  return { canvas, calls };
}

describe('pictureNote and stampPicture', () => {
  it('the note is the drawing disclaimer, the status step and the maker', () => {
    const n = pictureNote('User edited');
    expect(n.startsWith(PLAN_DXF_DISCLAIMER)).toBe(true);
    expect(n).toContain('Status: User edited.');
    expect(n).toMatch(/not for construction/);
    expect(n).not.toMatch(/certified|compliant|guaranteed/i);
  });

  it('copies the picture and writes the whole note on one line in a band under it', () => {
    const src = { width: 1200, height: 800 } as HTMLCanvasElement;
    const { canvas, calls } = fakeCanvas();
    const out = stampPicture(src, pictureNote('Rule checked'), () => canvas)!;
    expect(out.width).toBe(1200);
    expect(out.height).toBe(800 + bandHeight(1200));
    expect(calls[0]).toEqual({ op: 'drawImage', args: [src, 0, 0] });
    expect(calls.find((c) => c.op === 'fillRect')!.args).toEqual([0, 800, 1200, bandHeight(1200)]);
    const text = calls.find((c) => c.op === 'fillText')!;
    expect(text.args[0]).toBe(pictureNote('Rule checked'));
    // The font shrank until the note fits inside the width less the margins.
    const px = parseInt(String(text.args[3]), 10);
    expect(pictureNote('Rule checked').length * 0.6 * px).toBeLessThanOrEqual(
      1200 - bandHeight(1200),
    );
  });

  it('is null when the browser gives no 2D context', () => {
    const src = { width: 100, height: 100 } as HTMLCanvasElement;
    expect(stampPicture(src, 'x', () => fakeCanvas(false).canvas)).toBeNull();
  });
});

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
let view: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  polyfillDialog();
  downloads.length = 0;
  host = document.createElement('div');
  view = document.createElement('div');
  view.dataset.testid = 'view3d';
  view.appendChild(document.createElement('canvas'));
  document.body.append(host, view);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  view.remove();
  vi.restoreAllMocks();
});

const plan = applyPlanCommand(createBlankPlan('Our house'), {
  type: 'add_rect_room',
  x_mm: 0,
  y_mm: 0,
  w_mm: 8_000,
  h_mm: 6_000,
  name: 'Living',
  room_type: 'living',
});

function openDialog() {
  act(() =>
    root.render(<ExportDialog open onClose={() => {}} plan={plan} status="user_edited" has3d />),
  );
}
const button = (text: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text)) ?? null;
const status = () => host.querySelector('[role="status"]')?.textContent ?? '';

describe('Export dialog 3D picture (EC-014)', () => {
  it('downloads the stamped picture, with the status of the plan in the note', () => {
    const { canvas, calls } = fakeCanvas();
    const toBlob = vi.fn((cb: BlobCallback) => cb(new Blob(['png'], { type: 'image/png' })));
    (canvas as unknown as { toBlob: typeof toBlob }).toBlob = toBlob;
    const real = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) =>
      tag === 'canvas' ? canvas : real(tag),
    );
    openDialog();
    act(() => button('3D picture')!.click());
    expect(calls.find((c) => c.op === 'fillText')!.args[0]).toBe(pictureNote('User edited'));
    expect(toBlob).toHaveBeenCalledOnce();
    expect(downloads).toEqual([{ name: 'Our-house-3d.png', mime: 'image/png' }]);
    expect(status()).toBe('3D picture downloaded.');
  });

  it('downloads nothing and says why when the note cannot be added', () => {
    const real = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) =>
      tag === 'canvas' ? fakeCanvas(false).canvas : real(tag),
    );
    openDialog();
    act(() => button('3D picture')!.click());
    expect(downloads).toEqual([]);
    expect(status()).toBe(PICTURE_STAMP_FAILED);
  });
});
