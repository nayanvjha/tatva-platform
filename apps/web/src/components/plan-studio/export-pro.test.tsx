// @vitest-environment jsdom
import { PLAN_PRECISION_SENTENCE } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webFlagOn } from '../../lib/web-features';
import type * as Format from './format';

const downloads: { name: string; mime: string; data: BlobPart }[] = [];
vi.mock('./format', async (importOriginal) => {
  const real = await importOriginal<typeof Format>();
  return {
    ...real,
    download: (name: string, mime: string, data: BlobPart) => downloads.push({ name, mime, data }),
  };
});
const { ExportDialog } = await import('./ExportDialog');

/** G-23: the IFC4 and BOQ spreadsheet cards, behind their switches, with the precision sentence. */
const plan = applyPlanCommand(createBlankPlan('Our house'), {
  type: 'add_rect_room',
  x_mm: 0,
  y_mm: 0,
  w_mm: 8_000,
  h_mm: 6_000,
  name: 'Living',
  room_type: 'living',
});
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  const proto = window.HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  downloads.length = 0;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const render = (pro?: { ifc: boolean; xlsx: boolean; confirmed: boolean }) =>
  act(() =>
    root.render(
      <ExportDialog
        open
        onClose={() => {}}
        plan={plan}
        status="user_edited"
        has3d={false}
        {...(pro ? { pro } : {})}
      />,
    ),
  );
const button = (t: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(t)) ?? null;

describe('professional exports (G-23)', () => {
  it('are hidden with the switches off', () => {
    render();
    expect(button('IFC4 model')).toBeNull();
    expect(button('BOQ spreadsheet')).toBeNull();
  });

  it('download an IFC4 file and an XLSX workbook, with the precision sentence shown', () => {
    render({ ifc: true, xlsx: true, confirmed: false });
    expect(document.body.textContent).toContain(PLAN_PRECISION_SENTENCE);
    act(() => button('IFC4 model')!.click());
    act(() => button('BOQ spreadsheet')!.click());
    expect(downloads.map((d) => d.name)).toEqual(['Our-house.ifc', 'Our-house-boq.xlsx']);
    const ifc = downloads[0]!.data as string;
    expect(ifc).toContain("FILE_SCHEMA(('IFC4'));");
    expect(ifc).toContain('Not confirmed');
    expect(downloads[1]!.mime).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  });

  it('switch on in staging and off in production unless their variable says otherwise', () => {
    expect(webFlagOn('plan_export_ifc', { APP_ENV: 'staging' })).toBe(true);
    expect(webFlagOn('plan_export_boq_xlsx', { APP_ENV: 'production' })).toBe(false);
  });
});
