// @vitest-environment jsdom
import { BOQ_CAUTION_TEXT, BOQ_DISCLAIMER, type PlanScene } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan, planBoq } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boqSheetHtml } from './boq-print';
import { BoqView } from './BoqView';
import { ExportDialog } from './ExportDialog';

/** DS-056: the "By room" bill of quantities view and the two BOQ export entries. */

function plan(name = 'Bedroom'): PlanScene {
  return applyPlanCommand(createBlankPlan('Flat 4B'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name,
    room_type: 'bedroom',
  });
}

const MONEY = /₹|\bINR\b|\bRs\.?\s?\d|\brates? (?!source)|\bamounts?\b|\bcurrency\b/i;

let root: Root | null = null;
let host: HTMLElement;

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.restoreAllMocks();
});

describe('BOQ view (By room)', () => {
  it('shows the disclaimer, a real table per room, state badges and no currency', () => {
    const html = renderToStaticMarkup(<BoqView doc={plan()} units="metric" />);
    expect(html).toContain(BOQ_DISCLAIMER);
    expect(html).toContain('<table');
    expect(html).toContain('<th scope="col">Measured from</th>');
    expect(html).toContain('Floor finish area');
    expect(html).toContain('Estimated');
    expect(html).toContain('Whole home');
    expect(html).toContain('Prices need a rate source. Ask a professional for a quote.');
    expect(html.replace(BOQ_DISCLAIMER, '')).not.toMatch(MONEY);
  });

  it('switches units with a labelled radio group and shows both units', () => {
    act(() => root!.render(<BoqView doc={plan()} units="metric" />));
    const group = host.querySelector('fieldset')!;
    expect(group.querySelector('legend')!.textContent).toBe('Show quantities in');
    const radios = [...group.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((r) => r.value)).toEqual(['metric', 'imperial']);
    expect(host.textContent).toContain('sq m');
    expect(host.textContent).toContain('sq ft');
    act(() => radios[1]!.click());
    const firstUnit = host.querySelector('tbody tr td:nth-child(3)')!.textContent;
    expect(firstUnit).toBe('sq ft');
  });

  it('opens the formula with How, and keeps Get prices unavailable', () => {
    act(() => root!.render(<BoqView doc={plan()} units="metric" />));
    const how = host.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    expect(how.textContent).toBe('How');
    act(() => how.click());
    expect(how.getAttribute('aria-expanded')).toBe('true');
    expect(host.textContent).toContain('Inside the wall faces');
    const prices = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === 'Get prices',
    )!;
    expect(prices.disabled).toBe(true);
  });

  it('marks lines resting on Tatva AI estimates and lists open rooms', () => {
    let p = plan();
    p = applyPlanCommand(p, {
      type: 'set_wall_source',
      ids: [p.walls[0]!.id],
      source: 'ai_estimate',
    });
    p = applyPlanCommand(p, {
      type: 'add_room',
      name: 'Terrace',
      room_type: 'balcony',
      x_mm: 20_000,
      y_mm: 20_000,
    });
    const html = renderToStaticMarkup(<BoqView doc={p} units="metric" />);
    expect(html).toContain(BOQ_CAUTION_TEXT);
    expect(html).toContain('Rooms not closed');
    expect(html).toContain('Terrace');
  });

  it('says to draw a plan first when there are no walls', () => {
    const html = renderToStaticMarkup(<BoqView doc={createBlankPlan('Empty')} units="metric" />);
    expect(html).toContain('Draw or generate a plan first.');
  });
});

describe('BOQ exports', () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
  });

  function renderDialog(p: PlanScene) {
    act(() =>
      root!.render(
        <ExportDialog open onClose={() => {}} plan={p} status="user_edited" has3d={false} />,
      ),
    );
    const card = (title: string) =>
      [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith(title))!;
    return card;
  }

  it('"BOQ (CSV)" downloads a CSV with the header row', async () => {
    const blobs: Blob[] = [];
    URL.createObjectURL = vi.fn((b: Blob) => {
      blobs.push(b);
      return 'blob:x';
    });
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const card = renderDialog(plan());
    act(() => card('BOQ (CSV)').click());
    expect(click).toHaveBeenCalled();
    expect(blobs[0]!.type).toBe('text/csv;charset=utf-8');
    const text = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.readAsText(blobs[0]!);
    });
    expect(text.split('\r\n')[0]).toBe(
      'Level,Room,Category,Item,Quantity,Unit,Formula,Measurement state,Caution',
    );
    expect(host.textContent).toContain('BOQ (CSV) downloaded.');
  });

  it('"BOQ sheet (print)" opens the print window, and says so when it is blocked', () => {
    const w = {
      document: document.implementation.createHTMLDocument('x'),
      focus: vi.fn(),
      print: vi.fn(),
    };
    const open = vi.spyOn(window, 'open').mockReturnValue(w as unknown as Window);
    const card = renderDialog(plan());
    act(() => card('BOQ sheet (print)').click());
    expect(open).toHaveBeenCalled();
    expect(w.print).toHaveBeenCalled();
    expect(w.document.body.innerHTML).toContain('Bill of quantities: Flat 4B');
    open.mockReturnValue(null);
    act(() => card('BOQ sheet (print)').click());
    expect(host.textContent).toContain('The browser blocked the print window');
  });
});

describe('BOQ printable sheet', () => {
  it('has a title block, the disclaimer, escaped names and no currency', () => {
    const boq = planBoq(plan('<b>Hall</b>'), {
      generated_at: '2026-11-08T10:00:00.000Z',
      units: 'metric',
    });
    const html = boqSheetHtml(boq);
    expect(html).toContain('Bill of quantities: Flat 4B');
    expect(html).toContain('2026-11-08');
    expect(html).toContain('Units: Metres');
    expect(html).toContain('&lt;b&gt;Hall&lt;/b&gt;');
    expect(html).not.toContain('<b>Hall</b>');
    expect(html.replace(BOQ_DISCLAIMER, '')).not.toMatch(MONEY);
  });
});
