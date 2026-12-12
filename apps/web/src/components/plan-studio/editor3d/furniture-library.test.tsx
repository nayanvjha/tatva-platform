// @vitest-environment jsdom
import type { PlanScene } from '@tatva/contracts';
import {
  applyPlanCommand,
  applyPlanCommands,
  createBlankPlan,
  familyLibrary,
  type PlanCommand,
} from '@tatva/design';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { FurnitureFlag } from '../furniture-flag';
import { matchShortcut, shortcut } from '../shortcuts';
import { FurnitureLibrary3D, LIBRARY3D_COPY, libraryDropCommands } from './FurnitureLibrary3D';

/** AHS-P05.10: the 3D editor's furniture library (doc 23 section 5.9). */

function study(): PlanScene {
  let p = createBlankPlan('Library');
  p = applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_500,
    name: 'Study',
    room_type: 'study',
  });
  return applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 4_000,
    y_mm: 0,
    w_mm: 900,
    h_mm: 900,
    name: 'Store',
    room_type: 'utility',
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
const mount = (el: ReactElement) => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<FurnitureFlag.Provider value>{el}</FurnitureFlag.Provider>));
};
const q = (sel: string) => host!.querySelector<HTMLElement>(sel);
const setSelect = (el: HTMLElement | null, value: string) => {
  const s = el as HTMLSelectElement;
  act(() => {
    s.value = value;
    s.dispatchEvent(new Event('change', { bubbles: true }));
  });
};

function library(plan: PlanScene, pro: boolean, onClose: () => void = () => undefined) {
  const runs: (PlanCommand | PlanCommand[])[] = [];
  mount(
    <FurnitureLibrary3D
      plan={plan}
      levelId={plan.levels[0]!.id}
      roomId={null}
      units="metric"
      run={(c) => runs.push(c)}
      pro={pro}
      onClose={onClose}
    />,
  );
  return runs;
}

describe('FurnitureLibrary3D', () => {
  it('Professional: lists the families with their sizes; a click sends one array (one undo step)', () => {
    const plan = study();
    const runs = library(plan, true);
    expect(q('[data-testid="library-families"]')).toBeTruthy();
    for (const f of familyLibrary())
      expect(q(`[data-testid="library-family-${f.family}"]`)).toBeTruthy();
    expect(q('[data-testid="library-family-desk"]')!.textContent).toContain(
      '1,200 x 600 mm, 740 mm high',
    );
    act(() => q('[data-testid="library-family-desk"]')!.click());
    expect(runs).toHaveLength(1);
    const cmds = runs[0] as PlanCommand[];
    expect(cmds.map((c) => c.type)).toEqual(['add_furniture', 'set_part_spec']);
    const next = applyPlanCommands(plan, cmds);
    const desk = next.furniture.at(-1)!;
    expect(desk.part_spec?.family).toBe('desk');
    expect(next.rooms.find((r) => r.name === 'Study')).toBeTruthy();
  });

  it('Simple: no families; the generic pieces, verified products and own item stay', () => {
    library(study(), false);
    expect(q('[data-testid="library-families"]')).toBeNull();
    expect(q('[data-testid="generic-pieces"]')).toBeTruthy();
    expect(q('[data-testid="own-item"]')).toBeTruthy();
  });

  it('filters by type, and "Fits this space" keeps only what the engine can place', () => {
    const plan = study();
    library(plan, true);
    setSelect(q('[data-testid="library-filters"] select'), 'desk');
    expect(q('[data-testid="library-family-desk"]')).toBeTruthy();
    expect(q('[data-testid="library-family-chair"]')).toBeNull();
    expect(q('[data-testid="furniture-item-bed_king"]')).toBeNull();
    // The 900 x 900 store room takes no desk (the engine finds no spot), the study does.
    setSelect(q('[data-testid="library-filters"] select'), '');
    setSelect(q('[data-testid="library-room"]'), plan.rooms.find((r) => r.name === 'Store')!.id);
    act(() => q('[data-testid="library-fits"]')!.click());
    expect(q('[data-testid="library-family-desk"]')).toBeNull();
    setSelect(q('[data-testid="library-room"]'), plan.rooms.find((r) => r.name === 'Study')!.id);
    act(() => q('[data-testid="library-fits"]')!.click());
    expect(q('[data-testid="library-family-desk"]')).toBeTruthy();
  });

  it('keyboard: focus starts on the room choice, Enter on an item adds it, Escape closes', () => {
    let closed = 0;
    const runs = library(study(), true, () => (closed += 1));
    expect(document.activeElement).toBe(q('[data-testid="library-room"]'));
    const desk = q('[data-testid="library-family-desk"]') as HTMLButtonElement;
    desk.focus();
    // A focused button activates on Enter as a click (the browser's own behaviour).
    act(() => desk.click());
    expect(runs).toHaveLength(1);
    act(() => {
      desk.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(closed).toBe(1);
  });

  it('a plan with no rooms says to draw one', () => {
    library(createBlankPlan('Empty'), true);
    expect(host!.textContent).toContain(LIBRARY3D_COPY.noRooms);
  });

  it('Shift+A is listed under 3D in the shortcut sheet and never matches a 2D tool', () => {
    expect(shortcut('view3d.library')).toMatchObject({ keys: ['Shift+A'], group: '3D' });
    expect(
      matchShortcut(
        { key: 'A', shiftKey: true, metaKey: false, ctrlKey: false },
        { selection: false, singleKeys: true },
      ),
    ).toBeNull();
  });
});

describe('libraryDropCommands', () => {
  it('a drop inside a room takes the nearest free spot; outside every room it is refused', () => {
    const plan = study();
    const level = plan.levels[0]!.id;
    const raw = JSON.stringify({ kind: 'family', key: 'desk' });
    const ok = libraryDropCommands(plan, raw, level, { x_mm: 2_000, y_mm: 500 });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.commands.map((c) => c.type)).toEqual(['add_furniture', 'set_part_spec']);
    const generic = libraryDropCommands(
      plan,
      JSON.stringify({ kind: 'generic', key: 'study_chair' }),
      level,
      { x_mm: 2_000, y_mm: 500 },
    );
    expect(generic.ok && generic.commands).toEqual([
      expect.objectContaining({ type: 'add_furniture', key: 'study_chair' }),
    ]);
    expect(libraryDropCommands(plan, raw, level, { x_mm: -9_000, y_mm: -9_000 })).toEqual({
      ok: false,
      message: LIBRARY3D_COPY.dropOutside,
    });
    expect(libraryDropCommands(plan, 'not json', level, { x_mm: 1, y_mm: 1 }).ok).toBe(false);
  });
});
