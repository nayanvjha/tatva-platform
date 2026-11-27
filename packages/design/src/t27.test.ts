import type { RoomReadingV3, WallSide } from '@tatva/contracts';
import { RoomReadingV3 as RoomReadingV3Schema } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  CLEARANCE_LINES_MAX,
  ESTIMATED_SIZE_LABEL,
  approximateSceneFromPhoto,
  clearanceLines,
  conceptCategory,
  conceptPieces,
  validateScene,
} from './index';

// T2-7b and T2-7c. Illustrative values, not product claims.

const conf = (level: 'high' | 'medium' | 'low') => ({
  level,
  score: level === 'high' ? 0.9 : level === 'medium' ? 0.5 : 0.2,
});

function reading(over: Partial<RoomReadingV3> = {}): RoomReadingV3 {
  return RoomReadingV3Schema.parse({
    room_type_guess: 'bedroom',
    space_impression: 'medium',
    walls: [],
    windows: [],
    doors: [
      {
        kind: 'door',
        wall: 'left',
        horizontal: 'left',
        box: [0.05, 0.2, 0.15, 0.9],
        covering: null,
        confidence: conf('medium'),
      },
    ],
    ceiling: { type: 'flat', finish: null, fixtures: [], confidence: conf('medium') },
    floor: { material: null, finish: 'matte', pattern: null, confidence: conf('medium') },
    features: [],
    furniture: [
      { category: 'bed', material: null, condition: 'good', box: null, confidence: conf('high') },
      {
        category: 'wardrobe',
        material: null,
        condition: 'good',
        box: null,
        confidence: conf('high'),
      },
    ],
    materials: [],
    lighting: {
      sources: [],
      natural_light_direction: 'from_right',
      time_of_day_guess: 'day',
      confidence: conf('medium'),
    },
    camera: {
      height: 'eye_level',
      lens: 'normal',
      position: 'corner',
      horizon_y: 0.5,
      confidence: conf('medium'),
    },
    occlusions: [],
    relationships: [],
    field_confidence: {
      room_type: conf('high'),
      walls: conf('medium'),
      openings: conf('medium'),
      ceiling: conf('medium'),
      floor: conf('medium'),
      furniture: conf('high'),
      lighting: conf('medium'),
      camera: conf('medium'),
    },
    uncertainty_notes: [],
    extensions: { segmentation: null, depth: null },
    ...over,
  });
}

const request = (over: Record<string, unknown> = {}) => ({
  name: 'Bedroom from photo',
  room_type: 'bedroom' as const,
  dimensions: { width_mm: 4200, depth_mm: 3600, ceiling_height_mm: 2900 },
  camera_wall: 'north' as WallSide,
  openings: [{ analysis_ref: 'door-0', wall: 'west' as const, include: true }],
  furniture: [
    { analysis_ref: 'furniture-0', include: true },
    { analysis_ref: 'furniture-1', include: true },
  ],
  on_site_confirmed: false,
  ...over,
});

const JAPANDI = [
  'low platform bed or low sofa',
  'simple wooden frames with visible joinery',
  'slatted oak bench at the foot of the bed',
];

describe('T2-7b: the concept furniture words', () => {
  it('takes the first category a line names that suits the room', () => {
    expect(conceptCategory('low platform bed or low sofa', 'bedroom')).toBe('bed');
    expect(conceptCategory('low platform bed or low sofa', 'living')).toBe('sofa');
    expect(conceptCategory('solid wood centre table with rounded edges', 'living')).toBe(
      'coffee_table',
    );
    expect(conceptCategory('a pair of bedside tables', 'bedroom')).toBe('side_table');
    expect(conceptCategory('paper or slatted screens to divide space', 'bedroom')).toBeNull();
    expect(conceptCategory('cane-backed chairs and benches', 'dining')).toBe('chair');
  });

  it('gives one piece per category, sized from a style-matched template, never a new size', () => {
    const pieces = conceptPieces([...JAPANDI, 'a second low bed'], 'bedroom', 'japandi');
    expect(pieces.map((p) => [p.ref, p.category])).toEqual([
      ['concept-0', 'bed'],
      ['concept-1', null],
      ['concept-2', 'bench'],
    ]);
    expect(pieces[0]!.item!.styles).toContain('japandi');
    expect(pieces[0]!.item!.verification).toBe('demo_template');
    expect(pieces[2]!.item!.id).toBe('bench-3ft-rounded');
    expect(pieces[1]!.item).toBeNull();
    expect(pieces[0]!.phrase).toBe('Low platform bed or low sofa');
  });
});

describe('T2-7b: the concept furniture in the approximate room', () => {
  it('without a concept the result is exactly as before', () => {
    const a = approximateSceneFromPhoto(reading(), request());
    const b = approximateSceneFromPhoto(reading(), request(), undefined, undefined);
    expect(b).toEqual(a);
    expect(a.concept_placed).toEqual([]);
    expect(a.concept_not_placed).toEqual([]);
    expect(a.replaced).toEqual([]);
    expect(a.placed).toEqual(['furniture-0', 'furniture-1']);
  });

  it("puts the concept's low bed and bench in, labelled estimated size, and the bed only once", () => {
    const pieces = conceptPieces(JAPANDI, 'bedroom', 'japandi');
    const out = approximateSceneFromPhoto(reading(), request(), undefined, {
      pieces,
      replace: true,
    });
    expect(out.concept_placed).toEqual(['concept-0', 'concept-2']);
    expect(out.concept_not_placed).toEqual(['concept-1']);
    expect(out.replaced).toEqual(['furniture-0']);
    expect(out.placed).toEqual(['furniture-1']);
    const beds = out.scene.objects.filter((o) => o.category === 'bed');
    expect(beds).toHaveLength(1);
    expect(beds[0]!.id).toBe('concept-0');
    expect(beds[0]!.label).toBe(`Low platform bed or low sofa, ${ESTIMATED_SIZE_LABEL}`);
    const bench = out.scene.objects.find((o) => o.id === 'concept-2')!;
    expect(bench.label.endsWith(ESTIMATED_SIZE_LABEL)).toBe(true);
    expect(validateScene(out.scene).errors).toBe(0);
    expect(out.validation.readiness).toBe('concept_only');
  });

  it('strict preservation keeps the member bed and only adds what the room lacks', () => {
    const pieces = conceptPieces(JAPANDI, 'bedroom', 'japandi');
    const out = approximateSceneFromPhoto(reading(), request(), undefined, {
      pieces,
      replace: false,
    });
    expect(out.concept_placed).toEqual(['concept-2']);
    expect(out.concept_not_placed).toEqual(['concept-0', 'concept-1']);
    expect(out.replaced).toEqual([]);
    expect(out.placed).toEqual(['furniture-0', 'furniture-1']);
  });
});

describe('T2-7c: clearance lines', () => {
  it('measures good gaps too, at most three, each an estimate, no rule figure', () => {
    const { scene } = approximateSceneFromPhoto(reading(), request());
    const lines = clearanceLines(scene);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThanOrEqual(CLEARANCE_LINES_MAX);
    for (const l of lines) {
      expect(l.estimate).toBe(true);
      expect(l).not.toHaveProperty('required_mm');
      expect(l.source.length).toBeGreaterThan(0);
      if (l.measured_mm !== null) expect(l.measured_mm % 50).toBe(0);
    }
    expect(lines.some((l) => l.verdict === 'fine')).toBe(true);
  });

  it('puts short gaps first and agrees with the validator', () => {
    // A narrow room: the bed fills it, so the side gap is short.
    const { scene } = approximateSceneFromPhoto(
      reading({
        furniture: [
          {
            category: 'bed',
            material: null,
            condition: 'good',
            box: null,
            confidence: conf('high'),
          },
        ],
      }),
      request({
        dimensions: { width_mm: 2200, depth_mm: 3400, ceiling_height_mm: 2900 },
        furniture: [{ analysis_ref: 'furniture-0', include: true }],
      }),
    );
    const lines = clearanceLines(scene);
    const warned = new Set(
      validateScene(scene)
        .findings.filter((f) => f.severity === 'warning')
        .map((f) => f.rule_id),
    );
    const tight = lines.filter((l) => l.verdict === 'tight');
    for (const l of tight) expect(warned.has(l.rule_id)).toBe(true);
    expect(tight.length).toBeGreaterThan(0);
    expect(lines[0]!.verdict).toBe('tight');
  });

  it('a room with confirmed sizes and no demo piece is not an estimate', () => {
    const { scene } = approximateSceneFromPhoto(
      reading({ furniture: [] }),
      request({ furniture: [], openings: [], on_site_confirmed: true }),
    );
    // No door: nothing to walk from; no furniture: no gaps.
    expect(clearanceLines(scene)).toEqual([]);
  });

  it('says fine for the walk from the door when it reaches every piece', () => {
    const { scene } = approximateSceneFromPhoto(
      reading({ furniture: [] }),
      request({ furniture: [] }),
    );
    expect(clearanceLines(scene)).toEqual([
      expect.objectContaining({ kind: 'walkway', verdict: 'fine', category: null, estimate: true }),
    ]);
  });
});
