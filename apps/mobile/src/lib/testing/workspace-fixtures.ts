import {
  AUTO_STYLE_CARD,
  STYLE_SLUGS,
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
