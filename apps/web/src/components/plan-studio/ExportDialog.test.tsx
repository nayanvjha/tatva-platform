// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Format from './format';

const downloads: { name: string; mime: string; data: string }[] = [];
vi.mock('./format', async (importOriginal) => {
  const real = await importOriginal<typeof Format>();
  return {
    ...real,
    download: (name: string, mime: string, data: BlobPart) => {
      downloads.push({ name, mime, data: typeof data === 'string' ? data : '' });
    },
  };
});

const { DXF_VERSION_LABEL, dxfCaption, ExportDialog } = await import('./ExportDialog');

/** W1.05: the DXF version choice (DXF 2000 by default, R12 for older tools) and its caption. */

function ground(): PlanScene {
  return applyPlanCommand(createBlankPlan('Our house'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 8_000,
    h_mm: 6_000,
    name: 'Living',
    room_type: 'living',
  });
}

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
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  polyfillDialog();
  downloads.length = 0;
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function open(plan: PlanScene) {
  act(() =>
    root.render(
      <ExportDialog open onClose={() => {}} plan={plan} status="user_edited" has3d={false} />,
    ),
  );
}
const button = (text: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text)) ?? null;
const click = (el: Element | null) =>
  act(() => {
    (el as HTMLElement).click();
  });
const radio = (value: string) =>
  host.querySelector<HTMLInputElement>(
    `input[type="radio"][name="plan-dxf-version"][value="${value}"]`,
  );

describe('Export dialog DXF version (W1.05)', () => {
  it('offers DXF 2000 and DXF R12 as a labelled radio group, DXF 2000 chosen', () => {
    open(ground());
    const group = host.querySelector('fieldset');
    expect(group?.querySelector('legend')?.textContent).toBe('DXF version');
    expect(radio('R2000')?.checked).toBe(true);
    expect(radio('R12')?.checked).toBe(false);
    expect(radio('R2000')?.closest('label')?.textContent).toContain('DXF 2000');
    expect(radio('R12')?.closest('label')?.textContent).toContain('DXF R12');
    expect(button('DXF for CAD')?.textContent).toContain(dxfCaption('R2000'));
    expect(dxfCaption('R2000')).toMatch(/^DXF 2000, millimetres\. Layers /);
  });

  it('downloads R2000 by default and R12 when chosen, and names the version on the card', () => {
    open(ground());
    click(button('DXF for CAD'));
    expect(downloads[0]!.data).toContain('\nAC1015\n');
    click(radio('R12'));
    expect(button('DXF for CAD')?.textContent).toContain(dxfCaption('R12'));
    expect(dxfCaption('R12')).toMatch(/^DXF R12, millimetres\. /);
    click(button('DXF for CAD'));
    expect(downloads[1]!.data).toContain('\nAC1009\n');
    expect(downloads[1]!.data).not.toContain('$INSUNITS');
  });

  it('remembers the chosen version for the session', () => {
    open(ground());
    click(radio('R12'));
    act(() => root.unmount());
    root = createRoot(host);
    open(ground());
    expect(radio('R12')?.checked).toBe(true);
    expect(DXF_VERSION_LABEL.R12).toBe('DXF R12');
  });
});

describe('Export dialog file names with the plan version (AHS-P05.8)', () => {
  const svgButton = () => button('SVG drawing');

  it('names the SVG with the saved version from the 3D editor, and keeps the name without it', () => {
    act(() =>
      root.render(
        <ExportDialog
          open
          onClose={() => {}}
          plan={ground()}
          status="user_edited"
          has3d={false}
          fileVersion={14}
        />,
      ),
    );
    click(svgButton());
    expect(downloads.map((d) => d.name)).toEqual(['Our-house-v14.svg']);
    downloads.length = 0;
    open(ground());
    click(svgButton());
    expect(downloads.map((d) => d.name)).toEqual(['Our-house.svg']);
  });
});
