import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import {
  PlanDetail,
  PlanShareCreated,
  RedesignShareCreated,
  ShareDesignResult,
  type DesignScene,
  type PlanScene,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan, createBlankScene, measurement } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * G-03 task 1: the live share-link check. Not part of the normal run: it starts only with
 * `SHARE_LINKS_LIVE=<file>`. It boots the real API on a fresh migrated database, makes one plan
 * share, one room redesign share and one design project share through the real routes, writes the
 * API port and the three real (mixed-case, base64url) tokens to `<file>`, then keeps the API up for
 * `SHARE_LINKS_LIVE_HOLD_S` seconds (default 900) so a web server and a signed-out browser can open
 * the links through the proxy. Nothing is stored outside the temporary database.
 */
const out = process.env.SHARE_LINKS_LIVE;
const holdS = Number(process.env.SHARE_LINKS_LIVE_HOLD_S ?? '900');

let h: Harness;
const server = () => h.app.getHttpServer();
const flag = (key: string) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, '{"enabled":true}'::jsonb, 'g03 live')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;

function plan(): PlanScene {
  return applyPlanCommand(createBlankPlan('Shared home'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 3_600,
    h_mm: 4_200,
    name: 'Living',
    room_type: 'living',
  });
}

function room(): DesignScene {
  const m = (mm: number) => measurement(mm, 'tape', { onSite: true });
  return createBlankScene({
    name: 'Our bedroom',
    roomType: 'bedroom',
    width: m(3_600),
    depth: m(4_200),
    ceilingHeight: m(2_900),
  });
}

async function file(owner: string, purpose: 'ai_input' | 'ai_output'): Promise<string> {
  const key = `files/${randomUUID()}`;
  const [row] = await h.db.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, visibility, storage_key, mime, size_bytes, scan_status,
                       exif_stripped, moderation_status, variants, source_kind)
    VALUES (${owner}, ${purpose}, 'private', ${key}, 'image/jpeg', 10, 'clean', true, 'pending',
            ${JSON.stringify({ display: `${key}/display.jpg`, thumb: `${key}/thumb.jpg` })}::jsonb,
            ${purpose === 'ai_output' ? 'ai_output' : 'user_upload'})
    RETURNING id`;
  return row!.id;
}

describe.skipIf(!out)('G-03 live share links', () => {
  beforeAll(async () => {
    h = await createHarness({ valkeyDb: 14 });
  }, 120_000);
  afterAll(async () => {
    await h?.close();
  });

  it(
    'makes one share of each kind and holds the API open',
    async () => {
      const k = conversationKit(h, '9877');
      await flag('features.plan_studio');
      await flag('features.canvas');
      await flag('features.design_studio');
      await flag('features.ai');
      await h.db.sql`INSERT INTO settings (key, value, description) VALUES ('ai.capabilities',
        '{"room_analysis":true,"design_brief":false,"room_redesign":true,"moodboard":false}'::jsonb, 'g03 live')
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
      const ho = await k.homeowner('Live Check', 'homeowner');
      const api = (m: 'post' | 'put', p: string) => {
        const agent = request(server());
        return agent[m](`/api/v1${p}`).set(bearer(ho.token)).set('Idempotency-Key', randomUUID());
      };

      const p = PlanDetail.parse(
        (await api('post', '/plans').send({ scene: plan() }).expect(201)).body,
      );
      const planShare = PlanShareCreated.parse(
        (await api('post', `/plans/${p.id}/shares`).send({}).expect(201)).body,
      );

      const [dp] = await h.db.sql<{ id: string }[]>`
        INSERT INTO design_projects (owner_user_id, title, room_type)
        VALUES (${ho.userId}, 'Main bedroom', 'bedroom') RETURNING id`;
      const photo = await file(ho.userId, 'ai_input');
      const made = await file(ho.userId, 'ai_output');
      await h.db.sql`
        INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
        VALUES (${dp!.id}, ${ho.userId}, 1, 'original', ${photo}, ${photo}, false)`;
      const [v2] = await h.db.sql<{ id: string }[]>`
        INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
        VALUES (${dp!.id}, ${ho.userId}, 2, 'ai_redesign', ${made}, ${photo}, true) RETURNING id`;
      const roomShare = RedesignShareCreated.parse(
        (await api('post', `/rooms/versions/${v2!.id}/shares`).send({}).expect(201)).body,
      );

      const created = await api('post', '/design/projects')
        .send({ title: 'Reading corner', room_type: 'bedroom' })
        .expect(201);
      const designId = (created.body as { id: string }).id;
      await request(server())
        .put(`/api/v1/design/projects/${designId}/scene`)
        .set(bearer(ho.token))
        .send({ base_version: 0, scene: room() })
        .expect(200);
      const designShare = ShareDesignResult.parse(
        (
          await request(server())
            .put(`/api/v1/design/projects/${designId}/share`)
            .set(bearer(ho.token))
            .send({ visibility: 'link' })
            .expect(200)
        ).body,
      );

      const tokens = {
        plan: planShare.token,
        room: roomShare.token,
        design: designShare.token!,
      };
      for (const t of Object.values(tokens)) expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const port = (server().address() as AddressInfo).port;
      writeFileSync(out!, JSON.stringify({ port, tokens }, null, 2));
      await new Promise((r) => setTimeout(r, holdS * 1000));
    },
    (holdS + 120) * 1000,
  );
});
