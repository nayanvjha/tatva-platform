import type { Sql } from 'postgres';
import { pgArray } from '../ai/sql-values';

/**
 * ARD 03C: the workspace queries. Every read is scoped to the owner and to `kind = 'workspace'`
 * and `deleted_at IS NULL`, so a miss (another member's id, a deleted or non-workspace project) is
 * the same NOT_FOUND (IDOR rule).
 */

export interface ProjectRow {
  id: string;
  title: string;
  room_type: string;
  workspace_settings: unknown;
  source_photo_set_id: string | null;
  source_file_id: string | null;
  current_version_id: string | null;
  thumbnail_file_id: string | null;
  updated_at: Date | string;
  last_opened_at: Date | string | null;
  /** Full-precision text, so a list cursor never repeats the row it ended on. */
  activity_at: string;
  active_run: boolean;
}

const PROJECT_COLUMNS = (sql: Sql) => sql`
  p.id, p.title, p.room_type::text AS room_type, p.workspace_settings, p.source_photo_set_id,
  p.source_file_id, p.current_redesign_version_id AS current_version_id,
  coalesce(
    (SELECT v.file_id FROM redesign_versions v JOIN files f ON f.id = v.file_id AND f.deleted_at IS NULL
      WHERE v.id = p.current_redesign_version_id),
    p.source_file_id
  ) AS thumbnail_file_id,
  p.updated_at, p.last_opened_at, greatest(p.last_opened_at, p.updated_at)::text AS activity_at,
  EXISTS (
    SELECT 1 FROM room_redesigns r JOIN ai_runs a ON a.id = r.run_id
     WHERE r.project_id = p.id AND a.status IN ('queued', 'running', 'partial')
  ) AS active_run`;

/** Newest activity first (last opened or last changed), then id; at most `limit`. */
export async function listProjects(
  sql: Sql,
  userId: string,
  limit: number,
  before: { at: string; id: string } | null,
): Promise<ProjectRow[]> {
  return sql<ProjectRow[]>`
    SELECT ${PROJECT_COLUMNS(sql)}
      FROM design_projects p
     WHERE p.owner_user_id = ${userId} AND p.kind = 'workspace' AND p.deleted_at IS NULL
       AND (${before?.at ?? null}::timestamptz IS NULL
            OR (greatest(p.last_opened_at, p.updated_at), p.id)
               < (${before?.at ?? null}::timestamptz, ${before?.id ?? null}::uuid))
     ORDER BY greatest(p.last_opened_at, p.updated_at) DESC, p.id DESC
     LIMIT ${limit}`;
}

export async function ownProject(
  sql: Sql,
  userId: string,
  projectId: string,
): Promise<ProjectRow | undefined> {
  const [row] = await sql<ProjectRow[]>`
    SELECT ${PROJECT_COLUMNS(sql)}
      FROM design_projects p
     WHERE p.id = ${projectId} AND p.owner_user_id = ${userId} AND p.kind = 'workspace'
       AND p.deleted_at IS NULL`;
  return row;
}

export interface RunRow {
  id: string;
  status: string;
  progress: Record<string, unknown> | null;
  output: Record<string, unknown> | null;
  error_code: string | null;
  spec_id: string | null;
  seed: string | number | null;
  created_at: Date | string;
  /** ARD 06: the run's params (brief source, description dropped) and its spec. */
  params: Record<string, unknown> | string | null;
  spec: Record<string, unknown> | string | null;
}

/** The project's `room_redesign` runs of the last 30 days plus every active one, newest first. */
export async function projectRuns(sql: Sql, projectId: string): Promise<RunRow[]> {
  return sql<RunRow[]>`
    SELECT a.id, a.status::text AS status, a.progress, a.output, a.error_code, a.spec_id, a.seed,
           a.created_at, a.params, s.spec
      FROM room_redesigns r
      JOIN ai_runs a ON a.id = r.run_id AND a.deleted_at IS NULL
      LEFT JOIN workspace_specs s ON s.id = a.spec_id
     WHERE r.project_id = ${projectId}
       AND (a.created_at > now() - interval '30 days' OR a.status IN ('queued', 'running', 'partial'))
     ORDER BY a.created_at DESC
     LIMIT 50`;
}

export interface OutputRow {
  id: string;
  run_id: string;
  file_id: string | null;
  concept_label: string | null;
  kept: boolean;
  seed_used: string | number | null;
  /** ARD 06. */
  variant_index: number;
  checks: Record<string, unknown> | string | null;
  version_id: string | null;
}

export async function runOutputs(sql: Sql, runIds: string[]): Promise<OutputRow[]> {
  if (runIds.length === 0) return [];
  return sql<OutputRow[]>`
    SELECT o.id, o.run_id, o.file_id, o.concept_label, o.kept, o.seed_used, o.variant_index, o.checks,
           (SELECT v.id FROM redesign_versions v
             WHERE v.run_id = o.run_id AND v.file_id = o.file_id LIMIT 1) AS version_id
      FROM ai_run_outputs o
     WHERE o.run_id = ANY (${pgArray(runIds)}::uuid[])
     ORDER BY o.run_id, o.variant_index`;
}

/** One concept of a run of this project, for keep. */
export async function projectOutput(
  sql: Sql,
  userId: string,
  projectId: string,
  outputId: string,
): Promise<{ run_id: string; file_id: string | null } | undefined> {
  const [row] = await sql<{ run_id: string; file_id: string | null }[]>`
    SELECT o.run_id, o.file_id
      FROM ai_run_outputs o
      JOIN room_redesigns r ON r.run_id = o.run_id
      JOIN ai_runs a ON a.id = o.run_id AND a.deleted_at IS NULL
     WHERE o.id = ${outputId} AND r.project_id = ${projectId} AND r.user_id = ${userId}`;
  return row;
}

export interface ReferenceRow {
  id: string;
  file_id: string;
  role: string;
  analysis_status: string;
  analysis: unknown;
  created_at: Date | string;
}

export async function projectReferences(sql: Sql, projectId: string): Promise<ReferenceRow[]> {
  return sql<ReferenceRow[]>`
    SELECT id, file_id, role, analysis_status, analysis, created_at
      FROM workspace_references
     WHERE project_id = ${projectId} AND deleted_at IS NULL
     ORDER BY created_at`;
}

export interface TurnRow {
  id: string;
  role: string;
  text: string;
  intent: unknown;
  planned_changes: unknown;
  status: string;
  run_id: string | null;
  created_at: Date | string;
}

/** The latest 100 turns, oldest first. */
export async function projectTurns(sql: Sql, projectId: string): Promise<TurnRow[]> {
  return sql<TurnRow[]>`
    SELECT * FROM (
      SELECT id, role, text, intent, planned_changes, status, run_id, created_at
        FROM workspace_turns WHERE project_id = ${projectId}
       ORDER BY created_at DESC LIMIT 100
    ) t ORDER BY created_at`;
}

/** The room type a saved room's reading found (`RoomAnalysis.room_type`), if it is done. */
export async function readingRoomType(sql: Sql, setId: string): Promise<string | null> {
  const [row] = await sql<{ room_type: string | null }[]>`
    SELECT a.output->>'room_type' AS room_type
      FROM room_photo_sets s JOIN ai_runs a ON a.id = s.reading_run_id AND a.status = 'done'
     WHERE s.id = ${setId}`;
  return row?.room_type ?? null;
}

/** The member's live saved room that already holds this photo (a file is in one room at most). */
export async function setHoldingFile(
  sql: Sql,
  userId: string,
  fileId: string,
): Promise<string | null> {
  const [row] = await sql<{ id: string }[]>`
    SELECT s.id FROM room_photo_set_files sf
      JOIN room_photo_sets s ON s.id = sf.set_id AND s.deleted_at IS NULL
     WHERE sf.file_id = ${fileId} AND s.user_id = ${userId}
     LIMIT 1`;
  return row?.id ?? null;
}

/** The main photo of a saved room (the view the model edits). */
export async function mainPhoto(sql: Sql, setId: string): Promise<string | null> {
  const [row] = await sql<{ file_id: string }[]>`
    SELECT sf.file_id FROM room_photo_set_files sf
      JOIN files f ON f.id = sf.file_id AND f.deleted_at IS NULL
     WHERE sf.set_id = ${setId}
     ORDER BY sf.is_main DESC, sf.position LIMIT 1`;
  return row?.file_id ?? null;
}

export interface RedesignSourceRow {
  project_id: string;
  set_id: string | null;
  source_file_id: string;
  request: unknown;
  kind: string;
  title: string;
}

/** The member's redesign (Wall Studio or the redesign screens) and its project, for hand-off. */
export async function redesignSource(
  sql: Sql,
  userId: string,
  runId: string,
): Promise<RedesignSourceRow | undefined> {
  const [row] = await sql<RedesignSourceRow[]>`
    SELECT r.project_id, r.set_id, r.source_file_id, r.request, p.kind, p.title
      FROM room_redesigns r
      JOIN design_projects p ON p.id = r.project_id AND p.deleted_at IS NULL
      JOIN ai_runs a ON a.id = r.run_id AND a.deleted_at IS NULL
     WHERE r.run_id = ${runId} AND r.user_id = ${userId} AND p.owner_user_id = ${userId}`;
  return row;
}

/** The first redesign of the project that started from a saved room (a revision has no set). */
export async function firstSetRedesign(
  sql: Sql,
  projectId: string,
): Promise<{ set_id: string; source_file_id: string } | undefined> {
  const [row] = await sql<{ set_id: string; source_file_id: string }[]>`
    SELECT set_id, source_file_id FROM room_redesigns
     WHERE project_id = ${projectId} AND set_id IS NOT NULL
     ORDER BY created_at LIMIT 1`;
  return row;
}
