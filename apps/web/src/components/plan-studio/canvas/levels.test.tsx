// @vitest-environment jsdom
import { PlanScene } from '@tatva/contracts';
import { applyPlanCommand, applyPlanCommands, createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadPlan, savePlan } from '../store';
import { type EditorDriver, installDom, mountEditor } from './test-harness';

/**
 * DS-015 through the real editor in jsdom: the floor switcher, Page Up and Page Down, the ghost of
 * the floor below, the Stair tool and its opening above, and a multi-floor save and reload.
 */

function ground(): PlanScene {
  let p = applyPlanCommand(createBlankPlan('Two floors'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 8_000,
    h_mm: 6_000,
    name: 'Living',
    room_type: 'living',
  });
  p = applyPlanCommands(
    p,
    p.walls.map((w) => ({ type: 'set_wall' as const, id: w.id, kind: 'exterior' as const })),
  );
  return p;
}

function twoFloors(): PlanScene {
  return applyPlanCommand(ground(), {
    type: 'add_level',
    name: 'First floor',
    height_mm: 3_000,
    copy_from: 'l1',
    copy: 'outline',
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

const button = (ed: EditorDriver, text: string) =>
  [...ed.host.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) ?? null;

const press = (el: Element | null) =>
  act(() => {
    (el as HTMLElement).click();
  });

let ed: EditorDriver | null = null;
beforeEach(() => {
  window.localStorage.clear();
  installDom();
  polyfillDialog();
});
afterEach(() => {
  ed?.unmount();
  ed = null;
});

describe('floors in the editor (DS-015)', () => {
  it('lists floors by name and level, switches with a click and with Page Up and Page Down', () => {
    ed = mountEditor('lv1', twoFloors());
    const g = button(ed, 'Ground floor, 0 m')!;
    const f = button(ed, 'First floor, 3.0 m')!;
    expect(g.getAttribute('aria-current')).toBe('true');
    expect(f.getAttribute('aria-current')).toBeNull();
    // The ground floor has no floor below: no ghost.
    expect(ed.host.querySelector('[data-testid="ghost-below"]')).toBeNull();
    press(f);
    expect(button(ed, 'First floor, 3.0 m')!.getAttribute('aria-current')).toBe('true');
    // The ghost of the ground floor shows under the first floor, and is not picked.
    const ghost = ed.host.querySelector('[data-testid="ghost-below"]')!;
    expect(ghost.querySelectorAll('polygon').length).toBeGreaterThanOrEqual(4);
    expect(ghost.querySelector('[data-kind]')).toBeNull();
    ed.key('PageDown');
    expect(button(ed, 'Ground floor, 0 m')!.getAttribute('aria-current')).toBe('true');
    ed.key('PageUp');
    expect(button(ed, 'First floor, 3.0 m')!.getAttribute('aria-current')).toBe('true');
    // The toggle hides the ghost.
    const toggle = [...ed.host.querySelectorAll('label')].find((l) =>
      l.textContent?.includes('Show floor below'),
    )!;
    press(toggle.querySelector('input'));
    expect(ed.host.querySelector('[data-testid="ghost-below"]')).toBeNull();
  });

  it('the Stair tool explains itself on one floor', () => {
    ed = mountEditor('lv2', ground());
    ed.key('s');
    expect(ed.host.textContent).toContain('Add a second floor first.');
    // The delete button explains instead of deleting the only floor.
    press(button(ed, 'Delete floor'));
    expect(ed.host.textContent).toContain('A plan needs at least one floor.');
  });

  it('draws a stair from its foot; its opening appears on the floor above and it saves', async () => {
    ed = mountEditor('lv3', twoFloors());
    ed.key('s');
    // Press at the foot, drag up the sheet, release.
    ed.drag([1_500, 5_400], [1_500, 3_000], null);
    const parts = ed.host.querySelector('[data-testid="level-parts"]');
    expect(parts).not.toBeNull();
    expect(ed.host.textContent).toContain('UP');
    // The inspector shows the stair with its computed riser height.
    expect(ed.host.textContent).toContain('Each riser is');
    const saved = await ed.savedPlan('lv3');
    expect(saved.stairs).toHaveLength(1);
    expect(saved.stairs[0]).toMatchObject({ risers: 16, riser_mm: 188, rotation_deg: 0 });
    expect(saved.voids).toHaveLength(1);
    expect(saved.voids[0]!.level_id).toBe(saved.stairs[0]!.to_level_id);
    ed.key('PageUp');
    expect(ed.host.querySelector('[data-testid="level-parts"] polygon')).not.toBeNull();
    expect(ed.host.textContent).toContain('DN');
  });

  it('adds a floor from the dialog, copying the outer walls', async () => {
    ed = mountEditor('lv4', ground());
    press(button(ed, 'Add floor'));
    const dialog = ed.host.querySelector('dialog[open]')!;
    expect(dialog.textContent).toContain('Add a floor');
    const submit = [...dialog.querySelectorAll('button')].find(
      (b) => b.textContent === 'Add floor',
    )!;
    press(submit);
    expect(button(ed, 'First floor, 3.0 m')!.getAttribute('aria-current')).toBe('true');
    const saved = await ed.savedPlan('lv4');
    expect(saved.levels).toHaveLength(2);
    expect(saved.walls).toHaveLength(8);
  });
});

describe('multi-floor plans on this device (DS-015)', () => {
  it('save and reload give the same plan; a single-floor draft opens unchanged', async () => {
    const p = applyPlanCommand(twoFloors(), {
      type: 'add_stair',
      from_level_id: 'l1',
      x_mm: 1_000,
      y_mm: 5_500,
      width_mm: 1_000,
      going_mm: 250,
    });
    expect((await savePlan('m1', p)).ok).toBe(true);
    expect(await loadPlan('m1')).toEqual(PlanScene.parse(p));
    const one = ground();
    expect((await savePlan('m2', one)).ok).toBe(true);
    expect(await loadPlan('m2')).toEqual(one);
  });
});
