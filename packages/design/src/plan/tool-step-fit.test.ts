import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { readEdit } from './conversation/interpret-edit';
import { readRequirementsByGrammar } from './conversation/read-requirements';
import { generateHome } from './generate-home';
import { rectSite } from './site';
import { beyondPlot, checkToolStep } from './tool-step';

/**
 * BF-198 (D-BF-1982, BF-170-R3): a size change far bigger than the plot is refused with the true
 * reason (it does not fit the plot), never "That room is not closed by walls yet".
 */

function design(): PlanScene {
  const read = readRequirementsByGrammar('3BHK with a pooja room on a 40 by 50 ft plot, one floor');
  const r = generateHome({ ...read.requirements, vastu_mode: 'off' }, null, { engine: 'v2' });
  if (!r.ok) throw new Error('expected options');
  return r.options[0]!.scene;
}

const plan = design();

function attempt(said: string) {
  const reading = readEdit(said, { plan });
  expect(reading.result.kind).toBe('commands');
  if (reading.result.kind !== 'commands') throw new Error(said);
  return checkToolStep(reading.result.commands[0], plan, said, {});
}

describe('a room-size change that does not fit the plot', () => {
  it.each([
    ['make the living room 100 feet wider', 'Living room'],
    ['make the kitchen 30 ft wider', 'Kitchen'],
    ['make the kitchen 30 ft deeper', 'Kitchen'],
  ])('"%s" says it does not fit', (said, name) => {
    const r = attempt(said);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason_kind).toBe('no_space');
    expect(r.detail).toBe(
      `That change does not fit: ${name} would reach past the edge of the plot. Try a smaller change.`,
    );
    expect(r.detail).not.toMatch(/closed by walls/);
  });

  it('a small change that fits still gives its preview', () => {
    const r = attempt('make the kitchen 1 ft deeper');
    expect(r.ok).toBe(true);
  });

  it('beyondPlot is null for a change inside the plot and for other commands', () => {
    const kitchen = plan.rooms.find((x) => x.name === 'Kitchen')!;
    expect(
      beyondPlot(plan, [{ type: 'move_room_side', id: kitchen.id, side: 'south', delta_mm: 100 }]),
    ).toBeNull();
    expect(beyondPlot(plan, [])).toBeNull();
  });

  it('with a site, names the area the plot rules allow', () => {
    const kitchen = plan.rooms.find((x) => x.name === 'Kitchen')!;
    const sited: PlanScene = {
      ...plan,
      site: rectSite(plan.plot!.width.value_mm, plan.plot!.depth.value_mm, 'user'),
    };
    expect(
      beyondPlot(sited, [
        { type: 'move_room_side', id: kitchen.id, side: 'east', delta_mm: 40_000 },
      ]),
    ).toBe(
      'That change does not fit: Kitchen would reach past the area the plot rules allow you to build on. Try a smaller change.',
    );
  });
});
