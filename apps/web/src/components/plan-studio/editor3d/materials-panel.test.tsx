// @vitest-environment jsdom
import type * as DesignModule from '@tatva/design';
import type { PlanScene } from '@tatva/contracts';
import {
  applyPlanCommands,
  CODE_FINISHES,
  partItem,
  type PlanCommand,
  type SelectionItem,
  simpleFinishes,
} from '@tatva/design';
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { furnishedPlan } from '../fixture';
import { FINISH_DRAG_TYPE, MaterialsPanel } from './MaterialsPanel';
import { MATERIALS_COPY, pieceScheduleOf, roomScheduleOf } from './materials';

vi.mock('../real-products', async () => {
  const d = await vi.importActual<typeof DesignModule>('@tatva/design');
  return { useCatalogueFinishes: () => d.CODE_FINISHES };
});

/**
 * AHS-P05.7: the 3D editor's materials panel. Every assignment is exactly one `run` call (one undo
 * step) of the existing commands (`update_room` finishes or face finishes, `set_part_finish`); a
 * finish not made for the place is refused with words and nothing is sent; every swatch says
 * "Colour sample"; viewers and locked pieces read only; the schedule shown is the engine's.
 */
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const roomItem = (plan: PlanScene): SelectionItem => ({ kind: 'room', id: plan.rooms[0]!.id });

function show(over: Partial<ComponentProps<typeof MaterialsPanel>> = {}) {
  const run = vi.fn<(c: PlanCommand | PlanCommand[]) => void>();
  const plan = over.plan ?? furnishedPlan();
  const props: ComponentProps<typeof MaterialsPanel> = {
    plan,
    item: roomItem(plan),
    units: 'metric',
    run,
    pro: false,
    readOnly: false,
    ...over,
  };
  act(() => root.render(<MaterialsPanel {...props} />));
  return {
    run,
    props,
    rerender: (p: PlanScene) => act(() => root.render(<MaterialsPanel {...props} plan={p} />)),
  };
}

const q = (sel: string) => host.querySelector<HTMLElement>(sel);
const qa = (sel: string) => [...host.querySelectorAll<HTMLElement>(sel)];
const targetKeys = () =>
  qa('[data-testid^="material-target-"]').map((e) => e.dataset.testid!.slice(16));
const click = (el: Element) => act(() => (el as HTMLElement).click());
const chooseTarget = (key: string) => click(q(`[data-testid="material-target-${key}"] input`)!);

/** A drag of `finishId` dropped on a place, as a browser would send it. */
function dropFinish(on: Element, finishId: string) {
  const data = {
    types: [FINISH_DRAG_TYPE],
    getData: (t: string) => (t === FINISH_DRAG_TYPE ? finishId : ''),
    setData: () => {},
    dropEffect: 'none',
    effectAllowed: 'all',
  };
  for (const type of ['dragover', 'drop']) {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'dataTransfer', { value: data });
    act(() => {
      on.dispatchEvent(e);
    });
  }
}

describe('MaterialsPanel (AHS-P05.7)', () => {
  it('Simple, a room: floor and walls only; a swatch is one update_room; every swatch says "Colour sample"', () => {
    const plan = furnishedPlan();
    const { run } = show({ plan });
    expect(targetKeys()).toEqual(['floor', 'wall']);
    const swatches = qa('[data-testid^="swatch-"]');
    expect(swatches.map((s) => s.dataset.testid!.slice(7))).toEqual(
      simpleFinishes('floor').map((f) => f.id),
    );
    for (const s of swatches) expect(s.textContent).toContain(MATERIALS_COPY.colourSample);
    expect(swatches.every((s) => s.getAttribute('draggable') === 'true')).toBe(true);
    const pick = simpleFinishes('floor').find((f) => f.id !== plan.style.floor)!;
    click(q(`[data-testid="swatch-${pick.id}"]`)!);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      type: 'update_room',
      id: plan.rooms[0]!.id,
      finishes: { floor: pick.id },
    });
    expect(q('[data-testid="materials-status"]')!.textContent).toBe(
      MATERIALS_COPY.applied('Floor', pick.label),
    );
  });

  it('choosing a place, then a swatch, assigns there (the keyboard path: radio, then Enter)', () => {
    const plan = furnishedPlan();
    const { run } = show({ plan });
    chooseTarget('wall');
    const wall = simpleFinishes('wall').find((f) => f.id !== plan.style.wall)!;
    click(q(`[data-testid="swatch-${wall.id}"]`)!);
    expect(run).toHaveBeenCalledWith({
      type: 'update_room',
      id: plan.rooms[0]!.id,
      finishes: { wall: wall.id },
    });
  });

  it('Professional, a room: ceiling and each wall face too; a face is one face_finishes change', () => {
    const plan = furnishedPlan();
    const { run } = show({ plan, pro: true });
    const keys = targetKeys();
    expect(keys.slice(0, 3)).toEqual(['floor', 'wall', 'ceiling']);
    const faces = keys.filter((k) => k.startsWith('face:'));
    expect(faces.length).toBeGreaterThanOrEqual(4);
    chooseTarget(faces[0]!);
    const wall = CODE_FINISHES.find(
      (f) => f.surfaces.includes('wall') && f.id !== plan.style.wall,
    )!;
    click(q(`[data-testid="swatch-${wall.id}"]`)!);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      type: 'update_room',
      id: plan.rooms[0]!.id,
      face_finishes: { [faces[0]!.slice(5)]: wall.id },
    });
  });

  it('a swatch dragged onto a place assigns it there; one not made for it is refused', () => {
    const plan = furnishedPlan();
    const { run } = show({ plan });
    const wall = simpleFinishes('wall').find((f) => f.id !== plan.style.wall)!;
    dropFinish(q('[data-testid="material-target-wall"]')!, wall.id);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      type: 'update_room',
      id: plan.rooms[0]!.id,
      finishes: { wall: wall.id },
    });
    // A wall paint is not a floor finish: refused in words, nothing sent.
    const paint = simpleFinishes('wall').find((f) => !f.surfaces.includes('floor'))!;
    dropFinish(q('[data-testid="material-target-floor"]')!, paint.id);
    expect(run).toHaveBeenCalledTimes(1);
    expect(q('[role="alert"]')!.textContent).toBe('That finish cannot be used on floor.');
  });

  it('a modelled piece: the whole piece is one run of every part; a part is one set_part_finish', () => {
    const plan = furnishedPlan();
    const parts = plan.furniture.find((f) => f.id === 'table_1')!.part_spec!.parts;
    const wood = CODE_FINISHES.find((f) => f.surfaces.includes('furniture'))!;
    const whole = show({ plan, item: { kind: 'furniture', id: 'table_1' } });
    expect(targetKeys()).toEqual(['piece']);
    click(q(`[data-testid="swatch-${wood.id}"]`)!);
    expect(whole.run).toHaveBeenCalledTimes(1);
    expect(whole.run.mock.calls[0]![0]).toEqual(
      parts.map((p) => ({
        type: 'set_part_finish',
        furniture_id: 'table_1',
        part_id: p.id,
        finish_id: wood.id,
      })),
    );

    const one = show({ plan, item: partItem('table_1', parts[1]!.id) });
    expect(targetKeys()).toEqual(['piece', `part:${parts[1]!.id}`]);
    expect(q(`[data-testid="material-target-part:${parts[1]!.id}"] input`)).toHaveProperty(
      'checked',
      true,
    );
    click(q(`[data-testid="swatch-${wood.id}"]`)!);
    expect(one.run).toHaveBeenCalledWith({
      type: 'set_part_finish',
      furniture_id: 'table_1',
      part_id: parts[1]!.id,
      finish_id: wood.id,
    });

    show({ plan, item: { kind: 'furniture', id: 'table_1' }, pro: true });
    expect(targetKeys()).toEqual(['piece', ...parts.map((p) => `part:${p.id}`)]);
  });

  it('a piece without parts says so; viewers and locked pieces read only', () => {
    show({ item: { kind: 'furniture', id: 'sofa_1' } });
    expect(host.textContent).toContain(MATERIALS_COPY.noParts);
    expect(qa('[data-testid^="swatch-"]')).toHaveLength(0);

    const { run } = show({ readOnly: true, pro: true });
    expect(targetKeys()).toContain('floor');
    expect(qa('[data-testid^="swatch-"]')).toHaveLength(0);
    expect(qa('input')).toHaveLength(0);
    expect(run).not.toHaveBeenCalled();
  });

  it('the schedule shown equals the engine output after each assignment', () => {
    const plan = furnishedPlan();
    const roomId = plan.rooms[0]!.id;
    const rowsText = () =>
      qa('[data-testid="materials-schedule"] tbody tr').map((tr) => tr.textContent);
    const { run, rerender } = show({ plan });
    const floor = simpleFinishes('floor').find((f) => f.id !== plan.style.floor)!;
    click(q(`[data-testid="swatch-${floor.id}"]`)!);
    const next = applyPlanCommands(plan, [run.mock.calls[0]![0] as PlanCommand]);
    rerender(next);
    const engine = roomScheduleOf(next, roomId, 'metric', CODE_FINISHES);
    expect(rowsText()).toHaveLength(engine.rooms[0]!.surfaces.length);
    expect(rowsText()[0]).toContain(floor.label);
    expect(engine.rooms[0]!.surfaces[0]!.finish_label).toBe(floor.label);

    // A part: the furniture rows equal `furnitureFinishRows` for the piece.
    const table = furnishedPlan();
    const parts = table.furniture.find((f) => f.id === 'table_1')!.part_spec!.parts;
    const wood = CODE_FINISHES.find((f) => f.surfaces.includes('furniture'))!;
    const p = show({ plan: table, item: partItem('table_1', parts[0]!.id) });
    click(q(`[data-testid="swatch-${wood.id}"]`)!);
    const after = applyPlanCommands(table, [p.run.mock.calls[0]![0] as PlanCommand]);
    p.rerender(after);
    const rows = pieceScheduleOf(after, 'table_1', CODE_FINISHES);
    expect(rowsText()).toEqual(rows.map((r) => `${r.piece_label}${r.part_label}${r.finish_label}`));
    expect(rows[0]!.finish_label).toBe(wood.label);
  });
});
