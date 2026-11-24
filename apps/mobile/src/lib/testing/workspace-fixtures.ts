import type {
  RedesignVersion,
  WorkspaceConcept,
  WorkspaceProject,
  WorkspaceRun,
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
  limits: { max_concepts: 4, prompt_max_chars: 1000, max_references: 3 },
  seed_supported: false,
  reading: null,
  prompt_assist: false,
  ...over,
});
