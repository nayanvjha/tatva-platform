// @vitest-environment jsdom
import { readRequirementsByGrammar, rectSite } from '@tatva/design';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installDom } from '../canvas/test-harness';
import { PlanThumb } from '../PlanThumb';
import { OptionThumb } from './OptionCard';
import { FT, stateFor } from './test-helpers';

/**
 * BF-199: every floor of a home with floors is drawn on the design card. The first floor's drawing
 * was blank: the card passed a first-floor view, and the analysis then took the lowest floor of it.
 */

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  installDom();
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

function twoFloors() {
  const read = readRequirementsByGrammar('3BHK on a 30 by 40 ft plot, two floors');
  const req = {
    ...read.requirements,
    vastu_mode: 'off' as const,
    plot: { width_mm: Math.round(30 * FT), depth_mm: Math.round(40 * FT) },
  };
  const state = stateFor(req);
  return state.list!;
}

describe('design card floor drawings (BF-199)', () => {
  it('draws the rooms of every floor, and names them', () => {
    const options = twoFloors();
    expect(options.length).toBeGreaterThan(0);
    for (const option of options) {
      expect(option.scene.levels.length).toBe(2);
      root?.unmount();
      root = createRoot(host);
      act(() => root!.render(createElement(OptionThumb, { option })));
      const svgs = [...host.querySelectorAll('svg[role="img"]')];
      expect(svgs).toHaveLength(2);
      for (const [i, level] of option.scene.levels.entries()) {
        const svg = svgs[i]!;
        const rooms = option.scene.rooms.filter((r) => r.level_id === level.id);
        expect(rooms.length).toBeGreaterThan(0);
        expect(svg.querySelectorAll('polygon').length).toBe(rooms.length);
        expect(svg.querySelectorAll('text').length).toBe(rooms.length);
      }
    }
  });

  it('draws the open space on the plot on the ground floor only', () => {
    const [made] = twoFloors();
    // The conversation's options carry no plot record, and the house fills its 30 by 40 ft plot;
    // put it on a larger plot so there is open space to draw.
    const scene = { ...made!.scene, site: rectSite(12_000, 20_000, 'user') };
    const [ground, first] = scene.levels;
    root = createRoot(host);
    act(() =>
      root!.render(
        createElement('div', null, [
          createElement(PlanThumb, {
            key: 'g',
            scene,
            levelId: ground!.id,
            label: 'g',
          }),
          createElement(PlanThumb, {
            key: 'f',
            scene,
            levelId: first!.id,
            label: 'f',
          }),
        ]),
      ),
    );
    const [g, f] = [...host.querySelectorAll('svg[aria-label="g"], svg[aria-label="f"]')];
    expect(g!.querySelectorAll('path').length).toBeGreaterThan(0);
    expect(f!.querySelectorAll('path').length).toBe(0);
  });
});
