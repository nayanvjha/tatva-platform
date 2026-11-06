import { createBlankScene, measurement, objectFromLibrary, upgradeScene } from '@tatva/design';
import type { DesignSceneV2 } from '@tatva/contracts';
import {
  FIT_VIEW,
  PinchPanTracker,
  clampView,
  clearDims,
  hatchLines,
  panBy,
  roomSideDims,
  servicePointAt,
  toContent,
  zoomAt,
} from './planGeometry';

// TB8.3 (D-TB-62, D-TB-63): the plan's pure helpers.

const tape = (mm: number) => measurement(mm, 'tape', { onSite: true });

function lRoom(): DesignSceneV2 {
  const s = upgradeScene(
    createBlankScene({
      name: 'L',
      roomType: 'bedroom',
      width: tape(4_000),
      depth: tape(3_000),
      ceilingHeight: tape(2_900),
    }),
  );
  return {
    ...s,
    room: {
      ...s.room,
      shape: 'l_shape',
      notches: [{ corner: 'ne', width: tape(1_000), depth: tape(1_200) }],
    },
  };
}

describe('zoom and pan (D-TB-62)', () => {
  it('keeps the scale in 1 to 4 and the drawing covering the box', () => {
    expect(clampView({ s: 9, tx: 50, ty: -9_999 }, 300, 200)).toEqual({ s: 4, tx: 0, ty: -600 });
    expect(clampView({ s: 0.2, tx: -40, ty: 0 }, 300, 200)).toEqual(FIT_VIEW);
  });

  it('zooms about the focal point and pans within the edges', () => {
    const z = zoomAt(FIT_VIEW, 150, 100, 2, 300, 200);
    expect(z).toEqual({ s: 2, tx: -150, ty: -100 });
    // The focal point shows the same content point before and after.
    expect(toContent(z, 150, 100)).toEqual(toContent(FIT_VIEW, 150, 100));
    expect(panBy(z, 400, 0, 300, 200).tx).toBe(0);
    expect(panBy(z, -30, -30, 300, 200)).toEqual({ s: 2, tx: -180, ty: -130 });
  });

  it('applies only the change since the last event, so pinch and pan compose', () => {
    const t = new PinchPanTracker();
    t.startPinch();
    t.pinch(1.5, 0, 0, 300, 200);
    const v = t.pinch(2, 0, 0, 300, 200);
    expect(v.s).toBeCloseTo(2);
    t.startPan();
    t.pan(-10, 0, 300, 200);
    expect(t.pan(-30, 0, 300, 200).tx).toBeCloseTo(-30);
    t.sync(FIT_VIEW);
    expect(t.current()).toEqual(FIT_VIEW);
  });
});

describe('dimension lines (D-TB-63)', () => {
  it('measures every side of an L-shaped outline, notch sides included', () => {
    const dims = roomSideDims(lRoom());
    expect(dims.map((d) => d.mm)).toEqual([3_000, 1_200, 1_000, 1_800, 4_000, 3_000]);
    // The top side's line goes outwards (up).
    expect(dims[0]!.normal).toEqual({ x: 0, y: -1 });
  });

  it('gives the clear distance on each side to a wall, the notch or a column', () => {
    const scene = lRoom();
    const table = objectFromLibrary('side-table-round', 't', 3_500, 2_000);
    const w = table.width_mm / 2;
    const d = table.depth_mm / 2;
    const by = Object.fromEntries(clearDims(scene, table).map((x) => [x.id, x.mm]));
    expect(by['clear-left']).toBe(3_500 - w);
    expect(by['clear-right']).toBe(Math.round(4_000 - 3_500 - w));
    // Above it is the notch (its floor ends at 1,200), not the top wall.
    expect(by['clear-top']).toBe(Math.round(2_000 - d - 1_200));
    expect(by['clear-bottom']).toBe(Math.round(3_000 - 2_000 - d));
    const withColumn: DesignSceneV2 = {
      ...scene,
      structure: [
        { id: 'c', kind: 'column', x_mm: 3_000, y_mm: 2_000, width: tape(300), depth: tape(300) },
      ],
    };
    const left = clearDims(withColumn, table).find((x) => x.id === 'clear-left');
    expect(left?.mm).toBe(Math.round(3_500 - w - 3_150));
  });
});

describe('service points and hatching', () => {
  it('puts a point on the notch face when the notch removes that stretch of wall', () => {
    const scene = lRoom();
    const sp = (wall: 'north' | 'east', pos: number) => ({
      id: 's',
      kind: 'water' as const,
      wall,
      position: tape(pos),
      height_mm: 600,
    });
    expect(servicePointAt(scene, sp('north', 500))).toMatchObject({ x: 500, y: 0 });
    expect(servicePointAt(scene, sp('north', 3_500))).toMatchObject({ x: 3_500, y: 1_200 });
    expect(servicePointAt(scene, sp('east', 600))).toMatchObject({ x: 3_000, y: 600 });
    expect(servicePointAt(scene, sp('east', 2_000))).toMatchObject({ x: 4_000, y: 2_000 });
  });

  it('hatches a rectangle with lines that stay inside it', () => {
    const r = { minX: 0, maxX: 1_000, minY: 0, maxY: 600 };
    const lines = hatchLines(r, 200);
    expect(lines.length).toBe(7);
    for (const [a, b] of lines) {
      for (const p of [a, b]) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(1_000);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(600);
      }
    }
  });
});
