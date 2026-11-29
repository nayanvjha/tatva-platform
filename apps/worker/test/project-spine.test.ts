import { randomUUID } from 'node:crypto';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runProjectSpineBackfill } from '../src/content/project-spine-backfill';

/**
 * G-10: J-55 links existing plans, room designs and boards into projects (nothing moved), only while
 * `features.project_spine` is on, and a second run links nothing; J-15's guard keeps a file a project
 * asset still uses.
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let owner: string;

beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800000551', 'Asha Rao', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
});
afterAll(async () => {
  await temp?.drop();
});

const spine = (on: boolean) =>
  temp.sql`UPDATE settings SET value = ${JSON.stringify({ enabled: on })}::jsonb WHERE key = 'features.project_spine'`;

async function file(): Promise<string> {
  const id = randomUUID();
  await temp.sql`
    INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, upload_completed_at)
    VALUES (${id}, ${owner}, 'ai_input', ${`incoming/${id}`}, 'image/jpeg', 10, now())`;
  return id;
}

describe('J-55 backfill', () => {
  let planId: string;
  let homeProject: string;
  let versionId: string;
  let boardId: string;

  beforeAll(async () => {
    const [hp] = await temp.sql<{ id: string }[]>`
      INSERT INTO home_projects (owner_user_id, name) VALUES (${owner}, 'Our flat') RETURNING id`;
    homeProject = hp!.id;
    const [p] = await temp.sql<{ id: string }[]>`
      INSERT INTO home_plans (owner_user_id, project_id, title, current_version)
      VALUES (${owner}, ${homeProject}, 'Ground floor', 1) RETURNING id`;
    planId = p!.id;
    const [dp] = await temp.sql<{ id: string }[]>`
      INSERT INTO design_projects (owner_user_id, title, room_type) VALUES (${owner}, 'My kitchen', 'kitchen')
      RETURNING id`;
    const f = await file();
    const [rv] = await temp.sql<{ id: string }[]>`
      INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
      VALUES (${dp!.id}, ${owner}, 1, 'original', ${f}, ${f}, false) RETURNING id`;
    versionId = rv!.id;
    await temp.sql`UPDATE design_projects SET current_redesign_version_id = ${versionId} WHERE id = ${dp!.id}`;
    const [b] = await temp.sql<{ id: string }[]>`
      INSERT INTO boards (owner_user_id, name) VALUES (${owner}, 'Kitchen ideas') RETURNING id`;
    boardId = b!.id;
  });

  it('does nothing while the switch is off', async () => {
    await spine(false);
    expect(await runProjectSpineBackfill(temp.sql)).toMatchObject({ skipped_off: true, plans: 0 });
    const [n] = await temp.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM project_assets`;
    expect(n!.n).toBe(0);
  });

  it('links the plan into its project and the design and board into "My designs"; nothing moved', async () => {
    await spine(true);
    const before =
      await temp.sql`SELECT project_id, updated_at FROM home_plans WHERE id = ${planId}`;
    const r = await runProjectSpineBackfill(temp.sql);
    expect(r).toEqual({ skipped_off: false, plans: 1, designs: 1, boards: 1, projects_created: 1 });
    const assets = await temp.sql<
      { kind: string; project_id: string; name: string; provenance: { linked_by: string } }[]
    >`
      SELECT a.kind, a.project_id, hp.name, a.provenance FROM project_assets a
        JOIN home_projects hp ON hp.id = a.project_id ORDER BY a.kind`;
    expect(assets.map((a) => [a.kind, a.name])).toEqual([
      ['board', 'My designs'],
      ['plan_version', 'Our flat'],
      ['redesign_version', 'My designs'],
    ]);
    expect(assets.every((a) => a.provenance.linked_by === 'backfill')).toBe(true);
    // Link, never move: the plan row is unchanged.
    expect(
      await temp.sql`SELECT project_id, updated_at FROM home_plans WHERE id = ${planId}`,
    ).toEqual(before);
  });

  it('is idempotent: a second run links nothing and makes no second "My designs"', async () => {
    expect(await runProjectSpineBackfill(temp.sql)).toEqual({
      skipped_off: false,
      plans: 0,
      designs: 0,
      boards: 0,
      projects_created: 0,
    });
    const [n] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM home_projects WHERE owner_user_id = ${owner} AND name = 'My designs'`;
    expect(n!.n).toBe(1);
  });

  it('a board the member moved to another project by hand is not linked again', async () => {
    await temp.sql`UPDATE project_assets SET project_id = ${homeProject} WHERE board_id = ${boardId}`;
    expect((await runProjectSpineBackfill(temp.sql)).boards).toBe(0);
  });
});

describe('J-15 guard (ai_file_is_owned_by_project)', () => {
  it('keeps a file a live project asset uses and releases it when the asset is removed', async () => {
    const [hp] = await temp.sql<{ id: string }[]>`
      INSERT INTO home_projects (owner_user_id, name) VALUES (${owner}, 'Uploads') RETURNING id`;
    const f = await file();
    const owned = async () =>
      (await temp.sql<{ v: boolean }[]>`SELECT ai_file_is_owned_by_project(${f}) AS v`)[0]!.v;
    expect(await owned()).toBe(false);
    await temp.sql`INSERT INTO project_assets (project_id, kind, file_id, source_kind, added_by)
                   VALUES (${hp!.id}, 'file', ${f}, 'upload', ${owner})`;
    expect(await owned()).toBe(true);
    await temp.sql`UPDATE project_assets SET deleted_at = now() WHERE file_id = ${f}`;
    expect(await owned()).toBe(false);
  });
});
