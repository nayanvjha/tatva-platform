// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  applyPlanCommand,
  createBlankPlan,
  GENERIC_FURNITURE,
  genericFurniture,
  genericPiece,
  type PlanCommand,
  selectionFromIds,
  validatePlan,
} from '@tatva/design';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { furnitureBoxes } from '@tatva/design';
import { FurnitureLayer } from './canvas/FurnitureLayer';
import { FURNITURE_COPY, furnitureName, furnitureSize } from './furniture-copy';
import { FurnitureFlag } from './furniture-flag';
import { FurniturePicker } from './FurniturePicker';
import { AddFurnitureEntry, FurniturePanel } from './FurniturePanels';
import { HONESTY_LABELS } from './honesty';
import { Inspector } from './Inspector';

/** BF-090: the furniture picker, the room action, the piece panel and the switch. */

function bedroom(w = 4_000, h = 3_500, name = 'Bedroom 1'): PlanScene {
  return applyPlanCommand(createBlankPlan('Furniture'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: w,
    h_mm: h,
    name,
    room_type: 'bedroom',
  });
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});
const mount = (el: ReactElement, on = true) => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<FurnitureFlag.Provider value={on}>{el}</FurnitureFlag.Provider>));
};
const text = () => host!.textContent ?? '';
const click = (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  act(() => (el as HTMLElement).click());
};
const button = (name: RegExp) =>
  [...host!.querySelectorAll('button')].find((b) => name.test(b.textContent ?? ''));

/** Words outside the approved honesty labels never say "Tatva AI". */
const noAi = (s: string) => {
  let rest = s;
  for (const l of Object.values(HONESTY_LABELS)) rest = rest.split(l).join(' ');
  expect(rest).not.toMatch(/\bAI\b/);
};

describe('BF-090 furniture picker', () => {
  it('groups pieces for the room type first, then Other pieces, with sizes, sources and badges', () => {
    const p = bedroom();
    mount(
      <FurniturePicker
        plan={p}
        roomId={p.rooms[0]!.id}
        units="metric"
        run={() => {}}
        onClose={() => {}}
      />,
    );
    expect(text()).toContain('Add furniture to Bedroom 1');
    expect(text()).toContain(FURNITURE_COPY.note);
    const groups = [...host!.querySelectorAll('section')].map((s) => s.getAttribute('aria-label'));
    // BF-092: the generic groups sit inside "Generic pieces", then "Real products" and the own item.
    expect(groups).toEqual([
      'Generic pieces',
      'For this room',
      'Other pieces',
      'Real products',
      'Your own item',
    ]);
    const first = host!.querySelectorAll('section')[1]!;
    expect(first.textContent).toContain('King-size bed');
    expect(first.textContent).not.toContain('Three-seat sofa');
    const items = host!.querySelectorAll('[data-testid^="furniture-item-"]');
    expect(items).toHaveLength(GENERIC_FURNITURE.length);
    for (const it of items) expect(it.textContent).toContain('Generic, not a real product');
    const king = host!.querySelector('[data-testid="furniture-item-bed_king"]')!;
    expect(king.textContent).toContain('1,850 x 2,050 mm');
    expect(king.textContent).toContain('Tatva standard size, estimate');
    const dining = host!.querySelector('[data-testid="furniture-item-dining_4"]')!;
    expect(dining.textContent).toMatch(/Size from Kitchen Planning Guidelines/);
    expect(host!.querySelector('input[type="search"]')).toBeNull();
    noAi(text());
  });

  it('labels every size without a read source as an estimate', () => {
    const p = bedroom();
    mount(
      <FurniturePicker
        plan={p}
        roomId={p.rooms[0]!.id}
        units="imperial"
        run={() => {}}
        onClose={() => {}}
      />,
    );
    for (const item of GENERIC_FURNITURE) {
      const el = host!.querySelector(`[data-testid="furniture-item-${item.key}"]`)!;
      if (item.basis.source_id === 'tatva-assumption')
        expect(el.textContent, item.key).toContain('Tatva standard size, estimate');
      else expect(el.textContent, item.key).toMatch(/Size from /);
    }
    expect(host!.querySelector('[data-testid="furniture-item-bed_king"]')!.textContent).toContain(
      '6 ft 1 in x 6 ft 9 in',
    );
  });

  it('adds a piece as one command, or shows the failure line and changes nothing', () => {
    const p = bedroom();
    const runs: PlanCommand[] = [];
    mount(
      <FurniturePicker
        plan={p}
        roomId={p.rooms[0]!.id}
        units="metric"
        run={(c) => runs.push(...(Array.isArray(c) ? c : [c]))}
        onClose={() => {}}
      />,
    );
    click(host!.querySelector('[data-testid="furniture-item-bed_king"]'));
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ type: 'add_furniture', key: 'bed_king' });
    expect(text()).toContain('Added King-size bed.');
    act(() => root?.unmount());
    host?.remove();

    const tiny = bedroom(1_200, 1_200, 'Store');
    const none: PlanCommand[] = [];
    mount(
      <FurniturePicker
        plan={tiny}
        roomId={tiny.rooms[0]!.id}
        units="metric"
        run={(c) => none.push(c as PlanCommand)}
        onClose={() => {}}
      />,
    );
    click(host!.querySelector('[data-testid="furniture-item-wardrobe_3door"]'));
    expect(none).toHaveLength(0);
    expect(host!.querySelector('[role="alert"]')!.textContent).toBe(
      'There is not enough free floor in Store for a Three-door wardrobe. It needs 1,500 x 600 mm plus walking space.',
    );
  });

  it('renders nothing with the switch off', () => {
    const p = bedroom();
    mount(
      <>
        <FurniturePicker
          plan={p}
          roomId={p.rooms[0]!.id}
          units="metric"
          run={() => {}}
          onClose={() => {}}
        />
        <AddFurnitureEntry plan={p} roomId={p.rooms[0]!.id} units="metric" run={() => {}} />
      </>,
      false,
    );
    expect(host!.innerHTML).toBe('');
  });
});

describe('BF-090 Add furniture on the selected room', () => {
  const inspector = (p: PlanScene, on: boolean) =>
    mount(
      <Inspector
        plan={p}
        analysis={analysePlan(p)}
        selection={selectionFromIds(p, [p.rooms[0]!.id])}
        findings={validatePlan(p)}
        units="metric"
        run={() => {}}
        onSelect={() => {}}
      />,
      on,
    );

  it('opens the picker for that room', () => {
    const p = bedroom();
    inspector(p, true);
    click(button(/^Add furniture$/));
    expect(text()).toContain('Add furniture to Bedroom 1');
  });

  it('is not shown with the switch off', () => {
    inspector(bedroom(), false);
    expect(button(/Add furniture/)).toBeUndefined();
    expect(text()).not.toContain('furniture');
  });
});

describe('BF-090 selected piece', () => {
  const withBed = (locked = false) => {
    const p = bedroom();
    const f = genericPiece(genericFurniture('bed_queen')!, 'f1', 'l1', {
      x_mm: 2_000,
      y_mm: 1_083,
      rotation_deg: 0,
    });
    return { ...p, furniture: [{ ...f, locked }] };
  };

  it('shows the badge, size, source line and Move, Turn, Resize (MVP-T20), Remove (no Replace)', () => {
    const p = withBed();
    const runs: PlanCommand[] = [];
    mount(
      <FurniturePanel
        plan={p}
        id="f1"
        units="metric"
        findings={[]}
        run={(c) => runs.push(c as PlanCommand)}
        onDone={() => {}}
      />,
    );
    expect(text()).toContain('Generic, not a real product');
    expect(text()).toContain('1,550 x 2,050 mm');
    expect(text()).toContain('Tatva standard size, estimate');
    expect(button(/^Move$/)).toBeTruthy();
    expect(button(/^Resize$/)).toBeTruthy();
    expect(button(/Replace|Change material/)).toBeUndefined();
    click(button(/^Turn$/));
    expect(runs[0]).toEqual({ type: 'rotate_furniture', id: 'f1', rotation_deg: 90 });
    click(button(/^Move$/));
    click(button(/^Move left$/));
    expect(runs[1]).toEqual({ type: 'move_furniture', id: 'f1', by: { dx_mm: -50, dy_mm: 0 } });
    click(button(/^Remove$/));
    expect(runs[2]).toEqual({ type: 'remove_furniture', id: 'f1' });
    expect(
      host!.querySelector(
        '[aria-label="Queen-size bed, generic, 1,550 mm by 2,050 mm, in Bedroom 1"]',
      ),
    ).toBeTruthy();
  });

  it('MVP-T20: resizes from typed width and depth as one command, and refuses an out-of-range size', () => {
    const runs: PlanCommand[] = [];
    mount(
      <FurniturePanel
        plan={withBed()}
        id="f1"
        units="metric"
        findings={[]}
        run={(c) => runs.push(c as PlanCommand)}
        onDone={() => {}}
      />,
    );
    click(button(/^Resize$/));
    const [w, d] = [...host!.querySelectorAll<HTMLInputElement>('form input')];
    // The fields start at the piece's size.
    expect([w!.value, d!.value]).toEqual(['1,550 mm', '2,050 mm']);
    const setValue = (el: HTMLInputElement, v: string) =>
      act(() => {
        Reflect.set(HTMLInputElement.prototype, 'value', v, el);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    setValue(w!, '50 mm');
    click(button(/^Apply size$/));
    expect(runs).toEqual([]);
    expect(host!.querySelector('[role="alert"]')?.textContent).toBe(
      'Width and depth go from 100 mm to 6,000 mm.',
    );
    setValue(w!, '1,400 mm');
    setValue(d!, '1900');
    click(button(/^Apply size$/));
    expect(runs).toEqual([
      { type: 'resize_furniture', id: 'f1', width_mm: 1_400, depth_mm: 1_900 },
    ]);
  });

  it('MVP-T20: a catalogue product keeps its size and says why instead of the fields', () => {
    const p = withBed();
    const fixed = {
      ...p,
      furniture: p.furniture.map((f) => ({
        ...f,
        size: { ...f.size, source: 'catalogue_listed' as const },
      })),
    };
    mount(
      <FurniturePanel
        plan={fixed}
        id="f1"
        units="metric"
        findings={[]}
        run={() => {}}
        onDone={() => {}}
      />,
    );
    click(button(/^Resize$/));
    expect(host!.querySelector('form input')).toBeNull();
    expect(text()).toContain('This piece keeps its listed or measured size.');
  });

  it('a locked piece says so and its actions are off', () => {
    mount(
      <FurniturePanel
        plan={withBed(true)}
        id="f1"
        units="metric"
        findings={[]}
        run={() => {}}
        onDone={() => {}}
      />,
    );
    expect(text()).toContain('This piece is locked. Unlock it first.');
    expect((button(/^Turn$/) as HTMLButtonElement).disabled).toBe(true);
  });

  it('draws the outline with its label in 2D, and the clearance hatch when selected', () => {
    const p = withBed();
    const an = analysePlan(p);
    mount(
      <svg>
        <FurnitureLayer
          plan={p}
          analysis={an}
          units="metric"
          fontMm={200}
          idPrefix="t"
          selectedId="f1"
          hit
        />
      </svg>,
    );
    const shape = host!.querySelector('polygon[data-kind="furniture"]')!;
    expect(shape.getAttribute('aria-label')).toBe(
      furnitureName(p.furniture[0]!, 'Bedroom 1', 'metric'),
    );
    expect(host!.querySelector('text')!.textContent).toBe('Queen-size bed');
    expect(host!.querySelectorAll('[data-testid="furniture-zone"]').length).toBe(3);
  });

  it('builds 3D boxes of true size', () => {
    const [b] = furnitureBoxes(withBed());
    expect(b).toMatchObject({ width_mm: 1_550, depth_mm: 2_050, height_mm: 450, z1: 450 });
    expect(furnitureSize(1_550, 2_050, 'metric')).toBe('1,550 x 2,050 mm');
  });
});
