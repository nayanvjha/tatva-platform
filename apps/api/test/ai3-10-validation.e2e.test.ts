import { createHash, randomUUID } from 'node:crypto';
import {
  Approval,
  EngineeringCheckLatest,
  EngineeringCheckRun,
  ErrorEnvelope,
  HomeProjectDetail,
  RoomPhotoSet,
  SpineProjectList,
  WorkspaceProject,
  certificationClaims,
} from '@tatva/contracts';
import { createBlankScene, measurement } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * AI3-10: engineering validation records (`POST /workspace/projects/:id/validate`,
 * `GET .../validation`) and the scoped professional approval on the one approvals route
 * (`POST /home-projects/:id/approvals` with `design_scope`). The golden case is 42/08 T7:
 * "floating shelf 1,800 mm span, 12 mm ply, books".
 */

type Member = { token: string; userId: string };
let h: Harness;
let ho: Member;
let other: Member;
let pro: Member & { proId: string };
let homeProject: string;

const API = '/api/v1';
const server = () => h.app.getHttpServer();
const err = (body: unknown) => ErrorEnvelope.parse(body).error;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const api = (method: 'get' | 'post', path: string, token: string) =>
  (method === 'get'
    ? request(server()).get(`${API}${path}`)
    : request(server()).post(`${API}${path}`)
  )
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID());

const T7 = {
  kind: 'shelf',
  label: 'Floating shelf',
  span_mm: 1_800,
  thickness_mm: 12,
  material: 'plywood_mr',
  load: 'books',
  mounting: 'floating',
};

async function photo(owner: string): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, variants_meta, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${owner}, 'ai_input', 'private', ${key}, 'image/jpeg', 2048, 2000, 1500,
            ${createHash('sha256').update(id).digest('hex')},
            ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb,
            ${JSON.stringify({ display: { w: 2000, h: 1500 } })}::jsonb,
            'clean', 'pending', true, now(), 'user_upload')`;
  await h.db.sql`
    INSERT INTO ai_runs (user_id, capability, status, provider, model_id, region, prompt_version, input_hash,
                         input_file_ids, params, output, consent_version, data_left_india, finished_at)
    VALUES (${owner}, 'room_analysis', 'done', 'fake', 'fake-vision-1', 'local', 'p3',
            ${createHash('sha256').update(`intake:${id}`).digest('hex')}, ${`{${id}}`}::uuid[],
            '{"stage":"intake"}'::jsonb, '{"refusal":null,"warnings":[]}'::jsonb, 'ai-processing-0', false, now())`;
  return id;
}

async function workspace(m: Member): Promise<string> {
  const file = await photo(m.userId);
  const set = RoomPhotoSet.parse(
    (
      await api('post', '/rooms/photo-sets', m.token)
        .send({ file_ids: [file] })
        .expect(201)
    ).body,
  );
  return WorkspaceProject.parse(
    (
      await api('post', '/workspace/projects', m.token)
        .send({ source_photo_set_id: set.id })
        .expect(201)
    ).body,
  ).id;
}

async function join(who: Member, role: string) {
  const [u] = await h.db.sql<{ phone: string }[]>`SELECT phone FROM users WHERE id = ${who.userId}`;
  await api('post', `/home-projects/${homeProject}/members`, ho.token)
    .send({ phone: u!.phone.slice(-10), role })
    .expect(201);
  const mine = SpineProjectList.parse(
    (await api('get', '/me/projects', who.token).expect(200)).body,
  );
  await api(
    'post',
    `/me/project-invites/${mine.data.find((p) => p.id === homeProject)!.invite_id}/accept`,
    who.token,
  ).expect(200);
}

/** A room design in the home project at version `version`, and one check record of it. */
async function roomWithRecord(version = 1) {
  const [room] = await h.db.sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, kind, title, room_type, home_project_id, current_version)
    VALUES (${ho.userId}, 'design', 'Living room', 'living', ${homeProject}, ${version}) RETURNING id`;
  const [ws] = await h.db.sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, kind, title, room_type)
    VALUES (${ho.userId}, 'workspace', 'Living ideas', 'living') RETURNING id`;
  const [rec] = await h.db.sql<{ id: string }[]>`
    INSERT INTO validation_records (owner_id, project_id, run_id, subject_kind, subject_id, subject_label,
                                    subject_version, layer, method_id, method_version, code_version, inputs,
                                    input_sources, result, status)
    VALUES (${ho.userId}, ${ws!.id}, gen_random_uuid(), 'room', ${room!.id}, 'Living room', ${version}, 3,
            'rules.scene', '1', 'checks-1', '[]'::jsonb, '[]'::jsonb, '{}'::jsonb, 'incomplete')
    RETURNING id`;
  return { room: room!.id, record: rec!.id };
}

const approve = (token: string, body: Record<string, unknown>) =>
  api('post', `/home-projects/${homeProject}/approvals`, token).send({
    subject_kind: 'design_version',
    version: 1,
    scope: 'design',
    decision: 'approved',
    wording_version: 'design-scope-approve-v1',
    ...body,
  });

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  const k = conversationKit(h, '98710');
  ho = await k.homeowner('Meera Iyer', 'homeowner');
  other = await k.homeowner('Rohan Gupta', 'homeowner');
  pro = await k.verifiedPro('Sunil Rao');
  await h.valkey.flushdb();
  const [n] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM legal_notices WHERE kind = 'ai_processing'`;
  await setting('features.ai', { enabled: true });
  for (const f of ['features.plan_studio', 'features.project_spine'])
    await setting(f, { enabled: true });
  await h.db.sql`UPDATE settings SET value = '10'::jsonb WHERE key = 'projects.max_members'`;
  for (const m of [ho, other]) {
    await api('post', '/me/consents', m.token)
      .send({ action: 'given', consents: [{ notice_id: n!.id, purposes: ['ai_processing'] }] })
      .expect((r) => expect(r.status).toBeLessThan(300));
  }
  homeProject = HomeProjectDetail.parse(
    (await api('post', '/home-projects', ho.token).send({ name: 'Our flat' }).expect(201)).body,
  ).id;
  await join(pro, 'professional');
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await setting('features.flags', { overrides: {} });
  await setting('features.design_spec', { enabled: true });
  await setting('features.validation_records', { enabled: true });
  await setting('validation.production_approvers', { policy: 'nobody' });
});

describe('AI3-10 engineering checks', () => {
  it('answers 404 while the flag is off and writes nothing', async () => {
    const id = await workspace(ho);
    await setting('features.validation_records', { enabled: false });
    await api('post', `/workspace/projects/${id}/validate`, ho.token)
      .send({ items: [T7] })
      .expect(404);
    await api('get', `/workspace/projects/${id}/validation`, ho.token).expect(404);
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM validation_records WHERE project_id = ${id}`;
    expect(n!.n).toBe(0);
  });

  it('answers 404 for a foreign or malformed project before reading the body; 400 for a bad body', async () => {
    const id = await workspace(ho);
    await api('post', `/workspace/projects/${id}/validate`, other.token)
      .send({ nonsense: true })
      .expect(404);
    await api('get', `/workspace/projects/${id}/validation`, other.token).expect(404);
    await api('get', '/workspace/projects/not-a-uuid/validation', ho.token).expect(404);
    const bad = await api('post', `/workspace/projects/${id}/validate`, ho.token).send({
      items: [{ ...T7, load: 'tv' }],
    });
    expect(bad.status).toBe(400);
    expect(err(bad.body).code).toBe('VALIDATION_FAILED');
    await api('post', `/workspace/projects/${id}/validate`, ho.token)
      .send({ items: [T7], safe: true })
      .expect(400);
    await api('get', `/workspace/projects/${id}/validation?x=1`, ho.token).expect(400);
  });

  it('T7: the floating shelf indicator fails, needs an engineer, is stored and never lifts the status', async () => {
    const id = await workspace(ho);
    expect(
      EngineeringCheckLatest.parse(
        (await api('get', `/workspace/projects/${id}/validation`, ho.token).expect(200)).body,
      ).run,
    ).toBeNull();
    const run = EngineeringCheckRun.parse(
      (
        await api('post', `/workspace/projects/${id}/validate`, ho.token)
          .send({ items: [T7] })
          .expect(201)
      ).body,
    );
    expect(run.records).toHaveLength(1);
    const rec = run.records[0]!;
    expect(rec).toMatchObject({
      subject_kind: 'member_item',
      method_id: 'beam.ss.udl',
      method_version: '1',
      method_status: 'draft',
      status: 'fail',
      needs_engineer: true,
      layer: 4,
    });
    expect(rec.inputs.every((i) => i.source !== null)).toBe(true);
    expect(rec.code_version).toMatch(/^checks-1\+/);
    expect(run.summary).toEqual({ pass: 0, fail: 1, incomplete: 0, needs_engineer: 1 });
    expect(run.room).toBeNull();
    expect(run.design_status).toBe('visual_concept');
    expect(certificationClaims(JSON.stringify(run))).toEqual([]);

    // Stored once, read back, and never changed.
    const latest = EngineeringCheckLatest.parse(
      (await api('get', `/workspace/projects/${id}/validation`, ho.token).expect(200)).body,
    );
    expect(latest.run!.run_id).toBe(run.run_id);
    expect(latest.run!.records[0]!.id).toBe(rec.id);
    await expect(
      h.db.sql`UPDATE validation_records SET status = 'pass' WHERE id = ${rec.id}`,
    ).rejects.toThrow(/never changed/);
    const [row] = await h.db.sql<{ owner_id: string; input_sources: unknown }[]>`
      SELECT owner_id, input_sources FROM validation_records WHERE id = ${rec.id}`;
    expect(row!.owner_id).toBe(ho.userId);
  });

  it('checks the project furniture specs: the missing list and a chair base with no foot positions', async () => {
    const id = await workspace(ho);
    await h.db.sql`
      INSERT INTO furniture_specs (owner_id, project_id, category, title, dims)
      VALUES (${ho.userId}, ${id}, 'chair', 'Oak chair',
              '[{"parameter":"seat_height","value":450,"origin":"specified"},
                {"parameter":"seat_width","value":450,"origin":"specified"},
                {"parameter":"seat_depth","value":430,"origin":"proposed"}]'::jsonb)`;
    const run = EngineeringCheckRun.parse(
      (await api('post', `/workspace/projects/${id}/validate`, ho.token).send({}).expect(201)).body,
    );
    expect(run.records.map((r) => [r.method_id, r.status])).toEqual([
      ['rules.furniture', 'incomplete'],
      ['chair.base.overhang', 'incomplete'],
    ]);
    expect(run.records[1]!.missing).toContain('Base width (outside of the feet)');
    expect(run.records[1]!.inputs.find((i) => i.key === 'seat_depth_mm')!.source).toBe('proposal');
    expect(run.design_status).toBe('preliminary_design');
  });

  it('checks the room made from the project; only a scoped, credentialed approval lifts its status', async () => {
    const id = await workspace(ho);
    const onSite = { onSite: true };
    const scene = {
      ...createBlankScene({
        name: 'Bedroom',
        roomType: 'master_bedroom',
        width: measurement(3_600, 'tape', onSite),
        depth: measurement(4_200, 'tape', onSite),
        ceilingHeight: measurement(2_900, 'tape', onSite),
      }),
    };
    scene.objects = [
      {
        id: 'wardrobe-1',
        catalog_id: 'wardrobe',
        category: 'wardrobe',
        label: 'Wardrobe',
        x_mm: 900,
        y_mm: 300,
        rotation_deg: 0,
        width_mm: 1_200,
        depth_mm: 600,
        height_mm: 2_100,
        elevation_mm: 0,
        material_id: null,
        front_access: 'sliding_doors',
        floor_layer: false,
        locked: false,
        group_id: null,
      },
    ];
    const [room] = await h.db.sql<{ id: string }[]>`
      INSERT INTO design_projects (owner_user_id, kind, title, room_type, source_workspace_project_id, current_version)
      VALUES (${ho.userId}, 'design', 'Bedroom', 'master_bedroom', ${id}, 1) RETURNING id`;
    await h.db.sql`
      INSERT INTO design_versions (project_id, version, scene, validation, errors, warnings, readiness, created_by)
      VALUES (${room!.id}, 1, ${JSON.stringify(scene)}::jsonb, '{}'::jsonb, 0, 0, 'ready_for_review', ${ho.userId})`;
    const validate = async () =>
      EngineeringCheckRun.parse(
        (await api('post', `/workspace/projects/${id}/validate`, ho.token).send({}).expect(201))
          .body,
      );
    const run = await validate();
    expect(run.room).toEqual({ design_project_id: room!.id, version: 1 });
    expect(run.records.map((r) => r.method_id)).toEqual(['rules.scene', 'storage.tip.ratio']);
    expect(run.records[1]!.status).toBe('fail');
    expect(run.records[1]!.inputs.find((i) => i.key === 'height_mm')!.source).toBe('template');
    // Every size measured, but draft indicators never make it "Checked by Tatva".
    expect(run.design_status).toBe('dimensioned_design');

    const approval = (scope: string | null, credential: string | null, supersedes: string | null) =>
      h.db.sql<{ id: string }[]>`
        INSERT INTO approvals (subject_kind, subject_id, subject_version, scope, decision, approver_user_id,
                               approver_role, approver_name_snapshot, wording_version, content_hash,
                               supersedes_id, design_scope, credential_ref)
        VALUES ('design_version', ${room!.id}, 1, 'design', 'approved', ${pro.userId}, 'professional',
                'Sunil Rao', 'design-approve-v1', ${'b'.repeat(64)}, ${supersedes}, ${scope}, ${credential})
        RETURNING id`;
    // The generic W0.04 approval (no scope, no checked credential) does not lift it.
    const [first] = await approval(null, null, null);
    expect((await validate()).design_status).toBe('dimensioned_design');
    // A scoped approval with a staff-checked credential does.
    await approval('aesthetic', `verified-professional:${pro.proId}`, first!.id);
    expect((await validate()).design_status).toBe('professionally_reviewed');
  });

  it('with nothing to check it answers an empty run and records nothing', async () => {
    const id = await workspace(ho);
    const run = EngineeringCheckRun.parse(
      (await api('post', `/workspace/projects/${id}/validate`, ho.token).send({}).expect(201)).body,
    );
    expect(run.records).toEqual([]);
    expect(
      EngineeringCheckLatest.parse(
        (await api('get', `/workspace/projects/${id}/validation`, ho.token).expect(200)).body,
      ).run,
    ).toBeNull();
  });
});

describe('AI3-10 scoped approvals on the one approvals record', () => {
  it('a scoped approval is 404 while the flag is off and 400 from the homeowner', async () => {
    const { room } = await roomWithRecord();
    await setting('features.validation_records', { enabled: false });
    await approve(pro.token, { subject_id: room, design_scope: 'aesthetic' }).expect(404);
    await setting('features.validation_records', { enabled: true });
    const r = await approve(ho.token, { subject_id: room, design_scope: 'aesthetic' });
    expect(r.status).toBe(400);
    await approve(pro.token, {
      subject_id: room,
      design_scope: 'aesthetic',
      wording_version: 'design-approve-v1',
    }).expect(400);
  });

  it('a verified professional records an aesthetic approval with a server-read credential', async () => {
    const { room } = await roomWithRecord();
    const made = Approval.parse(
      (await approve(pro.token, { subject_id: room, design_scope: 'aesthetic' }).expect(201)).body,
    );
    expect(made.approver_role).toBe('professional');
    const [row] = await h.db.sql<
      { design_scope: string; credential_ref: string; wording: string }[]
    >`
      SELECT design_scope, credential_ref, wording FROM approvals WHERE id = ${made.id}`;
    expect(row!.design_scope).toBe('aesthetic');
    expect(row!.credential_ref).toBe(`verified-professional:${pro.proId}`);
    expect(certificationClaims(row!.wording)).toEqual([]);
    // The same version and scope again is a conflict.
    await approve(pro.token, { subject_id: room, design_scope: 'aesthetic' }).expect(409);
  });

  it('a professional whose verification is not current is refused (403)', async () => {
    const { room } = await roomWithRecord();
    await h.db
      .sql`UPDATE professionals SET verification_status = 'needs_more' WHERE id = ${pro.proId}`;
    try {
      const r = await approve(pro.token, { subject_id: room, design_scope: 'dimensional' });
      expect(r.status).toBe(403);
    } finally {
      await h.db
        .sql`UPDATE professionals SET verification_status = 'verified' WHERE id = ${pro.proId}`;
    }
  });

  it('structural stays closed while the policy is nobody; with a checked registration it needs a record of this version', async () => {
    const { room, record } = await roomWithRecord();
    await approve(pro.token, {
      subject_id: room,
      design_scope: 'structural',
      validation_record_ids: [record],
    }).expect(403);
    await setting('validation.production_approvers', {
      policy: 'verified_with_checked_registration',
    });
    // Without a staff-checked registration: still 403.
    await approve(pro.token, {
      subject_id: room,
      design_scope: 'structural',
      validation_record_ids: [record],
    }).expect(403);
    await h.db.sql`
      UPDATE professionals SET coa_registration_no = 'CA/2019/12345', coa_checked_at = now()
       WHERE id = ${pro.proId}`;
    try {
      await approve(pro.token, { subject_id: room, design_scope: 'structural' }).expect(400);
      const other = await roomWithRecord();
      await approve(pro.token, {
        subject_id: room,
        design_scope: 'structural',
        validation_record_ids: [other.record],
      }).expect(400);
      // An aesthetic approval first, then structural on the same version: a new decision.
      await approve(pro.token, { subject_id: room, design_scope: 'aesthetic' }).expect(201);
      const made = Approval.parse(
        (
          await approve(pro.token, {
            subject_id: room,
            design_scope: 'structural',
            validation_record_ids: [record],
          }).expect(201)
        ).body,
      );
      const rows = await h.db.sql<
        {
          decision: string;
          design_scope: string;
          credential_ref: string;
          validation_record_ids: string[];
        }[]
      >`
        SELECT decision, design_scope, credential_ref, validation_record_ids FROM approvals
         WHERE subject_id = ${room} ORDER BY decided_at, id`;
      expect(rows.map((r) => [r.decision, r.design_scope])).toEqual([
        ['approved', 'aesthetic'],
        ['superseded', 'aesthetic'],
        ['approved', 'structural'],
      ]);
      expect(rows[2]!.credential_ref).toBe(`coa-checked:${pro.proId}`);
      expect(JSON.stringify(rows)).not.toContain('CA/2019/12345');
      expect(rows[2]!.validation_record_ids).toEqual([record]);
      const [audit] = await h.db.sql<{ after: { design_scope?: string } }[]>`
        SELECT after FROM audit_log WHERE entity_id = ${made.id} AND action = 'approval.record'`;
      expect(audit!.after.design_scope).toBe('structural');
    } finally {
      await h.db.sql`
        UPDATE professionals SET coa_registration_no = NULL, coa_checked_at = NULL WHERE id = ${pro.proId}`;
    }
  });
});
