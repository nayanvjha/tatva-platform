import { randomUUID } from 'node:crypto';
import {
  ErrorEnvelope,
  HomeProjectDetail,
  HomeProjectPeople,
  HomeProjectSteps,
  Message,
  ReceivedRedesign,
  RedesignShareCreated,
  RedesignSharing,
  SharedRedesign,
} from '@tatva/contracts';
import { runSpineIntegrityReport } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { setWebSignin, webGet, webSignIn, webWrite, WEB_ORIGIN } from './web-member';

/**
 * EC-018 (TATVA-DOCS/36 Prompt 018) first stage: one room redesign version shared as an expiring,
 * revocable, unguessable link or sent to a professional; the owner's named approval; the people and
 * the checklist of a home project. Images are file rows written as J-12 and the AI output job leave
 * them, so no upload to file storage is needed.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let pro: { token: string; userId: string; proId: string };
let outsider: { token: string; userId: string; proId: string };
let conversationId: string;

const server = () => h.app.getHttpServer();
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const setting = (key: string, value: unknown) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const api = (method: 'get' | 'post' | 'patch' | 'delete', path: string, token?: string) => {
  const r = request(server())[method](`/api/v1${path}`);
  return token ? r.set(bearer(token)).set('Idempotency-Key', randomUUID()) : r;
};

/**
 * A clean, EXIF-stripped image file with a display copy, as the media jobs leave it. ARD 13: an AI
 * image is shared only once moderation approved it, so `ai_output` rows are written approved.
 */
async function file(owner: string, purpose: 'ai_input' | 'ai_output'): Promise<string> {
  const key = `files/${randomUUID()}`;
  const [row] = await h.db.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, visibility, storage_key, mime, size_bytes, scan_status,
                       exif_stripped, moderation_status, variants, source_kind)
    VALUES (${owner}, ${purpose}, 'private', ${key}, 'image/jpeg', 10, 'clean', true,
            ${purpose === 'ai_output' ? 'approved' : 'pending'}::moderation_status,
            ${JSON.stringify({ display: `${key}/display.jpg`, thumb: `${key}/thumb.jpg` })}::jsonb,
            ${purpose === 'ai_output' ? 'ai_output' : 'user_upload'})
    RETURNING id`;
  return row!.id;
}

/** A design project with the person's photo (version 1) and one AI redesign (version 2). */
async function project(owner: string, title = 'Main bedroom') {
  const [p] = await h.db.sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, title, room_type)
    VALUES (${owner}, ${title}, 'bedroom') RETURNING id`;
  const photo = await file(owner, 'ai_input');
  const made = await file(owner, 'ai_output');
  const [v1] = await h.db.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai,
                                   note)
    VALUES (${p!.id}, ${owner}, 1, 'original', ${photo}, ${photo}, false, 'Call 9876543210 for keys')
    RETURNING id`;
  const [v2] = await h.db.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${p!.id}, ${owner}, 2, 'ai_redesign', ${made}, ${photo}, true) RETURNING id`;
  await h.db
    .sql`UPDATE design_projects SET current_redesign_version_id = ${v2!.id} WHERE id = ${p!.id}`;
  return { id: p!.id, v1: v1!.id, v2: v2!.id, made };
}

const makeLink = async (token: string, versionId: string, expiry?: '7_days' | '30_days') =>
  RedesignShareCreated.parse(
    (
      await api('post', `/rooms/versions/${versionId}/shares`, token)
        .send(expiry ? { expiry } : {})
        .expect(201)
    ).body,
  );

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  k = conversationKit(h, '9818');
  ho = await k.homeowner('Meera Iyer', 'homeowner');
  other = await k.homeowner('Arjun Nair', 'homeowner');
  pro = await k.verifiedPro('Studio Pro');
  outsider = await k.verifiedPro('Other Pro');
  await h.valkey.flushdb();
  conversationId = (await k.enquire(ho.token, pro.proId)).conversation.id;
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await setting('features.ai', { enabled: true });
  await setting('features.flags', { overrides: {} });
  await setting('ai.capabilities', {
    room_analysis: true,
    design_brief: false,
    room_redesign: true,
    moodboard: false,
  });
});

describe('share links for one redesign version (spec 6.11, D-EC-1802)', () => {
  it('W1.01 (AC-02): a level in a request body is refused and nothing is stored', async () => {
    const p = await project(ho.userId);
    const [before] = await h.db.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM redesign_shares`;
    await api('post', `/rooms/versions/${p.v2}/shares`, ho.token)
      .send({ expiry: '7_days', output_level: 3 })
      .expect(400);
    const [after] = await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM redesign_shares`;
    expect(after!.n).toBe(before!.n);
  });

  it('makes an unguessable link that shows that version only, without private details', async () => {
    const p = await project(ho.userId);
    const link = await makeLink(ho.token, p.v2);
    expect(link.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(link.path).toBe(`/shared/room/${link.token}`);
    const days = (Date.parse(link.expires_at) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(30);
    // Only the hash is kept.
    const [row] = await h.db.sql<{ token_hash: string }[]>`
      SELECT token_hash FROM redesign_shares WHERE id = ${link.id}`;
    expect(row!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.token_hash).not.toContain(link.token);

    const open = await api('get', `/rooms/shared/${link.token}`).expect(200);
    const shared = SharedRedesign.parse(open.body);
    expect(shared).toMatchObject({
      project_title: 'Main bedroom',
      version_number: 2,
      kind: 'ai_redesign',
      made_with_ai: true,
      approved: false,
      // W1.01 (AC-01): derived on the server, level 1 for a Tatva AI picture.
      output_level: 1,
      output_level_reason: 'Made with Tatva AI',
    });
    expect(shared.image_url).toContain('display.jpg');
    expect(shared.before_url).toContain('display.jpg');
    const text = JSON.stringify(open.body);
    for (const secret of ['Meera', '9876543210', 'Call', ho.userId, p.v1, p.id])
      expect(text).not.toContain(secret);
  });

  it('a 7-day link ends after 7 days, and an ended link answers like a missing one', async () => {
    const p = await project(ho.userId);
    const link = await makeLink(ho.token, p.v2, '7_days');
    const days = (Date.parse(link.expires_at) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);
    await h.db.sql`
      UPDATE redesign_shares SET expires_at = now() - interval '1 minute',
                                 created_at = now() - interval '8 days'
       WHERE id = ${link.id}`;
    const ended = await api('get', `/rooms/shared/${link.token}`).expect(404);
    const missing = await api('get', `/rooms/shared/${'A'.repeat(43)}`).expect(404);
    const malformed = await api('get', '/rooms/shared/not-a-token').expect(404);
    expect(ended.body.error.code).toBe('NOT_FOUND');
    expect(ended.body.error.message).toBe(missing.body.error.message);
    expect(ended.body.error.message).toBe(malformed.body.error.message);
    // An ended link is not counted as shared.
    const sharing = RedesignSharing.parse(
      (await api('get', `/rooms/projects/${p.id}/sharing`, ho.token).expect(200)).body,
    );
    expect(sharing.links).toEqual([]);
  });

  it('stopping a link works at once and is idempotent; others cannot stop it', async () => {
    const p = await project(ho.userId);
    const link = await makeLink(ho.token, p.v2);
    await api('get', `/rooms/shared/${link.token}`).expect(200);
    await api('delete', `/rooms/versions/${p.v2}/shares/${link.id}`, other.token).expect(404);
    await api('delete', `/rooms/versions/${p.v2}/shares/${link.id}`, ho.token).expect(204);
    await api('delete', `/rooms/versions/${p.v2}/shares/${link.id}`, ho.token).expect(204);
    await api('get', `/rooms/shared/${link.token}`).expect(404);
    const [audit] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log
       WHERE action = 'redesign_share.revoke' AND entity_id = ${p.id}`;
    expect(audit!.n).toBe(1);
    // The audit rows never hold the token.
    const rows = await h.db.sql<{ after: unknown }[]>`
      SELECT after FROM audit_log WHERE entity_id = ${p.id}`;
    expect(JSON.stringify(rows)).not.toContain(link.token);
  });

  it('a deleted project, a gone image or a switched-off area closes every link', async () => {
    const p = await project(ho.userId);
    const link = await makeLink(ho.token, p.v2);
    await h.db.sql`UPDATE files SET moderation_status = 'removed' WHERE id = ${p.made}`;
    await api('get', `/rooms/shared/${link.token}`).expect(404);
    await h.db.sql`UPDATE files SET moderation_status = 'approved' WHERE id = ${p.made}`;
    await setting('features.flags', { overrides: { sharing: false } });
    await api('get', `/rooms/shared/${link.token}`).expect(404);
    await api('post', `/rooms/versions/${p.v2}/shares`, ho.token).send({}).expect(404);
    await setting('features.flags', { overrides: {} });
    await api('get', `/rooms/shared/${link.token}`).expect(200);
    await h.db.sql`UPDATE design_projects SET deleted_at = now() WHERE id = ${p.id}`;
    await api('get', `/rooms/shared/${link.token}`).expect(404);
  });

  it('only the owner makes links, and a project has at most 10 live links', async () => {
    const p = await project(ho.userId);
    await api('post', `/rooms/versions/${p.v2}/shares`, other.token).send({}).expect(404);
    await api('post', `/rooms/versions/${p.v2}/shares`, pro.token).send({}).expect(403);
    await api('post', `/rooms/versions/${p.v2}/shares`, ho.token)
      .send({ expiry: 'never' })
      .expect(400);
    for (let i = 0; i < 10; i++) await makeLink(ho.token, i % 2 ? p.v1 : p.v2);
    const over = await api('post', `/rooms/versions/${p.v2}/shares`, ho.token).send({}).expect(429);
    expect(codeOf(over.body)).toBe('REDESIGN_SHARE_LIMIT_REACHED');
  });
});

describe('approval by name (spec 12.11 rule 3, D-EC-1806)', () => {
  it('needs an explicit confirm, records who and when, and can be withdrawn', async () => {
    const p = await project(ho.userId);
    await api('post', `/rooms/versions/${p.v2}/approve`, ho.token).send({}).expect(400);
    await api('post', `/rooms/versions/${p.v2}/approve`, other.token)
      .send({ confirm: true })
      .expect(404);
    const approved = RedesignSharing.parse(
      (
        await api('post', `/rooms/versions/${p.v2}/approve`, ho.token)
          .send({ confirm: true })
          .expect(200)
      ).body,
    );
    expect(approved.approval).toMatchObject({
      version_id: p.v2,
      version_number: 2,
      approved_by_first_name: 'Meera',
      approved_by_me: true,
    });
    const [db] = await h.db.sql<{ by: string | null }[]>`
      SELECT approved_by_user_id AS by FROM design_projects WHERE id = ${p.id}`;
    expect(db!.by).toBe(ho.userId);
    const link = await makeLink(ho.token, p.v2);
    expect(
      SharedRedesign.parse((await api('get', `/rooms/shared/${link.token}`).expect(200)).body)
        .approved,
    ).toBe(true);
    const withdrawn = RedesignSharing.parse(
      (await api('post', `/rooms/projects/${p.id}/approval/withdraw`, ho.token).expect(200)).body,
    );
    expect(withdrawn.approval).toBeNull();
    const actions = await h.db.sql<{ action: string; actor_type: string }[]>`
      SELECT action, actor_type FROM audit_log
       WHERE entity_id = ${p.id} AND action LIKE 'redesign_version.%' ORDER BY created_at`;
    expect(actions).toEqual([
      { action: 'redesign_version.approve', actor_type: 'user' },
      { action: 'redesign_version.approval_withdraw', actor_type: 'user' },
    ]);
    // W0.04: withdrawing again with nothing approved changes nothing.
    await api('post', `/rooms/projects/${p.id}/approval/withdraw`, ho.token).expect(200);
    const chain = await h.db.sql<{ decision: string; version: number }[]>`
      SELECT decision, subject_version AS version FROM approvals
       WHERE subject_kind = 'redesign' AND subject_id = ${p.id} ORDER BY decided_at`;
    expect(chain.map((r) => [r.decision, r.version])).toEqual([
      ['approved', 2],
      ['withdrawn', 2],
    ]);
  });

  it('W0.04 (AC-04): approving a newer version supersedes the old approval; both rows remain', async () => {
    const p = await project(ho.userId);
    const approve = (v: string) =>
      api('post', `/rooms/versions/${v}/approve`, ho.token).send({ confirm: true }).expect(200);
    await approve(p.v1);
    // The same version again: no new row.
    await approve(p.v1);
    await approve(p.v2);
    const rows = await h.db.sql<
      { id: string; decision: string; version: number; supersedes_id: string | null; ref: string }[]
    >`
      SELECT id, decision, subject_version AS version, supersedes_id, subject_ref_id AS ref FROM approvals
       WHERE subject_kind = 'redesign' AND subject_id = ${p.id} ORDER BY decided_at`;
    expect(rows.map((r) => [r.decision, r.version, r.ref])).toEqual([
      ['approved', 1, p.v1],
      ['superseded', 1, p.v1],
      ['approved', 2, p.v2],
    ]);
    expect(rows[1]!.supersedes_id).toBe(rows[0]!.id);
    expect(rows[2]!.supersedes_id).toBe(rows[1]!.id);
    // AC-09: this room design has no home project, so the rows carry none and the integrity
    // report lists them; the flow answered exactly as before.
    const [hp] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM approvals
       WHERE subject_kind = 'redesign' AND subject_id = ${p.id} AND home_project_id IS NULL`;
    expect(hp!.n).toBe(3);
    const report = await runSpineIntegrityReport(h.db.sql);
    expect(report.approvals_without_project).toBeGreaterThanOrEqual(3);
  });
});

describe('send a version to a professional (spec 12.10 rule 4, D-EC-1804)', () => {
  it('posts the plain line, idempotently, and the professional sees that version only', async () => {
    const p = await project(ho.userId);
    const key = randomUUID();
    const send = () =>
      request(server())
        .post(`/api/v1/rooms/versions/${p.v2}/send`)
        .set(bearer(ho.token))
        .set('Idempotency-Key', key)
        .send({ conversation_id: conversationId, note: 'What do you think?' });
    const first = await send().expect(201);
    const msg = Message.parse(first.body);
    expect(msg.kind).toBe('text');
    expect(msg.body).toMatch(
      /^Meera sent a room design: Main bedroom, version 2\. Open it on the web: /,
    );
    const share = /\/rooms\/received\/([0-9a-f-]{36})\/([0-9a-f-]{36})$/.exec(msg.body!);
    expect(share![1]).toBe(conversationId);
    const replay = await send().expect(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(Message.parse(replay.body).id).toBe(msg.id);
    const [stored] = await h.db.sql<{ kind: string; card: Record<string, unknown> }[]>`
      SELECT kind::text AS kind, card FROM messages WHERE id = ${msg.id}`;
    expect(stored!.kind).toBe('redesign');
    expect(stored!.card).toMatchObject({ type: 'redesign', version_id: p.v2, version_number: 2 });

    // The professional reads it in the conversation, as a plain line, and through the share.
    const list = await request(server())
      .get(`/api/v1/conversations/${conversationId}/messages`)
      .set(bearer(pro.token))
      .expect(200);
    const seen = (list.body.data as Message[]).find((m) => m.id === msg.id)!;
    expect(seen).toMatchObject({ kind: 'text', sender: 'counterpart' });
    const received = ReceivedRedesign.parse(
      (await api('get', `/rooms/received/${conversationId}/${share![2]}`, pro.token).expect(200))
        .body,
    );
    expect(received).toMatchObject({
      version_number: 2,
      made_with_ai: true,
      homeowner_first_name: 'Meera',
    });
    expect(JSON.stringify(received)).not.toMatch(/\+?91\d{10}|9876543210/);
    // Another professional, or someone outside the conversation, gets the same 404.
    await api('get', `/rooms/received/${conversationId}/${share![2]}`, outsider.token).expect(404);
    await api('get', `/rooms/received/${conversationId}/${share![2]}`, other.token).expect(404);

    // The owner sees who it went to, and stopping it closes the professional's view at once.
    const sharing = RedesignSharing.parse(
      (await api('get', `/rooms/projects/${p.id}/sharing`, ho.token).expect(200)).body,
    );
    expect(sharing.conversations).toEqual([
      expect.objectContaining({
        id: share![2],
        version_number: 2,
        conversation_id: conversationId,
        professional_name: 'Studio Pro',
      }),
    ]);
    await api('delete', `/rooms/versions/${p.v2}/shares/${share![2]}`, ho.token).expect(204);
    await api('get', `/rooms/received/${conversationId}/${share![2]}`, pro.token).expect(404);
  });

  it('refuses a conversation that is not theirs, a non-owner, and a note with a number', async () => {
    const p = await project(ho.userId);
    const other1 = await api('post', `/rooms/versions/${p.v2}/send`, other.token)
      .send({ conversation_id: conversationId })
      .expect(404);
    expect(codeOf(other1.body)).toBe('NOT_FOUND');
    const mine = await project(other.userId, 'Kitchen');
    const notParticipant = await api('post', `/rooms/versions/${mine.v2}/send`, other.token)
      .send({ conversation_id: conversationId })
      .expect(422);
    expect(codeOf(notParticipant.body)).toBe('REDESIGN_SEND_TARGET_INVALID');
    const blocked = await api('post', `/rooms/versions/${p.v2}/send`, ho.token)
      .send({ conversation_id: conversationId, note: 'Call me on 9876543210' })
      .expect(422);
    expect(codeOf(blocked.body)).toBe('BLOCKED_TEXT');
  });
});

describe('web session on the sharing routes (003a gap, D-EC-1801)', () => {
  beforeAll(async () => {
    await setWebSignin(h, true);
  });

  it('the owner manages links with the cookie; a write without CSRF is refused', async () => {
    const m = await webSignIn(h, '9818900001');
    await h.db
      .sql`INSERT INTO user_roles (user_id, role) VALUES (${m.userId}, 'homeowner') ON CONFLICT DO NOTHING`;
    await h.db.sql`UPDATE users SET active_role = 'homeowner' WHERE id = ${m.userId}`;
    const p = await project(m.userId, 'Study');
    const made = await webWrite(h, m, 'post', `/api/v1/rooms/versions/${p.v2}/shares`)
      .send({})
      .expect(201);
    expect(RedesignShareCreated.parse(made.body).version_id).toBe(p.v2);
    await webGet(h, m, `/api/v1/rooms/projects/${p.id}/sharing`).expect(200);
    await request(server())
      .post(`/api/v1/rooms/versions/${p.v2}/shares`)
      .set('Cookie', m.cookie)
      .set('Origin', WEB_ORIGIN)
      .send({})
      .expect(403);
  });

  it('the professional opens a received design on the web with the cookie', async () => {
    const p = await project(ho.userId, 'Guest room');
    const msg = Message.parse(
      (
        await api('post', `/rooms/versions/${p.v2}/send`, ho.token)
          .send({ conversation_id: conversationId })
          .expect(201)
      ).body,
    );
    const path = /\/rooms\/received\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/.exec(msg.body!)![0];
    const [u] = await h.db.sql<
      { phone: string }[]
    >`SELECT phone FROM users WHERE id = ${pro.userId}`;
    const m = await webSignIn(h, u!.phone.replace(/^\+91/, ''));
    expect(m.userId).toBe(pro.userId);
    await request(server()).get(`/api/v1${path}`).expect(401);
    const r = await webGet(h, m, `/api/v1${path}`).expect(200);
    expect(ReceivedRedesign.parse(r.body).project_title).toBe('Guest room');
  });
});

describe('home project people and checklist (spec 12.11 rule 1, EC-J-06)', () => {
  beforeAll(async () => {
    await h.db
      .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.plan_studio'`;
  });

  async function homeProject() {
    return HomeProjectDetail.parse(
      (await api('post', '/home-projects', ho.token).send({ name: 'Our house' }).expect(201)).body,
    );
  }

  it('shows the owner and each invited person with their role, never a full number', async () => {
    const hp = await homeProject();
    const [plan] = await h.db.sql<{ id: string }[]>`
      INSERT INTO home_plans (owner_user_id, project_id, title, current_version)
      VALUES (${ho.userId}, ${hp.id}, 'Ground floor', 0) RETURNING id`;
    await h.db.sql`
      INSERT INTO plan_members (plan_id, user_id, role, status, invited_by)
      VALUES (${plan!.id}, ${other.userId}, 'commenter', 'active', ${ho.userId})`;
    await h.db.sql`
      INSERT INTO plan_members (plan_id, invited_phone_hash, invited_phone_last4, role, status, invited_by)
      VALUES (${plan!.id}, ${'f'.repeat(64)}, '4321', 'viewer', 'invited', ${ho.userId})`;
    const people = HomeProjectPeople.parse(
      (await api('get', `/home-projects/${hp.id}/people`, ho.token).expect(200)).body,
    );
    expect(people.people).toEqual([
      expect.objectContaining({ role: 'owner', first_name: 'Meera', is_me: true }),
      expect.objectContaining({
        role: 'commenter',
        status: 'active',
        first_name: 'Arjun',
        phone_last4: null,
        plans: [{ plan_id: plan!.id, title: 'Ground floor' }],
      }),
      expect.objectContaining({ role: 'viewer', status: 'invited', phone_last4: '4321' }),
    ]);
    expect(JSON.stringify(people.people.map((x) => x.phone_last4))).not.toMatch(/\d{5,}/);
    const [hash] = await h.db.sql<
      { phone: string }[]
    >`SELECT phone FROM users WHERE id = ${other.userId}`;
    expect(JSON.stringify(people)).not.toContain(hash!.phone.slice(-10));
    await api('get', `/home-projects/${hp.id}/people`, other.token).expect(404);
  });

  it('keeps a checklist with only the dates the owner typed; ticking records who', async () => {
    const hp = await homeProject();
    const added = HomeProjectSteps.parse(
      (
        await api('post', `/home-projects/${hp.id}/steps`, ho.token)
          .send({ title: 'Soil test', who: 'Site engineer' })
          .expect(201)
      ).body,
    );
    expect(added.items).toEqual([
      expect.objectContaining({
        title: 'Soil test',
        who: 'Site engineer',
        due_on: null,
        done: false,
      }),
    ]);
    const second = HomeProjectSteps.parse(
      (
        await api('post', `/home-projects/${hp.id}/steps`, ho.token)
          .send({ title: 'Approve the plan with the architect', due_on: '2027-01-15' })
          .expect(201)
      ).body,
    );
    expect(second.items.map((s) => s.due_on)).toEqual([null, '2027-01-15']);
    const stepId = second.items[0]!.id;
    const ticked = HomeProjectSteps.parse(
      (
        await api('patch', `/home-projects/${hp.id}/steps/${stepId}`, ho.token)
          .send({ done: true })
          .expect(200)
      ).body,
    );
    expect(ticked.items[0]).toMatchObject({ done: true, done_by_first_name: 'Meera' });
    await api('post', `/home-projects/${hp.id}/steps`, ho.token)
      .send({ title: 'Call', who: '98765 43210' })
      .expect(400);
    await api('patch', `/home-projects/${hp.id}/steps/${stepId}`, other.token)
      .send({ done: false })
      .expect(404);
    await api('delete', `/home-projects/${hp.id}/steps/${stepId}`, ho.token).expect(204);
    await api('post', `/home-projects/${hp.id}/archive`, ho.token).expect(200);
    const archived = await api('post', `/home-projects/${hp.id}/steps`, ho.token)
      .send({ title: 'More' })
      .expect(409);
    expect(codeOf(archived.body)).toBe('PROJECT_ARCHIVED');
  });
});
