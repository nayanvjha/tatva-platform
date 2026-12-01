import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { status } from './migrator';
import { ensureLoginRoles } from './roles';
import { createTempDatabase } from './testing/temp-database';

/**
 * ARD prompt 03A (migrations 0066 and 0067): the AI Room Design Engine schema, the worker insert
 * grant (D-ARD-23), the per-capability active-run index (D-ARD-06), RESTRICT on saved-file FKs and
 * the reference predicate (D-ARD-04).
 */

type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let owner: string;
const workerLogin = `tatva_test_worker_${randomBytes(4).toString('hex')}`;
const workerPassword = 'w'.repeat(30);

async function file(purpose = 'ai_input'): Promise<string> {
  const id = randomUUID();
  await temp.sql`
    INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                       source_kind)
    VALUES (${id}, ${owner}, ${purpose}::file_purpose, ${`files/${id}/original.jpg`}, 'image/jpeg', 10, 'clean', true,
            ${purpose === 'ai_output' || purpose === 'ai_master' ? 'ai_output' : 'user_upload'})`;
  return id;
}

async function run(capability: string, runStatus = 'queued'): Promise<string> {
  const [r] = await temp.sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, status, prompt_version, input_hash, consent_version, data_left_india)
    VALUES (${owner}, ${capability}::ai_capability, ${runStatus}::ai_run_status, 'p1', ${'b'.repeat(64)},
            'ai-processing-0', false)
    RETURNING id`;
  return r!.id;
}

async function project(): Promise<string> {
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, title, room_type) VALUES (${owner}, 'Living room', 'living')
    RETURNING id`;
  return p!.id;
}

async function version(
  projectId: string,
  number: number,
  fileId: string,
  originalId: string,
): Promise<string> {
  const kind = fileId === originalId ? 'original' : 'ai_redesign';
  const [v] = await temp.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${projectId}, ${owner}, ${number}, ${kind}, ${fileId}, ${originalId}, ${kind !== 'original'})
    RETURNING id`;
  return v!.id;
}

async function owned(fileId: string): Promise<boolean> {
  const [r] = await temp.sql<{ v: boolean }[]>`SELECT ai_file_is_owned_by_project(${fileId}) AS v`;
  return r!.v;
}

beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800003001', 'Asha', 'active', 'homeowner') RETURNING id`;
  owner = u!.id;
});
afterAll(async () => {
  await temp?.sql.unsafe(`DROP ROLE IF EXISTS ${workerLogin}`);
  await temp?.drop();
});

describe('0066 and 0067 apply (ARD 03A)', () => {
  it('applies both migrations and adds the enum values', async () => {
    const applied = (await status(temp.sql)).filter((m) => ['0066', '0067'].includes(m.version));
    expect(applied.map((m) => [m.version, m.applied])).toEqual([
      ['0066', true],
      ['0067', true],
    ]);
    const caps = await temp.sql<{ v: string }[]>`
      SELECT unnest(enum_range(NULL::ai_capability))::text AS v`;
    expect(caps.map((c) => c.v)).toEqual(
      expect.arrayContaining([
        'reference_analysis',
        'design_spec',
        'room_edit',
        'room_segment',
        'design_turn',
        'room_check',
      ]),
    );
    const purposes = await temp.sql<{ v: string }[]>`
      SELECT unnest(enum_range(NULL::file_purpose))::text AS v`;
    expect(purposes.map((p) => p.v)).toEqual(
      expect.arrayContaining(['ai_master', 'ai_mask', 'ai_reference']),
    );
  });

  it('creates every engine column from the canonical names (amendments 2, 5, 10, 12, 17, 18)', async () => {
    const want: Record<string, string[]> = {
      design_projects: [
        'kind',
        'workspace_settings',
        'source_photo_set_id',
        'source_file_id',
        'last_opened_at',
        'source_workspace_project_id',
        'title',
      ],
      redesign_versions: ['edit_id', 'spec_id', 'label', 'source_version_id'],
      room_findings: ['analysis', 'analysis_version'],
      ai_runs: [
        'nonce',
        'seed',
        'spec_id',
        'instruction_hash',
        'base_version_id',
        'reserved_paise',
      ],
      ai_run_outputs: ['master_file_id', 'concept_label', 'seed_used', 'checks'],
      styles: ['spec', 'room_types', 'sort_order'],
      workspace_specs: ['spec', 'compiler_version', 'prompt_version', 'instruction_hash'],
      workspace_references: [
        'file_id',
        'role',
        'analysis_run_id',
        'analysis',
        'analysis_status',
        'deleted_at',
      ],
      workspace_edits: [
        'base_version_id',
        'mask_file_id',
        'selection',
        'kind',
        'scope',
        'failure_code',
        'instruction',
        'run_id',
        'result_version_id',
        'status',
        'updated_at',
      ],
      workspace_turns: ['role', 'text', 'intent', 'planned_changes', 'action', 'status', 'run_id'],
      ai_eval_ratings: [
        'eval_run_id',
        'case_id',
        'pair_key',
        'left_ref',
        'right_ref',
        'rater_staff_id',
        'choice',
        'scores',
        'failures',
      ],
      ai_run_events: [
        'run_id',
        'step',
        'started_at',
        'finished_at',
        'outcome',
        'provider',
        'latency_ms',
        'detail',
      ],
    };
    for (const [table, cols] of Object.entries(want)) {
      const rows = await temp.sql<{ c: string }[]>`
        SELECT column_name AS c FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = ${table}`;
      expect({ table, cols: rows.map((r) => r.c) }).toEqual({
        table,
        cols: expect.arrayContaining(cols),
      });
    }
    const [noSort] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM information_schema.columns
       WHERE table_name = 'styles' AND column_name = 'sort'`;
    expect(noSort!.n).toBe(0);
    const [noParent] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM information_schema.columns
       WHERE table_name = 'redesign_versions' AND column_name = 'parent_version_id'`;
    expect(noParent!.n).toBe(0);
  });
});

describe('worker insert grant (D-ARD-23)', () => {
  it('lets a login in tatva_worker insert an image output', async () => {
    const [g] = await temp.sql<{ v: boolean }[]>`
      SELECT has_table_privilege('tatva_worker', 'ai_run_outputs', 'INSERT') AS v`;
    expect(g!.v).toBe(true);
    await ensureLoginRoles(temp.sql, [
      { name: workerLogin, password: workerPassword, groups: ['tatva_worker'], connectionLimit: 2 },
    ]);
    const runId = await run('room_redesign', 'done');
    const fileId = await file('ai_output');
    const url = new URL(temp.url);
    url.username = workerLogin;
    url.password = workerPassword;
    const asWorker = postgres(url.toString(), { max: 1, onnotice: () => undefined });
    try {
      const [row] = await asWorker<{ id: string }[]>`
        INSERT INTO ai_run_outputs (run_id, variant_index, file_id) VALUES (${runId}, 0, ${fileId})
        RETURNING id`;
      expect(row!.id).toBeTruthy();
      const [own] = await asWorker<
        { v: boolean }[]
      >`SELECT ai_file_is_owned_by_project(${fileId}) AS v`;
      expect(own!.v).toBe(false);
    } finally {
      await asWorker.end();
    }
  });

  it('matches the 03A grant matrix', async () => {
    const check = async (role: string, table: string, priv: string) => {
      const [r] = await temp.sql<{ v: boolean }[]>`
        SELECT has_table_privilege(${role}, ${table}, ${priv}) AS v`;
      return r!.v;
    };
    const matrix: [string, string, string, boolean][] = [
      ['tatva_worker', 'ai_run_outputs', 'INSERT', true],
      ['tatva_worker', 'ai_run_events', 'INSERT', true],
      ['tatva_worker', 'workspace_specs', 'INSERT', true],
      ['tatva_worker', 'workspace_edits', 'UPDATE', true],
      ['tatva_worker', 'workspace_references', 'UPDATE', true],
      ['tatva_worker', 'workspace_references', 'INSERT', false],
      ['tatva_worker', 'workspace_turns', 'DELETE', true],
      ['tatva_worker', 'workspace_turns', 'INSERT', false],
      ['tatva_worker', 'redesign_versions', 'INSERT', true],
      ['tatva_worker', 'design_projects', 'UPDATE', true],
      ['tatva_app', 'workspace_turns', 'INSERT', true],
      ['tatva_app', 'ai_run_events', 'SELECT', true],
      // AI3-05 (0100): the API writes `workflow_context` events for its inline runs.
      ['tatva_app', 'ai_run_events', 'INSERT', true],
      ['tatva_app', 'ai_eval_ratings', 'SELECT', false],
      ['tatva_ai', 'workspace_specs', 'INSERT', true],
      ['tatva_ai', 'ai_run_events', 'INSERT', true],
      ['tatva_ai', 'ai_run_events', 'SELECT', false],
      ['tatva_admin', 'workspace_edits', 'SELECT', true],
      ['tatva_admin', 'workspace_edits', 'UPDATE', false],
      ['tatva_admin', 'ai_eval_ratings', 'INSERT', true],
    ];
    for (const [role, table, priv, want] of matrix) {
      expect({ role, table, priv, v: await check(role, table, priv) }).toEqual({
        role,
        table,
        priv,
        v: want,
      });
    }
    const [col] = await temp.sql<{ v: boolean }[]>`
      SELECT has_column_privilege('tatva_ai', 'workspace_references', 'analysis_status', 'UPDATE') AS v`;
    expect(col!.v).toBe(true);
  });
});

describe('active-run rule (D-ARD-06)', () => {
  it('drops the one-per-user index and keeps one active run per capability', async () => {
    const idx = await temp.sql<{ i: string }[]>`
      SELECT indexname AS i FROM pg_indexes WHERE tablename = 'ai_runs'`;
    const names = idx.map((r) => r.i);
    expect(names).not.toContain('ai_runs_one_active_uq');
    expect(names).toEqual(
      expect.arrayContaining(['ai_runs_one_active_per_cap_uq', 'ai_runs_active_idx']),
    );
    await run('room_analysis', 'queued');
    await run('design_spec', 'running');
    await expect(run('room_analysis', 'running')).rejects.toMatchObject({ code: '23505' });
  });
});

describe('saved files (D-ARD-04)', () => {
  it('accepts ai_edit versions and refuses to delete a file a version uses', async () => {
    const p = await project();
    const photo = await file('ai_input');
    const out = await file('ai_output');
    const original = await version(p, 1, photo, photo);
    const [edit] = await temp.sql<{ id: string }[]>`
      INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai,
                                     source_version_id, label)
      VALUES (${p}, ${owner}, 2, 'ai_edit', ${out}, ${photo}, true, ${original}, 'Warmer walls')
      RETURNING id`;
    expect(edit!.id).toBeTruthy();
    await expect(temp.sql`DELETE FROM files WHERE id = ${photo}`).rejects.toMatchObject({
      code: '23503',
    });
    await expect(temp.sql`DELETE FROM files WHERE id = ${out}`).rejects.toMatchObject({
      code: '23503',
    });
  });

  it('answers true for each of the nine reference sources and false otherwise', async () => {
    const p = await project();
    const lone = await file();
    expect(await owned(lone)).toBe(false);

    // 1. room_photo_set_files.file_id
    const setPhoto = await file();
    const [set] = await temp.sql<{ id: string }[]>`
      INSERT INTO room_photo_sets (user_id) VALUES (${owner}) RETURNING id`;
    await temp.sql`INSERT INTO room_photo_set_files (set_id, file_id, position, is_main)
                   VALUES (${set!.id}, ${setPhoto}, 0, true)`;
    expect(await owned(setPhoto)).toBe(true);
    await expect(temp.sql`DELETE FROM files WHERE id = ${setPhoto}`).rejects.toMatchObject({
      code: '23503',
    });

    // 2 and 3. room_redesigns.source_file_id and saved_file_id
    const src = await file();
    const saved = await file('ai_output');
    const redesignRun = await run('room_redesign', 'done');
    await temp.sql`
      INSERT INTO room_redesigns (run_id, user_id, project_id, base_version, source_file_id, request,
                                  saved_file_id, saved_at)
      VALUES (${redesignRun}, ${owner}, ${p}, 0, ${src}, '{}'::jsonb, ${saved}, now())`;
    expect(await owned(src)).toBe(true);
    expect(await owned(saved)).toBe(true);

    // 4 and 5. redesign_versions.file_id and original_file_id
    const vOriginal = await file();
    const vFile = await file('ai_output');
    const v1 = await version(p, 1, vOriginal, vOriginal);
    await version(p, 2, vFile, vOriginal);
    expect(await owned(vOriginal)).toBe(true);
    expect(await owned(vFile)).toBe(true);

    // 6. design_projects.source_file_id
    const projectSource = await file();
    await temp.sql`UPDATE design_projects SET source_file_id = ${projectSource}, kind = 'workspace' WHERE id = ${p}`;
    expect(await owned(projectSource)).toBe(true);

    // 7. workspace_references.file_id
    const ref = await file('ai_reference');
    await temp.sql`INSERT INTO workspace_references (project_id, user_id, file_id, role)
                   VALUES (${p}, ${owner}, ${ref}, 'style')`;
    expect(await owned(ref)).toBe(true);

    // 8. workspace_edits.mask_file_id
    const mask = await file('ai_mask');
    await temp.sql`
      INSERT INTO workspace_edits (project_id, user_id, base_version_id, mask_file_id, kind, scope, instruction)
      VALUES (${p}, ${owner}, ${v1}, ${mask}, 'colour', 'local', 'Paint the wall sage green')`;
    expect(await owned(mask)).toBe(true);

    // 9. ai_run_outputs.master_file_id of an output a version uses (and not otherwise)
    const masterKept = await file('ai_master');
    const masterLoose = await file('ai_master');
    const looseOut = await file('ai_output');
    await temp.sql`
      INSERT INTO ai_run_outputs (run_id, variant_index, file_id, master_file_id)
      VALUES (${redesignRun}, 0, ${vFile}, ${masterKept}), (${redesignRun}, 1, ${looseOut}, ${masterLoose})`;
    expect(await owned(masterKept)).toBe(true);
    expect(await owned(masterLoose)).toBe(false);
  });

  it('deletes a project with its versions and edits in one statement (account deletion path)', async () => {
    const p = await project();
    const photo = await file();
    const v = await version(p, 1, photo, photo);
    await temp.sql`
      INSERT INTO workspace_edits (project_id, user_id, base_version_id, kind, scope, instruction)
      VALUES (${p}, ${owner}, ${v}, 'material', 'whole', 'Oak floor')`;
    await temp.sql`INSERT INTO workspace_turns (project_id, user_id, role, text)
                   VALUES (${p}, ${owner}, 'member', 'Make it warmer')`;
    await temp.sql`UPDATE design_projects SET current_redesign_version_id = ${v} WHERE id = ${p}`;
    await temp.sql`DELETE FROM design_projects WHERE id = ${p}`;
    const [left] = await temp.sql<{ n: number }[]>`
      SELECT (SELECT count(*) FROM redesign_versions WHERE project_id = ${p})
           + (SELECT count(*) FROM workspace_edits WHERE project_id = ${p})
           + (SELECT count(*) FROM workspace_turns WHERE project_id = ${p}) AS n`;
    expect(Number(left!.n)).toBe(0);
    // With the rows gone the file is no longer owned and can be purged.
    expect(await owned(photo)).toBe(false);
    await temp.sql`DELETE FROM files WHERE id = ${photo}`;
  });

  it('refuses a turn role other than member or assistant, and a label over 60 characters', async () => {
    const p = await project();
    await expect(
      temp.sql`INSERT INTO workspace_turns (project_id, user_id, role, text) VALUES (${p}, ${owner}, 'user', 'x')`,
    ).rejects.toThrow(/workspace_turns_role_ck/);
    const photo = await file();
    await expect(
      temp.sql`INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id,
                                              made_with_ai, label)
               VALUES (${p}, ${owner}, 1, 'original', ${photo}, ${photo}, false, ${'x'.repeat(61)})`,
    ).rejects.toThrow(/redesign_versions_label_ck/);
    await expect(
      temp.sql`UPDATE design_projects SET kind = 'other' WHERE id = ${p}`,
    ).rejects.toThrow(/design_projects_kind_ck/);
    const master = await file('ai_master');
    await expect(
      temp.sql`UPDATE files SET visibility = 'public' WHERE id = ${master}`,
    ).rejects.toThrow(/files_ai_engine_private_ck/);
  });
});
