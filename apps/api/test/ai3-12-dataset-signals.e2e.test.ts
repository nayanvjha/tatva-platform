import { createHash, randomUUID } from 'node:crypto';
import { DesignRevisionView, ErrorEnvelope } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DatasetSignalsService } from '../src/modules/workspace/dataset-signals.service';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * AI3-12 dataset signals on the real AppModule: the revision reason routes for a room designer
 * design and a canvas version, and the preference pairs the workspace keep writes. Nothing is kept
 * without consent: a reason only from a professional's own tap on a version they saved, a pair only
 * while the member's newest `ai_evaluation` consent row is a grant; a withdrawal marks every row of
 * the person withdrawn. Rows hold codes and ids only. No model is called.
 */
let h: Harness;
let pro: { token: string; userId: string };
let otherPro: { token: string; userId: string };
let ho: { token: string; userId: string };
const server = () => h.app.getHttpServer();
const err = (body: unknown) => ErrorEnvelope.parse(body).error;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const reason = (token: string, path: string, body: unknown) =>
  request(server())
    .post(`/api/v1${path}`)
    .set(bearer(token))
    .send(body as object);

async function designWithVersions(owner: string, versions: number): Promise<string> {
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, title, room_type, current_version)
    VALUES (${owner}, 'Bedroom', 'bedroom', ${versions}) RETURNING id`;
  for (let v = 1; v <= versions; v++)
    await h.db.sql`
      INSERT INTO design_versions (project_id, version, scene, validation, errors, warnings, readiness, created_by)
      VALUES (${d!.id}, ${v}, '{}'::jsonb, '{}'::jsonb, 0, 0, 'concept_only', ${owner})`;
  return d!.id;
}

async function canvasWithVersions(
  owner: string,
  madeBy: string,
  versions: number,
): Promise<string> {
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO canvas_documents (owner_user_id, title) VALUES (${owner}, 'Board') RETURNING id`;
  for (let n = 1; n <= versions; n++)
    await h.db.sql`
      INSERT INTO canvas_versions (document_id, number, snapshot, element_count, doc_version, made_by)
      VALUES (${d!.id}, ${n}, '[]'::jsonb, 0, ${n}, ${madeBy})`;
  return d!.id;
}

async function outputFile(owner: string): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  await h.db.sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind)
    VALUES (${id}, ${owner}, 'ai_output'::file_purpose, 'private', ${key}, 'image/jpeg', 2048, 2000, 1500,
            ${sha(id)}, ${JSON.stringify({ original: key, display: key, thumb: key })}::jsonb, 'clean',
            'approved', true, now(), 'ai_output')`;
  return id;
}

async function notice(): Promise<string> {
  const [n] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM legal_notices WHERE kind = 'ai_processing' AND language = 'en' AND effective_at <= now()
     ORDER BY effective_at DESC LIMIT 1`;
  return n!.id;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 15 });
  const make = memberFactory(h, '98312');
  pro = await make('Anil Rao', 'professional');
  otherPro = await make('Devika Sen', 'professional');
  ho = await make('Leela Nair', 'homeowner');
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await setting('features.flags', { overrides: {} });
  await setting('features.dataset_signals', { enabled: true });
});

describe('AI3-12 revision reason: room designer design', () => {
  it('404 with no row while dataset_signals is off', async () => {
    await setting('features.dataset_signals', { enabled: false });
    const id = await designWithVersions(pro.userId, 2);
    const r = await reason(pro.token, `/design/projects/${id}/versions/2/revision-reason`, {
      reason_code: 'clearance',
    });
    expect(r.status).toBe(404);
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM design_revisions WHERE object_id = ${id}`;
    expect(n!.n).toBe(0);
  });

  it('404 for a foreign design, a bad id, version 1 or a missing version, before the body', async () => {
    const theirs = await designWithVersions(otherPro.userId, 2);
    const mine = await designWithVersions(pro.userId, 2);
    for (const path of [
      `/design/projects/${theirs}/versions/2/revision-reason`,
      `/design/projects/not-a-uuid/versions/2/revision-reason`,
      `/design/projects/${mine}/versions/1/revision-reason`,
      `/design/projects/${mine}/versions/3/revision-reason`,
      `/design/projects/${mine}/versions/99999999999/revision-reason`,
    ]) {
      const r = await reason(pro.token, path, { bad: true });
      expect(r.status, path).toBe(404);
    }
  });

  it('403 unless acting as a professional; 400 for anything but one reason_code', async () => {
    const homes = await designWithVersions(ho.userId, 2);
    const r = await reason(ho.token, `/design/projects/${homes}/versions/2/revision-reason`, {
      reason_code: 'budget',
    });
    expect(r.status).toBe(403);
    expect(err(r.body).code).toBe('FORBIDDEN');
    const mine = await designWithVersions(pro.userId, 2);
    for (const body of [
      {},
      { reason_code: 'whim' },
      { reason_code: 'budget', reason_text: 'Mrs Sharma wanted it cheaper' },
    ]) {
      const b = await reason(
        pro.token,
        `/design/projects/${mine}/versions/2/revision-reason`,
        body,
      );
      expect(b.status, JSON.stringify(body)).toBe(400);
    }
  });

  it('201 keeps the code with item-tap consent; a second tap answers the first (200)', async () => {
    const id = await designWithVersions(pro.userId, 3);
    const first = await reason(pro.token, `/design/projects/${id}/versions/3/revision-reason`, {
      reason_code: 'clearance',
    });
    expect(first.status).toBe(201);
    const view = DesignRevisionView.parse(first.body);
    expect(view).toMatchObject({
      object_kind: 'design',
      object_id: id,
      from_version: 2,
      to_version: 3,
      reason_code: 'clearance',
      consent_state: 'granted',
    });
    const again = await reason(pro.token, `/design/projects/${id}/versions/3/revision-reason`, {
      reason_code: 'budget',
    });
    expect(again.status).toBe(200);
    expect(DesignRevisionView.parse(again.body)).toEqual(view);
    const [row] = await h.db.sql<
      { consent_basis: string; consent_version: string; actor_role: string }[]
    >`SELECT consent_basis, consent_version, actor_role FROM design_revisions WHERE id = ${view.id}`;
    expect(row).toEqual({
      consent_basis: 'item_tap',
      consent_version: 'ai3-12.v1',
      actor_role: 'professional',
    });
  });
});

describe('AI3-12 revision reason: canvas version', () => {
  it('only for a version 2 or later the caller saved', async () => {
    const doc = await canvasWithVersions(pro.userId, otherPro.userId, 2);
    const notMine = await reason(pro.token, `/canvas/documents/${doc}/versions/2/revision-reason`, {
      reason_code: 'style',
    });
    expect(notMine.status).toBe(404);
    const own = await canvasWithVersions(pro.userId, pro.userId, 2);
    const v1 = await reason(pro.token, `/canvas/documents/${own}/versions/1/revision-reason`, {
      reason_code: 'style',
    });
    expect(v1.status).toBe(404);
    const ok = await reason(pro.token, `/canvas/documents/${own}/versions/2/revision-reason`, {
      reason_code: 'client_request',
    });
    expect(ok.status).toBe(201);
    expect(DesignRevisionView.parse(ok.body)).toMatchObject({
      object_kind: 'canvas',
      object_id: own,
      to_version: 2,
      reason_code: 'client_request',
    });
  });
});

describe('AI3-12 preference pairs on keep', () => {
  async function runWithOutputs(owner: string, n: number) {
    const [p] = await h.db.sql<{ id: string }[]>`
      INSERT INTO design_projects (owner_user_id, kind, title, room_type)
      VALUES (${owner}, 'workspace', 'Living', 'living') RETURNING id`;
    const [run] = await h.db.sql<{ id: string }[]>`
      INSERT INTO ai_runs (user_id, capability, status, prompt_version, input_hash, consent_version, data_left_india)
      VALUES (${owner}, 'room_redesign', 'done', 'c4', ${sha(randomUUID())}, 'ai-processing-0', false) RETURNING id`;
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      const file = i === n - 1 ? null : await outputFile(owner);
      const [o] = await h.db.sql<{ id: string }[]>`
        INSERT INTO ai_run_outputs (run_id, variant_index, file_id)
        VALUES (${run!.id}, ${i}, ${file}) RETURNING id`;
      ids.push(o!.id);
    }
    return { project: p!.id, outputs: ids };
  }
  const actor = (userId: string) =>
    ({
      kind: 'user',
      userId,
      sessionId: randomUUID(),
      status: 'active',
      activeRole: 'homeowner',
    }) as const;
  const count = async (userId: string, state = 'granted') => {
    const [n] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ai_preference_pairs WHERE owner_id = ${userId} AND consent_state = ${state}`;
    return n!.n;
  };

  it('writes nothing without an ai_evaluation consent, or while the flag is off', async () => {
    const svc = h.app.get(DatasetSignalsService);
    const { project, outputs } = await runWithOutputs(ho.userId, 3);
    expect(await svc.pairsOnKeep(actor(ho.userId), project, outputs[0]!)).toBe(0);
    // ai_processing alone is not consent for evaluation.
    await h.db.sql`INSERT INTO consents (user_id, notice_id, purposes, action)
                   VALUES (${ho.userId}, ${await notice()}, '{ai_processing}', 'given')`;
    expect(await svc.pairsOnKeep(actor(ho.userId), project, outputs[0]!)).toBe(0);
    await h.db.sql`INSERT INTO consents (user_id, notice_id, purposes, action)
                   VALUES (${ho.userId}, ${await notice()}, '{ai_evaluation}', 'given')`;
    await setting('features.dataset_signals', { enabled: false });
    expect(await svc.pairsOnKeep(actor(ho.userId), project, outputs[0]!)).toBe(0);
    expect(await count(ho.userId)).toBe(0);
  });

  it('with consent: one pair per other output that made a picture, once; withdrawal marks them', async () => {
    const svc = h.app.get(DatasetSignalsService);
    await h.db.sql`INSERT INTO consents (user_id, notice_id, purposes, action)
                   VALUES (${ho.userId}, ${await notice()}, '{ai_evaluation}', 'given')`;
    const { project, outputs } = await runWithOutputs(ho.userId, 4);
    // Four outputs, the last without a picture: the kept one against the two others.
    expect(await svc.pairsOnKeep(actor(ho.userId), project, outputs[1]!)).toBe(2);
    expect(await svc.pairsOnKeep(actor(ho.userId), project, outputs[1]!)).toBe(0);
    const rows = await h.db.sql<{ chosen_output_id: string; rejected_output_id: string }[]>`
      SELECT chosen_output_id, rejected_output_id FROM ai_preference_pairs
       WHERE project_id = ${project} ORDER BY rejected_output_id`;
    expect(rows.every((r) => r.chosen_output_id === outputs[1])).toBe(true);
    expect(rows.map((r) => r.rejected_output_id).sort()).toEqual([outputs[0]!, outputs[2]!].sort());
    const granted = await count(ho.userId);
    expect(granted).toBeGreaterThanOrEqual(2);
    // A withdrawal row marks every pair withdrawn (the trigger, in the consent row's transaction).
    // POST /me/consents cannot carry ai_evaluation yet: no notice lists that purpose (counsel).
    await h.db.sql`INSERT INTO consents (user_id, notice_id, purposes, action)
                   VALUES (${ho.userId}, ${await notice()}, '{ai_evaluation}', 'withdrawn')`;
    expect(await count(ho.userId)).toBe(0);
    expect(await count(ho.userId, 'withdrawn')).toBe(granted);
    // And no new pair is written after the withdrawal.
    const next = await runWithOutputs(ho.userId, 2);
    expect(await svc.pairsOnKeep(actor(ho.userId), next.project, next.outputs[0]!)).toBe(0);
  });
});
