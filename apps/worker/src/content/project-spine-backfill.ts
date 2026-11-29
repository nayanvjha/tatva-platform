import type { Sql } from 'postgres';

/**
 * J-55 project spine backfill (G-10 task 9, options note in docs/projects/G-10-RECORD.md section 1).
 * Links, never moves: it only inserts `project_assets` rows (and, where needed, one "My designs"
 * home project per owner); no existing row is changed or deleted. It runs only while
 * `features.project_spine` is on, hourly, in batches, and is idempotent: a thing already linked to
 * any of the owner's projects is skipped, and the unique indexes refuse a second link.
 *
 * Rules:
 * - every live plan becomes a `plan_version` asset (current version) in the project it already
 *   belongs to (`home_plans.project_id`);
 * - every live room design's current version becomes a `redesign_version` asset, and every live
 *   board a `board` asset, in the owner's "My designs" project (created when the owner has none,
 *   named "My designs"; found again by that name, so a renamed one is not reused).
 */
export const PROJECT_SPINE_BACKFILL_JOB = 'project-spine-backfill';
const MY_DESIGNS = 'My designs';
const BATCH = 500;

async function spineOn(sql: Sql): Promise<boolean> {
  const [r] = await sql<{ on: boolean | null }[]>`
    SELECT (value ->> 'enabled')::boolean AS on FROM settings WHERE key = 'features.project_spine'`;
  return r?.on === true;
}

/** The owner's "My designs" project, created on first need (never more than one live one by name). */
async function myDesigns(tx: Sql, ownerId: string): Promise<{ id: string; created: boolean }> {
  await tx`SELECT 1 FROM users WHERE id = ${ownerId} FOR UPDATE`;
  const [found] = await tx<{ id: string }[]>`
    SELECT id FROM home_projects
     WHERE owner_user_id = ${ownerId} AND name = ${MY_DESIGNS} AND deleted_at IS NULL
     ORDER BY created_at LIMIT 1`;
  if (found) return { id: found.id, created: false };
  const [made] = await tx<{ id: string }[]>`
    INSERT INTO home_projects (owner_user_id, name) VALUES (${ownerId}, ${MY_DESIGNS}) RETURNING id`;
  return { id: made!.id, created: true };
}

export interface BackfillResult {
  skipped_off: boolean;
  plans: number;
  designs: number;
  boards: number;
  projects_created: number;
}

export async function runProjectSpineBackfill(sql: Sql): Promise<BackfillResult> {
  const out: BackfillResult = {
    skipped_off: false,
    plans: 0,
    designs: 0,
    boards: 0,
    projects_created: 0,
  };
  if (!(await spineOn(sql))) return { ...out, skipped_off: true };

  // Plans: already in a project; link the plan there.
  out.plans = (
    await sql`
      INSERT INTO project_assets (project_id, kind, plan_id, title, source_kind, provenance, added_by)
      SELECT p.project_id, 'plan_version', p.id, left(p.title, 120), 'plan',
             '{"origin":"plan","linked_by":"backfill","measurement_state":"estimated"}'::jsonb, p.owner_user_id
        FROM home_plans p
        JOIN home_projects hp ON hp.id = p.project_id AND hp.deleted_at IS NULL
        JOIN users u ON u.id = p.owner_user_id AND u.deleted_at IS NULL
       WHERE p.deleted_at IS NULL AND p.current_version >= 1
         AND NOT EXISTS (SELECT 1 FROM project_assets a WHERE a.plan_id = p.id AND a.deleted_at IS NULL)
       LIMIT ${BATCH}
      ON CONFLICT DO NOTHING`
  ).count;

  // Room designs and boards: per owner, into "My designs".
  const owners = await sql<{ owner_user_id: string }[]>`
    SELECT DISTINCT owner_user_id FROM (
      SELECT dp.owner_user_id FROM design_projects dp
        JOIN users u ON u.id = dp.owner_user_id AND u.deleted_at IS NULL
       WHERE dp.deleted_at IS NULL AND dp.current_redesign_version_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM project_assets a
                          JOIN home_projects hp ON hp.id = a.project_id AND hp.owner_user_id = dp.owner_user_id
                         WHERE a.redesign_version_id = dp.current_redesign_version_id AND a.deleted_at IS NULL)
      UNION
      SELECT b.owner_user_id FROM boards b
        JOIN users u ON u.id = b.owner_user_id AND u.deleted_at IS NULL
       WHERE b.deleted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM project_assets a
                          JOIN home_projects hp ON hp.id = a.project_id AND hp.owner_user_id = b.owner_user_id
                         WHERE a.board_id = b.id AND a.deleted_at IS NULL)
    ) x
    LIMIT ${BATCH}`;
  for (const { owner_user_id: owner } of owners) {
    await sql.begin(async (tx) => {
      const t = tx as unknown as Sql;
      const project = await myDesigns(t, owner);
      if (project.created) out.projects_created += 1;
      out.designs += (
        await t`
          INSERT INTO project_assets (project_id, kind, redesign_version_id, title, source_kind, made_with_ai,
                                      provenance, added_by)
          SELECT ${project.id}, 'redesign_version', rv.id, left(dp.title, 120), 'studio', rv.made_with_ai,
                 jsonb_strip_nulls(jsonb_build_object('origin', 'studio', 'linked_by', 'backfill',
                                                      'ai_run_id', rv.run_id)), ${owner}
            FROM design_projects dp
            JOIN redesign_versions rv ON rv.id = dp.current_redesign_version_id
           WHERE dp.owner_user_id = ${owner} AND dp.deleted_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM project_assets a
                              JOIN home_projects hp ON hp.id = a.project_id AND hp.owner_user_id = ${owner}
                             WHERE a.redesign_version_id = rv.id AND a.deleted_at IS NULL)
          ON CONFLICT DO NOTHING`
      ).count;
      out.boards += (
        await t`
          INSERT INTO project_assets (project_id, kind, board_id, title, source_kind, made_with_ai, provenance, added_by)
          SELECT ${project.id}, 'board', b.id, b.name, 'board', b.made_with_ai,
                 '{"origin":"board","linked_by":"backfill"}'::jsonb, ${owner}
            FROM boards b
           WHERE b.owner_user_id = ${owner} AND b.deleted_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM project_assets a
                              JOIN home_projects hp ON hp.id = a.project_id AND hp.owner_user_id = ${owner}
                             WHERE a.board_id = b.id AND a.deleted_at IS NULL)
          ON CONFLICT DO NOTHING`
      ).count;
    });
  }
  return out;
}
