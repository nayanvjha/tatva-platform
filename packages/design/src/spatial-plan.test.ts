import { describe, expect, it } from 'vitest';
import { toMillimetres, type SpatialPlanOpening } from '@tatva/contracts';
import { clearanceLines } from './clearance-lines';
import { FromPhotoError, isApproximateFromPhoto } from './from-photo';
import {
  TYPED_ROOM_SIZE_NOTE,
  TYPED_ROOM_STRATEGY,
  layoutDescription,
  spatialPlanExplainUserText,
  spatialPlanFindings,
  typedRoomScene,
} from './spatial-plan';

/**
 * AI3-11 golden case (Test 5): a 12 x 14 ft bedroom typed in feet, a door on the south wall and a
 * window on the north wall, the brief naming a queen bed, a sliding wardrobe, bedside tables and a
 * jhoola (which the room designer cannot place).
 */
const BRIEF = ['Queen bed', 'Wardrobe with sliding doors', 'Two bedside tables', 'A jhoola swing'];
const OPENINGS: SpatialPlanOpening[] = [
  { kind: 'door', wall: 'south' },
  { kind: 'window', wall: 'north' },
];
const room = (wFt: number, dFt: number, openings = OPENINGS, furniture = BRIEF) =>
  typedRoomScene({
    name: 'Our bedroom',
    room_type: 'bedroom',
    dimensions: {
      width_mm: toMillimetres('ft_in', wFt),
      depth_mm: toMillimetres('ft_in', dFt),
      ceiling_height_mm: toMillimetres('ft_in', 9, 6),
    },
    on_site_confirmed: false,
    openings,
    furniture,
  });

describe('AI3-11 typed room (12 x 14 ft bedroom golden case)', () => {
  it('builds the room from the typed sizes only, with no photo origin', () => {
    const out = room(12, 14);
    expect(out.scene.room.width.value_mm).toBe(3658);
    expect(out.scene.room.depth.value_mm).toBe(4267);
    expect(out.scene.room.ceiling_height.value_mm).toBe(2896);
    expect(out.scene.room.width).toMatchObject({
      source: 'typed_by_user',
      state: 'estimated',
      note: TYPED_ROOM_SIZE_NOTE,
    });
    expect(out.scene.origin).toEqual({
      kind: 'blank',
      idea_id: null,
      strategy: TYPED_ROOM_STRATEGY,
    });
    expect(isApproximateFromPhoto(out.scene)).toBe(false);
    expect(out.validation.errors).toBe(0);
    expect(out.validation.readiness).toBe('concept_only');
    expect(out.scene.room.openings.map((o) => [o.kind, o.wall])).toEqual([
      ['door', 'south'],
      ['window', 'north'],
    ]);
    // The door is centred on its wall (typical width, assumed).
    const door = out.scene.room.openings[0]!;
    expect(door.width.source).toBe('assumed');
    expect(door.offset_mm + door.width.value_mm / 2).toBeCloseTo(3658 / 2, -1);
  });

  it('places the brief furniture from templates and lists what it cannot place', () => {
    const out = room(12, 14);
    expect(out.pieces.map((p) => p.category)).toEqual(['bed', 'wardrobe', 'side_table', null]);
    expect(out.placed).toEqual(['concept-0', 'concept-1', 'concept-2']);
    expect(out.not_placed).toEqual(['concept-3']);
    expect(out.scene.objects.map((o) => o.label)).toEqual([
      'Queen bed, estimated size',
      'Wardrobe with sliding doors, estimated size',
      'Two bedside tables, estimated size',
    ]);
  });

  it('passes its clearances in 12 x 14 ft and fails them in 8 x 9 ft', () => {
    const big = clearanceLines(room(12, 14).scene);
    expect(big.map((l) => [l.kind, l.verdict, l.measured_mm, l.estimate])).toEqual([
      ['walkway', 'fine', null, true],
      ['bed_side', 'fine', 1300, true],
      ['bed_foot', 'fine', 950, true],
    ]);
    const small = room(8, 9, [{ kind: 'door', wall: 'south' }]);
    expect(small.not_placed).toContain('concept-1'); // the wardrobe does not fit
    const lines = clearanceLines(small.scene);
    expect(lines.every((l) => l.verdict === 'tight')).toBe(true);
    expect(lines.map((l) => l.kind)).toEqual(['walkway', 'bed_side', 'bed_foot']);
  });

  it('describes the layout in words from the scene positions (no number)', () => {
    const out = room(12, 14);
    const layout = layoutDescription(out.scene, 'bedroom');
    expect(layout.facing).toBe('north');
    expect(layout.lines).toEqual([
      'A bedroom, a little deeper than it is wide, seen from the doorway.',
      'The door is on the wall behind the viewer, in the middle.',
      'A window is on the far wall, in the middle.',
      'The bed has its headboard against the right wall, halfway along, with open floor at its foot.',
      'The wardrobe stands against the left wall, halfway along.',
      'The side table stands against the right wall, at the far end.',
    ]);
    expect(layout.lines.join(' ')).not.toMatch(/\d/);
    // Same input, same words.
    expect(layoutDescription(room(12, 14).scene, 'bedroom')).toEqual(layout);
  });

  it('turns the view with the door', () => {
    const out = room(12, 14, [{ kind: 'door', wall: 'west' }], ['Queen bed']);
    const layout = layoutDescription(out.scene, 'bedroom');
    expect(layout.facing).toBe('east');
    expect(layout.lines[1]).toBe('The door is on the wall behind the viewer, in the middle.');
  });

  it('writes the engine explanation per clearance line, numbers only from the lines', () => {
    const findings = spatialPlanFindings(clearanceLines(room(12, 14).scene));
    expect(findings).toEqual([
      { id: 'line-1', text: 'Walkway from the door: reaches every piece, fine (estimate).' },
      { id: 'line-2', text: 'Beside the bed: about 1300 mm, fine (estimate).' },
      { id: 'line-3', text: 'At the foot of the bed: about 950 mm, fine (estimate).' },
    ]);
    expect(spatialPlanExplainUserText(findings).split('\n')[1]).toBe(
      'Finding line-2: Beside the bed: about 1300 mm, fine (estimate).',
    );
  });

  it('refuses sizes outside the typing bounds like the ARD 11 route', () => {
    expect(() =>
      typedRoomScene({
        name: 'x',
        room_type: 'bedroom',
        dimensions: { width_mm: 500, depth_mm: 4000, ceiling_height_mm: 2800 },
        on_site_confirmed: false,
        openings: [],
        furniture: ['bed'],
      }),
    ).toThrow(FromPhotoError);
  });
});
