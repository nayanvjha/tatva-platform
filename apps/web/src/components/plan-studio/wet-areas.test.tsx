// @vitest-environment jsdom
import type { PlanScene, RoomType } from '@tatva/contracts';
import {
  analysePlan,
  applyPlanCommand,
  createBlankPlan,
  selectionFromIds,
  validatePlan,
} from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Inspector } from './Inspector';
import { Checks } from './LeftPanel';
import { KitchenLayoutCards, WET_NOTE, WetAreasToggle } from './WetAreasPanel';
import { wetDrawing } from './wet-overlay';

/** DS-052: the Water and air checks group, the Wet areas overlay and the kitchen layout cards. */

function rect(p: PlanScene, x: number, w: number, h: number, name: string, type: RoomType) {
  return applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: x,
    y_mm: 0,
    w_mm: w,
    h_mm: h,
    name,
    room_type: type,
  });
}

/** A bathroom beside a kitchen, then a bedroom and a lone bathroom. */
function home(): PlanScene {
  let p = createBlankPlan('Wet');
  p = rect(p, 0, 2_000, 3_000, 'Bathroom', 'bathroom');
  p = rect(p, 2_000, 3_000, 3_000, 'Kitchen', 'kitchen');
  p = rect(p, 5_000, 4_000, 3_000, 'Bedroom', 'bedroom');
  p = rect(p, 9_000, 2_000, 3_000, 'Bathroom 2', 'bathroom');
  return p;
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});
const mount = (el: React.ReactElement) => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(el));
};
const button = (name: RegExp) =>
  [...host!.querySelectorAll('button')].find((b) =>
    name.test(b.getAttribute('aria-label') ?? b.textContent ?? ''),
  );

describe('DS-052 checks list: Water and air group', () => {
  it('lists PL-WET, PL-KIT and PL-VENT findings apart, each with its id, basis badge and source', () => {
    const p = home();
    const findings = validatePlan(p);
    const html = renderToStaticMarkup(
      <Checks findings={findings} plan={p} analysis={analysePlan(p)} onSelect={() => {}} doc={p} />,
    );
    expect(html).toContain('Water and air</h3>');
    const at = html.indexOf('Water and air</h3>');
    for (const f of findings.filter((x) => /^PL-(WET|KIT|VENT)-/.test(x.rule_id)))
      expect(html.indexOf(f.rule_id), f.rule_id).toBeGreaterThan(at);
    expect(html).toContain('PL-WET-01');
    expect(html).toContain('>Tatva guide</span>');
    expect(html).toContain('>Regulation</span>');
    expect(html).toContain('Source: Haryana Building Code 2017');
    expect(html).toContain(WET_NOTE);
  });
});

describe('DS-052 Wet areas overlay', () => {
  it('switches on and off and shows a legend when on', () => {
    const onChange = vi.fn();
    mount(<WetAreasToggle on={false} onChange={onChange} />);
    const box = host!.querySelector('input[type=checkbox]') as HTMLInputElement;
    expect(host!.textContent).toContain('Show wet areas on the plan');
    expect(host!.textContent).not.toContain('likely service walls');
    act(() => box.click());
    expect(onChange).toHaveBeenCalledWith(true);
    act(() => root!.render(<WetAreasToggle on onChange={onChange} />));
    expect(host!.textContent).toContain('Walls two wet rooms share: the likely service walls');
  });

  it('draws the wet rooms and their shared wall, and nothing when off', () => {
    const p = home();
    const an = analysePlan(p);
    expect(wetDrawing(p, an, false, null)).toBeNull();
    const d = wetDrawing(p, an, true, null)!;
    expect(d.rooms).toHaveLength(3);
    expect(d.walls).toHaveLength(1);
    expect(d.kitchen).toBeNull();
    const k = p.rooms.find((r) => r.type === 'kitchen')!.id;
    const withPick = wetDrawing(p, an, false, { roomId: k, kind: 'l_shape' })!;
    expect(withPick.kitchen?.points.map((x) => x.kind).sort()).toEqual(['fridge', 'hob', 'sink']);
    // IE-M1g: the picked layout carries its base-module footprints (or none when refused).
    const mods = withPick.kitchen!.modules;
    if (mods.length) {
      expect(mods.filter((m) => m.kind === 'sink_base')).toHaveLength(1);
      for (const m of mods) expect(m.poly).toHaveLength(4);
    }
  });
});

describe('DS-052 kitchen inspector', () => {
  it('shows five layout cards, disables the ones that do not fit with the reason, and picks one', () => {
    const p = home();
    const an = analysePlan(p);
    const k = p.rooms.find((r) => r.type === 'kitchen')!.id;
    const onPick = vi.fn();
    mount(
      <KitchenLayoutCards
        plan={p}
        analysis={an}
        roomId={k}
        units="metric"
        pick={null}
        onPick={onPick}
      />,
    );
    for (const label of ['Parallel', 'L-shaped', 'U-shaped', 'Island', 'Single wall'])
      expect(button(new RegExp(`^${label} layout`)), label).toBeDefined();
    const island = button(/^Island layout/)!;
    expect(island.getAttribute('aria-disabled')).toBe('true');
    expect(island.textContent).toContain(
      'Room is too narrow for an island with the clearance in the guide',
    );
    act(() => island.click());
    expect(onPick).not.toHaveBeenCalled();
    const l = button(/^L-shaped layout/)!;
    expect(l.getAttribute('aria-pressed')).toBe('false');
    expect(l.textContent).toMatch(/Counter run/);
    expect(l.textContent).toMatch(/Tatva guide/);
    expect(l.textContent).toMatch(/Kitchen Planning Guidelines/);
    expect(l.textContent).toMatch(/base modules, filler|Counter run/);
    act(() => l.click());
    expect(onPick).toHaveBeenCalledWith('l_shape');
  });

  it('puts the fixed plumber note on kitchen and bathroom inspectors, not on a bedroom', () => {
    const p = home();
    const an = analysePlan(p);
    const show = (type: RoomType) =>
      renderToStaticMarkup(
        <Inspector
          plan={p}
          analysis={an}
          selection={selectionFromIds(p, [p.rooms.find((r) => r.type === type)!.id])}
          findings={validatePlan(p)}
          units="metric"
          run={() => {}}
          onSelect={() => {}}
        />,
      );
    expect(show('kitchen')).toContain(WET_NOTE);
    expect(show('kitchen')).toContain('Kitchen layouts');
    expect(show('bathroom')).toContain(WET_NOTE);
    expect(show('bedroom')).not.toContain(WET_NOTE);
  });
});
