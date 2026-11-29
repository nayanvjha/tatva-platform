import {
  AUTO_STYLE_CARD,
  STYLE_SLUGS,
  deriveRoomFindings,
  summariseRoomReading,
  styleSpec,
  swatchLabel,
  type StyleSlug,
  type RedesignVersion,
  type WorkspaceConcept,
  type WorkspaceEdit,
  type WorkspaceSegment,
  type WorkspaceProject,
  type WorkspaceRun,
  type WorkspaceStyleItem,
  type WorkspaceTurn,
  type RoomReadingV3,
  type WorkspaceReading,
} from '@tatva/contracts';

/**
 * ARD 04B test fixtures for the AI Redesign workspace: project, run and version payloads in the
 * contracts shapes. Every value is a TEST FIXTURE, not AI output.
 */
export const wsId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const WS_PROJECT = wsId(1);

export const wsRun = (over: Partial<WorkspaceRun> = {}): WorkspaceRun => ({
  run_id: wsId(20),
  status: 'running',
  stage: 'generating',
  concept: 1,
  of: 3,
  error_code: null,
  use_returned: false,
  concepts: [],
  spec_id: null,
  seed: null,
  seed_applied: null,
  brief_source: null,
  description_dropped: false,
  references_as_words: 0,
  created_at: '2026-11-23T10:00:00.000Z',
  ...over,
});

export const wsConcept = (
  n: number,
  kept = false,
  over: Partial<WorkspaceConcept> = {},
): WorkspaceConcept => ({
  output_id: wsId(40 + n),
  file_id: wsId(60 + n),
  concept_label: null,
  kept,
  version_id: null,
  why: [],
  style_slug: null,
  palette: [],
  preservation: null,
  checks: null,
  ...over,
});

export const wsVersion = (n: number, over: Partial<RedesignVersion> = {}): RedesignVersion => ({
  id: wsId(80 + n),
  project_id: WS_PROJECT,
  number: n,
  kind: 'ai_redesign',
  file_id: wsId(90 + n),
  original_file_id: wsId(3),
  made_with_ai: true,
  run_id: wsId(20),
  source_version_id: null,
  note: null,
  is_current: false,
  created_at: '2026-11-23T10:05:00.000Z',
  ...over,
});

export const wsProject = (over: Partial<WorkspaceProject> = {}): WorkspaceProject => ({
  id: WS_PROJECT,
  title: 'Living room redesign',
  room_type: 'living',
  thumbnail_file_id: null,
  current_version_id: null,
  updated_at: '2026-11-23T10:00:00.000Z',
  last_opened_at: '2026-11-23T10:00:00.000Z',
  active_run: false,
  settings: {},
  source_photo_set_id: wsId(2),
  source_file_id: wsId(3),
  versions: [],
  runs: [],
  references: [],
  turns: [],
  uses: { remaining: 5, limit: 5, reset_at: '2026-11-26T00:00:00.000Z', period_days: 7 },
  limits: { max_concepts: 4, prompt_max_chars: 1000, max_references: 3, edit_feather_px: 6 },
  seed_supported: false,
  reading: null,
  prompt_assist: false,
  vastu: null,
  references_state: 'off',
  edits_state: 'off',
  edits: [],
  edit_uses: {},
  segments: { state: 'off', run_id: null, version_id: null, items: [] },
  ...over,
});

/**
 * ARD 07: one style card in the `GET /workspace/styles` shape, built from the contracts style spec
 * (as the server does); the id is a TEST FIXTURE.
 */
export const wsStyle = (
  n: number,
  over: Partial<WorkspaceStyleItem> = {},
  slug: StyleSlug = 'japandi',
): WorkspaceStyleItem => {
  const spec = styleSpec(slug)!;
  return {
    id: wsId(170 + n),
    slug: spec.slug,
    display_name: spec.display_name,
    summary: spec.summary,
    swatch: spec.swatch,
    swatch_label: swatchLabel(spec.swatch),
    materials: spec.materials.slice(0, 3),
    best_room_types: spec.best_room_types,
    ...over,
  };
};

/** ARD 07: every style card, in the library order (15). */
export const wsStyles = (): WorkspaceStyleItem[] =>
  STYLE_SLUGS.map((slug, i) => wsStyle(i + 1, {}, slug));

export const WS_AUTO_STYLE = { ...AUTO_STYLE_CARD };

/** ARD 09: one region edit in the payload shape (TEST FIXTURE). */
export const wsEdit = (over: Partial<WorkspaceEdit> = {}): WorkspaceEdit => ({
  id: wsId(200),
  base_version_id: wsId(81),
  kind: 'colour',
  scope: 'local',
  instruction: 'make the sofa deep olive',
  status: 'running',
  stage: 'calling_provider',
  run_id: wsId(201),
  result_version_id: null,
  failure_code: null,
  use_returned: false,
  current_moved: false,
  created_at: '2026-11-24T10:00:00.000Z',
  ...over,
});

/**
 * ARD 09: one tap-to-select object whose hit grid is "on" inside the given cell box of a 4 x 3 grid
 * (TEST FIXTURE).
 */
export const wsSegment = (
  label: string,
  cells: { c0: number; r0: number; c1: number; r1: number },
  n = 1,
): WorkspaceSegment => {
  const cols = 4;
  const rows = 3;
  const runs: number[] = [];
  let on = false;
  let count = 0;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const v = c >= cells.c0 && c <= cells.c1 && r >= cells.r0 && r <= cells.r1;
      if (v === on) count += 1;
      else {
        runs.push(count);
        on = v;
        count = 1;
      }
    }
  runs.push(count);
  return {
    label,
    file_id: wsId(220 + n),
    score: 0.9,
    bounds: {
      x0: cells.c0 / cols,
      y0: cells.r0 / rows,
      x1: (cells.c1 + 1) / cols,
      y1: (cells.r1 + 1) / rows,
    },
    hit_grid: { cols, rows, runs },
  };
};

/** ARD 10: one chat turn in the payload shape (TEST FIXTURE, not AI output). */
export const wsTurn = (n: number, over: Partial<WorkspaceTurn> = {}): WorkspaceTurn => ({
  id: wsId(300 + n),
  role: 'assistant',
  text: 'I will change the floor to light oak.',
  intent: null,
  planned_changes: null,
  action: null,
  status: 'done',
  run_id: null,
  created_at: `2026-11-24T10:${String(n).padStart(2, '0')}:00.000Z`,
  ...over,
});

const conf = (level: 'high' | 'medium' | 'low', score: number) => ({ level, score });

/**
 * T2-4: a v3 room reading of a bedroom with a study corner (TEST FIXTURE, not AI output): two
 * windows on the left, a door, a ceiling fan and a loft, a bed, a wardrobe and a desk, a ceiling
 * light, a painted back wall in an ivory colour, a vitrified tile floor, and a guessed ceiling.
 */
export const WS_READING_V3: RoomReadingV3 = {
  room_type_guess: 'bedroom',
  space_impression: 'medium',
  walls: [
    {
      side: 'back',
      visible: 'full',
      finish: 'paint',
      colour: '#f4efe3', // token-lint-ignore: test fixture of a measured wall colour, not UI
      confidence: conf('high', 0.9),
    },
  ],
  windows: [
    {
      kind: 'window',
      wall: 'left',
      horizontal: 'left',
      box: null,
      covering: null,
      confidence: conf('high', 0.8),
    },
    {
      kind: 'window',
      wall: 'left',
      horizontal: 'centre',
      box: null,
      covering: null,
      confidence: conf('medium', 0.5),
    },
  ],
  doors: [
    {
      kind: 'door',
      wall: 'right',
      horizontal: 'right',
      box: null,
      covering: null,
      confidence: conf('high', 0.75),
    },
  ],
  ceiling: { type: 'flat', finish: null, fixtures: [], confidence: conf('low', 0.3) },
  floor: {
    material: 'vitrified-tile',
    finish: 'polished',
    pattern: null,
    confidence: conf('high', 0.8),
  },
  features: [
    { slug: 'ceiling_fan', wall: 'unclear', box: null, confidence: conf('high', 0.85) },
    { slug: 'loft', wall: 'right', box: null, confidence: conf('medium', 0.5) },
  ],
  furniture: [
    {
      category: 'bed',
      material: null,
      condition: 'good',
      box: null,
      confidence: conf('high', 0.9),
    },
    {
      category: 'wardrobe',
      material: null,
      condition: 'good',
      box: null,
      confidence: conf('high', 0.8),
    },
    {
      category: 'study-desk',
      material: null,
      condition: 'unclear',
      box: null,
      confidence: conf('medium', 0.5),
    },
  ],
  materials: [{ surface: 'countertop', material: 'granite', confidence: conf('medium', 0.45) }],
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
    lens: 'normal',
    position: 'doorway',
    horizon_y: 0.5,
    confidence: conf('high', 0.8),
  },
  occlusions: [{ what: 'bed', hides: 'wardrobe', box: null }],
  relationships: [],
  field_confidence: {
    room_type: conf('high', 0.85),
    walls: conf('high', 0.8),
    openings: conf('high', 0.8),
    ceiling: conf('low', 0.3),
    floor: conf('high', 0.8),
    furniture: conf('medium', 0.6),
    lighting: conf('high', 0.8),
    camera: conf('high', 0.8),
  },
  uncertainty_notes: ['MODEL NOTE THAT MUST NEVER SHOW'],
  extensions: { segmentation: null, depth: null },
};

/** T2-4: a finished `WorkspaceReading` around a v3 reading (TEST FIXTURE). */
export const wsReading = (over: Partial<WorkspaceReading> = {}): WorkspaceReading => {
  const v3 = over.v3 === undefined ? WS_READING_V3 : over.v3;
  return {
    run_id: wsId(70),
    status: 'done',
    version: 3,
    prompt_version: 'p3',
    v3,
    findings: v3 ? deriveRoomFindings(v3) : null,
    edits: {},
    summary: v3 ? summariseRoomReading(v3) : [],
    provenance: { source: 'photos', photo_count: 1, calibrated: false, measurements: 'none' },
    refusal: null,
    error_code: null,
    use_returned: false,
    can_retry: false,
    ...over,
  };
};
