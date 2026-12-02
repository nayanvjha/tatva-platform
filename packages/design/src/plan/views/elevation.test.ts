import { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import benchmarkRaw from '../fixtures/benchmark-home.json';
import { oneRoomScene } from '../board-start';
import { genericPiece } from '../furniture/commands';
import { genericFurniture } from '../furniture/generic';
import { provenance } from '../model';
import { elevationOf, elevationSvg, elevationWallIds } from './elevation';

/** Scenario 2 W2.05: wall elevations from the plan (AC-01 to AC-04, AC-07, AC-09 to AC-11). */
const T = 230;
const room = () => oneRoomScene('Test', { type: 'living', length_mm: 4000, width_mm: 3000 });
/** The same room mirrored below the x axis: wall w1 runs a (0,0) to b (4230,0) with the room on its right. */
const mirrored = (): PlanScene => {
  const s = room();
  return {
    ...s,
    nodes: s.nodes.map((n) => ({ ...n, y_mm: -n.y_mm })),
    rooms: s.rooms.map((r) => ({ ...r, anchor: { ...r.anchor, y_mm: -r.anchor.y_mm } })),
  };
};
const opening = (
  kind: 'door' | 'window',
  offset: number,
  width: number,
  height: number,
  sill: number,
) => ({
  id: `o-${kind}`,
  wall_id: 'w1',
  kind,
  offset_mm: offset,
  width_mm: width,
  height_mm: height,
  sill_mm: sill,
  swing: kind === 'door' ? ('left' as const) : ('none' as const),
  side: 1 as const,
  provenance: provenance('user', width),
});

describe('elevationOf', () => {
  it('AC-03: room on the right of a to b puts a on the viewer left; on the left, b', () => {
    const right = elevationOf(mirrored(), 'r1', 'w1')!;
    expect([right.left, right.right]).toEqual(['a', 'b']);
    expect(right.width_mm).toBe(4000);
    const left = elevationOf(room(), 'r1', 'w1')!;
    expect([left.left, left.right]).toEqual(['b', 'a']);
    const svg = elevationSvg(right);
    expect(svg).toContain('>a</text>');
    expect(svg).toContain('>b</text>');
    expect(svg).toContain('Living room: wall w1, seen from the room');
  });

  it('AC-01: a 900 mm door at offset 1200 spans 750 to 1650 from node a, from the floor', () => {
    const s = mirrored();
    s.openings = [opening('door', 1200, 900, 2100, 900)];
    const d = elevationOf(s, 'r1', 'w1')!;
    const o = d.openings[0]!;
    expect([o.x0 + d.start_from_a_mm, o.x1 + d.start_from_a_mm]).toEqual([750, 1650]);
    expect([o.sill, o.head]).toEqual([0, 2100]);
    // From the other side the same door is measured from the viewer's left corner (node b).
    const other = elevationOf({ ...room(), openings: s.openings }, 'r1', 'w1')!;
    expect(other.openings[0]!.x1 - other.openings[0]!.x0).toBe(900);
  });

  it('AC-02: a window with sill 1050 and height 1200 has sill 1050 and head 2250 dimensions', () => {
    const s = mirrored();
    s.openings = [opening('window', 2000, 1200, 1200, 1050)];
    const d = elevationOf(s, 'r1', 'w1')!;
    expect(d.dimensions.find((x) => x.kind === 'sill')?.value).toBe(1050);
    expect(d.dimensions.find((x) => x.kind === 'head')?.value).toBe(2250);
    expect(d.dimensions.find((x) => x.kind === 'ceiling')?.value).toBe(d.height_mm);
    const chain = d.dimensions.filter((x) => x.kind === 'chain');
    expect(chain.reduce((a, x) => a + x.value, 0)).toBe(d.width_mm);
  });

  it('AC-04: a room on part of a long wall covers only its span, from the room corner', () => {
    const s = mirrored();
    // Split the room with a partition at x = 2115 (centre line): the left room is 1885 mm inside.
    s.nodes.push(
      { id: 'p1', level_id: 'l1', x_mm: 2115, y_mm: 0 },
      { id: 'p2', level_id: 'l1', x_mm: 2115, y_mm: -3230 },
    );
    s.walls.push({
      id: 'wp',
      a: 'p1',
      b: 'p2',
      thickness_mm: T,
      kind: 'interior',
      length: provenance('user', 3000),
    });
    s.rooms = [{ ...s.rooms[0]!, anchor: { x_mm: 1000, y_mm: -1500 } }];
    const d = elevationOf(s, 'r1', 'w1')!;
    expect(d.width_mm).toBe(2115 - T / 2 - T / 2);
    expect(d.dimensions.find((x) => x.kind === 'overall')).toMatchObject({
      from: 0,
      to: d.width_mm,
    });
  });

  it('AC-07: a wall that does not bound the room is refused; an unknown room too', () => {
    const s = mirrored();
    s.nodes.push(
      { id: 'x1', level_id: 'l1', x_mm: 9000, y_mm: 0 },
      { id: 'x2', level_id: 'l1', x_mm: 9000, y_mm: 3000 },
    );
    s.walls.push({
      id: 'far',
      a: 'x1',
      b: 'x2',
      thickness_mm: T,
      kind: 'exterior',
      length: provenance('user', 3000),
    });
    expect(elevationOf(s, 'r1', 'far')).toBeNull();
    expect(elevationOf(s, 'nope', 'w1')).toBeNull();
    expect(elevationWallIds(s, 'r1')).toEqual(expect.arrayContaining(['w1', 'w2', 'w3', 'w4']));
  });

  it('AC-09: a wardrobe against the wall is drawn; a chair 1500 mm away is not', () => {
    const s = mirrored();
    const wardrobe = genericFurniture('wardrobe_2door')!;
    const chair = genericFurniture('armchair')!;
    s.furniture = [
      genericPiece(wardrobe, 'f-w', 'l1', {
        x_mm: 1500,
        y_mm: -(T / 2 + wardrobe.depth_mm / 2),
        rotation_deg: 0,
      }),
      genericPiece(chair, 'f-c', 'l1', {
        x_mm: 2500,
        y_mm: -(T / 2 + 1500 + chair.depth_mm / 2),
        rotation_deg: 0,
      }),
    ];
    const d = elevationOf(s, 'r1', 'w1')!;
    expect(d.furniture.map((f) => f.id)).toEqual(['f-w']);
    expect(d.furniture[0]!.z1).toBe(wardrobe.height_mm);
  });

  it('AC-11: every wall of every room of the benchmark home draws, matching the golden file', async () => {
    const plan = PlanScene.parse(benchmarkRaw);
    const out: Record<string, string> = {};
    for (const r of plan.rooms)
      for (const w of elevationWallIds(plan, r.id)) {
        const d = elevationOf(plan, r.id, w);
        expect(d, `${r.id}/${w}`).not.toBeNull();
        out[`${r.id}/${w}`] = elevationSvg(d!);
      }
    expect(Object.keys(out).length).toBeGreaterThan(10);
    await expect(JSON.stringify(out, null, 1)).toMatchFileSnapshot(
      './__golden__/elevations-benchmark.json',
    );
  });
});
