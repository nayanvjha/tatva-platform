import type { Measurement, RoomReadingV3, WallSide } from '@tatva/contracts';
import { RoomReadingV3 as RoomReadingV3Schema } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  FromPhotoError,
  approximateSceneFromPhoto,
  fractionAlongWall,
  isApproximateFromPhoto,
  planWallFor,
  validateScene,
} from './index';

// ARD 11 (prompt 11, sections H.7 and I.1). Illustrative values, not product claims.

const conf = (level: 'high' | 'medium' | 'low') => ({
  level,
  score: level === 'high' ? 0.9 : level === 'medium' ? 0.5 : 0.2,
});

function reading(over: Partial<RoomReadingV3> = {}): RoomReadingV3 {
  const base: RoomReadingV3 = {
    room_type_guess: 'bedroom',
    space_impression: 'medium',
    walls: [],
    windows: [
      {
        kind: 'window',
        wall: 'back',
        horizontal: 'right',
        box: [0.6, 0.3, 0.8, 0.6],
        covering: null,
        confidence: conf('high'),
      },
    ],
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
  };
  return RoomReadingV3Schema.parse({ ...base, ...over });
}

const request = (over: Record<string, unknown> = {}) => ({
  name: 'Bedroom from photo',
  room_type: 'bedroom' as const,
  dimensions: { width_mm: 3600, depth_mm: 3000, ceiling_height_mm: 2900 },
  camera_wall: 'north' as WallSide,
  openings: [
    { analysis_ref: 'window-0', wall: 'north' as const, include: true },
    { analysis_ref: 'door-0', wall: 'west' as const, include: true },
  ],
  furniture: [
    { analysis_ref: 'furniture-0', include: true },
    { analysis_ref: 'furniture-1', include: false },
  ],
  on_site_confirmed: false,
  ...over,
});

/** Every Measurement anywhere in the scene. */
function measurements(v: unknown, out: Measurement[] = []): Measurement[] {
  if (Array.isArray(v)) v.forEach((x) => measurements(x, out));
  else if (v && typeof v === 'object') {
    const m = v as Measurement;
    if (typeof m.value_mm === 'number' && typeof m.source === 'string') out.push(m);
    else Object.values(v).forEach((x) => measurements(x, out));
  }
  return out;
}

describe('approximateSceneFromPhoto: sizes (no dimension without user input)', () => {
  it('throws without dimensions', () => {
    const { dimensions: _d, ...noDims } = request();
    expect(() => approximateSceneFromPhoto(reading(), noDims)).toThrow(FromPhotoError);
    try {
      approximateSceneFromPhoto(reading(), { ...noDims, dimensions: null });
    } catch (e) {
      expect((e as FromPhotoError).code).toBe('dimensions_required');
    }
  });

  it('rejects sizes outside the sanity bounds', () => {
    expect(() =>
      approximateSceneFromPhoto(
        reading(),
        request({ dimensions: { width_mm: 360, depth_mm: 3000, ceiling_height_mm: 2900 } }),
      ),
    ).toThrow(/dimensions_out_of_range/);
  });

  it('uses the typed values exactly, typed_by_user and estimated', () => {
    const { scene } = approximateSceneFromPhoto(reading(), request());
    const r = scene.room;
    expect([r.width.value_mm, r.depth.value_mm, r.ceiling_height.value_mm]).toEqual([
      3600, 3000, 2900,
    ]);
    for (const m of [r.width, r.depth, r.ceiling_height]) {
      expect(m.source).toBe('typed_by_user');
      expect(m.state).toBe('estimated');
    }
  });

  it('on site confirmed gives tape, on_site_confirmed and site_verified; off never does', () => {
    const on = approximateSceneFromPhoto(reading(), request({ on_site_confirmed: true })).scene;
    for (const m of [on.room.width, on.room.depth, on.room.ceiling_height]) {
      expect(m).toMatchObject({ source: 'tape', on_site_confirmed: true, state: 'site_verified' });
    }
    const off = approximateSceneFromPhoto(reading(), request()).scene;
    expect(measurements(off).some((m) => m.state === 'site_verified')).toBe(false);
  });

  it('every measurement comes from member input or an assumed typical size', () => {
    for (const onSite of [false, true]) {
      const { scene } = approximateSceneFromPhoto(
        reading(),
        request({ on_site_confirmed: onSite }),
      );
      for (const m of measurements(scene)) {
        expect(['typed_by_user', 'tape', 'assumed']).toContain(m.source);
        if (m.source === 'assumed') expect(m.state).toBe('estimated');
      }
    }
  });

  it('analysis text with a number never changes any size', () => {
    const noisy = reading({ uncertainty_notes: ['The room looks 3 m wide and 2 m deep'] });
    const a = approximateSceneFromPhoto(noisy, request()).scene;
    const b = approximateSceneFromPhoto(reading(), request()).scene;
    expect(a).toEqual(b);
  });
});

describe('approximateSceneFromPhoto: the worked example (H.7)', () => {
  const out = approximateSceneFromPhoto(reading(), request());
  const { scene } = out;

  it('puts the window on the north wall at about 0.7 of 3600 mm, position from the photo', () => {
    const w = scene.room.openings.find((o) => o.id === 'window-0')!;
    expect(w.wall).toBe('north');
    const centre = w.offset_mm + w.width.value_mm / 2;
    expect(centre).toBeCloseTo(0.7 * 3600, -1);
    expect(w.width).toMatchObject({ source: 'assumed', state: 'estimated' });
    expect(w.width.uncertainty_mm).toBe(120);
  });

  it('puts the door on the west wall', () => {
    expect(scene.room.openings.find((o) => o.id === 'door-0')?.wall).toBe('west');
  });

  it('places the bed or lists it, and leaves the unticked wardrobe out', () => {
    expect([...out.placed, ...out.not_placed]).toContain('furniture-0');
    expect([...out.placed, ...out.not_placed]).not.toContain('furniture-1');
    expect(scene.objects.some((o) => o.category === 'wardrobe')).toBe(false);
    if (out.placed.includes('furniture-0')) {
      expect(scene.objects.find((o) => o.id === 'furniture-0')?.catalog_id).toBe('bed-queen-panel');
    }
  });

  it('is concept_only, from_photo, valid, and holds no image reference', () => {
    expect(out.validation.readiness).toBe('concept_only');
    expect(scene.origin).toEqual({
      kind: 'from_photo',
      idea_id: null,
      strategy: 'approximate_from_photo',
    });
    expect(validateScene(scene).errors).toBe(0);
    expect(JSON.stringify(scene)).not.toMatch(/file_id|https?:|\.jpe?g|\.png/);
    expect(isApproximateFromPhoto(scene)).toBe(true);
  });
});

describe('approximateSceneFromPhoto: walls and camera orientation', () => {
  it('maps reading walls to plan walls for each camera wall', () => {
    expect(planWallFor('back', 'north')).toBe('north');
    expect(planWallFor('left', 'north')).toBe('west');
    expect(planWallFor('right', 'north')).toBe('east');
    expect(planWallFor('front', 'north')).toBe('south');
    expect(planWallFor('left', 'east')).toBe('north');
    expect(planWallFor('left', 'south')).toBe('east');
    expect(planWallFor('left', 'west')).toBe('south');
    expect(planWallFor('unclear', 'west')).toBeNull();
  });

  it('runs image left to right along the back wall for every camera wall', () => {
    // A window at 0.7 of the image: from the wall start for north and east, from the end otherwise.
    expect(fractionAlongWall(0.7, 'north', 'north')).toBeCloseTo(0.7);
    expect(fractionAlongWall(0.7, 'east', 'east')).toBeCloseTo(0.7);
    expect(fractionAlongWall(0.7, 'south', 'south')).toBeCloseTo(0.3);
    expect(fractionAlongWall(0.7, 'west', 'west')).toBeCloseTo(0.3);
  });

  it('orders two windows on the back wall as the photo shows them, for each camera wall', () => {
    const two = reading({
      windows: [
        {
          kind: 'window',
          wall: 'back',
          horizontal: 'left',
          box: [0.1, 0.3, 0.2, 0.6],
          covering: null,
          confidence: conf('high'),
        },
        {
          kind: 'window',
          wall: 'back',
          horizontal: 'right',
          box: [0.8, 0.3, 0.9, 0.6],
          covering: null,
          confidence: conf('high'),
        },
      ],
      doors: [],
    });
    for (const cam of ['north', 'east', 'south', 'west'] as WallSide[]) {
      const { scene } = approximateSceneFromPhoto(
        two,
        request({
          camera_wall: cam,
          openings: [
            { analysis_ref: 'window-0', wall: cam, include: true },
            { analysis_ref: 'window-1', wall: cam, include: true },
          ],
          furniture: [],
        }),
      );
      const a = scene.room.openings.find((o) => o.id === 'window-0')!.offset_mm;
      const b = scene.room.openings.find((o) => o.id === 'window-1')!.offset_mm;
      // Facing north or east the image left is the wall start; facing south or west it is the end.
      if (cam === 'north' || cam === 'east') expect(a).toBeLessThan(b);
      else expect(a).toBeGreaterThan(b);
    }
  });

  it('skips not_in_room and unticked openings', () => {
    const { scene } = approximateSceneFromPhoto(
      reading(),
      request({
        openings: [
          { analysis_ref: 'window-0', wall: 'not_in_room', include: true },
          { analysis_ref: 'door-0', wall: 'west', include: false },
        ],
      }),
    );
    expect(scene.room.openings).toEqual([]);
  });

  it('slides guessed overlaps apart, and refuses openings that cannot fit one wall', () => {
    const same = reading({
      windows: [0, 1].map(() => ({
        kind: 'window' as const,
        wall: 'back' as const,
        horizontal: 'centre' as const,
        box: null,
        covering: null,
        confidence: conf('medium'),
      })),
      doors: [],
    });
    const ok = approximateSceneFromPhoto(
      same,
      request({
        openings: [
          { analysis_ref: 'window-0', wall: 'north', include: true },
          { analysis_ref: 'window-1', wall: 'north', include: true },
        ],
        furniture: [],
      }),
    ).scene.room.openings;
    const [a, b] = [...ok].sort((x, y) => x.offset_mm - y.offset_mm);
    expect(b!.offset_mm - (a!.offset_mm + a!.width.value_mm)).toBeGreaterThanOrEqual(100);
    // Three 1200 mm windows and two gaps do not fit a 1000 mm wall... use the smallest room.
    const three = reading({
      windows: [0, 1, 2].map(() => same.windows[0]!),
      doors: [],
    });
    expect(() =>
      approximateSceneFromPhoto(
        three,
        request({
          dimensions: { width_mm: 3000, depth_mm: 3000, ceiling_height_mm: 2900 },
          openings: [0, 1, 2].map((i) => ({
            analysis_ref: `window-${i}`,
            wall: 'north',
            include: true,
          })),
          furniture: [],
        }),
      ),
    ).toThrow(/wall_assignment_invalid/);
  });
});

describe('approximateSceneFromPhoto: furniture is never forced', () => {
  it('lists a piece that cannot fit as not placed', () => {
    // A 1000 x 1000 mm room cannot take any demo bed.
    const out = approximateSceneFromPhoto(
      reading(),
      request({
        dimensions: { width_mm: 1000, depth_mm: 1000, ceiling_height_mm: 2900 },
        openings: [],
        furniture: [{ analysis_ref: 'furniture-0', include: true }],
      }),
    );
    expect(out.placed).toEqual([]);
    expect(out.not_placed).toEqual(['furniture-0']);
    expect(out.scene.objects).toEqual([]);
  });

  it('a second piece that collides with the first goes to not placed, never overlapping', () => {
    const twoBeds = reading({
      furniture: [0, 1, 2].map(() => ({
        category: 'bed',
        material: null,
        condition: 'good' as const,
        box: null,
        confidence: conf('high'),
      })),
    });
    const out = approximateSceneFromPhoto(
      twoBeds,
      request({
        dimensions: { width_mm: 2400, depth_mm: 2400, ceiling_height_mm: 2900 },
        openings: [],
        furniture: [0, 1, 2].map((i) => ({ analysis_ref: `furniture-${i}`, include: true })),
      }),
    );
    expect(out.not_placed.length).toBeGreaterThan(0);
    expect(validateScene(out.scene).errors).toBe(0);
  });

  it('a category with no demo piece is not placed', () => {
    const odd = reading({
      furniture: [
        {
          category: 'dining-table',
          material: null,
          condition: 'good',
          box: null,
          confidence: conf('high'),
        },
      ],
    });
    const out = approximateSceneFromPhoto(
      odd,
      request({ furniture: [{ analysis_ref: 'furniture-0', include: true }] }),
    );
    expect(out.not_placed).toEqual(['furniture-0']);
  });
});
