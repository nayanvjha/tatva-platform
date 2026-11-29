import { randomUUID } from 'node:crypto';
import { PROJECT_ASSET_KINDS } from '@tatva/contracts';
import { getTableColumns, getTableName } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from './migrator';
import * as schema from './schema';
import { createTempDatabase } from './testing/temp-database';

/**
 * G-10 (migration 0073, seed 072): the spine tables mirror `schema.ts`; `home_projects` gains the
 * cover and last activity; a project asset has exactly the typed column its kind names (a case per
 * kind); members follow the plan member rules; the seed stores the switch off.
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let owner: string;
let project: string;
let fileId: string;
let boardId: string;
let planId: string;

beforeAll(async () => {
  temp = await createTempDatabase();
  await seed(temp.sql);
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role) VALUES ('+919800000731', 'Mira', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_projects (owner_user_id, name) VALUES (${owner}, 'Flat') RETURNING id`;
  project = p!.id;
  fileId = randomUUID();
  await temp.sql`INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes)
                 VALUES (${fileId}, ${owner}, 'ai_input', ${`incoming/${fileId}`}, 'image/jpeg', 1)`;
  const [b] = await temp.sql<{ id: string }[]>`
    INSERT INTO boards (owner_user_id, name) VALUES (${owner}, 'B') RETURNING id`;
  boardId = b!.id;
  const [pl] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_plans (owner_user_id, project_id, title, current_version)
    VALUES (${owner}, ${project}, 'P', 0) RETURNING id`;
  planId = pl!.id;
});
afterAll(async () => {
  await temp?.drop?.();
});

const columns = async (name: string) =>
  (
    await temp.sql<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${name}`
  )
    .map((r) => r.column_name)
    .sort();

describe('schema parity (0073)', () => {
  it('mirrors every column of home_projects, project_members and project_assets', async () => {
    const tables = [schema.homeProjects, schema.projectMembers, schema.projectAssets] as const;
    for (const table of tables) {
      const mirrored: string[] = Object.values(getTableColumns(table)).map(
        (c: { name: string }) => c.name,
      );
      expect(mirrored.sort()).toEqual(await columns(getTableName(table)));
    }
    expect(schema.M40_PROJECT_SPINE_TABLES).toEqual(['project_members', 'project_assets']);
  });

  it('the CHECK allows exactly the eleven kinds the contracts name (W0.03 adds design_version)', async () => {
    const [c] = await temp.sql<{ def: string }[]>`
      SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'project_assets_kind_ck'`;
    for (const k of PROJECT_ASSET_KINDS) expect(c!.def).toContain(`'${k}'`);
    expect(PROJECT_ASSET_KINDS).toHaveLength(11);
    expect(PROJECT_ASSET_KINDS).toContain('design_version');
  });
});

describe('exactly one typed column per kind', () => {
  const insert = (kind: string, cols: Record<string, string>) => {
    const names = Object.keys(cols);
    return temp.sql.unsafe(
      `INSERT INTO project_assets (project_id, kind, source_kind, added_by${names.map((n) => `, ${n}`).join('')})
       VALUES ($1, $2, 'upload', $3${names.map((_, i) => `, $${i + 4}`).join('')}) RETURNING id`,
      [project, kind, owner, ...Object.values(cols)],
    );
  };
  const own = (
    kind: 'file' | 'board' | 'plan_version' | 'canvas_document' | 'video_job',
  ): Record<string, string> =>
    ({
      file: { file_id: fileId },
      board: { board_id: boardId },
      plan_version: { plan_id: planId },
      canvas_document: { canvas_document_id: canvasId },
      video_job: { video_job_id: randomUUID() },
    })[kind];
  const remove = (id: string) => temp.sql`DELETE FROM project_assets WHERE id = ${id}`;
  // G-13 (0077) links the column to `canvas_documents`, so the asset needs a real document.
  let canvasId = '';
  beforeAll(async () => {
    const [d] = await temp.sql<{ id: string }[]>`
      INSERT INTO canvas_documents (project_id, owner_user_id, title) VALUES (${project}, ${owner}, 'Board') RETURNING id`;
    canvasId = d!.id;
  });

  it.each(['file', 'board', 'plan_version', 'canvas_document', 'video_job'] as const)(
    '%s: its own column is accepted; none, or a second column, is refused',
    async (kind) => {
      const [row] = await insert(kind, own(kind));
      await remove(row!.id as string);
      await expect(insert(kind, {})).rejects.toThrow(/project_assets_typed_ck/);
      const other: Record<string, string> =
        kind === 'board' ? { file_id: fileId } : { board_id: boardId };
      await expect(insert(kind, { ...own(kind), ...other })).rejects.toThrow(
        /project_assets_typed_ck/,
      );
    },
  );

  it.each(['studio_design', 'library_asset', 'redesign_version', 'ai_output', 'product'] as const)(
    "%s refuses another kind's column",
    async (kind) => {
      await expect(insert(kind, { board_id: boardId })).rejects.toThrow(/project_assets_typed_ck/);
    },
  );

  it('refuses an unknown kind and a second live link to the same thing', async () => {
    await expect(insert('photo', { file_id: fileId })).rejects.toThrow(/project_assets_kind_ck/);
    const [row] = await insert('board', { board_id: boardId });
    await expect(insert('board', { board_id: boardId })).rejects.toThrow(/project_assets_board_uq/);
    await remove(row!.id as string);
  });

  it('a file used by an asset cannot be hard-deleted (RESTRICT)', async () => {
    const [row] = await insert('file', { file_id: fileId });
    await expect(temp.sql`DELETE FROM files WHERE id = ${fileId}`).rejects.toThrow(
      /project_assets_file_id_fkey/,
    );
    await remove(row!.id as string);
  });
});

describe('members', () => {
  it('copies the plan member rules: roles, statuses with left, phone hash and last four', async () => {
    const add = (
      role: string,
      status = 'invited',
      hash: string | null = 'a'.repeat(64),
      last4: string | null = '1234',
    ) =>
      temp.sql`INSERT INTO project_members (project_id, invited_phone_hash, invited_phone_last4, role, status, invited_by)
               VALUES (${project}, ${hash}, ${last4}, ${role}, ${status}, ${owner})`;
    await expect(add('owner')).rejects.toThrow(/project_members_role_ck/);
    await expect(add('viewer', 'gone')).rejects.toThrow(/project_members_status_ck/);
    await expect(add('viewer', 'invited', 'nothex')).rejects.toThrow(/project_members_hash_ck/);
    await expect(add('viewer', 'invited', 'b'.repeat(64), '12')).rejects.toThrow(
      /project_members_last4_ck/,
    );
    await expect(add('viewer', 'invited', null, null)).rejects.toThrow(/project_members_who_ck/);
    await add('viewer', 'left', 'c'.repeat(64));
    await add('editor');
    await expect(add('viewer')).rejects.toThrow(/project_members_phone_uq/);
  });
});

describe('seed 072 and the new home_projects columns', () => {
  it('stores the switch off and the member limit', async () => {
    const rows = await temp.sql<{ key: string; value: unknown }[]>`
      SELECT key, value FROM settings WHERE key IN ('features.project_spine', 'projects.max_members') ORDER BY key`;
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { key: 'features.project_spine', value: { enabled: false } },
      { key: 'projects.max_members', value: 8 },
    ]);
  });

  it('gives last_activity_at (not null) and an empty cover_file_id', async () => {
    const [r] = await temp.sql<{ last_activity_at: string | null; cover_file_id: string | null }[]>`
      SELECT last_activity_at, cover_file_id FROM home_projects WHERE id = ${project}`;
    expect(Number.isNaN(new Date(r!.last_activity_at ?? '').getTime())).toBe(false);
    expect(r!.cover_file_id).toBeNull();
  });
});
