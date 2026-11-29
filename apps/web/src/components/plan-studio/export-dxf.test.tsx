// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Design from '@tatva/design';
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

let failNext = false;
vi.mock('@tatva/design', async (importOriginal) => {
  const real = await importOriginal<typeof Design>();
  return {
    ...real,
    planDxfByLevel: (...args: Parameters<typeof real.planDxfByLevel>) => {
      if (failNext) throw new Error('Simulated failure at writer.ts:42');
      return real.planDxfByLevel(...args);
    },
  };
});

const { DXF_ERROR, ExportDialog } = await import('./ExportDialog');

/** DS-062: the DXF card downloads one file per floor and says how many. */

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

function threeFloors(): PlanScene {
  let p = applyPlanCommand(ground(), {
    type: 'add_level',
    name: 'First floor',
    height_mm: 3_000,
    copy_from: 'l1',
    copy: 'all',
  });
  p = applyPlanCommand(p, {
    type: 'add_level',
    name: 'Terrace',
    height_mm: 3_000,
    copy: 'none',
  });
  return p;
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
const status = () => host.querySelector('[role="status"]')?.textContent ?? '';

describe('Export dialog DXF (DS-062)', () => {
  it('a single-floor plan downloads one DXF named after the plan', () => {
    open(ground());
    click(button('DXF for CAD'));
    expect(downloads.map((d) => [d.name, d.mime])).toEqual([['Our-house.dxf', 'application/dxf']]);
    // W1.05: DXF 2000 by default, millimetres in the header.
    expect(downloads[0]!.data).toContain('AC1015');
    expect(downloads[0]!.data).toContain('$INSUNITS\n70\n4');
    expect(downloads[0]!.data).toContain('Status: User edited');
    expect(status()).toBe('DXF downloaded.');
  });

  it('a three-floor plan downloads one file per floor and says so', () => {
    open(threeFloors());
    click(button('DXF for CAD, 3 files'));
    expect(downloads.map((d) => d.name)).toEqual([
      'Our-house-Ground-floor.dxf',
      'Our-house-First-floor.dxf',
      'Our-house-Terrace.dxf',
    ]);
    expect(status()).toBe('3 DXF files downloaded, one per floor.');
    // Each floor also has its own button; the empty one says it holds only notes.
    const text = host.textContent ?? '';
    expect(text).toContain('Empty floor: the file holds only notes');
    downloads.length = 0;
    click(button('DXF: Terrace'));
    expect(downloads.map((d) => d.name)).toEqual(['Our-house-Terrace.dxf']);
    expect(status()).toBe('DXF downloaded.');
  });

  it('shows the plain error, never a stack trace, when the DXF cannot be made', () => {
    open(ground());
    failNext = true;
    try {
      click(button('DXF for CAD'));
    } finally {
      failNext = false;
    }
    expect(status()).toBe(DXF_ERROR);
    expect(host.textContent).not.toContain('writer.ts');
    expect(downloads).toHaveLength(0);
  });
});
