import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  NormBox,
  PatchWorkspaceReading,
  ROOM_ANALYSIS_V3_JSON_SCHEMA,
  ReadingConfidence,
  RoomAnalysisV3,
  RoomFindingDetails,
  RoomFindingEdits,
  RoomReadingV3,
  RoomReadingV3Edits,
  applyReadingEdits,
  confidenceBandMatches,
  countWord,
  deriveRoomFindings,
  mergeReadingEdits,
  readingChips,
  readingPartlyRead,
  readingWord,
  summariseRoomReading,
  type RoomReadingV3 as V3,
} from './room-photos';
import { WorkspaceReading, workspaceReadingState } from './workspace';

/** ARD 05: room reading v3 contracts (prompt 05 section I, contracts). */

const conf = (level: 'high' | 'medium' | 'low', score: number) => ({ level, score });

const BASE: V3 = {
  room_type_guess: 'living',
  space_impression: 'medium',
  walls: [
    {
      side: 'left',
      visible: 'full',
      finish: 'paint',
      colour: '#e8e1d5',
      confidence: conf('high', 0.9),
    },
    { side: 'back', visible: 'full', finish: 'paint', colour: null, confidence: conf('high', 0.8) },
    {
      side: 'right',
      visible: 'partial',
      finish: null,
      colour: null,
      confidence: conf('medium', 0.5),
    },
  ],
  windows: [
    {
      kind: 'window',
      wall: 'left',
      horizontal: 'left',
      box: [0.02, 0.18, 0.2, 0.62],
      covering: 'curtain',
      confidence: conf('high', 0.88),
    },
    {
      kind: 'window',
      wall: 'left',
      horizontal: 'centre',
      box: [0.24, 0.2, 0.38, 0.58],
      covering: null,
      confidence: conf('high', 0.8),
    },
  ],
  doors: [
    {
      kind: 'door',
      wall: 'right',
      horizontal: 'right',
      box: [0.82, 0.12, 0.98, 0.9],
      covering: null,
      confidence: conf('medium', 0.6),
    },
  ],
  ceiling: {
    type: 'flat',
    finish: 'paint',
    fixtures: ['ceiling-light'],
    confidence: conf('medium', 0.5),
  },
  floor: {
    material: 'vitrified-tile',
    finish: 'polished',
    pattern: null,
    confidence: conf('high', 0.78),
  },
  features: [{ slug: 'ceiling_fan', wall: 'unclear', box: null, confidence: conf('medium', 0.45) }],
  furniture: [
    {
      category: 'sofa',
      material: 'fabric',
      condition: 'good',
      box: [0.3, 0.5, 0.72, 0.85],
      confidence: conf('high', 0.92),
    },
    {
      category: 'coffee-table',
      material: 'teak',
      condition: 'good',
      box: null,
      confidence: conf('high', 0.84),
    },
    {
      category: 'tv-unit',
      material: null,
      condition: 'unclear',
      box: null,
      confidence: conf('medium', 0.62),
    },
  ],
  materials: [{ surface: 'floor', material: 'vitrified-tile', confidence: conf('high', 0.78) }],
  lighting: {
    sources: [
      { kind: 'window', box: null },
      { kind: 'ceiling_light', box: null },
    ],
    natural_light_direction: 'from_left',
    time_of_day_guess: 'day',
    confidence: conf('high', 0.8),
  },
  camera: {
    height: 'eye_level',
    lens: 'wide',
    position: 'corner',
    horizon_y: 0.46,
    confidence: conf('medium', 0.6),
  },
  occlusions: [{ what: 'sofa', hides: 'floor', box: null }],
  relationships: [{ subject: 'coffee-table', relation: 'in_front_of', object: 'sofa' }],
  field_confidence: {
    room_type: conf('high', 0.9),
    walls: conf('high', 0.8),
    openings: conf('high', 0.75),
    ceiling: conf('medium', 0.5),
    floor: conf('high', 0.78),
    furniture: conf('high', 0.85),
    lighting: conf('high', 0.8),
    camera: conf('medium', 0.6),
  },
  uncertainty_notes: ['The right wall is only partly in view.'],
  extensions: { segmentation: null, depth: null },
};

const V2_PART = {
  room_type: 'living',
  room_type_confidence: 'high',
  visible_furniture: ['sofa'],
  palette: ['#e8e1d5', '#7d5d2e'],
  current_style: [],
  lighting: ['natural-light'],
  notes: [],
  refusal: null,
  warnings: [],
  contains_text: false,
  contains_document: false,
  flags: { injection_suspected: false },
};

const allLow = (v: V3): V3 => ({
  ...v,
  field_confidence: Object.fromEntries(
    Object.keys(v.field_confidence).map((k) => [k, conf('low', 0.2)]),
  ) as V3['field_confidence'],
});

describe('ReadingConfidence and NormBox', () => {
  it('bands: high 0.7 and up, medium 0.4 to under 0.7, low under 0.4', () => {
    expect(confidenceBandMatches('high', 0.7)).toBe(true);
    expect(confidenceBandMatches('high', 0.69)).toBe(false);
    expect(confidenceBandMatches('medium', 0.4)).toBe(true);
    expect(confidenceBandMatches('medium', 0.7)).toBe(false);
    expect(confidenceBandMatches('low', 0.39)).toBe(true);
    expect(ReadingConfidence.safeParse(conf('high', 0.3)).success).toBe(false);
    expect(ReadingConfidence.safeParse(conf('medium', 0.5)).success).toBe(true);
  });

  it('a box is four numbers 0 to 1 with x1 < x2 and y1 < y2', () => {
    expect(NormBox.safeParse([0.1, 0.1, 0.5, 0.5]).success).toBe(true);
    expect(NormBox.safeParse([0.2, 0.1, 1.2, 0.5]).success).toBe(false);
    expect(NormBox.safeParse([0.5, 0.1, 0.2, 0.5]).success).toBe(false);
    expect(NormBox.safeParse([0.1, 0.1, 0.5]).success).toBe(false);
    expect(NormBox.safeParse(['0.1', 0.1, 0.5, 0.5]).success).toBe(false);
  });
});

describe('RoomReadingV3 and RoomAnalysisV3', () => {
  it('validates the reference reading and the full v3 answer', () => {
    expect(RoomReadingV3.safeParse(BASE).success).toBe(true);
    const full = { ...V2_PART, details: deriveRoomFindings(BASE), v3: BASE };
    expect(RoomAnalysisV3.safeParse(full).success).toBe(true);
  });

  it('rejects each rule case: measurement-free shape, box range, band, reserved slot', () => {
    const badBox = { ...BASE, windows: [{ ...BASE.windows[0]!, box: [0.2, 0.1, 1.2, 0.5] }] };
    const badBand = { ...BASE, floor: { ...BASE.floor, confidence: conf('high', 0.3) } };
    const filled = { ...BASE, extensions: { segmentation: null, depth: { map: 'x' } } };
    const unknown = { ...BASE, size_sq_ft: 'large' };
    for (const v of [badBox, badBand, filled, unknown])
      expect(RoomReadingV3.safeParse(v).success).toBe(false);
  });

  it('the reserved slots are typed null in the JSON schema too', () => {
    type Node = { properties: Record<string, Node> };
    const v3 = (ROOM_ANALYSIS_V3_JSON_SCHEMA as unknown as Node).properties.v3!;
    expect(v3.properties.extensions!.properties).toEqual({
      segmentation: { type: 'null' },
      depth: { type: 'null' },
    });
    expect(JSON.stringify(ROOM_ANALYSIS_V3_JSON_SCHEMA)).not.toMatch(/\$ref|\$defs|prefixItems/);
  });

  it('the p3 seed schema equals ROOM_ANALYSIS_V3_JSON_SCHEMA (seed 059)', () => {
    const sql = readFileSync(join(__dirname, '../../db/seeds/059_room_analysis_p3.sql'), 'utf8');
    const m = /'(\{"\$schema".*\})', false\)/s.exec(sql);
    expect(m).not.toBeNull();
    expect(JSON.parse(m![1]!.replace(/''/g, "'"))).toEqual(ROOM_ANALYSIS_V3_JSON_SCHEMA);
    expect(sql).toContain("('room_analysis', 'p3'");
    expect(sql).not.toMatch(/—/);
  });
});

describe('deriveRoomFindings (installed builds)', () => {
  it('derives v2 findings: walls count, openings, materials, furniture and lighting', () => {
    const d = deriveRoomFindings(BASE);
    expect(RoomFindingDetails.safeParse(d).success).toBe(true);
    expect(d.walls_visible).toBe('three');
    expect(d.openings).toEqual([
      { kind: 'window', confidence: 'high' },
      { kind: 'window', confidence: 'high' },
      { kind: 'door', confidence: 'medium' },
    ]);
    expect(d.furniture.map((f) => f.slug)).toEqual(['sofa', 'coffee-table', 'tv-unit']);
    expect(d.lighting.map((l) => l.slug)).toEqual(['natural-light', 'ceiling-light']);
  });

  it('caps openings at 10 and walls at four, no walls is unclear', () => {
    const many = {
      ...BASE,
      walls: [],
      windows: Array.from({ length: 8 }, () => BASE.windows[0]!),
      doors: Array.from({ length: 6 }, () => BASE.doors[0]!),
    };
    const d = deriveRoomFindings(many);
    expect(d.openings).toHaveLength(10);
    expect(d.walls_visible).toBe('unclear');
  });
});

describe('edits', () => {
  it('the patch needs at least one field and takes only the closed lists', () => {
    expect(PatchWorkspaceReading.safeParse({}).success).toBe(false);
    expect(PatchWorkspaceReading.safeParse({ floor: { material: 'marble' } }).success).toBe(true);
    expect(PatchWorkspaceReading.safeParse({ floor: { material: 'gold' } }).success).toBe(false);
    expect(
      PatchWorkspaceReading.safeParse({ walls: [{ side: 'left', finish: 'wallpaper' }] }).success,
    ).toBe(true);
    expect(PatchWorkspaceReading.safeParse({ camera: { height: 'eye_level' } }).success).toBe(true);
    expect(PatchWorkspaceReading.safeParse({ furniture: { add: ['10-ft-table'] } }).success).toBe(
      true,
    );
  });

  it('merges walls by side and furniture add and remove as sets', () => {
    const at = '2026-11-23T10:00:00.000Z';
    let e = mergeReadingEdits({}, { walls: [{ side: 'left', finish: 'wallpaper' }] }, at);
    e = mergeReadingEdits(e, { walls: [{ side: 'back', finish: 'paint' }] }, at);
    e = mergeReadingEdits(e, { furniture: { add: ['bench'], remove: ['sofa'] } }, at);
    e = mergeReadingEdits(e, { furniture: { add: ['sofa'], remove: [] } }, at);
    expect(e.walls).toEqual([
      { side: 'left', finish: 'wallpaper' },
      { side: 'back', finish: 'paint' },
    ]);
    expect(e.furniture).toEqual({ add: ['bench', 'sofa'], remove: [] });
    expect(RoomReadingV3Edits.safeParse(e).success).toBe(true);
  });

  it('applies edits without changing the model reading', () => {
    const before = JSON.stringify(BASE);
    const seen = applyReadingEdits(BASE, {
      room_type: 'dining',
      floor: { material: 'marble' },
      furniture: { add: ['bench'], remove: ['sofa'] },
    });
    expect(seen.room_type_guess).toBe('dining');
    expect(seen.floor.material).toBe('marble');
    expect(seen.furniture.map((f) => f.category)).toEqual(['coffee-table', 'tv-unit', 'bench']);
    expect(JSON.stringify(BASE)).toBe(before);
  });

  it('RoomFindingEdits takes v3 additively', () => {
    expect(RoomFindingEdits.safeParse({ v3: { room_type: 'living' } }).success).toBe(true);
    expect(RoomFindingEdits.safeParse({ walls_visible: 'two' }).success).toBe(true);
  });
});

describe('summariseRoomReading', () => {
  const cases: [string, V3, Parameters<typeof summariseRoomReading>[1]?][] = [
    ['reference reading', BASE],
    [
      'no windows, one door',
      {
        ...BASE,
        windows: [],
        lighting: { ...BASE.lighting, natural_light_direction: 'none_visible' },
      },
    ],
    [
      'one window, no daylight',
      {
        ...BASE,
        windows: [BASE.windows[0]!],
        lighting: { ...BASE.lighting, natural_light_direction: 'none_visible' },
      },
    ],
    [
      'hard to read',
      allLow({ ...BASE, room_type_guess: null, floor: { ...BASE.floor, material: null } }),
    ],
    [
      'windows on two walls',
      { ...BASE, windows: [BASE.windows[0]!, { ...BASE.windows[1]!, wall: 'back' }] },
    ],
    [
      'edited by the person',
      BASE,
      { room_type: 'study', camera: { height: 'high' }, floor: { material: 'kota-stone' } },
    ],
  ];

  it.each(cases)('%s', (_name, v3, edits) => {
    const lines = summariseRoomReading(v3, edits);
    expect(lines.length).toBeLessThanOrEqual(4);
    for (const l of lines) expect(l).not.toMatch(/\d|%|—/);
    expect(lines).toMatchSnapshot();
  });

  it('reads like the prompt example for the reference reading', () => {
    expect(summariseRoomReading(BASE)).toEqual([
      'A living room seen at eye level from a corner.',
      'Two windows on the left bring in daylight.',
      'The floor looks like polished vitrified tile.',
      'Partly visible: the ceiling and the camera view.',
    ]);
  });

  it('the summary follows an edit', () => {
    expect(summariseRoomReading(BASE, { room_type: 'study' })[0]).toBe(
      'A study seen at eye level from a corner.',
    );
  });
});

describe('words and chips never carry a number', () => {
  it('slugs with digits lose the digits; counts are words', () => {
    expect(readingWord('3-seater-sofa')).toBe('seater sofa');
    expect(readingWord('tv-unit')).toBe('TV unit');
    expect(countWord(2)).toBe('two');
    expect(countWord(12)).toBe('several');
  });

  it('chips: order, confidence levels, edits and no digits', () => {
    const chips = readingChips(BASE, { floor: { material: 'marble' } });
    expect(chips.map((c) => c.kind)).toEqual([
      'room_type',
      'space',
      'wall',
      'wall',
      'wall',
      'windows',
      'doors',
      'floor',
      'ceiling',
      'furniture',
      'furniture',
      'furniture',
      'light',
      'camera',
    ]);
    expect(chips.find((c) => c.id === 'windows_left')!.label).toBe('Two windows on the left');
    expect(chips.find((c) => c.id === 'floor')).toMatchObject({
      label: 'Floor: marble',
      edited: true,
    });
    for (const c of chips) expect(c.label).not.toMatch(/\d|%/);
  });

  it('only the top six furniture items by score become chips', () => {
    const furniture = Array.from({ length: 9 }, (_, i) => ({
      ...BASE.furniture[0]!,
      category: `item-${String.fromCharCode(97 + i)}`,
      confidence: conf('high', 0.7 + i / 100),
    }));
    const chips = readingChips({ ...BASE, furniture }).filter((c) => c.kind === 'furniture');
    expect(chips).toHaveLength(6);
    expect(chips[0]!.label).toBe('Item i');
  });
});

describe('WorkspaceReading and its state', () => {
  const reading = (over: Partial<WorkspaceReading> = {}): WorkspaceReading => ({
    run_id: '00000000-0000-4000-8000-000000000001',
    status: 'done',
    version: 3,
    prompt_version: 'p3',
    v3: BASE,
    findings: deriveRoomFindings(BASE),
    edits: {},
    summary: summariseRoomReading(BASE),
    provenance: null,
    refusal: null,
    error_code: null,
    use_returned: false,
    can_retry: false,
    ...over,
  });

  it('parses and maps each state', () => {
    expect(WorkspaceReading.safeParse(reading()).success).toBe(true);
    expect(workspaceReadingState(null)).toBe('not_started');
    expect(workspaceReadingState(reading({ status: 'running' }))).toBe('reading');
    expect(workspaceReadingState(reading())).toBe('done');
    expect(workspaceReadingState(reading({ v3: allLow(BASE) }))).toBe('partly_read');
    expect(workspaceReadingState(reading({ status: 'failed' }))).toBe('failed');
    expect(workspaceReadingState(reading({ status: 'unclear_photo' }))).toBe('failed');
    expect(workspaceReadingState(reading({ refusal: 'person' }))).toBe('refused');
    expect(readingPartlyRead(BASE)).toBe(false);
  });
});
