import { getTableColumns } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from './migrator';
import * as schema from './schema';
import { createTempDatabase } from './testing/temp-database';

/**
 * W0.03 (migration 0091, seed 096): the job and the room design hang from a home project with SET
 * NULL keys (account erasure hard-deletes home projects, so RESTRICT would break it); `professional`
 * is a member role; a design version is an asset kind; a pinned link names its version; the job
 * backfill's candidate view is readable by the app, staff and worker roles.
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let owner: string;
let project: string;
let boardId: string;
let planId: string;
let designId: string;

beforeAll(async () => {
  temp = await createTempDatabase();
  await seed(temp.sql);
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role) VALUES ('+919800000931', 'Mira', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_projects (owner_user_id, name) VALUES (${owner}, 'Flat') RETURNING id`;
  project = p!.id;
  const [b] = await temp.sql<{ id: string }[]>`
    INSERT INTO boards (owner_user_id, name) VALUES (${owner}, 'B') RETURNING id`;
  boardId = b!.id;
  const [pl] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_plans (owner_user_id, project_id, title, current_version)
    VALUES (${owner}, ${project}, 'P', 0) RETURNING id`;
  planId = pl!.id;
  const [d] = await temp.sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, title, room_type, current_version)
    VALUES (${owner}, 'Living room', 'living', 1) RETURNING id`;
  designId = d!.id;
  await temp.sql`
    INSERT INTO design_versions (project_id, version, scene, validation, errors, warnings, readiness, created_by)
    VALUES (${designId}, 1, '{}'::jsonb, '{}'::jsonb, 0, 0, 'concept_only', ${owner})`;
});
afterAll(async () => {
  await temp?.drop?.();
});

const fk = async (table: string, column: string) => {
  const [r] = await temp.sql<{ rule: string; target: string }[]>`
    SELECT rc.delete_rule AS rule, ccu.table_name AS target
      FROM information_schema.key_column_usage k
      JOIN information_schema.referential_constraints rc ON rc.constraint_name = k.constraint_name
      JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = k.constraint_name
     WHERE k.table_name = ${table} AND k.column_name = ${column}`;
  return r ? { rule: r.rule, target: r.target } : null;
};

const asset = (cols: Record<string, unknown>) => {
  const names = Object.keys(cols);
  return temp.sql.unsafe(
    `INSERT INTO project_assets (project_id, source_kind, added_by${names.map((n) => `, ${n}`).join('')})
     VALUES ($1, 'studio', $2${names.map((_, i) => `, $${i + 3}`).join('')}) RETURNING id`,
    [project, owner, ...(Object.values(cols) as string[])],
  );
};
const drop = (id: string) =>
  temp.sql`UPDATE project_assets SET deleted_at = now() WHERE id = ${id}`;

describe('one home project (0091)', () => {
  it('links projects and design_projects to home_projects ON DELETE SET NULL (not RESTRICT)', async () => {
    expect(await fk('projects', 'home_project_id')).toEqual({
      rule: 'SET NULL',
      target: 'home_projects',
    });
    expect(await fk('design_projects', 'home_project_id')).toEqual({
      rule: 'SET NULL',
      target: 'home_projects',
    });
    const names = (t: Parameters<typeof getTableColumns>[0]) =>
      Object.values(getTableColumns(t)).map((c: { name: string }) => c.name);
    expect(names(schema.projects)).toContain('home_project_id');
    expect(names(schema.designProjects)).toContain('home_project_id');
    expect(names(schema.projectAssets)).toEqual(
      expect.arrayContaining(['design_project_id', 'design_version', 'pinned']),
    );
  });

  it('accepts the professional role and still refuses owner', async () => {
    const add = (role: string, hash: string) =>
      temp.sql`INSERT INTO project_members (project_id, invited_phone_hash, invited_phone_last4, role, invited_by)
               VALUES (${project}, ${hash}, '4321', ${role}, ${owner}) RETURNING id`;
    const [row] = await add('professional', 'b'.repeat(64));
    expect(row).toBeTruthy();
    await expect(add('owner', 'c'.repeat(64))).rejects.toThrow(/project_members_role_ck/);
  });

  it('a design_version row needs its design; another kind cannot carry the design columns', async () => {
    const [ok] = await asset({
      kind: 'design_version',
      design_project_id: designId,
      design_version: 1,
    });
    expect(ok).toBeTruthy();
    await drop(ok!.id as string);
    await expect(asset({ kind: 'design_version' })).rejects.toThrow(/project_assets_typed_ck/);
    await expect(
      asset({ kind: 'board', board_id: boardId, design_project_id: designId }),
    ).rejects.toThrow(/project_assets_typed_ck/);
    await expect(
      asset({ kind: 'design_version', design_project_id: designId, design_version: 9 }),
    ).rejects.toThrow(/project_assets_design_version_fk/);
  });

  it('a pinned plan or design link must name its version; other kinds cannot be pinned', async () => {
    await expect(asset({ kind: 'plan_version', plan_id: planId, pinned: true })).rejects.toThrow(
      /project_assets_pinned_ck/,
    );
    await expect(
      asset({ kind: 'design_version', design_project_id: designId, pinned: true }),
    ).rejects.toThrow(/project_assets_pinned_ck/);
    await expect(asset({ kind: 'board', board_id: boardId, pinned: true })).rejects.toThrow(
      /project_assets_pinned_ck/,
    );
    const [pinned] = await asset({
      kind: 'design_version',
      design_project_id: designId,
      design_version: 1,
      pinned: true,
    });
    expect(pinned).toBeTruthy();
  });

  it('seed 096 stores the job requirement off', async () => {
    const [r] = await temp.sql<{ value: unknown }[]>`
      SELECT value FROM settings WHERE key = 'projects.job_home_project'`;
    expect(r!.value).toEqual({ enabled: false });
  });

  it('grants the candidate view to the app, staff and worker roles', async () => {
    const rows = await temp.sql<{ grantee: string }[]>`
      SELECT grantee FROM information_schema.role_table_grants
       WHERE table_name = 'project_job_home_candidates' AND privilege_type = 'SELECT'`;
    expect(rows.map((r) => r.grantee)).toEqual(
      expect.arrayContaining(['tatva_admin', 'tatva_app', 'tatva_worker']),
    );
  });
});
